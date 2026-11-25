#!/usr/bin/env node
// Packs downloaded vehicle models (CC0 / CC-BY, see assets/CREDITS.md) into small mobile-ready GLBs for
// src/entities/vehicleModelExtra.js:  node tools/pack-vehicles.mjs <download dir>
//   <download dir>/carconcept/CarConcept.glb        Khronos glTF-Sample-Assets "CarConcept" (CC-BY 4.0)
//   <download dir>/previs/{Motorcycle,Speedboat,Rowboat}.fbx   weeeha/previs-props (CC0)
// Never executes anything from the downloads: GLB is parsed by gltf-transform, FBX by three's FBXLoader (data only).
//
// Output assets/models/vehicles/<id>.glb + index.json. Every GLB holds meshes named
//   paint  (tintable body paint, white vertex colour)       glass   (windows)
//   det    (trim / chrome / interior / lamps, vertex colours) wheel (car: one rear-left wheel, hub at the origin, axis X)
//   wheelF / wheelR (bikes: front / rear wheel at the origin) far    (LOD1: everything merged, ~1.5k tris)
// with attributes POSITION, NORMAL, COLOR_0 (linear rgb) and _AUX = (metalness, roughness, light id, paint mask) — the
// layout of the procedural vehicle "detail" shader (vehicleModelMaterials.js). Lamp ids follow its LIGHT table.
// Brand logos / licence plates of the sources are dropped (plates are drawn by the game, fictional).
// The model frame is the game's: +Z forward, +X left, y = 0 the ground, origin = centre of the wheelbase.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readFileSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

globalThis.self = globalThis;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.resolve(process.argv[2] || path.join(root, 'assets', 'vehicles-src'));
const OUT = path.join(root, 'assets', 'models', 'vehicles');
mkdirSync(OUT, { recursive: true });
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const LIGHT = { none: 0, head: 1, tail: 2, brake: 3, reverse: 4, indL: 5, indR: 6, sirenR: 7, sirenB: 8, sign: 9, drl: 10 };

// ------------------------------------------------------------------------------------------------ source readers
/** part = { node, mat, color [r,g,b] linear, metal, rough, pos Float32Array (world), nrm Float32Array, idx Uint32Array } */
async function readGlb(file) {
  const doc = await io.read(file);
  const parts = [];
  const M = new THREE.Matrix4(), N = new THREE.Matrix3(), v = new THREE.Vector3();
  const walk = (node, names) => {
    const path_ = names.concat(node.getName());
    const mesh = node.getMesh();
    if (mesh) {
      M.fromArray(node.getWorldMatrix()); N.getNormalMatrix(M);
      for (const prim of mesh.listPrimitives()) {
        const P = prim.getAttribute('POSITION'), Nn = prim.getAttribute('NORMAL');
        if (!P) continue;
        const n = P.getCount(), pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), el = [0, 0, 0];
        for (let i = 0; i < n; i++) {
          P.getElement(i, el); v.set(el[0], el[1], el[2]).applyMatrix4(M); pos.set([v.x, v.y, v.z], i * 3);
          if (Nn) { Nn.getElement(i, el); v.set(el[0], el[1], el[2]).applyMatrix3(N).normalize(); nrm.set([v.x, v.y, v.z], i * 3); }
        }
        const I = prim.getIndices();
        let idx = I ? Uint32Array.from(I.getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
        if (M.determinant() < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
        const m = prim.getMaterial();
        const bc = m ? m.getBaseColorFactor() : [0.5, 0.5, 0.5, 1];
        parts.push({ node: path_.join('/'), mat: m ? m.getName() : '', color: bc.slice(0, 3), metal: m ? m.getMetallicFactor() : 0, rough: m ? m.getRoughnessFactor() : 0.8, pos, nrm: Nn ? nrm : null, idx });
      }
    }
    for (const c of node.listChildren()) walk(c, path_);
  };
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  for (const n of scene.listChildren()) walk(n, []);
  return { parts, nodes: {} };
}

function readFbx(file) {
  const buf = readFileSync(file);
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  obj.updateMatrixWorld(true);
  const parts = [], nodes = {};
  const N = new THREE.Matrix3(), v = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh) { if (o !== obj) nodes[o.name] = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).toArray(); return; }
    const g = o.geometry, P = g.attributes.position, Nn = g.attributes.normal;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    N.getNormalMatrix(o.matrixWorld);
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : P.count, materialIndex: 0 }];
    // merge the groups per material
    const byMat = new Map();
    for (const gr of groups) { const k = gr.materialIndex; (byMat.get(k) || byMat.set(k, []).get(k)).push(gr); }
    for (const [mi, grs] of byMat) {
      const m = mats[mi] || mats[0];
      const tri = [];
      for (const gr of grs) for (let i = gr.start; i < gr.start + gr.count; i++) tri.push(g.index ? g.index.getX(i) : i);
      // compact
      const remap = new Map(), pos = [], nrm = [], idx = new Uint32Array(tri.length);
      tri.forEach((vi, k) => {
        let r = remap.get(vi);
        if (r === undefined) {
          r = remap.size; remap.set(vi, r);
          v.fromBufferAttribute(P, vi).applyMatrix4(o.matrixWorld); pos.push(v.x, v.y, v.z);
          v.fromBufferAttribute(Nn, vi).applyMatrix3(N).normalize(); nrm.push(v.x, v.y, v.z);
        }
        idx[k] = r;
      });
      parts.push({ node: o.name, mat: m.name, color: [m.color.r, m.color.g, m.color.b], metal: m.metalness ?? (m.shininess > 60 ? 0.6 : 0), rough: m.roughness ?? 0.6, pos: new Float32Array(pos), nrm: new Float32Array(nrm), idx });
    }
  });
  return { parts, nodes };
}

// ------------------------------------------------------------------------------------------------ geometry helpers
/** Mesh accumulator: positions, normals, colours, aux (unindexed per part, welded later). */
class Acc {
  constructor() { this.P = []; this.N = []; this.C = []; this.A = []; this.I = []; this.n = 0; }
  add(part, look, xf) {
    const { pos, nrm, idx } = part, base = this.n, v = new THREE.Vector3(), w = new THREE.Vector3();
    const cnt = pos.length / 3;
    for (let i = 0; i < cnt; i++) {
      v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      if (nrm) w.set(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]); else w.set(0, 1, 0);
      if (xf) { v.applyMatrix4(xf); w.transformDirection(xf); }
      const lk = typeof look === 'function' ? look(v) : look;
      this.P.push(v.x, v.y, v.z); this.N.push(w.x, w.y, w.z);
      this.C.push(lk.color[0], lk.color[1], lk.color[2]);
      this.A.push(lk.metal, lk.rough, lk.light || 0, lk.paint ? 1 : 0);
    }
    for (let i = 0; i < idx.length; i++) this.I.push(idx[i] + base);
    this.n += cnt;
  }
  append(o, xf) {
    const base = this.n, v = new THREE.Vector3(), w = new THREE.Vector3();
    for (let i = 0; i < o.n; i++) {
      v.fromArray(o.P, i * 3); w.fromArray(o.N, i * 3);
      if (xf) { v.applyMatrix4(xf); w.transformDirection(xf); }
      this.P.push(v.x, v.y, v.z); this.N.push(w.x, w.y, w.z);
    }
    for (const c of o.C) this.C.push(c);
    for (const a of o.A) this.A.push(a);
    for (const i of o.I) this.I.push(i + base);
    this.n += o.n;
  }
  get tris() { return this.I.length / 3; }
}

/** Weld by position + colour + aux (normals ignored: rebuilt with a crease angle after simplification). */
function weld(acc) {
  const key = new Map(), remap = new Uint32Array(acc.n);
  const out = new Acc();
  const q = (x) => Math.round(x * 2e4);
  for (let i = 0; i < acc.n; i++) {
    const k = `${q(acc.P[i * 3])},${q(acc.P[i * 3 + 1])},${q(acc.P[i * 3 + 2])},${acc.C.slice(i * 3, i * 3 + 3).map((c) => Math.round(c * 255)).join(',')},${acc.A.slice(i * 4, i * 4 + 4).map((c) => Math.round(c * 50)).join(',')}`;
    let r = key.get(k);
    if (r === undefined) {
      r = out.n++; key.set(k, r);
      out.P.push(acc.P[i * 3], acc.P[i * 3 + 1], acc.P[i * 3 + 2]); out.N.push(acc.N[i * 3], acc.N[i * 3 + 1], acc.N[i * 3 + 2]);
      out.C.push(acc.C[i * 3], acc.C[i * 3 + 1], acc.C[i * 3 + 2]); out.A.push(acc.A[i * 4], acc.A[i * 4 + 1], acc.A[i * 4 + 2], acc.A[i * 4 + 3]);
    }
    remap[i] = r;
  }
  for (let i = 0; i < acc.I.length; i += 3) {
    const a = remap[acc.I[i]], b = remap[acc.I[i + 1]], c = remap[acc.I[i + 2]];
    if (a !== b && b !== c && a !== c) out.I.push(a, b, c);
  }
  return out;
}

function simplify(acc, targetTris, maxErr = 0.08) {
  if (acc.tris <= targetTris) return acc;
  const pos = new Float32Array(acc.P), idx = new Uint32Array(acc.I);
  const attr = new Float32Array(acc.n * 3);
  for (let i = 0; i < acc.n; i++) { attr[i * 3] = acc.C[i * 3]; attr[i * 3 + 1] = acc.C[i * 3 + 1]; attr[i * 3 + 2] = acc.C[i * 3 + 2]; }
  let res = idx, err = 0.002;
  for (let pass = 0; pass < 12 && res.length / 3 > targetTris * 1.05; pass++) {
    [res] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, 3, [0.5, 0.5, 0.5], null, targetTris * 3, err, ['Prune']);
    err *= 1.8; if (err > maxErr) err = maxErr;
  }
  const out = new Acc();
  out.P = acc.P; out.N = acc.N; out.C = acc.C; out.A = acc.A; out.n = acc.n; out.I = Array.from(res);
  return out;
}

/** Unweld into crease-angle normals (smooth below `deg` between faces, hard above). */
function creaseNormals(acc, deg = 38) {
  const cos = Math.cos(deg * Math.PI / 180);
  const nt = acc.I.length / 3, fn = new Float32Array(nt * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < nt; t++) {
    a.fromArray(acc.P, acc.I[t * 3] * 3); b.fromArray(acc.P, acc.I[t * 3 + 1] * 3); c.fromArray(acc.P, acc.I[t * 3 + 2] * 3);
    c.sub(b); a.sub(b); c.cross(a); const l = c.length() || 1; // area-weighted later via l
    fn[t * 3] = c.x / l; fn[t * 3 + 1] = c.y / l; fn[t * 3 + 2] = c.z / l;
  }
  const vf = Array.from({ length: acc.n }, () => []);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) vf[acc.I[t * 3 + k]].push(t);
  const out = new Acc();
  const cache = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const vi = acc.I[t * 3 + k];
    let nx = 0, ny = 0, nz = 0, sig = '';
    for (const f of vf[vi]) {
      const d = fn[f * 3] * fn[t * 3] + fn[f * 3 + 1] * fn[t * 3 + 1] + fn[f * 3 + 2] * fn[t * 3 + 2];
      if (d >= cos) { nx += fn[f * 3]; ny += fn[f * 3 + 1]; nz += fn[f * 3 + 2]; sig += f + ','; }
    }
    const key = vi + '|' + sig;
    let r = cache.get(key);
    if (r === undefined) {
      const l = Math.hypot(nx, ny, nz) || 1;
      r = out.n++; cache.set(key, r);
      out.P.push(acc.P[vi * 3], acc.P[vi * 3 + 1], acc.P[vi * 3 + 2]); out.N.push(nx / l, ny / l, nz / l);
      out.C.push(acc.C[vi * 3], acc.C[vi * 3 + 1], acc.C[vi * 3 + 2]); out.A.push(acc.A[vi * 4], acc.A[vi * 4 + 1], acc.A[vi * 4 + 2], acc.A[vi * 4 + 3]);
    }
    out.I.push(r);
  }
  return out;
}

const finish = (acc, tris, deg) => creaseNormals(simplify(weld(acc), tris), deg);

/** Connected components of a part (shared vertex indices). @returns [{ idx: Uint32Array, min, max }] */
function components(part) {
  const n = part.pos.length / 3, par = new Int32Array(n).map((_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  // weld identical positions first so split normals still connect
  const key = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(part.pos[i * 3] * 1e4)},${Math.round(part.pos[i * 3 + 1] * 1e4)},${Math.round(part.pos[i * 3 + 2] * 1e4)}`;
    const o = key.get(k); if (o === undefined) key.set(k, i); else par[find(i)] = find(o);
  }
  for (let i = 0; i < part.idx.length; i += 3) {
    const a = find(part.idx[i]), b = find(part.idx[i + 1]), c = find(part.idx[i + 2]);
    par[b] = a; par[find(c)] = a;
  }
  const comps = new Map();
  for (let i = 0; i < part.idx.length; i += 3) {
    const r = find(part.idx[i]);
    let c = comps.get(r);
    if (!c) { c = { tri: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; comps.set(r, c); }
    for (let k = 0; k < 3; k++) {
      const vi = part.idx[i + k]; c.tri.push(vi);
      for (let d = 0; d < 3; d++) { const x = part.pos[vi * 3 + d]; if (x < c.min[d]) c.min[d] = x; if (x > c.max[d]) c.max[d] = x; }
    }
  }
  return [...comps.values()].map((c) => ({ ...c, idx: Uint32Array.from(c.tri) }));
}
const sub = (part, idx) => ({ ...part, idx });

// ------------------------------------------------------------------------------------------------ writer
function writeGlb(id, meshes, extras) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(id);
  let tris = {};
  for (const [name, acc] of Object.entries(meshes)) {
    if (!acc || !acc.I.length) continue;
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.P)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.N)).setBuffer(buffer))
      .setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.C)).setBuffer(buffer))
      .setAttribute('_AUX', doc.createAccessor().setType('VEC4').setArray(new Float32Array(acc.A)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(acc.n > 65535 ? new Uint32Array(acc.I) : new Uint16Array(acc.I)).setBuffer(buffer));
    const mesh = doc.createMesh(name).addPrimitive(prim);
    scene.addChild(doc.createNode(name).setMesh(mesh));
    tris[name] = acc.tris;
  }
  scene.setExtras(extras);
  return { doc, tris };
}

const index = {};
async function emit(id, meshes, extras, info) {
  const { doc, tris } = writeGlb(id, meshes, extras);
  // KHR_mesh_quantization (read natively by three's GLTFLoader): 14-bit positions, 10-bit normals, 8-bit colours
  await doc.transform(quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8, quantizeGeneric: 12, pattern: /.*/ }));
  const file = path.join(OUT, `${id}.glb`);
  writeFileSync(file, await io.writeBinary(doc));
  const bytes = statSync(file).size;
  index[id] = { file: `models/vehicles/${id}.glb`, bytes, tris, ...info };
  console.log(`${id.padEnd(10)} ${(bytes / 1024).toFixed(0).padStart(5)} KB  ${JSON.stringify(tris)}`);
}

const look = (color, metal, rough, extra) => ({ color, metal, rough, ...extra });
const bbox = (acc) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < acc.n; i++) for (let d = 0; d < 3; d++) { const x = acc.P[i * 3 + d]; if (x < min[d]) min[d] = x; if (x > max[d]) max[d] = x; }
  return { min, max };
};
const r3 = (a) => a.map((x) => +x.toFixed(3));

// ------------------------------------------------------------------------------------------------ 1. Yıldırım (CarConcept)
{
  const { parts } = await readGlb(path.join(SRC, 'carconcept', 'CarConcept.glb'));
  const DROP = /Wipers|Pedal|BrakePad|HoodInterior|HoodUnder|\/Engine$|License|InteriorDoor[LR]0[2-6]|SteeringEmblem|InteriorRearHatch|InteriorFloor$|SteeringHandle|SteeringDashColumn|InteriorSeatsFrame2|InteriorSeatsColor2|BodyUnderside/;
  const dz = -0.09;                          // wheelbase centre (front axle z 1.49, rear −1.31) → origin
  const shift = new THREE.Matrix4().makeTranslation(0, 0, dz);
  const paint = new Acc(), glass = new Acc(), det = new Acc(), wheel = new Acc(), lamp = new Acc();   // lamps: kept apart (never pruned)
  const CHROME = look([0.62, 0.63, 0.65], 1, 0.16), DARK = look([0.022, 0.022, 0.024], 0.2, 0.55), TRIM = look([0.03, 0.03, 0.034], 0.55, 0.32);
  const INT = look([0.03, 0.028, 0.027], 0, 0.7), ACCENT = look([0.16, 0.012, 0.008], 0, 0.55);
  // the source has a centre steering column: move the steering wheel / dash pod to the driver (left-hand drive, +X)
  const driverShift = new THREE.Matrix4().makeTranslation(0.42, 0, dz);
  for (const p of parts) {
    const leaf = '/' + p.node.split('/').pop();
    if (DROP.test(leaf)) continue;
    const m = p.mat, n = p.node;
    if (/Wheel(Front|Rear)[LR]/.test(n)) {
      if (!/WheelRearL/.test(n)) continue;               // one wheel for all four (front wheels are steered in the source)
      const lk = /Tire/.test(m) ? look([0.022, 0.022, 0.022], 0, 0.82) : m === 'Rim2' ? look([0.7, 0.71, 0.73], 1, 0.12)
        : m === 'Disc' ? look([0.32, 0.32, 0.33], 1, 0.45) : look([0.03, 0.03, 0.03], 0.3, 0.4);
      wheel.add(p, lk, new THREE.Matrix4().makeTranslation(-0.98, -0.385, 1.31));
      continue;
    }
    const xf = /InteriorSteering/.test(leaf) ? driverShift : shift;
    if (/^Paint 1/.test(m)) paint.add(p, look([1, 1, 1], 0.5, 0.3, { paint: true }), xf);
    else if (m === 'Glass') glass.add(p, look([0.05, 0.06, 0.07], 0.5, 0.05), xf);
    else if (/^Paint 2/.test(m)) det.add(p, TRIM, xf);
    else if (m === 'Mirror' || m === 'Hardware') det.add(p, CHROME, xf);
    else if (m === 'Headlight') lamp.add(p, look([0.92, 0.93, 0.95], 0.1, 0.1, { light: LIGHT.head }), xf);
    else if (m === 'Brakelight') lamp.add(p, look([0.55, 0.01, 0.01], 0.1, 0.25, { light: LIGHT.tail }), xf);
    else if (m === 'Signallight') lamp.add(p, (v) => look([0.95, 0.38, 0.02], 0.1, 0.3, { light: v.x > 0 ? LIGHT.indL : LIGHT.indR }), xf);
    else if (m === 'Dashboard') det.add(p, look([0.05, 0.12, 0.2], 0, 0.3, { light: LIGHT.sign }), xf);
    else if (/Interior 3/.test(m)) det.add(p, ACCENT, xf);
    else if (/Interior|Floormat|Panel/.test(m)) det.add(p, INT, xf);
    else det.add(p, DARK, xf);
  }
  // front indicators + DRL strip under the headlights are part of 'Headlight' in the source; add small amber corner lamps
  const P = finish(paint, 4600, 34), G = finish(glass, 700, 50), D = finish(det, 3000, 40), W = finish(wheel, 620, 40);
  D.append(creaseNormals(weld(lamp), 40));
  // LOD1: paint + glass (dark) + det + 4 wheels, merged
  const far = new Acc();
  const pFar = simplify(weld(paint), 700, 0.2), gFar = simplify(weld(glass), 120, 0.2), dFar = simplify(weld(det), 420, 0.2), wFar = simplify(weld(wheel), 60, 0.3);
  far.append(pFar); far.append(gFar); far.append(dFar); far.append(simplify(weld(lamp), 120, 0.05));
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const m = new THREE.Matrix4().makeTranslation(sx * 0.98, 0.385, sz * 1.4);
    if (sx < 0) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    far.append(wFar, m);
  }
  const F = creaseNormals(weld(far), 45);
  const bb = bbox(P);
  console.log('yildirim paint bbox', r3(bb.min), r3(bb.max));
  await emit('yildirim', { paint: P, glass: G, det: D, wheel: W, far: F }, {
    lod0Tris: P.tris + G.tris + D.tris + W.tris * 4,
  }, { source: 'carconcept', size: r3(bb.max.map((x, i) => x - bb.min[i])) });
}

// ------------------------------------------------------------------------------------------------ 2. previs FBX vehicles
/** Previs sources: one joined mesh; orientation fixed by a front marker material. */
function orient(src, frontMat) {
  let z = 0, n = 0;
  for (const p of src.parts) if (p.mat === frontMat) for (let i = 2; i < p.pos.length; i += 3) { z += p.pos[i]; n++; }
  const flip = n && z / n < 0;
  if (flip) {
    for (const p of src.parts) for (let i = 0; i < p.pos.length; i += 3) {
      p.pos[i] = -p.pos[i]; p.pos[i + 2] = -p.pos[i + 2];
      if (p.nrm) { p.nrm[i] = -p.nrm[i]; p.nrm[i + 2] = -p.nrm[i + 2]; }
    }
    for (const k in src.nodes) { src.nodes[k][0] *= -1; src.nodes[k][2] *= -1; }
  }
  return flip;
}

// --- 2a. motorcycle → 'kartal' sport bike
{
  const src = readFbx(path.join(SRC, 'previs', 'Motorcycle.fbx'));
  orient(src, 'Lamp');
  // wheels = the two tyres (largest disc-like Black components) + every component inside their radius that is not tall
  const all = [];
  for (const p of src.parts) for (const c of components(p)) all.push({ p, c });
  const tyres = all.filter(({ p, c }) => p.mat === 'Black' && (c.max[1] - c.min[1]) > 0.45 && Math.abs((c.max[1] - c.min[1]) - (c.max[2] - c.min[2])) < 0.06 && (c.max[0] - c.min[0]) < 0.25)
    .sort((a, b) => b.c.max[2] - a.c.max[2]);
  if (tyres.length < 2) throw new Error('moto: tyres not found');
  const hubs = tyres.slice(0, 2).map(({ c }) => ({ y: (c.min[1] + c.max[1]) / 2, z: (c.min[2] + c.max[2]) / 2, r: (c.max[1] - c.min[1]) / 2 }));
  if (hubs[0].z < hubs[1].z) hubs.reverse();               // [front, rear]
  const [hf, hr] = hubs;
  const zc = (hf.z + hr.z) / 2;
  console.log('moto hubs', hubs.map((h) => r3([h.y, h.z, h.r])), 'wheelbase', (hf.z - hr.z).toFixed(3));
  const inWheel = (c, h) => {
    const cy = (c.min[1] + c.max[1]) / 2, cz = (c.min[2] + c.max[2]) / 2;
    return Math.hypot(cy - h.y, cz - h.z) < h.r * 0.35 && (c.max[1] - c.min[1]) <= h.r * 2.05 && (c.max[2] - c.min[2]) <= h.r * 2.05 && Math.abs((c.min[0] + c.max[0]) / 2) < 0.16;
  };
  const paint = new Acc(), det = new Acc(), wF = new Acc(), wR = new Acc(), glass = new Acc(), lamp = new Acc();
  const LOOK = {
    Red: look([1, 1, 1], 0.4, 0.32, { paint: true }), Black: look([0.018, 0.018, 0.02], 0.1, 0.6), Plastic: look([0.03, 0.03, 0.032], 0, 0.5),
    Metal: look([0.08, 0.08, 0.085], 0.7, 0.45), Steel: look([0.5, 0.51, 0.53], 1, 0.25), Lamp: look([0.9, 0.9, 0.85], 0.1, 0.1, { light: LIGHT.head }),
    TailLamp: look([0.5, 0.02, 0.01], 0.1, 0.3, { light: LIGHT.tail }),
  };
  for (const { p, c } of all) {
    const part = sub(p, c.idx);
    if (inWheel(c, hf)) { wF.add(part, p.mat === 'Black' ? look([0.02, 0.02, 0.02], 0, 0.85) : LOOK[p.mat] || LOOK.Steel, new THREE.Matrix4().makeTranslation(0, -hf.y, -hf.z)); continue; }
    if (inWheel(c, hr)) { wR.add(part, p.mat === 'Black' ? look([0.02, 0.02, 0.02], 0, 0.85) : LOOK[p.mat] || LOOK.Steel, new THREE.Matrix4().makeTranslation(0, -hr.y, -hr.z)); continue; }
    const xf = new THREE.Matrix4().makeTranslation(0, 0, -zc);
    if (p.mat === 'Lamp' || p.mat === 'TailLamp') lamp.add(part, LOOK[p.mat], xf);
    else if (p.mat === 'Orange') lamp.add(part, (v) => look([0.95, 0.4, 0.03], 0.1, 0.3, { light: v.x > 0 ? LIGHT.indL : LIGHT.indR }), xf);
    else if (p.mat === 'Red') paint.add(part, LOOK.Red, xf);
    else det.add(part, LOOK[p.mat] || LOOK.Plastic, xf);
  }
  const P = finish(paint, 1500, 40), D = finish(det, 3000, 40), WF = finish(wF, 700, 40), WR = finish(wR, 700, 40);
  const L = finish(lamp, 500, 40);
  D.append(L);
  const far = new Acc();
  far.append(simplify(weld(paint), 260, 0.2)); far.append(simplify(weld(det), 520, 0.2)); far.append(simplify(weld(lamp), 60, 0.1));
  far.append(simplify(weld(wF), 90, 0.3), new THREE.Matrix4().makeTranslation(0, hf.y, hf.z - zc));
  far.append(simplify(weld(wR), 90, 0.3), new THREE.Matrix4().makeTranslation(0, hr.y, hr.z - zc));
  const F = creaseNormals(weld(far), 45);
  const seat = src.nodes.Seat || [0, 0.86, -0.23];
  const bb = bbox(D);
  await emit('kartal', { paint: P, glass, det: D, wheelF: WF, wheelR: WR, far: F }, {
    wheelBase: +(hf.z - hr.z).toFixed(3), wheelRadius: +((hf.r + hr.r) / 2).toFixed(3), seat: r3([seat[0], seat[1], seat[2] - zc]),
  }, { source: 'previs/Motorcycle', size: r3(bb.max.map((x, i) => x - bb.min[i])) });
}

// --- 2b. speedboat → 'lodos23'
{
  const src = readFbx(path.join(SRC, 'previs', 'Speedboat.fbx'));
  // the outboard motor (Graphite / Black block high at one end) marks the stern: orient so the bow is +Z
  let zs = 0, n = 0;
  for (const p of src.parts) if (p.mat === 'Graphite') for (let i = 2; i < p.pos.length; i += 3) { zs += p.pos[i]; n++; }
  if (n && zs / n > 0) for (const p of src.parts) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] = -p.pos[i]; p.pos[i + 2] = -p.pos[i + 2]; p.nrm[i] = -p.nrm[i]; p.nrm[i + 2] = -p.nrm[i + 2]; }
  const paint = new Acc(), det = new Acc(), glass = new Acc();
  const LOOK = {
    PaintCream: look([0.62, 0.58, 0.48], 0.05, 0.35), PlasticGrey: look([0.05, 0.05, 0.055], 0, 0.5), BoatBlue: look([1, 1, 1], 0.2, 0.3, { paint: true }),
    Steel: look([0.55, 0.56, 0.58], 1, 0.2), Black: look([0.015, 0.015, 0.016], 0.1, 0.45), Graphite: look([0.04, 0.042, 0.046], 0.3, 0.35),
  };
  for (const p of src.parts) {
    if (p.mat === 'Glass') glass.add(p, look([0.1, 0.13, 0.14], 0.3, 0.05));
    else if (p.mat === 'BoatBlue') paint.add(p, LOOK.BoatBlue);
    else det.add(p, LOOK[p.mat] || LOOK.PaintCream);
  }
  const P = finish(paint, 600, 40), G = finish(glass, 120, 50), D = finish(det, 3600, 38);
  const far = new Acc();
  far.append(simplify(weld(paint), 120, 0.2)); far.append(simplify(weld(det), 700, 0.2)); far.append(simplify(weld(glass), 30, 0.3));
  const F = creaseNormals(weld(far), 45);
  const bb = bbox(D);
  console.log('speedboat bbox', r3(bb.min), r3(bb.max));
  await emit('lodos23', { paint: P, glass: G, det: D, far: F }, {}, { source: 'previs/Speedboat', size: r3(bb.max.map((x, i) => x - bb.min[i])), min: r3(bb.min) });
}

// --- 2c. rowboat → 'cektiri' (fishing boat; the outboard is added procedurally by the game)
{
  const src = readFbx(path.join(SRC, 'previs', 'Rowboat.fbx'));
  // bow = the narrow end: orient it to +Z
  let wf = 0, wb = 0;
  for (const p of src.parts) for (let i = 0; i < p.pos.length; i += 3) {
    if (p.pos[i + 2] > 1.4) wf = Math.max(wf, Math.abs(p.pos[i])); else if (p.pos[i + 2] < -1.4) wb = Math.max(wb, Math.abs(p.pos[i]));
  }
  if (wf > wb) {
    for (const p of src.parts) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] = -p.pos[i]; p.pos[i + 2] = -p.pos[i + 2]; p.nrm[i] = -p.nrm[i]; p.nrm[i + 2] = -p.nrm[i + 2]; }
    if (src.nodes.Seat) { src.nodes.Seat[0] *= -1; src.nodes.Seat[2] *= -1; }
  }
  console.log('rowboat ends: bow half-width', Math.min(wf, wb).toFixed(2), 'stern', Math.max(wf, wb).toFixed(2), wf > wb ? '(flipped)' : '');
  const det = new Acc(), paint = new Acc();
  const LOOK = {
    Wood: look([1, 1, 1], 0, 0.6, { paint: true }), WoodInner: look([0.2, 0.08, 0.035], 0, 0.75), WoodLight: look([0.42, 0.2, 0.08], 0, 0.7),
    WoodDark: look([0.09, 0.04, 0.018], 0, 0.75), Steel: look([0.3, 0.31, 0.32], 0.8, 0.4),
  };
  for (const p of src.parts) {
    // oars (long thin WoodLight / WoodDark components across the boat) are left out: the fishing boat runs on an outboard
    for (const c of components(p)) {
      const dx = c.max[0] - c.min[0], dz = c.max[2] - c.min[2];
      if ((p.mat === 'WoodLight' || p.mat === 'WoodDark' || p.mat === 'Steel') && (Math.max(dx, dz) > 1.6 && Math.min(dx, dz) < 0.25 && Math.abs((c.min[0] + c.max[0]) / 2) > 0.4)) continue;
      (p.mat === 'Wood' ? paint : det).add(sub(p, c.idx), LOOK[p.mat] || LOOK.WoodDark);
    }
  }
  const P = finish(paint, 1200, 40), D = finish(det, 3000, 40);
  const far = new Acc();
  far.append(simplify(weld(paint), 200, 0.2)); far.append(simplify(weld(det), 400, 0.2));
  const F = creaseNormals(weld(far), 45);
  const bb = bbox(P);
  console.log('rowboat bbox', r3(bb.min), r3(bb.max), 'seat', src.nodes.Seat);
  await emit('cektiri', { paint: P, glass: new Acc(), det: D, far: F }, { seat: src.nodes.Seat || null }, { source: 'previs/Rowboat', size: r3(bb.max.map((x, i) => x - bb.min[i])), min: r3(bb.min) });
}

writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
console.log('wrote', Object.keys(index).length, 'vehicles to', path.relative(root, OUT));
