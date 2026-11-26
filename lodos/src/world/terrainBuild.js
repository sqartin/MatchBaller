// Terrain geometry builder: collects quads / fans into spatial chunks (one merged, indexed BufferGeometry per chunk)
// in the vertex format of terrainMaterial.js, and gathers collider descriptions.
//
// API
//   M(layer, { lb?, bias?=1, paint?, tint?=[1,1,1], wet?=0 }) → material record (bias: 0 markings · 1 roads · 2 underlay · 3 ground)
//   createBuilder(chunkSize) → { quad(a, b, c, d, m, hint?, mixes?), tri(a, b, c, m, hint?, mixes?), fan(centre, pts, m, closed),
//                               box(cx, cy, cz, ux, uz, hl, hy, hw, m, faces?), group (set to route into a named big mesh),
//                               build(materialOf(key)) → [{ mesh, cx, cy, cz, radius, triangles, farCount }], triangles }
//   Each chunk's index buffer lists the painted markings (bias level 0 + paint) LAST; farCount = number of index entries
//   before them, so a far LOD is geometry.setDrawRange(0, farCount) (core/lod.js) without a second buffer.
//   createColliders() → { box(desc), seg(x0, z0, x1, z1, halfWidth, top, depth), list() → box descriptors (segments merged) }
import * as THREE from 'three';

const UP = [0, 1, 0];
export function M(layer, o = {}) {
  const t = o.tint || [1, 1, 1];
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * 63.75)));
  return {
    mat: [layer, o.lb === undefined ? layer : o.lb, (o.bias === undefined ? 1 : o.bias) + (o.paint ? 4 : 0)],
    tint: [c(t[0]), c(t[1]), c(t[2]), Math.round((o.wet || 0) * 255)],
  };
}

export function createBuilder(chunkSize) {
  const chunks = new Map();
  let triangles = 0;
  const b = { group: null };
  // per chunk: growable typed arrays in the final vertex format (perf: no JS number arrays of ~1M vertices to convert;
  // storing straight into Float32 / Int8 / Uint8 rounds exactly like the conversion at build() did)
  function chunkAt(x, z) {
    const key = b.group || (Math.floor(x / chunkSize) + ',' + Math.floor(z / chunkSize));
    let c = chunks.get(key);
    if (!c) { const cap = 256; c = { pos: new Float32Array(cap * 3), nrm: new Int8Array(cap * 4), tint: new Uint8Array(cap * 4), mat: new Uint8Array(cap * 4), idx: new Uint32Array(cap * 2), cap, n: 0, ni: 0 }; chunks.set(key, c); }
    return c;
  }
  function growV(c) {
    const cap = c.cap * 2;
    let a = new Float32Array(cap * 3); a.set(c.pos); c.pos = a;
    a = new Int8Array(cap * 4); a.set(c.nrm); c.nrm = a;
    a = new Uint8Array(cap * 4); a.set(c.tint); c.tint = a;
    a = new Uint8Array(cap * 4); a.set(c.mat); c.mat = a;
    c.cap = cap;
  }
  function pushIdx(c, a, b2, d) {
    if (c.ni + 3 > c.idx.length) { const n = new Uint32Array(c.idx.length * 2); n.set(c.idx); c.idx = n; }
    const I = c.idx; I[c.ni++] = a; I[c.ni++] = b2; I[c.ni++] = d;
  }
  function vert(c, p, nx, ny, nz, m, mix, flags) {
    if (c.n >= c.cap) growV(c);
    const n = c.n, i3 = n * 3, i4 = n * 4;
    c.pos[i3] = p[0]; c.pos[i3 + 1] = p[1]; c.pos[i3 + 2] = p[2];
    c.nrm[i4] = Math.round(nx * 127); c.nrm[i4 + 1] = Math.round(ny * 127); c.nrm[i4 + 2] = Math.round(nz * 127); c.nrm[i4 + 3] = 0;
    c.tint[i4] = m.tint[0]; c.tint[i4 + 1] = m.tint[1]; c.tint[i4 + 2] = m.tint[2]; c.tint[i4 + 3] = m.tint[3];
    c.mat[i4] = m.mat[0]; c.mat[i4 + 1] = m.mat[1]; c.mat[i4 + 2] = mix; c.mat[i4 + 3] = flags === undefined ? m.mat[2] : flags;
    return c.n++;
  }
  function normalOf(a, p, q, hint) {
    const ux = p[0] - a[0], uy = p[1] - a[1], uz = p[2] - a[2], vx = q[0] - a[0], vy = q[1] - a[1], vz = q[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return null;
    nx /= l; ny /= l; nz /= l;
    const flip = nx * hint[0] + ny * hint[1] + nz * hint[2] < 0;
    return flip ? [-nx, -ny, -nz, true] : [nx, ny, nz, false];
  }
  b.quad = (p0, p1, p2, p3, m, hint = UP, mixes = null) => {
    const n = normalOf(p0, p1, p3, hint) || normalOf(p1, p2, p3, hint);
    if (!n) return;
    const c = chunkAt((p0[0] + p2[0]) * 0.5, (p0[2] + p2[2]) * 0.5);
    const i0 = vert(c, p0, n[0], n[1], n[2], m, mixes ? mixes[0] : 0), i1 = vert(c, p1, n[0], n[1], n[2], m, mixes ? mixes[1] : 0);
    const i2 = vert(c, p2, n[0], n[1], n[2], m, mixes ? mixes[2] : 0), i3 = vert(c, p3, n[0], n[1], n[2], m, mixes ? mixes[3] : 0);
    if (n[3]) { pushIdx(c, i0, i2, i1); pushIdx(c, i0, i3, i2); } else { pushIdx(c, i0, i1, i2); pushIdx(c, i0, i2, i3); }
    triangles += 2;
  };
  b.tri = (p0, p1, p2, m, hint = UP, mixes = null, normals = null, flags = null) => {
    const n = normalOf(p0, p1, p2, hint);
    if (!n) return;
    const c = chunkAt((p0[0] + p1[0] + p2[0]) / 3, (p0[2] + p1[2] + p2[2]) / 3);
    const nn = (k) => (normals ? normals[k] : n);
    const fl = (k) => (flags ? flags[k] : undefined);
    const i0 = vert(c, p0, nn(0)[0], nn(0)[1], nn(0)[2], m, mixes ? mixes[0] : 0, fl(0)), i1 = vert(c, p1, nn(1)[0], nn(1)[1], nn(1)[2], m, mixes ? mixes[1] : 0, fl(1)), i2 = vert(c, p2, nn(2)[0], nn(2)[1], nn(2)[2], m, mixes ? mixes[2] : 0, fl(2));
    if (n[3]) pushIdx(c, i0, i2, i1); else pushIdx(c, i0, i1, i2);
    triangles++;
  };
  /** Up-facing triangle fan around `centre` over the polyline pts (closed = also last → first). */
  b.fan = (centre, pts, m, closed) => {
    const c = chunkAt(centre[0], centre[2]);
    const ic = vert(c, centre, 0, 1, 0, m, 0), first = c.n;
    for (const p of pts) vert(c, p, 0, 1, 0, m, 0);
    const n = pts.length, count = closed ? n : n - 1;
    for (let k = 0; k < count; k++) {
      const p = pts[k], q = pts[(k + 1) % n];
      const cr = (p[2] - centre[2]) * (q[0] - centre[0]) - (p[0] - centre[0]) * (q[2] - centre[2]);
      if (Math.abs(cr) < 1e-7) continue;
      if (cr > 0) pushIdx(c, ic, first + k, first + (k + 1) % n); else pushIdx(c, ic, first + (k + 1) % n, first + k);
      triangles++;
    }
  };
  /** Oriented box: centre, unit axis (ux, uz) along its length, half length / half height / half width. faces: string of 'tbsef' (top, bottom, sides, ends). */
  b.box = (cx, cy, cz, ux, uz, hl, hy, hw, m, faces = 'tse') => {
    const px = -uz, pz = ux;
    const P = (l, y, w) => [cx + ux * l * hl + px * w * hw, cy + y * hy, cz + uz * l * hl + pz * w * hw];
    if (faces.includes('t')) b.quad(P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1), m, UP);
    if (faces.includes('b')) b.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), m, [0, -1, 0]);
    if (faces.includes('s')) { b.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), m, [px, 0, pz]); b.quad(P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1), m, [-px, 0, -pz]); }
    if (faces.includes('e')) { b.quad(P(1, -1, -1), P(1, -1, 1), P(1, 1, 1), P(1, 1, -1), m, [ux, 0, uz]); b.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), m, [-ux, 0, -uz]); }
  };
  b.build = (materialOf) => {
    const out = [];
    for (const [key, c] of chunks) {
      if (!c.ni) continue;
      // markings last (flags === 4: bias 0 + paint on all three corners)
      const idx = c.idx, ni = c.ni, M = c.mat, out16 = c.n <= 65535;
      const index = out16 ? new Uint16Array(ni) : new Uint32Array(ni);
      let k = 0, nm = 0;
      for (let t = 0; t < ni; t += 3) {
        const a = idx[t], b2 = idx[t + 1], d = idx[t + 2];
        if (M[a * 4 + 3] === 4 && M[b2 * 4 + 3] === 4 && M[d * 4 + 3] === 4) nm += 3; else { index[k++] = a; index[k++] = b2; index[k++] = d; }
      }
      const farCount = k;
      if (nm) for (let t = 0; t < ni; t += 3) {
        const a = idx[t], b2 = idx[t + 1], d = idx[t + 2];
        if (M[a * 4 + 3] === 4 && M[b2 * 4 + 3] === 4 && M[d * 4 + 3] === 4) { index[k++] = a; index[k++] = b2; index[k++] = d; }
      }
      const g = new THREE.BufferGeometry(), n = c.n;
      g.setAttribute('position', new THREE.BufferAttribute(c.pos.slice(0, n * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(c.nrm.slice(0, n * 4), 4, true));
      g.setAttribute('aTint', new THREE.BufferAttribute(c.tint.slice(0, n * 4), 4, true));
      g.setAttribute('aMat', new THREE.BufferAttribute(c.mat.slice(0, n * 4), 4, false));
      g.setIndex(new THREE.BufferAttribute(index, 1));
      g.computeBoundingSphere(); g.computeBoundingBox();
      const mesh = new THREE.Mesh(g, materialOf(key));
      mesh.name = 'terrain:' + key; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      const s = g.boundingSphere;
      out.push({ mesh, cx: s.center.x, cy: s.center.y, cz: s.center.z, radius: s.radius, triangles: ni / 3, farCount });
    }
    chunks.clear();
    return out;
  };
  Object.defineProperty(b, 'triangles', { get: () => triangles });
  return b;
}

export function createColliders() {
  const boxes = [], segs = [];
  return {
    /** { x, y, z, hx, hy, hz, yaw?, quaternion? } */
    box(d) { boxes.push(d); },
    /** Mergeable flat strip between two points (kerbs, medians): top surface height `top`, thickness `depth`. */
    seg(x0, z0, x1, z1, hw, top = 0.15, depth = 0.5) {
      if (x1 < x0 - 1e-4 || (Math.abs(x1 - x0) <= 1e-4 && z1 < z0)) { let t = x0; x0 = x1; x1 = t; t = z0; z0 = z1; z1 = t; }
      if (Math.hypot(x1 - x0, z1 - z0) > 0.3) segs.push({ x0, z0, x1, z1, hw, top, depth, dead: false });
    },
    list() {
      const key = (x, z, s) => Math.round(x * 2) + ':' + Math.round(z * 2) + ':' + Math.round(s.hw * 20) + ':' + Math.round(s.top * 20);
      const byStart = new Map();
      for (const s of segs) byStart.set(key(s.x0, s.z0, s), s);
      const starts = new Set(segs);
      for (const s of segs) {
        if (s.dead) continue;
        for (let guard = 0; guard < 64; guard++) {
          const nx = byStart.get(key(s.x1, s.z1, s));
          if (!nx || nx === s || nx.dead) break;
          const l1 = Math.hypot(s.x1 - s.x0, s.z1 - s.z0), l2 = Math.hypot(nx.x1 - nx.x0, nx.z1 - nx.z0);
          const dot = ((s.x1 - s.x0) * (nx.x1 - nx.x0) + (s.z1 - s.z0) * (nx.z1 - nx.z0)) / (l1 * l2);
          if (dot < 0.9997 || l1 + l2 > 420) break;
          s.x1 = nx.x1; s.z1 = nx.z1; nx.dead = true; starts.delete(nx);
        }
      }
      const out = boxes.slice();
      for (const s of starts) {
        if (s.dead) continue;
        const l = Math.hypot(s.x1 - s.x0, s.z1 - s.z0);
        out.push({ x: (s.x0 + s.x1) * 0.5, y: s.top - s.depth * 0.5, z: (s.z0 + s.z1) * 0.5, hx: s.hw, hy: s.depth * 0.5, hz: l * 0.5, yaw: Math.atan2(s.x1 - s.x0, s.z1 - s.z0) });
      }
      return out;
    },
  };
}
