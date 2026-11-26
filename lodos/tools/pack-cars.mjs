#!/usr/bin/env node
// Packs the downloaded TRAFFIC CARS (sources / licences in assets/CREDITS.md) into small mobile-ready GLBs + one texture
// atlas per car for src/entities/vehicleModelExtra.js:   node tools/pack-cars.mjs <download dir> [id ...]
//   <dir>/gazebo/<model>/{meshes,materials/textures}   osrf/gazebo_models (CC-BY 3.0): hatchback, prius_hybrid, suv,
//                                                       pickup (COLLADA), bus
//   <dir>/webots/tesla/{*.proto,textures}              cyberbotics/webots Tesla Model 3 meshes + textures (CC-BY 4.0)
//   <dir>/three/ferrari.glb                            three.js example "Ferrari 458 Italia" by vicent091036 (CC-BY 4.0)
// A section whose source folder is missing is skipped (its previous output and index entry are kept), so the older
// tools/pack-vehicles.mjs outputs (yildirim, bikes, boats) are never touched. Nothing from the downloads is executed:
// OBJ is parsed by three's OBJLoader, COLLADA / VRML (.proto IndexedFaceSet) by the small text parsers below, GLB by
// gltf-transform (Draco via three's decoder), images by sharp.
//
// TEXTURED output (traffic cars): assets/models/vehicles/<id>.glb with meshes
//   body   POSITION, NORMAL, TEXCOORD_0 (atlas uv, v up = flipY texture), COLOR_0, _AUX = (metal, rough, light id, paint)
//   glass  POSITION, NORMAL (real windows; optional)      wheel  textured left wheel, hub at the origin, axle X
//   far    LOD1 (body + 4 wheels, textured)
// + <id>.webp (atlas, 1024 high) and <id>@512.webp. Atlas alpha = 0.5 + paint mask / 2 (WebP drops the colour under
// alpha 0); the shader tints where aux.w * (2 alpha - 1) > 0.5. Brand logos are painted out of the textures, badges dropped from the geometry.
// VERTEX-COLOUR output (ferrari → 'firtina'): the pack-vehicles.mjs layout (paint / glass / det / wheel / far).
// Frame: +Z forward, +X left, y = 0 ground, origin = centre of the wheelbase. Real sizes; the defs follow the models.
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import vm from 'node:vm';
import { readFileSync, mkdirSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.resolve(process.argv[2] || path.join(root, 'assets', 'vehicles-src'));
const ONLY = process.argv.slice(3);
const OUT = path.join(root, 'assets', 'models', 'vehicles');
mkdirSync(OUT, { recursive: true });
await MeshoptSimplifier.ready;

const LIGHT = { none: 0, head: 1, tail: 2, brake: 3, reverse: 4, indL: 5, indR: 6, sirenR: 7, sirenB: 8, sign: 9, drl: 10 };
const want = (id) => !ONLY.length || ONLY.includes(id);

// ------------------------------------------------------------------------------------------------ source readers
/** A source part: triangle soup in source units. { name, mat, pos: Float32Array(9 / tri), uv: Float32Array(6 / tri)|null } */
function readObj(file) {
  const obj = new OBJLoader().parse(readFileSync(file, 'utf8'));
  const parts = [];
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry, P = g.attributes.position, U = g.attributes.uv;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: P.count, materialIndex: 0 }];
    for (const gr of groups) {
      const pos = new Float32Array(gr.count * 3), uv = U ? new Float32Array(gr.count * 2) : null;
      for (let i = 0; i < gr.count; i++) {
        const k = gr.start + i;
        pos[i * 3] = P.getX(k); pos[i * 3 + 1] = P.getY(k); pos[i * 3 + 2] = P.getZ(k);
        if (uv) { uv[i * 2] = U.getX(k); uv[i * 2 + 1] = U.getY(k); }
      }
      parts.push({ name: m.name, mat: (mats[gr.materialIndex] || mats[0]).name, pos, uv });
    }
  });
  return parts;
}

/** Minimal COLLADA 1.4 reader: <triangles> with VERTEX / TEXCOORD inputs, node <translate> only (enough for pickup.dae). */
function readDae(file) {
  const s = readFileSync(file, 'utf8');
  const unit = +((/<unit[^>]*meter="([\d.eE+-]+)"/.exec(s) || [])[1] || 1);
  const arrays = {};
  for (const m of s.matchAll(/<source id="([^"]+)"[^>]*>\s*<float_array[^>]*>([^<]*)<\/float_array>[\s\S]*?<accessor[^>]*stride="(\d+)"/g)) {
    arrays[m[1]] = { data: m[2].trim().split(/\s+/).map(Number), stride: +m[3] };
  }
  const verts = {};
  for (const m of s.matchAll(/<vertices id="([^"]+)">\s*<input semantic="POSITION" source="#([^"]+)"/g)) verts[m[1]] = m[2];
  const tr = /<translate[^>]*>([^<]*)<\/translate>/.exec(s);
  const t = tr ? tr[1].trim().split(/\s+/).map(Number) : [0, 0, 0];
  const parts = [];
  for (const m of s.matchAll(/<triangles material="([^"]+)" count="(\d+)">([\s\S]*?)<\/triangles>/g)) {
    const body = m[3], inputs = [...body.matchAll(/<input semantic="(\w+)" source="#([^"]+)" offset="(\d+)"/g)].map((x) => ({ sem: x[1], src: x[2], off: +x[3] }));
    const stride = Math.max(...inputs.map((x) => x.off)) + 1;
    const p = /<p>([^<]*)<\/p>/.exec(body)[1].trim().split(/\s+/).map(Number);
    const vi = inputs.find((x) => x.sem === 'VERTEX'), ti = inputs.find((x) => x.sem === 'TEXCOORD');
    const PA = arrays[verts[vi.src]], TA = ti ? arrays[ti.src] : null;
    const n = p.length / stride, pos = new Float32Array(n * 3), uv = TA ? new Float32Array(n * 2) : null;
    for (let i = 0; i < n; i++) {
      const a = p[i * stride + vi.off];
      for (let k = 0; k < 3; k++) pos[i * 3 + k] = (PA.data[a * PA.stride + k] + t[k]) * unit;
      if (uv) { const b = p[i * stride + ti.off]; uv[i * 2] = TA.data[b * TA.stride]; uv[i * 2 + 1] = TA.data[b * TA.stride + 1]; }
    }
    parts.push({ name: m[1], mat: m[1], pos, uv });
  }
  return parts;
}

/** VRML IndexedFaceSet(s) of a Webots .proto (coord / texCoord / coordIndex / texCoordIndex), polygons fanned. */
function readProto(file, name) {
  const s = readFileSync(file, 'utf8');
  const parts = [];
  const re = /IndexedFaceSet\s*\{/g; let m;
  while ((m = re.exec(s))) {
    const grab = (key, from) => { const i = s.indexOf(key, from); if (i < 0) return null; const a = s.indexOf('[', i), b = s.indexOf(']', a); return { txt: s.slice(a + 1, b), end: b }; };
    const nums = (x) => x.txt.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    const c = grab('point [', m.index), t = grab('point [', c.end), ci = grab('coordIndex [', m.index), ti = grab('texCoordIndex [', m.index);
    const P = nums(c), T = t ? nums(t) : null, CI = nums(ci), TI = ti ? nums(ti) : null;
    const pos = [], uv = [];
    let f0 = 0;
    for (let i = 0; i <= CI.length; i++) {
      if (i < CI.length && CI[i] !== -1) continue;
      for (let k = f0 + 1; k + 1 < i; k++) for (const j of [f0, k, k + 1]) {
        pos.push(P[CI[j] * 3], P[CI[j] * 3 + 1], P[CI[j] * 3 + 2]);
        if (T && TI) uv.push(T[TI[j] * 2], T[TI[j] * 2 + 1]);
      }
      f0 = i + 1;
    }
    parts.push({ name, mat: name, pos: new Float32Array(pos), uv: T ? new Float32Array(uv) : null });
  }
  return parts;
}

let dracoIO = null;
async function gltfIO() {
  if (dracoIO) return dracoIO;
  // three's Draco decoder (emscripten JS) evaluated as data in a sandbox context
  const code = readFileSync(path.join(root, 'node_modules/three/examples/jsm/libs/draco/draco_decoder.js'), 'utf8');
  const ctx = { console, module: { exports: {} } }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(code + '\n;globalThis.__D = DracoDecoderModule;', ctx);
  const decoder = await ctx.__D();
  dracoIO = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': decoder });
  return dracoIO;
}
/** GLB (world-baked) → parts with node path names. */
async function readGlb(file) {
  const doc = await (await gltfIO()).read(file);
  const parts = [];
  const M = new THREE.Matrix4(), v = new THREE.Vector3();
  const walk = (node, names) => {
    const p_ = names.concat(node.getName());
    const mesh = node.getMesh();
    if (mesh) {
      M.fromArray(node.getWorldMatrix());
      for (const prim of mesh.listPrimitives()) {
        const P = prim.getAttribute('POSITION'); if (!P) continue;
        const I = prim.getIndices(), n = I ? I.getCount() : P.getCount(), pos = new Float32Array(n * 3), el = [0, 0, 0];
        const flip = M.determinant() < 0;
        for (let i = 0; i < n; i++) {
          const k = flip ? i - (i % 3) + [0, 2, 1][i % 3] : i;
          P.getElement(I ? I.getScalar(k) : k, el); v.set(el[0], el[1], el[2]).applyMatrix4(M); pos.set([v.x, v.y, v.z], i * 3);
        }
        const m = prim.getMaterial();
        parts.push({ name: p_.join('/'), mat: m ? m.getName() : '', color: m ? m.getBaseColorFactor().slice(0, 3) : [0.5, 0.5, 0.5], pos, uv: null });
      }
    }
    for (const c of node.listChildren()) walk(c, p_);
  };
  for (const n of doc.getRoot().listScenes()[0].listChildren()) walk(n, []);
  return parts;
}

// ------------------------------------------------------------------------------------------------ geometry
/** Indexed mesh accumulator with uv. */
class Acc {
  constructor() { this.P = []; this.N = []; this.U = []; this.C = []; this.A = []; this.I = []; this.n = 0; }
  get tris() { return this.I.length / 3; }
  vert(p, nrm, uv, c, a) { this.P.push(p[0], p[1], p[2]); this.N.push(nrm[0], nrm[1], nrm[2]); this.U.push(uv[0], uv[1]); this.C.push(c[0], c[1], c[2]); this.A.push(a[0], a[1], a[2], a[3]); return this.n++; }
  append(o, xf) {
    const base = this.n, v = new THREE.Vector3(), w = new THREE.Vector3();
    for (let i = 0; i < o.n; i++) {
      v.fromArray(o.P, i * 3); w.fromArray(o.N, i * 3);
      if (xf) { v.applyMatrix4(xf); w.transformDirection(xf); }
      this.P.push(v.x, v.y, v.z); this.N.push(w.x, w.y, w.z);
    }
    for (const u of o.U) this.U.push(u); for (const c of o.C) this.C.push(c); for (const a of o.A) this.A.push(a);
    for (const i of o.I) this.I.push(i + base);
    this.n += o.n;
  }
}
function weld(acc) {
  const key = new Map(), remap = new Uint32Array(acc.n), out = new Acc();
  const q = (x) => Math.round(x * 2e4);
  for (let i = 0; i < acc.n; i++) {
    const k = `${q(acc.P[i * 3])},${q(acc.P[i * 3 + 1])},${q(acc.P[i * 3 + 2])},${Math.round(acc.U[i * 2] * 8192)},${Math.round(acc.U[i * 2 + 1] * 8192)},${acc.C.slice(i * 3, i * 3 + 3).map((c) => Math.round(c * 255))},${acc.A.slice(i * 4, i * 4 + 4).map((c) => Math.round(c * 50))}`;
    let r = key.get(k);
    if (r === undefined) {
      r = out.n++; key.set(k, r);
      out.P.push(acc.P[i * 3], acc.P[i * 3 + 1], acc.P[i * 3 + 2]); out.N.push(acc.N[i * 3], acc.N[i * 3 + 1], acc.N[i * 3 + 2]);
      out.U.push(acc.U[i * 2], acc.U[i * 2 + 1]); out.C.push(acc.C[i * 3], acc.C[i * 3 + 1], acc.C[i * 3 + 2]); out.A.push(...acc.A.slice(i * 4, i * 4 + 4));
    }
    remap[i] = r;
  }
  for (let i = 0; i < acc.I.length; i += 3) {
    const a = remap[acc.I[i]], b = remap[acc.I[i + 1]], c = remap[acc.I[i + 2]];
    if (a !== b && b !== c && a !== c) out.I.push(a, b, c);
  }
  return out;
}
function simplify(acc, target, maxErr = 0.08) {
  if (acc.tris <= target) return acc;
  const pos = new Float32Array(acc.P), idx = new Uint32Array(acc.I);
  const attr = new Float32Array(acc.n * 5);
  for (let i = 0; i < acc.n; i++) { attr[i * 5] = acc.U[i * 2]; attr[i * 5 + 1] = acc.U[i * 2 + 1]; attr[i * 5 + 2] = acc.C[i * 3]; attr[i * 5 + 3] = acc.C[i * 3 + 1]; attr[i * 5 + 4] = acc.C[i * 3 + 2]; }
  let res = idx, err = 0.002;
  for (let pass = 0; pass < 12 && res.length / 3 > target * 1.05; pass++) {
    [res] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, 5, [1.5, 1.5, 0.4, 0.4, 0.4], null, target * 3, err, []);
    err *= 1.8; if (err > maxErr) err = maxErr;
  }
  const out = new Acc();
  Object.assign(out, { P: acc.P, N: acc.N, U: acc.U, C: acc.C, A: acc.A, n: acc.n, I: Array.from(res) });
  return out;
}
/** Crease-angle normals (smooth below `deg`, hard above); uv / colour seams stay split. */
function creaseNormals(acc, deg = 38) {
  const cos = Math.cos(deg * Math.PI / 180), nt = acc.I.length / 3, fn = new Float32Array(nt * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < nt; t++) {
    a.fromArray(acc.P, acc.I[t * 3] * 3); b.fromArray(acc.P, acc.I[t * 3 + 1] * 3); c.fromArray(acc.P, acc.I[t * 3 + 2] * 3);
    c.sub(b); a.sub(b); c.cross(a); const l = c.length() || 1;
    fn[t * 3] = c.x / l; fn[t * 3 + 1] = c.y / l; fn[t * 3 + 2] = c.z / l;
  }
  // faces around each position (not index: uv seams must still smooth across)
  const pk = (i) => `${Math.round(acc.P[i * 3] * 2e4)},${Math.round(acc.P[i * 3 + 1] * 2e4)},${Math.round(acc.P[i * 3 + 2] * 2e4)}`;
  const byPos = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const key = pk(acc.I[t * 3 + k]); (byPos.get(key) || byPos.set(key, []).get(key)).push(t); }
  const out = new Acc(), cache = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const vi = acc.I[t * 3 + k];
    let nx = 0, ny = 0, nz = 0, sig = '';
    for (const f of byPos.get(pk(vi))) {
      const d = fn[f * 3] * fn[t * 3] + fn[f * 3 + 1] * fn[t * 3 + 1] + fn[f * 3 + 2] * fn[t * 3 + 2];
      if (d >= cos) { nx += fn[f * 3]; ny += fn[f * 3 + 1]; nz += fn[f * 3 + 2]; sig += f + ','; }
    }
    const key = vi + '|' + sig;
    let r = cache.get(key);
    if (r === undefined) {
      const l = Math.hypot(nx, ny, nz) || 1;
      r = out.vert([acc.P[vi * 3], acc.P[vi * 3 + 1], acc.P[vi * 3 + 2]], [nx / l, ny / l, nz / l], [acc.U[vi * 2], acc.U[vi * 2 + 1]], acc.C.slice(vi * 3, vi * 3 + 3), acc.A.slice(vi * 4, vi * 4 + 4));
      cache.set(key, r);
    }
    out.I.push(r);
  }
  return out;
}
const finish = (acc, tris, deg = 38, err) => creaseNormals(simplify(weld(acc), tris, err), deg);
function bbox(pos) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let d = 0; d < 3; d++) { const x = pos[i + d]; if (x < min[d]) min[d] = x; if (x > max[d]) max[d] = x; }
  return { min, max, c: min.map((v, i) => (v + max[i]) / 2), s: min.map((v, i) => max[i] - v) };
}
const r3 = (a) => a.map((x) => +x.toFixed(3));

// ------------------------------------------------------------------------------------------------ texture atlas
/**
 * Compose source images into one atlas. rects: { key: { file, x, y, w, h, ao?, logos?: [[x,y,w,h] in source px fraction],
 * paint?: { lum, sat, keep?: [[x0,y0,x1,y1] fractions], drop?: [...] } } } in atlas px (y down).
 */
function inPoly(P, x, y) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
  }
  return c;
}
const CLS = { none: 0, glass: 1, head: 2, tail: 3, amber: 4, trim: 5 };
async function buildAtlas(W, H, rects) {
  const raw = Buffer.alloc(W * H * 4), cls = new Uint8Array(W * H);
  for (const [key, r] of Object.entries(rects)) {
    let img = await sharp(r.file).removeAlpha().resize(r.w, r.h, { fit: 'fill' }).raw().toBuffer();
    if (r.ao) {
      const ao = await sharp(r.ao).removeAlpha().greyscale().resize(r.w, r.h, { fit: 'fill' }).raw().toBuffer();
      for (let i = 0; i < r.w * r.h; i++) for (let k = 0; k < 3; k++) img[i * 3 + k] = Math.round(img[i * 3 + k] * (0.25 + 0.75 * ao[i] / 255));
    }
    const px = (x, y) => (y * r.w + x) * 3;
    // logos: fill each rect with the median of its 1-px border ring (flat paint / plastic underneath)
    for (const L of r.logos || []) {
      const x0 = Math.floor(L[0] * r.w), y0 = Math.floor(L[1] * r.h), x1 = Math.ceil((L[0] + L[2]) * r.w), y1 = Math.ceil((L[1] + L[3]) * r.h);
      const ring = [[], [], []];
      for (let x = x0 - 1; x <= x1; x++) for (const y of [y0 - 1, y1]) if (x >= 0 && y >= 0 && x < r.w && y < r.h) for (let k = 0; k < 3; k++) ring[k].push(img[px(x, y) + k]);
      for (let y = y0 - 1; y <= y1; y++) for (const x of [x0 - 1, x1]) if (x >= 0 && y >= 0 && x < r.w && y < r.h) for (let k = 0; k < 3; k++) ring[k].push(img[px(x, y) + k]);
      const med = ring.map((a) => a.sort((p, q) => p - q)[a.length >> 1] ?? 0);
      for (let y = Math.max(0, y0); y < Math.min(r.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(r.w, x1); x++) for (let k = 0; k < 3; k++) img[px(x, y) + k] = L[4] ? L[4][k] : med[k];
    }
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      const s = px(x, y), d = ((r.y + y) * W + r.x + x) * 4;
      const R = img[s], G = img[s + 1], B = img[s + 2];
      raw[d] = R; raw[d + 1] = G; raw[d + 2] = B;
      let a = 0;
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B), lum = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255, sat = mx ? (mx - mn) / mx : 0;
      const fx = x / r.w, fy = y / r.h, inR = (q) => (q.p ? inPoly(q.p, fx, fy) : fx >= q[0] && fx < q[2] && fy >= q[1] && fy < q[3]);
      // texel classes from hand-picked source rects (fractions) + a colour test: windows are darkened to tinted glass
      const C = r.cls || {};
      let k = 0;
      if ((C.glass || []).some(inR) && lum < (r.glassLum ?? 0.9)) {
        k = CLS.glass;
        const t = r.glassTint || [0.16, 0.19, 0.22], f = 0.35 + 0.65 * lum;
        raw[d] = Math.round(255 * t[0] * f); raw[d + 1] = Math.round(255 * t[1] * f); raw[d + 2] = Math.round(255 * t[2] * f);
      } else if ((C.head || []).some(inR) && lum > 0.25 && lum < (r.headMax ?? 0.93)) k = CLS.head;
      else if ((C.tail || []).some(inR) && R > 60 && R > G * 1.8) k = CLS.tail;
      else if ((C.amber || []).some(inR) && R > 110 && G > R * 0.3 && G < R * 0.85 && B < R * 0.35) k = CLS.amber;
      else if ((C.trim || []).some(inR)) k = CLS.trim;
      cls[(r.y + y) * W + r.x + x] = k;
      if (r.paint && !k) {
        const P = r.paint;
        if (lum > P.lum && sat < P.sat && (!P.keep || P.keep.some(inR)) && !(P.drop || []).some(inR)) a = 255;
      }
      raw[d + 3] = a;
    }
  }
  // soften the mask by one texel (box 3×3) so the paint edge does not alias
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) { s += raw[(Y * W + X) * 4 + 3]; n++; } }
    m[y * W + x] = Math.round(s / n);
  }
  // alpha 128..255 (not 0..255): WebP drops the colour of fully transparent texels, so the mask lives in the upper half
  for (let i = 0; i < W * H; i++) raw[i * 4 + 3] = 128 + Math.round(m[i] * 127 / 255);
  return { W, H, raw, rects, cls };
}
function sampleCls(at, uv) {
  const x = Math.min(at.W - 1, Math.max(0, Math.floor(uv[0] * at.W))), y = Math.min(at.H - 1, Math.max(0, Math.floor((1 - uv[1]) * at.H)));
  return at.cls[y * at.W + x];
}
/** Atlas uv (v up) for source uv (v up) of a rect; source uv wrapped into [0,1]. */
function atlasUV(at, key, u, v) {
  const r = at.rects[key];
  u = Math.min(1, Math.max(0, u)); v = Math.min(1, Math.max(0, v));
  const ax = r.x + u * r.w, ay = r.y + (1 - v) * r.h;
  return [ax / at.W, 1 - ay / at.H];
}
function sample(at, uv) {
  const x = Math.min(at.W - 1, Math.max(0, Math.floor(uv[0] * at.W))), y = Math.min(at.H - 1, Math.max(0, Math.floor((1 - uv[1]) * at.H)));
  const i = (y * at.W + x) * 4;
  return [at.raw[i] / 255, at.raw[i + 1] / 255, at.raw[i + 2] / 255, Math.max(0, (at.raw[i + 3] - 128) / 127)];
}
async function writeAtlas(id, at) {
  const img = sharp(at.raw, { raw: { width: at.W, height: at.H, channels: 4 } });
  const f1 = path.join(OUT, `${id}.webp`), f2 = path.join(OUT, `${id}@512.webp`);
  await img.clone().webp({ quality: 82, alphaQuality: 90, effort: 6 }).toFile(f1);
  await img.clone().resize(Math.round(at.W / 2), Math.round(at.H / 2)).webp({ quality: 84, alphaQuality: 90, effort: 6 }).toFile(f2);
  return { 1024: `models/vehicles/${id}.webp`, 512: `models/vehicles/${id}@512.webp`, bytes: statSync(f1).size + statSync(f2).size, w: at.W, h: at.H };
}

// ------------------------------------------------------------------------------------------------ writer
const index = existsSync(path.join(OUT, 'index.json')) ? JSON.parse(readFileSync(path.join(OUT, 'index.json'), 'utf8')) : {};
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
async function emit(id, meshes, extras, info) {
  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene(id), tris = {};
  for (const [name, acc] of Object.entries(meshes)) {
    if (!acc || !acc.I.length) continue;
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.P)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.N)).setBuffer(buffer))
      .setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.C)).setBuffer(buffer))
      .setAttribute('_AUX', doc.createAccessor().setType('VEC4').setArray(new Float32Array(acc.A)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(acc.n > 65535 ? new Uint32Array(acc.I) : new Uint16Array(acc.I)).setBuffer(buffer));
    // atlas uv is in [0, 1]: 16-bit normalized (KHR_mesh_quantization, read natively by three's GLTFLoader)
    if (acc.textured) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(Uint16Array.from(acc.U, (u) => Math.round(Math.min(1, Math.max(0, u)) * 65535))).setNormalized(true).setBuffer(buffer));
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
    tris[name] = acc.tris;
  }
  scene.setExtras(extras);
  await doc.transform(quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8, quantizeGeneric: 12, pattern: /^(?!TEXCOORD)/ }));
  const file = path.join(OUT, `${id}.glb`);
  writeFileSync(file, await io.writeBinary(doc));
  const bytes = statSync(file).size;
  index[id] = { file: `models/vehicles/${id}.glb`, bytes, tris, ...info };
  console.log(`${id.padEnd(10)} ${(bytes / 1024).toFixed(0).padStart(5)} KB  ${JSON.stringify(tris)}${info.tex ? `  tex ${(info.tex.bytes / 1024).toFixed(0)} KB` : ''}`);
}

// ------------------------------------------------------------------------------------------------ textured car builder
const _n = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const lumOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const satOf = (c) => { const mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]); return mx ? (mx - mn) / mx : 0; };

/**
 * spec: {
 *   parts,                     source parts (readObj / readDae / readProto)
 *   frame(p) → [x, y, z],      source axes → game axes (unscaled), proper rotation
 *   length,                    real length (m) the body is scaled to (or scale: number)
 *   classify(part) → 'body' | 'wheelFL' | 'wheel' | 'glass' | 'interior' | 'drop',  texKey(part) → atlas rect key
 *   hubs?: { zf, zr, y, x, r } explicit axle data in game metres (else from the wheel parts)
 *   lamps: (cent, nrm, col, ctx) → light id | -1 (not a lamp)   ctx = { F, R, H, W }
 *   look: (cls, col, cent, nrm, ctx) → { metal, rough } (body)
 *   tris: { body, wheel, far }
 * }
 */
function texturedCar(spec, at) {
  // 1. game frame, scale, origin
  const raw = spec.parts.map((p) => {
    const cls = spec.classify(p);
    if (cls === 'drop') return null;
    const pos = new Float32Array(p.pos.length);
    for (let i = 0; i < p.pos.length; i += 3) pos.set(spec.frame([p.pos[i], p.pos[i + 1], p.pos[i + 2]]), i);
    return { p, cls, pos };
  }).filter(Boolean);
  // one part holding all four wheels (COLLADA pickup): split by quadrant around the body centre
  for (const r of raw.filter((x) => x.cls === 'wheels4')) {
    const bc = bbox(r.pos).c, q = [[], [], [], []], qu = [[], [], [], []];
    for (let t = 0; t < r.pos.length / 9; t++) {
      const cx = (r.pos[t * 9] + r.pos[t * 9 + 3] + r.pos[t * 9 + 6]) / 3, cz = (r.pos[t * 9 + 2] + r.pos[t * 9 + 5] + r.pos[t * 9 + 8]) / 3;
      const k = (cx > bc[0] ? 1 : 0) + (cz > bc[2] ? 2 : 0);
      q[k].push(...r.pos.subarray(t * 9, t * 9 + 9)); if (r.p.uv) qu[k].push(...r.p.uv.subarray(t * 6, t * 6 + 6));
    }
    r.cls = 'drop';
    for (let k = 0; k < 4; k++) raw.push({ p: { ...r.p, uv: r.p.uv ? Float32Array.from(qu[k]) : null }, cls: 'wheel', pos: Float32Array.from(q[k]) });
  }
  for (let i = raw.length - 1; i >= 0; i--) if (raw[i].cls === 'drop') raw.splice(i, 1);
  const bodyBox = bbox(Float32Array.from(raw.filter((r) => r.cls === 'body').flatMap((r) => Array.from(r.pos))));
  const s = spec.scale || spec.length / bodyBox.s[2];
  for (const r of raw) for (let i = 0; i < r.pos.length; i++) r.pos[i] *= s;
  // 2. axles from the wheel parts (front-left wheel + the rear ones)
  let hub = spec.hubs;
  // front-left wheel = the single-wheel part with x > 0 furthest forward (it becomes the shared wheel mesh)
  const wheels = raw.filter((r) => r.cls === 'wheel').map((r) => ({ r, b: bbox(r.pos) }));
  const singles = wheels.filter((w) => w.b.s[0] < w.b.s[1] * 0.8 && w.b.c[0] > 0).sort((a, b) => b.b.c[2] - a.b.c[2]);
  if (singles.length) singles[0].r.cls = 'wheelFL';
  const wfl = raw.find((r) => r.cls === 'wheelFL');
  if (!hub) {
    const zMid = wfl ? bbox(wfl.pos).c[2] : 0;
    const fl = bbox(wfl.pos), rear = bbox(Float32Array.from(wheels.filter((w) => w.b.c[2] < zMid - 0.5).flatMap((w) => Array.from(w.r.pos))));
    hub = { zf: fl.c[2], zr: rear.c[2], y: fl.c[1], x: fl.c[0], r: Math.max(fl.s[1], fl.s[2]) / 2, w: fl.s[0] };
  }
  const zc = (hub.zf + hub.zr) / 2, y0 = hub.y - hub.r;
  for (const r of raw) for (let i = 0; i < r.pos.length; i += 3) { r.pos[i + 1] -= y0; r.pos[i + 2] -= zc; }
  const bodyPos = Float32Array.from(raw.filter((r) => r.cls === 'body' || r.cls === 'glass').flatMap((r) => Array.from(r.pos)));
  const bb = bbox(bodyPos);
  const ctx = { F: bb.max[2], R: bb.min[2], H: bb.max[1], W: bb.s[0] / 2 };
  // 3. triangles → meshes
  const body = new Acc(), glass = new Acc(), wheel = new Acc();
  const stats = {};
  for (const r of raw) {
    const key = spec.texKey(r.p);
    const nt = r.pos.length / 9;
    const wheelXf = r.cls === 'wheelFL' ? [-hub.x, -hub.r, -(hub.zf - zc)] : null;
    for (let t = 0; t < nt; t++) {
      _a.fromArray(r.pos, t * 9); _b.fromArray(r.pos, t * 9 + 3); _c.fromArray(r.pos, t * 9 + 6);
      _n.subVectors(_c, _b).cross(_a.clone().sub(_b)).normalize();
      if (!(_n.lengthSq() > 0.5)) continue;
      const cent = [(_a.x + _b.x + _c.x) / 3, (_a.y + _b.y + _c.y) / 3, (_a.z + _b.z + _c.z) / 3];
      const fixed = key && at[key] && !at.rects[key] ? at[key] : null;          // reserved texel ('white' | 'paint' | 'dark')
      const uvs = [0, 1, 2].map((k) => (r.p.uv && key && !fixed ? atlasUV(at, key, r.p.uv[(t * 3 + k) * 2], r.p.uv[(t * 3 + k) * 2 + 1]) : (fixed || at.white).slice()));
      const cuv = [(uvs[0][0] + uvs[1][0] + uvs[2][0]) / 3, (uvs[0][1] + uvs[1][1] + uvs[2][1]) / 3];
      const col = sample(at, cuv);
      let aux = [0.1, 0.7, 0, 0], target = body, vc = [1, 1, 1];
      if (r.cls === 'glass' && spec.glassTail && _n.z < -0.2 && cent[2] < ctx.R + 0.45 && cent[1] < ctx.H * 0.72) {
        // tail-lamp lenses modelled as glass in the source: red emissive lamp in the body mesh instead
        aux = [0.1, 0.15, LIGHT.tail, 0]; vc = [0.42, 0.015, 0.02]; stats.lamp2 = (stats.lamp2 || 0) + 1;
        for (let k = 0; k < 3; k++) uvs[k] = [at.white[0], at.white[1]];
      } else if (r.cls === 'glass') { target = glass; }
      else if (r.cls === 'wheelFL') { target = wheel; aux = [0.05, 0.75, 0, 0]; if (lumOf(col) > 0.3) aux = [0.35, 0.35, 0, 0]; }
      else if (r.cls === 'wheel') continue;
      else if (r.cls === 'interior') aux = [0, 0.8, 0, 0];
      else {
        // area samples (barycentric grid): low-poly lamps are often a small part of a big triangle
        const ks = [], cs = [];
        for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4 - i; j++) {
          const a = (i + 0.33) / 5.0, b = (j + 0.33) / 5.0, c3 = 1 - a - b;
          if (c3 < 0) continue;
          const u = [uvs[0][0] * a + uvs[1][0] * b + uvs[2][0] * c3, uvs[0][1] * a + uvs[1][1] * b + uvs[2][1] * c3];
          ks.push(sampleCls(at, u)); cs.push(sample(at, u));
        }
        const frac = (k) => ks.filter((x) => x === k).length / ks.length;
        const most = (k) => frac(k) >= 0.6;
        const isRed = (q) => q[0] > 0.25 && q[0] > q[1] * 2.0 && q[0] > q[2] * 1.8;
        const rear = _n.z < -0.2 && cent[2] < ctx.R + 0.6 && cent[1] > 0.25;
        let lid = -1;
        if (spec.lampPart && spec.lampPart[r.p.name]) lid = spec.lampPart[r.p.name];
        else if (spec.indPart && r.p.name === spec.indPart) lid = cent[0] > 0 ? LIGHT.indL : LIGHT.indR;
        else if (frac(CLS.amber) >= 0.2) lid = cent[0] > 0 ? LIGHT.indL : LIGHT.indR;
        else if (frac(CLS.head) >= 0.25) lid = LIGHT.head;
        else if (frac(CLS.tail) >= 0.2 || (rear && cs.filter(isRed).length / cs.length >= 0.12)) lid = LIGHT.tail;
        const win = most(CLS.glass) || (spec.window && spec.window(cent, [_n.x, _n.y, _n.z], col, ctx));
        // paint flag stays 1: the atlas mask decides per texel (lamp / glass texels carry mask 0); the shader also limits
        // the lamp glow to unpainted texels, so a lamp triangle that runs into the bonnet does not light the paint
        if (lid > 0) { aux = [0.1, 0.12, lid, 1]; stats['lamp' + lid] = (stats['lamp' + lid] || 0) + 1; }
        else if (win) { aux = [0.65, 0.06, 0, 1]; stats.win = (stats.win || 0) + 1; }
        else if (ks[0] === CLS.trim) aux = [0.1, 0.55, 0, 0];
        else { const lk = spec.look(col, cent, [_n.x, _n.y, _n.z], ctx); aux = [lk.metal, lk.rough, 0, lk.paint === false ? 0 : 1]; }
      }
      for (let k = 0; k < 3; k++) {
        const v = [_a, _b, _c][k];
        const p = wheelXf ? [v.x + wheelXf[0], v.y + wheelXf[1], v.z + wheelXf[2]] : [v.x, v.y, v.z];
        target.vert(p, [_n.x, _n.y, _n.z], uvs[k], spec.partColor && spec.partColor[r.p.name] || vc, aux);
      }
      target.I.push(target.n - 3, target.n - 2, target.n - 1);
    }
  }
  const tr = spec.tris || {};
  const B = finish(body, tr.body || 9000, 38), G = finish(glass, tr.glass || 900, 50), Wh = finish(wheel, tr.wheel || 500, 40);
  for (const m of [B, Wh]) m.textured = true;
  // LOD1: simplified body + glass + wheels (textured)
  const far = new Acc();
  const wb = weld(body);
  far.append(simplify(wb, Math.min(tr.far || 900, Math.round(wb.tris * 0.55)), 0.25));
  const gl = simplify(weld(glass), 120, 0.3);
  for (let i = 0; i < gl.n; i++) { gl.U[i * 2] = at.dark[0]; gl.U[i * 2 + 1] = at.dark[1]; gl.A[i * 4] = 0.6; gl.A[i * 4 + 1] = 0.1; gl.A[i * 4 + 3] = 0; }
  far.append(gl);
  const wf = simplify(weld(wheel), tr.farWheel || 40, 0.3);
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const m = new THREE.Matrix4().makeTranslation(sx * hub.x, hub.r, sz * (hub.zf - zc));
    if (sx < 0) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    far.append(wf, m);
  }
  const F = creaseNormals(weld(far), 45); F.textured = true;
  const dims = { length: +bb.s[2].toFixed(2), width: +bb.s[0].toFixed(2), height: +bb.max[1].toFixed(2), wheelBase: +(hub.zf - hub.zr).toFixed(3), track: +(2 * Math.abs(hub.x)).toFixed(3), wheelRadius: +hub.r.toFixed(3), wheelWidth: +(hub.w || 0.22).toFixed(3), front: +bb.max[2].toFixed(3), rear: +bb.min[2].toFixed(3) };
  console.log(' dims', JSON.stringify(dims), 'lamp tris', JSON.stringify(stats), 'scale', s.toFixed(4));
  return { meshes: { body: B, glass: G, wheel: Wh, far: F }, dims };
}

/** Generic lamp rule for textured sources (centroid + 3 corner texels must agree). */
function lampRule(o = {}) {
  return (c, n, col, ctx, cols) => {
    const all = (f) => f(col) && cols.every(f);
    const white = (q) => lumOf(q) > (o.headLum ?? 0.5) && satOf(q) < 0.35;
    const red = (q) => q[0] > 0.25 && q[0] > q[1] * 2.2 && q[0] > q[2] * 2.2;
    const amber = (q) => q[0] > 0.45 && q[1] > q[0] * 0.3 && q[1] < q[0] * 0.8 && q[2] < q[0] * 0.3;
    const front = n[2] > (o.nz ?? 0.25) && c[2] > ctx.F - (o.depth ?? 0.45) && c[1] > (o.yMin ?? 0.4) && c[1] < (o.yMax ?? 1.25);
    const rear = n[2] < -(o.nz ?? 0.25) && c[2] < ctx.R + (o.depth ?? 0.45) && c[1] > (o.yMin ?? 0.4) && c[1] < (o.yMaxR ?? o.yMax ?? 1.4);
    const n2 = (f) => [col, ...cols].filter(f).length >= 2;
    if (rear && n2(red)) return LIGHT.tail;
    if (o.head !== false && front && all(white) && Math.abs(c[0]) > (o.xMin ?? 0.25)) return LIGHT.head;
    return -1;
  };
}
const DEF_LAMPS = lampRule({ head: false, depth: 0.6, yMin: 0.25, nz: 0.2 });
/** Default body look: dark texels above the belt (windows) are glossy glass, the rest satin paint / plastic. */
function lookRule(o = {}) {
  return (col, c, n, ctx) => {
    const l = lumOf(col);
    if (l < (o.glassLum ?? 0.14) && c[1] > ctx.H * (o.belt ?? 0.55)) return { metal: 0.7, rough: 0.06, paint: false };
    if (col[3] > 0.5) return { metal: 0.25, rough: 0.32 };
    if (l < 0.1) return { metal: 0.05, rough: 0.6 };
    return { metal: 0.2, rough: 0.4 };
  };
}
const dims = {};
async function packTextured(id, spec) {
  const at = await buildAtlas(spec.atlas.W, spec.atlas.H, spec.atlas.rects);
  // reserved texels: white (procedural add-ons / plain parts) and dark glass for the far LOD
  at.white = spec.atlas.white; at.dark = spec.atlas.dark; at.paint = spec.atlas.paint || null;
  for (const [t, c, a] of [[at.white, [255, 255, 255], 128], [at.dark, [10, 12, 14], 128], [at.paint, [255, 255, 255], 255]]) {
    if (!t) continue;
    const cx = Math.floor(t[0] * at.W), cy = Math.floor((1 - t[1]) * at.H);
    for (let y = cy - 6; y <= cy + 6; y++) for (let x = cx - 6; x <= cx + 6; x++) { const i = (y * at.W + x) * 4; at.raw[i] = c[0]; at.raw[i + 1] = c[1]; at.raw[i + 2] = c[2]; at.raw[i + 3] = a; }
  }
  const car = texturedCar(spec, at);
  const tex = await writeAtlas(id, at);
  dims[id] = car.dims;
  await emit(id, car.meshes, { textured: true, ...car.dims }, { source: spec.source, tex, dims: car.dims });
}

// ================================================================================================ the cars
const GZ = path.join(SRC, 'gazebo');
/** Source-texture pixel rect (of a 1024² texture) → fractions [x0, y0, x1, y1]. */
const px = (x0, y0, x1, y1, S = 1024) => [x0 / S, y0 / S, x1 / S, y1 / S];
/** Source-texture pixel polygon → { p: fractions }. */
const poly = (pts, S = 1024) => ({ p: pts.map(([x, y]) => [x / S, y / S]) });
/** Logo patch (pixel rect) → [x, y, w, h] fractions (+ fill colour, else the median of its border). */
const lg = (x0, y0, x1, y1, S = 1024, c) => [x0 / S, y0 / S, (x1 - x0) / S, (y1 - y0) / S, c];
const HUB = [34, 34, 36];
const gz = (m, ...p) => path.join(GZ, m, ...p);
// OBJ sources are z-up; frontNeg: the front is −Y in the source
const zUp = (frontNeg) => (frontNeg ? (p) => [p[0], p[2], -p[1]] : (p) => [-p[0], p[2], p[1]]);
const wheelCls = (p) => (/Wheel/.test(p.name) ? 'wheel' : 'body');

const W3_LOGOS = [lg(368, 112, 396, 140, 512, HUB), lg(368, 372, 396, 400, 512, HUB), lg(112, 112, 138, 138, 512, [120, 122, 126])];
// --- Sardalya (hatch): gazebo "Hatchback" (Nate Koenig / OSRF, CC-BY 3.0)
if (want('sardalya') && existsSync(gz('hatchback'))) {
  const parts = readObj(gz('hatchback', 'meshes', 'hatchback.obj'));
  await packTextured('sardalya', {
    source: 'osrf/gazebo_models hatchback (CC-BY 3.0)', parts, frame: zUp(true), length: 4.0,
    classify: wheelCls,
    texKey: (p) => (/Wheel/.test(p.name) ? 'wheel' : 'body'),
    atlas: {
      W: 1536, H: 1024, white: [1530 / 1536, 1 - 1018 / 1024], dark: [1500 / 1536, 1 - 1018 / 1024],
      rects: {
        body: {
          file: gz('hatchback', 'materials', 'textures', 'hatchback.png'), x: 0, y: 0, w: 1024, h: 1024, logos: [], paint: { lum: 0.2, sat: 0.14 },
          cls: { glass: [px(236, 118, 358, 748), px(333, 538, 516, 808), px(768, 645, 912, 822)], head: [poly([[272, 852], [292, 868], [325, 912], [360, 938], [398, 948], [402, 978], [330, 968], [298, 952], [268, 905], [266, 868]])], tail: [px(905, 700, 1016, 886)], amber: [px(262, 848, 330, 940)] },
        },
        wheel: { file: gz('hatchback', 'materials', 'textures', 'wheels3.png'), x: 1024, y: 0, w: 512, h: 512, logos: W3_LOGOS },
      },
    },
    look: lookRule(), tris: { body: 3000, wheel: 400, far: 700 },
  });
}

const ATL3 = { W: 1536, H: 1024, white: [1530 / 1536, 1 - 1018 / 1024], dark: [1500 / 1536, 1 - 1018 / 1024] };

// --- Taksi (taxi): gazebo "Prius Hybrid" (Ian Chen / OSRF, CC-BY 3.0) — real glass + interior
if (want('taksi') && existsSync(gz('prius_hybrid'))) {
  const parts = readObj(gz('prius_hybrid', 'meshes', 'Hybrid.obj'));
  await packTextured('taksi', {
    source: 'osrf/gazebo_models prius_hybrid (CC-BY 3.0)', parts, frame: zUp(true), length: 4.54,
    classify: (p) => (/Wheel/.test(p.name) && !/Steering/.test(p.name) ? 'wheel' : /Windows/.test(p.name) ? 'glass' : /Interior|Steering/.test(p.name) ? 'interior' : 'body'),
    texKey: (p) => (/Steering|Interior/.test(p.name) ? 'int' : /Wheel/.test(p.name) ? 'wheel' : /Windows/.test(p.name) ? null : 'body'),
    atlas: {
      ...ATL3, rects: {
        body: {
          file: gz('prius_hybrid', 'materials', 'textures', 'Hybrid.png'), x: 0, y: 0, w: 1024, h: 1024, paint: { lum: 0.2, sat: 0.14, drop: [px(445, 110, 665, 1024)] }, headMax: 0.8,
          cls: { glass: [px(210, 100, 305, 725), px(288, 88, 446, 218), px(288, 518, 446, 772)], head: [px(272, 815, 368, 935)], tail: [px(126, 14, 242, 118), px(645, 928, 706, 1024)], amber: [] },
        },
        wheel: { file: gz('prius_hybrid', 'materials', 'textures', 'Wheels3.png'), x: 1024, y: 0, w: 512, h: 512, logos: W3_LOGOS },
        int: { file: gz('prius_hybrid', 'materials', 'textures', 'Hybrid_Interior.png'), x: 1024, y: 512, w: 512, h: 504 },
      },
    },
    look: lookRule(), tris: { body: 3000, wheel: 400, far: 800 },
  });
}

// --- Bozkır (suv, police_suv): gazebo "SUV" (Nate Koenig / OSRF, CC-BY 3.0)
if (want('bozkir') && existsSync(gz('suv'))) {
  const parts = readObj(gz('suv', 'meshes', 'suv.obj'));
  await packTextured('bozkir', {
    source: 'osrf/gazebo_models suv (CC-BY 3.0)', parts, frame: zUp(false), length: 4.82,
    classify: wheelCls, texKey: (p) => (/Wheel/.test(p.name) ? 'wheel' : 'body'),
    atlas: {
      ...ATL3, rects: {
        body: {
          file: gz('suv', 'materials', 'textures', 'suv.png'), x: 0, y: 0, w: 1024, h: 1024,
          logos: [lg(570, 810, 608, 842), lg(803, 848, 854, 872)],
          paint: { lum: 0.2, sat: 0.14, drop: [px(650, 640, 880, 705), px(865, 478, 958, 568), px(880, 20, 1024, 250), px(0, 480, 870, 640), px(240, 640, 650, 705)] },
          cls: { head: [px(766, 648, 822, 698), px(866, 480, 956, 566)], amber: [px(836, 652, 870, 692)], tail: [px(816, 42, 854, 128), px(138, 190, 188, 220), px(4, 418, 50, 452), px(552, 418, 582, 452)], trim: [px(650, 640, 880, 705)] },
        },
        wheel: { file: gz('suv', 'materials', 'textures', 'wheels_01.png'), x: 1024, y: 0, w: 512, h: 512, logos: [lg(742, 236, 778, 272, 1024, HUB), lg(728, 738, 830, 806, 1024, [178, 180, 184])] },
      },
    },
    look: lookRule({ belt: 0.6 }), tris: { body: 3000, wheel: 400, far: 800 },
  });
}

// --- Yörük (pickup): gazebo "Pickup" (Nate Koenig / OSRF, CC-BY 3.0), COLLADA
if (want('yoruk') && existsSync(gz('pickup'))) {
  const parts = readDae(gz('pickup', 'meshes', 'pickup.dae'));
  await packTextured('yoruk', {
    source: 'osrf/gazebo_models pickup (CC-BY 3.0)', parts, frame: zUp(false), scale: 1,
    classify: (p) => (/Wheels/.test(p.name) ? 'wheels4' : 'body'), texKey: (p) => (/Wheels/.test(p.name) ? 'wheel' : 'body'),
    atlas: {
      ...ATL3, rects: {
        body: {
          file: gz('pickup', 'materials', 'textures', 'pickup_diffuse.jpg'), x: 0, y: 0, w: 1024, h: 1024,
          logos: [lg(256, 876, 288, 900), lg(700, 728, 778, 764)],
          paint: { lum: 0.2, sat: 0.16, drop: [px(628, 652, 832, 832), px(126, 516, 204, 660), px(56, 296, 1024, 505), px(652, 828, 1024, 1024), px(56, 424, 204, 512), px(920, 724, 1012, 832)] },
          cls: { head: [px(922, 726, 1010, 830)], tail: [px(970, 126, 1024, 200), px(106, 856, 138, 924)], trim: [px(628, 652, 832, 832), px(126, 516, 204, 660)] },
        },
        wheel: { file: gz('pickup', 'materials', 'textures', 'wheels2.jpg'), x: 1024, y: 0, w: 512, h: 512, logos: [lg(366, 116, 394, 140, 512, HUB), lg(358, 362, 412, 402, 512, [178, 180, 184])] },
      },
    },
    look: lookRule({ belt: 0.6 }), tris: { body: 3200, wheel: 400, far: 800 },
  });
}

// --- Otobüs (bus): gazebo "Bus" (Nate Koenig / OSRF, CC-BY 3.0)
if (want('otobus') && existsSync(gz('bus'))) {
  const parts = readObj(gz('bus', 'meshes', 'bus.obj'));
  await packTextured('otobus', {
    source: 'osrf/gazebo_models bus (CC-BY 3.0)', parts, frame: zUp(true), length: 12.0,
    classify: wheelCls, texKey: (p) => (/Wheel/.test(p.name) ? 'wheel' : 'body'),
    atlas: {
      ...ATL3, rects: {
        body: {
          file: gz('bus', 'materials', 'textures', 'bus.png'), x: 0, y: 0, w: 1024, h: 1024, paint: { lum: 0.2, sat: 0.14, drop: [px(740, 380, 1024, 1024)] },
          cls: { glass: [px(4, 356, 448, 474), px(452, 416, 542, 642), px(518, 322, 716, 524), px(162, 720, 724, 840), px(0, 670, 130, 815)], head: [px(548, 558, 708, 592)], tail: [px(98, 836, 134, 944)] },
        },
        wheel: { file: gz('suv', 'materials', 'textures', 'wheels_01.png'), x: 1024, y: 0, w: 512, h: 512, logos: [lg(742, 236, 778, 272, 1024, HUB), lg(728, 738, 830, 806, 1024, [178, 180, 184])] },
      },
    },
    look: lookRule({ belt: 0.45 }), tris: { body: 3000, wheel: 400, far: 800 },
  });
}

// --- Meltem (sedan, police): Webots Tesla Model 3 meshes + textures (Cyberbotics, CC-BY 4.0)
const WT = path.join(SRC, 'webots', 'tesla');
if (want('meltem') && existsSync(WT)) {
  const T = (f) => path.join(WT, 'textures', f);
  const parts = [
    ...readProto(path.join(WT, 'TeslaModel3Coachwork.proto'), 'coachwork'), ...readProto(path.join(WT, 'TeslaModel3Details.proto'), 'details'),
    ...readProto(path.join(WT, 'TeslaModel3Windows.proto'), 'windows'), ...readProto(path.join(WT, 'TeslaModel3FrontLights.proto'), 'frontlights'),
  ];
  // one wheel (modelled at the origin, axle along source z): placed at the front-left hub (source x −1.5, z +0.8)
  for (const w of readProto(path.join(WT, 'TeslaModel3Wheel.proto'), 'wheel')) {
    for (let i = 0; i < w.pos.length; i += 3) { w.pos[i] += -1.5; w.pos[i + 1] += 0.36; w.pos[i + 2] = 0.8 + w.pos[i + 2]; }
    parts.push(w);
  }
  await packTextured('meltem', {
    source: 'cyberbotics/webots Tesla Model 3 (CC-BY 4.0)', parts, frame: (p) => [p[2], p[1], -p[0]], scale: 1,
    hubs: { zf: 1.5, zr: -1.42, y: 0.36, x: 0.8, r: 0.36, w: 0.235 },
    classify: (p) => (p.name === 'wheel' ? 'wheelFL' : p.name === 'windows' ? 'glass' : 'body'),
    texKey: (p) => ({ coachwork: 'body', details: 'det', wheel: 'wheel' })[p.name] || null,
    atlas: {
      ...ATL3, rects: {
        body: { file: T('tesla_model3_bodywork_base_color.png'), ao: T('tesla_model3_bodywork_occlusion.jpg'), x: 0, y: 0, w: 1024, h: 1024, paint: { lum: 0.3, sat: 0.12 }, logos: [lg(154, 858, 189, 892), lg(738, 150, 786, 204)] },
        det: { file: T('tesla_model3_details_base_color.jpg'), ao: T('tesla_model3_details_occlusion.jpg'), x: 1024, y: 0, w: 512, h: 512, logos: [lg(506, 650, 544, 690)] },
        wheel: { file: T('tesla_model3_wheels_base_color.png'), ao: T('tesla_model3_wheels_occlusion.jpg'), x: 1024, y: 512, w: 512, h: 500 },
      },
    },
    lampPart: { frontlights: LIGHT.head }, glassTail: true, partColor: { frontlights: [0.72, 0.75, 0.78] },
    look: lookRule({ belt: 0.6 }), tris: { body: 6500, wheel: 520, glass: 500, far: 1500, farWheel: 64 },
  });
}

// --- Fırtına (super): three.js example "Ferrari 458 Italia" by vicent091036 (CC-BY 4.0) — vertex-coloured, badges dropped
const FERRARI = path.join(SRC, 'three', 'ferrari.glb');
if (want('firtina') && existsSync(FERRARI)) {
  const parts = await readGlb(FERRARI);
  const rot = (p) => [-p[0], p[1], -p[2]];                 // source front is −Z
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) p.pos.set(rot([p.pos[i], p.pos[i + 1], p.pos[i + 2]]), i);
  const bb = (re) => bbox(Float32Array.from(parts.filter((p) => re.test(p.name)).flatMap((p) => Array.from(p.pos))));
  const fl = bb(/wheel_fl\//), rl = bb(/wheel_rl\//);
  const hub = { x: fl.c[0], y: fl.c[1], zf: fl.c[2], zr: rl.c[2], r: fl.s[1] / 2, w: fl.s[0] };
  const zc = (hub.zf + hub.zr) / 2, y0 = hub.y - hub.r;
  const look = (c, metal, rough, light = 0, paint = 0) => ({ c, a: [metal, rough, light, paint] });
  const L = {
    Body_Color: look([1, 1, 1], 0.5, 0.3, 0, 1), metal_chrome: look([0.62, 0.63, 0.65], 1, 0.15), metal_gray: look([0.3, 0.3, 0.31], 0.9, 0.35),
    plastic_gray: look([0.035, 0.035, 0.037], 0.1, 0.55), Tires: look([0.022, 0.022, 0.022], 0, 0.85), Interior_dark: look([0.03, 0.03, 0.03], 0, 0.75),
    Interior_light: look([0.05, 0.048, 0.045], 0, 0.75), Leather: look([0.04, 0.04, 0.042], 0, 0.7), Leather_red: look([0.16, 0.02, 0.015], 0, 0.6),
    Carbon_Fiber: look([0.03, 0.03, 0.032], 0.3, 0.3), Carpet: look([0.03, 0.03, 0.03], 0, 0.9),
    Taillight_Glass: look([0.5, 0.012, 0.012], 0.1, 0.2, LIGHT.tail), Projector_Glass: look([0.85, 0.86, 0.88], 0.2, 0.1, LIGHT.head),
  };
  const paint = new Acc(), glass = new Acc(), det = new Acc(), wheel = new Acc(), lamp = new Acc();
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const p of parts) {
    if (/Ferrari_Yellow|DodgerBlue/.test(p.mat) || /steering_red_lights|wipers/.test(p.name)) continue;   // badges, shields
    const isWheel = /wheel_/.test(p.name);
    if (isWheel && !/wheel_fl\//.test(p.name)) continue;
    let lk = L[p.mat] || L.plastic_gray, target = det;
    if (p.mat === 'Glass_Gray') target = glass;
    else if (p.mat === 'Body_Color') target = paint;
    else if (isWheel) target = wheel;
    else if (lk.a[2]) target = lamp;
    for (let t = 0; t < p.pos.length / 9; t++) {
      a.fromArray(p.pos, t * 9); b.fromArray(p.pos, t * 9 + 3); c.fromArray(p.pos, t * 9 + 6);
      n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
      let l2 = lk;
      if (p.mat === 'Turn_Signal_LED') { const cx = (a.x + b.x + c.x) / 3, cz = (a.z + b.z + c.z) / 3; l2 = look([0.95, 0.38, 0.02], 0.1, 0.3, cz > 0 ? (cx > 0 ? LIGHT.indL : LIGHT.indR) : LIGHT.tail); }
      for (const v of [a, b, c]) {
        const q = isWheel ? [v.x - hub.x, v.y - hub.y, v.z - hub.zf] : [v.x, v.y - y0, v.z - zc];
        (p.mat === 'Turn_Signal_LED' ? lamp : target).vert(q, [n.x, n.y, n.z], [0, 0], l2.c, l2.a);
      }
      const tg = p.mat === 'Turn_Signal_LED' ? lamp : target;
      tg.I.push(tg.n - 3, tg.n - 2, tg.n - 1);
    }
  }
  const P = finish(paint, 4200, 34), G = finish(glass, 500, 50), D = finish(det, 3000, 40), W = finish(wheel, 520, 40);
  D.append(finish(lamp, 900, 40));
  const far = new Acc();
  far.append(simplify(weld(paint), 1100, 0.2)); far.append(simplify(weld(glass), 100, 0.2)); far.append(simplify(weld(det), 450, 0.2)); far.append(simplify(weld(lamp), 80, 0.1));
  const wf = simplify(weld(wheel), 90, 0.3);
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const m = new THREE.Matrix4().makeTranslation(sx * hub.x, hub.r, sz * (hub.zf - zc));
    if (sx < 0) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    far.append(wf, m);
  }
  const F = creaseNormals(weld(far), 45);
  const pb = bbox(Float32Array.from(P.P));
  const d = { length: +pb.s[2].toFixed(2), width: +pb.s[0].toFixed(2), height: +pb.max[1].toFixed(2), wheelBase: +(hub.zf - hub.zr).toFixed(3), track: +(2 * hub.x).toFixed(3), wheelRadius: +hub.r.toFixed(3), wheelWidth: +hub.w.toFixed(3), front: +pb.max[2].toFixed(3), rear: +pb.min[2].toFixed(3) };
  console.log(' dims', JSON.stringify(d));
  dims.firtina = d;
  await emit('firtina', { paint: P, glass: G, det: D, wheel: W, far: F }, { lod0Tris: P.tris + G.tris + D.tris + W.tris * 4, ...d }, { source: 'three.js ferrari.glb (CC-BY 4.0)', dims: d });
}

// --- Hamal (van, swat) / Dolmuş: Webots Mercedes-Benz Sprinter meshes (Cyberbotics, Apache-2.0) — logos dropped,
// plain colours (paint / trim / lamps) on reserved atlas texels, wheels from the gazebo bus (CC-BY 3.0, wheels_01)
const WS = path.join(SRC, 'webots', 'sprinter', 'meshes');
if (want('hamal') && existsSync(WS) && existsSync(gz('bus'))) {
  const parts = [];
  const add = (file, name) => { for (const p of readObj(path.join(WS, file + '.obj'))) parts.push({ ...p, name, uv: null }); };
  for (const f of ['coachwork', 'coachwork_front', 'roof_and_rear']) add(f, 'paint');
  for (const f of ['plastic', 'bumper', 'front_radiator', 'handles']) add(f, 'plastic');
  add('mirrors', 'mirror'); add('rear_door_joints', 'joint'); add('windows', 'glass');
  for (const f of ['seats', 'cockpit', 'steering_wheel']) add(f, 'interior');
  add('front_light', 'head'); add('tail_lights', 'tail'); add('braking_side_lights', 'tail'); add('braking_top_light', 'tail');
  add('rear_fog_lights', 'tail'); add('backwards_white_lights', 'reverse'); add('left_indicator', 'ind'); add('right_indicator', 'ind');
  // wheel: the gazebo bus front-left wheel, scaled to r 0.38 and set on the front-left hub (source frame: y up, +Z front)
  const bw = readObj(gz('bus', 'meshes', 'bus.obj')).find((p) => /Wheel_Front_Left/.test(p.name));
  const wb = bbox(bw.pos), ws = 0.38 / (wb.s[2] / 2);
  for (let i = 0; i < bw.pos.length; i += 3) {
    const x = (bw.pos[i] - wb.c[0]) * ws, y = (bw.pos[i + 1] - wb.c[1]) * ws, z = (bw.pos[i + 2] - wb.c[2]) * ws;
    bw.pos[i] = 0.86 + x; bw.pos[i + 1] = z; bw.pos[i + 2] = 4.325 - y;
  }
  parts.push({ ...bw, name: 'wheel' });
  const COL = { plastic: [0.03, 0.03, 0.032], mirror: [0.035, 0.035, 0.037], joint: [0.04, 0.04, 0.042], interior: [0.05, 0.05, 0.052], head: [0.85, 0.86, 0.88], tail: [0.45, 0.03, 0.03], reverse: [0.85, 0.85, 0.85], ind: [0.87, 0.41, 0.15] };
  await packTextured('hamal', {
    source: 'cyberbotics/webots Mercedes-Benz Sprinter (Apache-2.0)', parts, frame: (p) => p, scale: 1,
    hubs: { zf: 4.325, zr: 0, y: 0, x: 0.86, r: 0.38, w: 0.24 },
    classify: (p) => (p.name === 'wheel' ? 'wheelFL' : p.name === 'glass' ? 'glass' : p.name === 'interior' ? 'interior' : 'body'),
    texKey: (p) => (p.name === 'wheel' ? 'wheel' : p.name === 'paint' ? 'paint' : 'white'),
    atlas: {
      W: 1024, H: 512, white: [1000 / 1024, 1 - 40 / 512], dark: [960 / 1024, 1 - 40 / 512], paint: [920 / 1024, 1 - 40 / 512],
      rects: { wheel: { file: gz('suv', 'materials', 'textures', 'wheels_01.png'), x: 0, y: 0, w: 512, h: 512, logos: [lg(742, 236, 778, 272, 1024, HUB), lg(728, 738, 830, 806, 1024, [178, 180, 184])] } },
    },
    partColor: COL, lampPart: { head: LIGHT.head, tail: LIGHT.tail, reverse: LIGHT.reverse },
    lamps: (c, n) => -1,
    indPart: 'ind',
    look: (col) => ({ metal: 0.3, rough: 0.35 }), tris: { body: 6000, glass: 500, wheel: 400, far: 1100 },
  });
}

writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
writeFileSync(path.join(SRC, 'pack-cars-dims.json'), JSON.stringify(dims, null, 1));
console.log('index:', Object.keys(index).join(', '));
