// Procedural human model: ONE SkinnedMesh (1 draw call, ~1.9k triangles, 19 bones) built from lofted limbs.
// Every character shares one shader program (MeshStandardMaterial patched with a per-vertex part id and per-character
// part colours); geometries are cached per silhouette (sex / build / hair / headwear / clothing cut) and ref-counted.
//
// API
//   BONE                              bone indices (HIPS, SPINE, CHEST, NECK, HEAD, SHL, UAL, LAL, HAL, SHR, UAR, LAR, HAR,
//                                     ULL, LLL, FTL, ULR, LLR, FTR), BONE_COUNT, THIGH / SHIN / HIP_Y / ANKLE_Y rest lengths
//   PRESETS                           preset ids
//   resolveLook(preset, seed) → look  plain data: { sex, build, scale, age, stoop, hair, hat, glasses, moustache, top,
//                                     bottom, skin, hairColor, topColor, bottomColor, shoeColor, accent, extra }
//   buildCharacterModel(look) → { group (origin at the feet, faces +Z, +X = left), mesh, bones[], rest[] (Vector3 rest
//                                     positions), rightHand, leftHand (Object3D: +Z = barrel direction, +Y = up when the
//                                     arm points forward), look, setColors(look), setTint(hex|null), dispose() }
//   modelStats()                      { geometries, triangles (last built) }
//   setCharacterLambert(bool)         potato: new bodies use a Lambert material (rendering pass; characterSkins.js sets it)
//   model.setLook(look)               swap the silhouette (shared cached geometry, same skeleton, still ONE draw call)
//                                     and the part colours in place — used for outfits
//   OUTFIT_KEYS                       look fields an outfit may override: top, bottom, hat, glasses, topColor, bottomColor,
//                                     shoeColor, accent, hatColor
//   applyOutfit(look, outfit|null) → look   a new look = the preset's base look (look.baseLook) + the outfit fields
//   setOutfit(character, outfit|null) → bool   re-dress a Character (characters.create result) in place; null restores
//                                     its preset look. character.look stays the same object (mutated), character.outfit
//                                     holds the applied outfit.
// Look extras (beyond the presets above): top 'tactical' (vest + pouches over a long-sleeve shirt), hat 'helmet',
//   mask (balaclava: dark head with an eye slit), gloves (dark hands). Preset 'swat': police special forces.
//   camo (bool): woodland camouflage pattern over the top / bottom part colours (procedural, in the shared shader; a
//   per-material uniform, no extra draw call or program). Preset 'soldier': army (camo uniform, olive plate carrier,
//   helmet, boots) — used by ai/military.js.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';

export const BONE = Object.freeze({
  HIPS: 0, SPINE: 1, CHEST: 2, NECK: 3, HEAD: 4, SHL: 5, UAL: 6, LAL: 7, HAL: 8, SHR: 9, UAR: 10, LAR: 11, HAR: 12,
  ULL: 13, LLL: 14, FTL: 15, ULR: 16, LLR: 17, FTR: 18,
});
export const BONE_COUNT = 19;
export const HIP_Y = 0.945, KNEE_Y = 0.515, ANKLE_Y = 0.085, HIP_X = 0.095;
export const THIGH = HIP_Y - KNEE_Y, SHIN = KNEE_Y - ANKLE_Y;

const B = BONE;
// [parent, x, y, z] absolute rest positions (metres, model space)
const SKELETON = [
  [-1, 0, 0.96, 0], [0, 0, 1.08, 0], [1, 0, 1.25, 0], [2, 0, 1.5, 0], [3, 0, 1.58, 0.005],
  [2, 0.06, 1.46, 0], [5, 0.185, 1.455, 0], [6, 0.208, 1.165, 0], [7, 0.228, 0.905, 0],
  [2, -0.06, 1.46, 0], [9, -0.185, 1.455, 0], [10, -0.208, 1.165, 0], [11, -0.228, 0.905, 0],
  [0, HIP_X, HIP_Y, 0], [13, HIP_X, KNEE_Y, 0], [14, HIP_X, ANKLE_Y, 0],
  [0, -HIP_X, HIP_Y, 0], [16, -HIP_X, KNEE_Y, 0], [17, -HIP_X, ANKLE_Y, 0],
];
/** Rest skeleton: [parent, x, y, z] absolute joint positions (model space, metres) per BONE index. */
export const REST_SKELETON = SKELETON;

// part ids → per-character colour slots
const P_SKIN = 0, P_HAIR = 1, P_TOP = 2, P_BOTTOM = 3, P_SHOE = 4, P_ACCENT = 5, P_EXTRA = 6, P_DARK = 7;

// ------------------------------------------------------------------------------------------------ geometry builder
class Builder {
  constructor() {
    this.pos = []; this.idx = []; this.si = []; this.sw = []; this.part = []; this.shade = []; this.hard = [];
    this.group = 0; this.sc = 1; this.px = 0; this.py = 0; this.pz = 0;
  }
  /** Uniform scale about a pivot for everything emitted afterwards (used for the head). */
  setScale(s, x = 0, y = 0, z = 0) { this.sc = s; this.px = x; this.py = y; this.pz = z; }
  vert(x, y, z, b0, b1, w1, part, shade = 1) {
    const s = this.sc;
    this.pos.push(this.px + (x - this.px) * s, this.py + (y - this.py) * s, this.pz + (z - this.pz) * s);
    this.si.push(b0, b1, 0, 0); this.sw.push(1 - w1, w1, 0, 0);
    this.part.push(part); this.shade.push(Math.round(Math.max(0, Math.min(1, shade)) * 255)); this.hard.push(this.group);
    return this.pos.length / 3 - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  /** Start a new smoothing island (normals are not welded across islands → crisp edges). */
  island() { this.group++; }

  /**
   * Lofted tube through rings. ring = { x, y, z, rx, rz, rb?, sq?, b: [bone0, bone1, weight1], sh? }.
   * axis 'y': ring lies in XZ (rz towards +Z, rb towards −Z); axis 'z': ring lies in XY (rz up, rb down).
   * o.part: id | (ringIndex, column) → id (negative = hole); o.weight(ringIndex, column, dx, dz, ring) → [b0, b1, w1].
   */
  loft(rings, o) {
    const S = o.segs, axis = o.axis || 'y', phase = o.phase || 0, n = rings.length;
    const partOf = typeof o.part === 'function' ? o.part : () => o.part;
    const cache = new Map();
    const tris = [];
    const at = (i, k, part) => {
      k %= S;
      const key = (i * 64 + k) * 16 + part;
      let v = cache.get(key);
      if (v !== undefined) return v;
      const r = rings[i], ang = (k / S) * Math.PI * 2 + phase;
      const cs = Math.cos(ang), sn = Math.sin(ang), e = 2 / (r.sq || 2);
      const dx = r.rx * Math.sign(cs) * Math.abs(cs) ** e;
      const dz = (sn >= 0 ? r.rz : (r.rb ?? r.rz)) * Math.sign(sn) * Math.abs(sn) ** e;
      const w = o.weight ? o.weight(i, k, dx, dz, r) : r.b;
      const sh = (r.sh ?? 1) * (o.shade ?? 1);
      v = axis === 'y' ? this.vert(r.x + dx, r.y, r.z + dz, w[0], w[1], w[2], part, sh)
        : this.vert(r.x + dx, r.y + dz, r.z, w[0], w[1], w[2], part, sh);
      cache.set(key, v);
      return v;
    };
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < S; k++) {
        const p = partOf(i, k);
        if (p < 0) continue;
        const a = at(i, k, p), b = at(i, k + 1, p), c = at(i + 1, k + 1, p), d = at(i + 1, k, p);
        tris.push(a, b, c, a, c, d);
      }
    }
    const cap = (i, part) => {
      const r = rings[i];
      const c = this.vert(r.x, r.y, r.z, r.b[0], r.b[1], r.b[2], part, (r.sh ?? 1) * (o.shade ?? 1));
      for (let k = 0; k < S; k++) { if (i === 0) tris.push(c, at(i, k + 1, part), at(i, k, part)); else tris.push(c, at(i, k, part), at(i, k + 1, part)); }
    };
    if (o.capStart) cap(0, partOf(0, 0) < 0 ? o.capPart : partOf(0, 0));
    if (o.capEnd) cap(n - 1, partOf(n - 2, 0) < 0 ? o.capPart : partOf(n - 2, 0));
    if (!tris.length) return;
    // orient outwards: compare the first face normal with the direction away from its ring centre
    // o.refLast: judge the orientation on the last triangle (the end cap) — flat flared shapes such as a hat brim
    // would otherwise be judged on a face whose normal points away from the loft centre's direction
    const f0 = o.refLast ? tris.length - 3 : 0;
    const P = this.pos, a = tris[f0] * 3, b = tris[f0 + 1] * 3, c = tris[f0 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    let cx = 0, cy = 0, cz = 0;
    for (const r of rings) { cx += r.x; cy += r.y; cz += r.z; }
    cx /= n; cy /= n; cz /= n;
    const s = this.sc;
    cx = this.px + (cx - this.px) * s; cy = this.py + (cy - this.py) * s; cz = this.pz + (cz - this.pz) * s;
    const mx = (P[a] + P[b] + P[c]) / 3 - cx, my = (P[a + 1] + P[b + 1] + P[c + 1]) / 3 - cy, mz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3 - cz;
    const flip = (nx * mx + ny * my + nz * mz < 0) !== !!o.inside;
    for (let i = 0; i < tris.length; i += 3) { if (flip) this.idx.push(tris[i], tris[i + 2], tris[i + 1]); else this.idx.push(tris[i], tris[i + 1], tris[i + 2]); }
  }

  /** Axis-aligned box (optionally yawed), its own smoothing island with soft-bevelled normals. */
  box(cx, cy, cz, sx, sy, sz, bone, part, shade = 1, yaw = 0, taper = 1) {
    this.island();
    const c = Math.cos(yaw), s = Math.sin(yaw), v = [];
    for (let i = 0; i < 8; i++) {
      const t = i & 2 ? taper : 1;
      const lx = (i & 1 ? 0.5 : -0.5) * sx * t, ly = (i & 2 ? 0.5 : -0.5) * sy, lz = (i & 4 ? 0.5 : -0.5) * sz * t;
      v.push(this.vert(cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c, bone, bone, 0, part, shade));
    }
    const q = (a, b, c2, d) => { this.idx.push(v[a], v[b], v[c2], v[a], v[c2], v[d]); };
    q(0, 2, 3, 1); q(4, 5, 7, 6); q(0, 4, 6, 2); q(1, 3, 7, 5); q(2, 6, 7, 3); q(0, 1, 5, 4);
    this.island();
  }

  finish() {
    const n = this.pos.length / 3, P = this.pos, I = this.idx;
    // smooth normals welded by position inside each smoothing island
    const acc = new Map(), keys = new Array(n), nrm = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) keys[i] = `${Math.round(P[i * 3] * 2000)},${Math.round(P[i * 3 + 1] * 2000)},${Math.round(P[i * 3 + 2] * 2000)},${this.hard[i]}`;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (let j = 0; j < 3; j++) {
        const k = keys[I[t + j]];
        let e = acc.get(k);
        if (!e) { e = [0, 0, 0]; acc.set(k, e); }
        e[0] += nx; e[1] += ny; e[2] += nz;
      }
    }
    for (let i = 0; i < n; i++) {
      const e = acc.get(keys[i]) || [0, 1, 0];
      const l = Math.hypot(e[0], e[1], e[2]) || 1;
      nrm[i * 3] = e[0] / l; nrm[i * 3 + 1] = e[1] / l; nrm[i * 3 + 2] = e[2] / l;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(this.si), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(this.sw), 4));
    g.setAttribute('partId', new THREE.BufferAttribute(new Uint8Array(this.part), 1));
    g.setAttribute('shade', new THREE.BufferAttribute(new Uint8Array(this.shade), 1, true));
    g.setIndex(n > 65535 ? new THREE.BufferAttribute(new Uint32Array(I), 1) : new THREE.BufferAttribute(new Uint16Array(I), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.35);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.9, -0.2, -0.9), new THREE.Vector3(0.9, 2.0, 0.9));
    return g;
  }
}

// ------------------------------------------------------------------------------------------------ body shapes
const BUILD = {
  slim: { w: 0.92, d: 0.9, limb: 0.9, belly: 0 },
  average: { w: 1, d: 1, limb: 1, belly: 0 },
  heavy: { w: 1.1, d: 1.22, limb: 1.14, belly: 1 },
};
const LONG_SLEEVE = { long: 1, jacket: 1, trench: 1, suit: 1, uniform: 1, track: 1, bomber: 1, tactical: 1 };
const OPEN_FRONT = { jacket: 1, trench: 1, suit: 1, bomber: 1 };
const COAT_BULK = { jacket: 0.012, trench: 0.016, suit: 0.01, bomber: 0.02, vest: 0.012, uniform: 0.006, track: 0.01, overalls: 0.008, tactical: 0.024 };

function buildGeometry(look) {
  const g = new Builder();
  const f = look.sex === 'f';
  const bd = BUILD[look.build] || BUILD.average;
  const top = look.top, bottom = look.bottom;
  const bulk = COAT_BULK[top] || 0.004;
  const W = bd.w, D = bd.d, L = bd.limb * (f ? 0.92 : 1.06);
  const shoulder = (f ? 0.168 : 0.19) * (0.5 + W * 0.5), hipW = (f ? 0.183 : 0.17) * W, waistW = (f ? 0.136 : 0.15) * W;
  const belly = bd.belly * 0.045, bust = f ? 0.022 : 0;
  const openFront = !!OPEN_FRONT[top];
  const longTorso = top === 'jacket' || top === 'trench' || top === 'suit' || top === 'vest' || top === 'bomber' || top === 'track';

  // ---- torso: 16 columns, column k spans angles [k, k+1]·22.5°, 90° = front (+Z)
  const TS = 16;
  const tb = bulk;
  const torso = [
    { y: 0.885, rx: 0.045 * W, rz: 0.05 * D, x: 0, z: 0, b: [B.HIPS, B.HIPS, 0], sh: 0.8 },
    { y: 0.918, rx: hipW * 0.9 + tb, rz: 0.098 * D + tb, rb: 0.112 * D + tb, x: 0, z: 0, b: [B.HIPS, B.HIPS, 0], sq: 2.4 },
    { y: 0.975, rx: hipW + tb, rz: 0.104 * D + belly * 0.7 + tb, rb: 0.116 * D + tb, x: 0, z: 0, b: [B.HIPS, B.SPINE, 0.15], sq: 2.4 },
    { y: 1.04, rx: (hipW * 0.55 + waistW * 0.45) + tb, rz: 0.1 * D + belly * 1.1 + tb, rb: 0.103 * D + tb, x: 0, z: 0, b: [B.HIPS, B.SPINE, 0.55], sq: 2.3 },
    { y: 1.11, rx: waistW + tb, rz: 0.096 * D + belly + tb, rb: 0.094 * D + tb, x: 0, z: 0, b: [B.SPINE, B.CHEST, 0.1], sq: 2.3 },
    { y: 1.2, rx: waistW * 0.45 + shoulder * 0.5 + tb, rz: 0.104 * D + belly * 0.6 + bust * 0.5 + tb, rb: 0.1 * D + tb, x: 0, z: 0, b: [B.SPINE, B.CHEST, 0.6], sq: 2.4 },
    { y: 1.3, rx: shoulder * 0.94 + tb, rz: 0.114 * D + bust + tb, rb: 0.106 * D + tb, x: 0, z: 0.004, b: [B.CHEST, B.CHEST, 0], sq: 2.5 },
    { y: 1.39, rx: shoulder + tb, rz: 0.108 * D + bust * 0.5 + tb, rb: 0.104 * D + tb, x: 0, z: 0, b: [B.CHEST, B.CHEST, 0], sq: 2.5 },
    { y: 1.455, rx: shoulder * 0.86 + tb, rz: 0.088 * D + tb, rb: 0.09 * D + tb, x: 0, z: -0.004, b: [B.CHEST, B.CHEST, 0], sq: 2.3 },
    { y: 1.492, rx: 0.075 + tb * 0.6, rz: 0.066, rb: 0.068, x: 0, z: -0.004, b: [B.CHEST, B.NECK, 0.3] },
  ];
  const hemRing = longTorso ? 1 : 3;          // torso rings below this index belong to the trousers
  const torsoPart = (i, k) => {
    const front = k === 3 || k === 4, bibF = k >= 2 && k <= 5, bibB = k >= 10 && k <= 13;
    if (top === 'dress') return P_TOP;
    if (i < hemRing) return P_BOTTOM;
    if (top === 'overalls') {
      if (i < 4) return P_BOTTOM;
      if (i < 6) return bibF || bibB ? P_BOTTOM : P_TOP;
      if (i < 9) return (k === 2 || k === 5 || k === 10 || k === 13) ? P_BOTTOM : P_TOP;
      return P_TOP;
    }
    if (top === 'vest') {
      if (i === 8) return front ? P_TOP : P_ACCENT;
      if (i === 3 || i === 6) return P_EXTRA;
      return front && i >= 6 ? P_TOP : P_ACCENT;
    }
    if (top === 'uniform') { if (i === 3) return P_EXTRA; return P_TOP; }
    if (top === 'tactical') { if (i === 3) return P_DARK; return i >= 4 && i <= 8 ? P_ACCENT : P_TOP; }
    if (top === 'tank') { if (i === 8 && (k <= 1 || k >= 14 || (k >= 6 && k <= 9))) return P_SKIN; return P_TOP; }
    if (openFront) {
      if (top === 'suit') { if (i === 8 && k >= 2 && k <= 5) return P_ACCENT; return front && i >= 5 && i < 9 ? P_ACCENT : P_TOP; }
      if (front && i < 9) return P_ACCENT;
      return P_TOP;
    }
    if (top === 'track' && front && i >= 7) return P_ACCENT;
    return P_TOP;
  };
  g.loft(torso, { segs: TS, part: torsoPart, capStart: true });

  // ---- neck
  const neckPart = top === 'trench' || top === 'bomber' || top === 'uniform' || top === 'suit' ? null : P_SKIN;
  g.loft([
    { x: 0, y: 1.47, z: -0.002, rx: 0.056, rz: 0.054, b: [B.CHEST, B.NECK, 0.4] },
    { x: 0, y: 1.52, z: 0.002, rx: 0.05 * (f ? 0.9 : 1), rz: 0.052 * (f ? 0.9 : 1), b: [B.NECK, B.NECK, 0] },
    { x: 0, y: 1.6, z: 0.006, rx: 0.048 * (f ? 0.9 : 1), rz: 0.05 * (f ? 0.9 : 1), b: [B.NECK, B.HEAD, 0.6] },
  ], { segs: 8, part: look.mask ? P_DARK : P_SKIN, shade: 0.9 });
  if (neckPart === null) {
    // stand-up collar
    g.loft([
      { x: 0, y: 1.475, z: -0.004, rx: 0.074, rz: 0.07, b: [B.CHEST, B.NECK, 0.3] },
      { x: 0, y: 1.535, z: -0.006, rx: 0.07, rz: 0.066, rb: 0.074, b: [B.CHEST, B.NECK, 0.5] },
    ], { segs: 12, part: (i, k) => ((k === 2 || k === 3) ? -1 : (top === 'suit' ? P_ACCENT : P_TOP)) });
  }

  // ---- arms (8 columns, phase so that one column faces straight outwards → track stripes)
  const sleeve = top === 'tank' || top === 'dress' ? 0 : LONG_SLEEVE[top] ? 2 : 1;
  const sb = sleeve ? bulk + 0.004 : 0;
  for (const s of [1, -1]) {
    const SH = s > 0 ? B.SHL : B.SHR, UA = s > 0 ? B.UAL : B.UAR, LA = s > 0 ? B.LAL : B.LAR, HA = s > 0 ? B.HAL : B.HAR;
    const ax = (y) => s * (y > 1.165 ? 0.185 + (1.455 - y) / 0.29 * 0.023 : 0.208 + (1.165 - y) / 0.26 * 0.02);
    const r = (y, rad, b, clothed) => ({ x: ax(y), y, z: 0, rx: rad * L + (clothed ? sb : 0), rz: rad * L * 1.05 + (clothed ? sb : 0), b });
    const upper = sleeve >= 1, lower = sleeve >= 2;
    const rings = [
      { x: s * 0.166, y: 1.478, z: 0, rx: 0.02, rz: 0.03, b: [B.CHEST, UA, 0.35] },
      { x: s * 0.181, y: 1.466, z: 0, rx: 0.04 * L + sb, rz: 0.05 * L + sb, b: [SH, UA, 0.5] },
      r(1.425, 0.056, [SH, UA, 0.8], upper),
      r(1.34, 0.053, [UA, UA, 0], upper),
    ];
    if (sleeve === 1) { rings.push(r(1.3, 0.05, [UA, UA, 0], true)); rings.push({ ...r(1.3, 0.044, [UA, UA, 0], false), cut: 1 }); }
    rings.push(r(1.22, 0.043, [UA, LA, 0.12], lower), r(1.165, 0.041, [UA, LA, 0.5], lower), r(1.115, 0.041, [UA, LA, 0.88], lower), r(1.03, 0.038, [LA, LA, 0], lower));
    if (lower) { rings.push(r(0.935, 0.031, [LA, HA, 0.25], true)); rings.push({ ...r(0.935, 0.027, [LA, HA, 0.25], false), cut: 1 }); }
    rings.push({ x: ax(0.905), y: 0.905, z: 0, rx: 0.022 * L, rz: 0.028 * L, b: [LA, HA, 0.6] });
    rings.push({ x: ax(0.905) + s * 0.004, y: 0.86, z: 0.006, rx: 0.02, rz: 0.045, b: [HA, HA, 0] });
    rings.push({ x: ax(0.905) + s * 0.004, y: 0.8, z: 0.01, rx: 0.02, rz: 0.043, b: [HA, HA, 0] });
    rings.push({ x: ax(0.905) + s * 0.002, y: 0.748, z: 0.014, rx: 0.013, rz: 0.028, b: [HA, HA, 0] });
    let cutsSeen = 0;
    const cutAt = rings.map((q) => (q.cut ? ++cutsSeen : cutsSeen));
    const out = s > 0 ? 0 : 4;
    g.loft(rings, {
      segs: 8, phase: -Math.PI / 8, capStart: true, capEnd: true,
      part: (i, k) => {
        if (sleeve === 0 || cutAt[i + 1] > 0) return look.gloves && cutAt[i + 1] > 0 ? P_DARK : P_SKIN;
        return top === 'track' && k === out ? P_ACCENT : P_TOP;
      },
    });
    // thumb
    g.box(ax(0.905) + s * 0.004, 0.845, 0.05, 0.02, 0.05, 0.022, HA, look.gloves ? P_DARK : P_SKIN, 0.95);
  }

  // ---- legs
  const shorts = bottom === 'shorts', skirt = bottom === 'skirt' || top === 'dress';
  const lb = skirt ? 0 : 0.01;
  for (const s of [1, -1]) {
    const UL = s > 0 ? B.ULL : B.ULR, LL = s > 0 ? B.LLL : B.LLR, FT = s > 0 ? B.FTL : B.FTR;
    const x = s * HIP_X;
    const r = (y, rad, b, clothed, back = 1) => ({ x, y, z: 0, rx: rad * L + (clothed ? lb : 0), rz: rad * L + (clothed ? lb : 0), rb: rad * L * back + (clothed ? lb : 0), b });
    const lowerCloth = !shorts && !skirt;
    const rings = [
      { x: x * 0.9, y: 0.985, z: 0, rx: 0.075 * L, rz: 0.085 * L, b: [B.HIPS, UL, 0.3] },
      r(0.925, 0.094, [B.HIPS, UL, 0.6], !skirt),
      r(0.84, 0.087, [UL, UL, 0], !skirt),
      r(0.7, 0.072, [UL, UL, 0], !skirt),
    ];
    if (shorts) { rings.push(r(0.6, 0.066, [UL, UL, 0], true), { ...r(0.6, 0.06, [UL, UL, 0], false), cut: 1 }); }
    rings.push(r(0.57, 0.059, [UL, LL, 0.12], lowerCloth), r(KNEE_Y, 0.056, [UL, LL, 0.5], lowerCloth), r(0.46, 0.054, [UL, LL, 0.88], lowerCloth),
      r(0.37, 0.055, [LL, LL, 0], lowerCloth, 1.14), r(0.22, 0.043, [LL, LL, 0], lowerCloth), r(0.13, 0.038, [LL, FT, 0.2], lowerCloth));
    if (lowerCloth) rings.push({ ...r(0.13, 0.034, [LL, FT, 0.2], false), cut: 1 });
    rings.push({ x, y: 0.1, z: 0, rx: 0.036, rz: 0.04, b: [LL, FT, 0.6] });
    let seen = 0;
    const cutAt = rings.map((q) => (q.cut ? ++seen : seen));
    const out = s > 0 ? 0 : 4;
    g.loft(rings, {
      segs: 8, phase: -Math.PI / 8, capStart: true,
      part: (i, k) => {
        if (i >= rings.length - 2 && lowerCloth) return P_SHOE;
        if (skirt) return P_SKIN;
        if (cutAt[i + 1] > 0) return shorts ? P_SKIN : P_SHOE;
        if ((top === 'track' || bottom === 'track') && k === out) return P_ACCENT;
        return P_BOTTOM;
      },
    });
    // shoe: lofted along Z, sole slightly darker
    g.loft([
      { x, y: 0.05, z: -0.075, rx: 0.03, rz: 0.04, rb: 0.045, b: [FT, FT, 0], sh: 0.85 },
      { x, y: 0.052, z: -0.05, rx: 0.04, rz: 0.058, rb: 0.05, b: [FT, FT, 0] },
      { x, y: 0.05, z: 0.02, rx: 0.043, rz: 0.062, rb: 0.049, b: [FT, FT, 0] },
      { x: x + s * 0.004, y: 0.042, z: 0.1, rx: 0.047, rz: 0.04, rb: 0.041, b: [FT, FT, 0] },
      { x: x + s * 0.006, y: 0.036, z: 0.165, rx: 0.044, rz: 0.03, rb: 0.035, b: [FT, FT, 0] },
      { x: x + s * 0.006, y: 0.03, z: 0.2, rx: 0.028, rz: 0.018, rb: 0.028, b: [FT, FT, 0], sh: 0.9 },
    ], { segs: 8, axis: 'z', part: P_SHOE, capStart: true, capEnd: true, sq: 2.4 });
  }

  // ---- coat tails / skirt (weighted between the hips and the thighs so it follows the stride)
  const tail = top === 'trench' ? 0.52 : top === 'dress' ? 0.56 : bottom === 'skirt' ? 0.6 : top === 'suit' ? 0.84 : top === 'jacket' ? 0.86 : 0;
  if (tail) {
    const y0 = 0.99, flare = top === 'trench' ? 0.05 : skirt ? 0.07 : 0.012;
    const rings = [];
    const steps = tail < 0.8 ? 4 : 2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, y = y0 + (tail - y0) * t;
      rings.push({ x: 0, y, z: 0, rx: hipW + tb + 0.006 + flare * t, rz: 0.108 * D + belly * 0.5 + tb + 0.006 + flare * t * 0.8, rb: 0.12 * D + tb + 0.006 + flare * t, sq: 2.3, t, b: [B.HIPS, B.HIPS, 0], sh: 1 - 0.12 * t });
    }
    const tailPart = top === 'dress' ? P_TOP : bottom === 'skirt' && !OPEN_FRONT[top] ? P_BOTTOM : P_TOP;
    g.loft(rings, {
      segs: TS,
      part: (i, k) => (openFront && (k === 3 || k === 4) ? -1 : tailPart),
      weight: (i, k, dx, dz, r) => {
        const side = Math.min(1, Math.abs(dx) / (hipW * 0.6));
        return [B.HIPS, dx >= 0 ? B.ULL : B.ULR, 0.75 * r.t * (0.35 + 0.65 * side)];
      },
    });
  }

  // ---- head (scaled a touch larger than life: reads better at phone size)
  g.setScale(f ? 1.1 : 1.12, 0, 1.555, 0);
  const hs = f ? 0.95 : 1, jaw = f ? 0.86 : look.build === 'heavy' ? 1.1 : 1;
  const head = [
    { x: 0, y: 1.552, z: 0.03, rx: 0.036 * jaw, rz: 0.05, rb: 0.03, b: [B.HEAD, B.HEAD, 0], sh: 0.85 },
    { x: 0, y: 1.575, z: 0.018, rx: 0.058 * jaw * hs, rz: 0.08, rb: 0.05, b: [B.HEAD, B.HEAD, 0], sh: 0.95 },
    { x: 0, y: 1.612, z: 0.01, rx: 0.07 * hs * (0.5 + jaw * 0.5), rz: 0.091, rb: 0.07, b: [B.HEAD, B.HEAD, 0], sq: 2.2 },
    { x: 0, y: 1.65, z: 0.006, rx: 0.076 * hs, rz: 0.096, rb: 0.086, b: [B.HEAD, B.HEAD, 0], sq: 2.2 },
    { x: 0, y: 1.69, z: 0.004, rx: 0.079 * hs, rz: 0.097, rb: 0.094, b: [B.HEAD, B.HEAD, 0], sq: 2.2 },
    { x: 0, y: 1.728, z: 0.002, rx: 0.077 * hs, rz: 0.092, rb: 0.095, b: [B.HEAD, B.HEAD, 0] },
    { x: 0, y: 1.76, z: 0, rx: 0.066 * hs, rz: 0.076, rb: 0.084, b: [B.HEAD, B.HEAD, 0] },
    { x: 0, y: 1.782, z: -0.004, rx: 0.044 * hs, rz: 0.05, rb: 0.058, b: [B.HEAD, B.HEAD, 0] },
    { x: 0, y: 1.792, z: -0.006, rx: 0.012, rz: 0.014, b: [B.HEAD, B.HEAD, 0] },
  ];
  const SK = look.mask ? P_DARK : P_SKIN;      // balaclava: everything but the eye slit is dark knit
  g.loft(head, { segs: 12, part: look.mask ? (i, k) => (i === 3 && (k === 2 || k === 3) ? P_SKIN : P_DARK) : P_SKIN, capStart: true, capEnd: true });
  const HB = B.HEAD;
  const fz = (y) => { // front surface z of the head at height y
    for (let i = 0; i < head.length - 1; i++) if (y <= head[i + 1].y) { const t = (y - head[i].y) / (head[i + 1].y - head[i].y); return head[i].z + head[i].rz + (head[i + 1].z + head[i + 1].rz - head[i].z - head[i].rz) * t; }
    return 0.09;
  };
  // face planes: nose wedge, brow, eyes, mouth, ears
  g.island();
  {
    const zt = fz(1.655), zb = fz(1.632);
    const a = g.vert(0, 1.672, zt - 0.004, HB, HB, 0, SK), b = g.vert(-0.013, 1.634, zb - 0.002, HB, HB, 0, SK, 0.92), c = g.vert(0.013, 1.634, zb - 0.002, HB, HB, 0, SK, 0.92), d = g.vert(0, 1.638, zb + 0.021, HB, HB, 0, SK);
    g.tri(a, d, b); g.tri(a, c, d); g.tri(b, d, c);
  }
  for (const s of [1, -1]) {
    g.box(s * 0.031, 1.674, fz(1.674) - 0.012, 0.024, 0.014, 0.012, HB, P_DARK, 1);
    g.box(s * 0.032, 1.692, fz(1.692) - 0.013, 0.034, 0.008, 0.014, HB, (look.hair === 'bald' && look.age === 'old') || look.mask ? P_DARK : P_HAIR, 0.8, s * 0.12);
    g.box(s * 0.078 * hs, 1.66, -0.004, 0.014, 0.036, 0.022, HB, SK, 0.92);
  }
  g.box(0, 1.607, fz(1.607) - 0.008, f ? 0.03 : 0.036, 0.006, 0.012, HB, SK, f ? 0.62 : 0.55);
  if (look.moustache && !look.mask) g.box(0, 1.621, fz(1.621) - 0.004, 0.05, 0.013, 0.016, HB, P_HAIR, 1, 0, 0.8);
  if (look.glasses) {
    for (const s of [1, -1]) g.box(s * 0.032, 1.674, fz(1.674) - 0.002, 0.04, 0.024, 0.012, HB, P_DARK, 0.7);
    g.box(0, 1.678, fz(1.678) - 0.002, 0.03, 0.006, 0.008, HB, P_DARK, 0.7);
    for (const s of [1, -1]) g.box(s * 0.073, 1.678, 0.045, 0.006, 0.006, 0.09, HB, P_DARK, 0.7);
  }

  // ---- hair: a shell over the skull; column 3 = front. Quads with part < 0 are holes (face / forehead)
  const hair = look.hat === 'hardhat' || look.hat === 'beanie' || look.hat === 'helmet' ? (look.hair === 'long' || look.hair === 'ponytail' ? look.hair : 'none') : look.hair;
  const shell = (grow, fromRing, faceFrom, part, opts = {}) => {
    const rings = [];
    for (let i = fromRing; i < head.length - 1; i++) {
      const h = head[i];
      rings.push({ x: 0, y: h.y + (i === head.length - 2 ? grow * 0.6 : 0), z: h.z - grow * 0.2, rx: h.rx + grow, rz: h.rz + grow * 0.7, rb: h.rb + grow * 1.25, sq: h.sq, b: h.b });
    }
    rings.push({ x: 0, y: head[head.length - 1].y + grow * 0.9, z: -0.006, rx: 0.012, rz: 0.014, b: [HB, HB, 0] });
    g.loft(rings, {
      segs: 12, capEnd: !opts.maxRing, capPart: part,
      part: (i, k) => {
        const ring = i + fromRing;
        const frontal = k >= 1 && k <= 4, temple = k === 0 || k === 5;
        if (frontal && ring < faceFrom) return -1;
        if (temple && ring < faceFrom - 1) return -1;
        if (opts.maxRing && ring >= opts.maxRing) return -1;
        return part;
      },
    });
  };
  if (hair === 'short' || hair === 'slick') shell(hair === 'slick' ? 0.007 : 0.011, 2, 5, P_HAIR);
  else if (hair === 'balding') shell(0.008, 2, 9, P_HAIR, { maxRing: 5 });
  else if (hair === 'long' || hair === 'ponytail' || hair === 'bun') {
    shell(0.014, 2, 5, P_HAIR);
    if (hair === 'long') {
      g.loft([
        { x: 0, y: 1.63, z: -0.03, rx: 0.088, rz: 0.03, rb: 0.085, b: [HB, HB, 0] },
        { x: 0, y: 1.55, z: -0.04, rx: 0.092, rz: 0.02, rb: 0.075, b: [HB, B.NECK, 0.5] },
        { x: 0, y: 1.46, z: -0.055, rx: 0.085, rz: 0.012, rb: 0.062, b: [B.NECK, B.CHEST, 0.7] },
        { x: 0, y: 1.39, z: -0.07, rx: 0.06, rz: 0.008, rb: 0.045, b: [B.CHEST, B.CHEST, 0], sh: 0.9 },
      ], { segs: 12, part: (i, k) => (k >= 6 || k === 0 || k === 5 ? P_HAIR : -1), capEnd: true, capPart: P_HAIR });
    } else if (hair === 'ponytail') {
      g.box(0, 1.722, -0.108, 0.034, 0.03, 0.03, HB, P_ACCENT, 1);
      g.loft([
        { x: 0, y: 1.725, z: -0.118, rx: 0.02, rz: 0.02, b: [HB, HB, 0] },
        { x: 0, y: 1.69, z: -0.15, rx: 0.03, rz: 0.03, b: [HB, HB, 0] },
        { x: 0, y: 1.6, z: -0.162, rx: 0.028, rz: 0.026, b: [HB, B.NECK, 0.4] },
        { x: 0, y: 1.5, z: -0.15, rx: 0.012, rz: 0.012, b: [HB, B.NECK, 0.6], sh: 0.9 },
      ], { segs: 6, part: P_HAIR, capStart: true, capEnd: true });
    } else {
      g.loft([
        { x: 0, y: 1.71, z: -0.1, rx: 0.02, rz: 0.02, b: [HB, HB, 0] },
        { x: 0, y: 1.735, z: -0.118, rx: 0.04, rz: 0.036, b: [HB, HB, 0] },
        { x: 0, y: 1.77, z: -0.118, rx: 0.036, rz: 0.034, b: [HB, HB, 0] },
        { x: 0, y: 1.79, z: -0.11, rx: 0.014, rz: 0.014, b: [HB, HB, 0] },
      ], { segs: 6, part: P_HAIR, capStart: true, capEnd: true });
    }
  }

  // ---- headwear
  if (look.hat === 'flatcap') {
    g.island();
    g.loft([
      { x: 0, y: 1.742, z: 0.004, rx: 0.086, rz: 0.1, rb: 0.1, b: [HB, HB, 0] },
      { x: 0, y: 1.772, z: 0.012, rx: 0.094, rz: 0.118, rb: 0.1, b: [HB, HB, 0] },
      { x: 0, y: 1.797, z: 0, rx: 0.074, rz: 0.088, rb: 0.086, b: [HB, HB, 0] },
      { x: 0, y: 1.806, z: -0.01, rx: 0.02, rz: 0.03, b: [HB, HB, 0] },
    ], { segs: 12, part: P_EXTRA, capEnd: true, capStart: true });
    g.box(0, 1.748, 0.118, 0.11, 0.008, 0.06, HB, P_EXTRA, 0.8, 0, 0.8);
  } else if (look.hat === 'policecap') {
    g.island();
    g.loft([
      { x: 0, y: 1.742, z: 0, rx: 0.085, rz: 0.1, rb: 0.1, b: [HB, HB, 0], sh: 0.6 },
      { x: 0, y: 1.772, z: 0, rx: 0.087, rz: 0.102, rb: 0.102, b: [HB, HB, 0], sh: 0.6 },
      { x: 0, y: 1.774, z: 0, rx: 0.089, rz: 0.104, rb: 0.103, b: [HB, HB, 0] },
      { x: 0, y: 1.815, z: 0.006, rx: 0.108, rz: 0.125, rb: 0.112, b: [HB, HB, 0] },
      { x: 0, y: 1.828, z: 0.004, rx: 0.09, rz: 0.1, rb: 0.096, b: [HB, HB, 0] },
      { x: 0, y: 1.83, z: 0, rx: 0.02, rz: 0.02, b: [HB, HB, 0] },
    ], { segs: 12, part: P_EXTRA, capEnd: true, capStart: true });
    g.box(0, 1.746, 0.118, 0.12, 0.007, 0.06, HB, P_DARK, 1.6, 0, 0.75);
    g.box(0, 1.792, 0.112, 0.026, 0.026, 0.012, HB, P_ACCENT, 1);
  } else if (look.hat === 'hardhat') {
    g.island();
    g.loft([
      { x: 0, y: 1.735, z: 0.006, rx: 0.106, rz: 0.13, rb: 0.112, b: [HB, HB, 0] },
      { x: 0, y: 1.744, z: 0.004, rx: 0.092, rz: 0.106, rb: 0.104, b: [HB, HB, 0] },
      { x: 0, y: 1.79, z: 0, rx: 0.086, rz: 0.098, rb: 0.098, b: [HB, HB, 0] },
      { x: 0, y: 1.822, z: 0, rx: 0.06, rz: 0.07, rb: 0.07, b: [HB, HB, 0] },
      { x: 0, y: 1.834, z: 0, rx: 0.016, rz: 0.02, b: [HB, HB, 0] },
    ], { segs: 12, part: P_EXTRA, capEnd: true, capStart: true });
    g.box(0, 1.826, 0, 0.022, 0.022, 0.17, HB, P_EXTRA, 0.9);
  } else if (look.hat === 'sunhat') {
    g.island();
    g.loft([
      { x: 0, y: 1.738, z: 0, rx: 0.19, rz: 0.19, b: [HB, HB, 0], sh: 0.85 },
      { x: 0, y: 1.752, z: 0, rx: 0.088, rz: 0.1, b: [HB, HB, 0] },
      { x: 0, y: 1.757, z: 0, rx: 0.086, rz: 0.098, b: [HB, HB, 0], sh: 0.45 },
      { x: 0, y: 1.775, z: 0, rx: 0.085, rz: 0.097, b: [HB, HB, 0], sh: 0.45 },
      { x: 0, y: 1.778, z: 0, rx: 0.084, rz: 0.096, b: [HB, HB, 0] },
      { x: 0, y: 1.82, z: 0, rx: 0.07, rz: 0.08, b: [HB, HB, 0] },
      { x: 0, y: 1.83, z: 0, rx: 0.02, rz: 0.02, b: [HB, HB, 0] },
    ], { segs: 12, part: P_EXTRA, capEnd: true, refLast: true });
    g.loft([{ x: 0, y: 1.736, z: 0, rx: 0.19, rz: 0.19, b: [HB, HB, 0], sh: 0.7 }, { x: 0, y: 1.742, z: 0, rx: 0.07, rz: 0.08, b: [HB, HB, 0], sh: 0.6 }], { segs: 12, part: P_EXTRA, inside: true });
  } else if (look.hat === 'helmet') {
    // ballistic helmet: low cut over the ears and the nape, goggles strapped on the front
    g.island();
    g.loft([
      { x: 0, y: 1.672, z: -0.004, rx: 0.098, rz: 0.104, rb: 0.118, b: [HB, HB, 0], sh: 0.7 },
      { x: 0, y: 1.712, z: -0.002, rx: 0.1, rz: 0.114, rb: 0.12, b: [HB, HB, 0] },
      { x: 0, y: 1.765, z: 0, rx: 0.098, rz: 0.112, rb: 0.116, b: [HB, HB, 0] },
      { x: 0, y: 1.81, z: -0.002, rx: 0.078, rz: 0.09, rb: 0.094, b: [HB, HB, 0] },
      { x: 0, y: 1.838, z: -0.004, rx: 0.04, rz: 0.046, rb: 0.05, b: [HB, HB, 0] },
      { x: 0, y: 1.846, z: -0.004, rx: 0.01, rz: 0.012, b: [HB, HB, 0] },
    ], { segs: 12, part: (i, k) => (i === 0 && k >= 1 && k <= 4 ? -1 : P_EXTRA), capEnd: true });
    g.box(0, 1.735, 0.118, 0.12, 0.034, 0.03, HB, P_DARK, 1.5, 0, 0.92);       // goggles on the brow
  } else if (look.hat === 'beanie') {
    g.island();
    g.loft([
      { x: 0, y: 1.7, z: -0.002, rx: 0.088, rz: 0.104, rb: 0.106, b: [HB, HB, 0] },
      { x: 0, y: 1.722, z: -0.002, rx: 0.09, rz: 0.106, rb: 0.108, b: [HB, HB, 0] },
      { x: 0, y: 1.724, z: -0.002, rx: 0.086, rz: 0.1, rb: 0.104, b: [HB, HB, 0], sh: 0.85 },
      { x: 0, y: 1.775, z: -0.004, rx: 0.074, rz: 0.084, rb: 0.092, b: [HB, HB, 0] },
      { x: 0, y: 1.805, z: -0.008, rx: 0.045, rz: 0.05, rb: 0.058, b: [HB, HB, 0] },
      { x: 0, y: 1.814, z: -0.01, rx: 0.012, rz: 0.014, b: [HB, HB, 0] },
    ], { segs: 12, part: P_EXTRA, capEnd: true, capStart: true });
  }
  g.setScale(1);

  // ---- small accessories on the torso
  if (top === 'tactical') {
    const zf = 0.104 * D + belly * 0.6 + bust * 0.5 + tb, zb = -(0.104 * D + tb);
    for (const x of [-0.075, 0, 0.075]) g.box(x, 1.2, zf + 0.012, 0.062, 0.07, 0.03, B.SPINE, P_ACCENT, 0.78);   // mag pouches
    g.box(0.07, 1.36, 0.114 * D + bust + tb + 0.006, 0.09, 0.026, 0.008, B.CHEST, P_HAIR, 1);                   // name tape
    g.box(0, 1.33, zb - 0.006, 0.2, 0.05, 0.008, B.CHEST, P_HAIR, 1);                                          // back panel
    g.box(-0.06, 1.39, 0.108 * D + tb + 0.008, 0.03, 0.09, 0.016, B.CHEST, P_DARK, 1);                         // radio
    for (const s of [1, -1]) g.box(s * HIP_X, KNEE_Y + 0.01, 0.06 * L + 0.02, 0.085, 0.09, 0.03, s > 0 ? B.LLL : B.LLR, P_ACCENT, 0.8);  // knee pads
  }
  if (top === 'uniform') {
    g.box(0.085, 1.345, 0.118 * D + bust + tb, 0.03, 0.036, 0.012, B.CHEST, P_ACCENT, 1);
    g.box(0, 1.11, 0.1 * D + belly + tb + 0.004, 0.04, 0.034, 0.012, B.SPINE, P_ACCENT, 0.9);
  }
  return g.finish();
}

// ------------------------------------------------------------------------------------------------ looks
export const PRESETS = Object.freeze(['player', 'riza', 'selin', 'baron', 'komiser', 'cop', 'swat', 'soldier', 'gang_a', 'gang_b', 'worker', 'tourist', 'civilian']);

const SKIN = [0xf0c8a4, 0xe6b68c, 0xd9a273, 0xc68e5e, 0xb07a4d, 0x94633c, 0xf4d3b6];
const HAIR = [0x17120e, 0x241a12, 0x3a2717, 0x4d321c, 0x6b4526, 0x2a2a2c, 0x8a5a2b, 0xb08a4e];
const GREY_HAIR = [0x8e8f92, 0xb9babb, 0xd9d9d6, 0x6f7073];
const TOPS = [0xf2efe6, 0xe9e2cf, 0xd95b43, 0x2f6f8f, 0x1f9e96, 0xf0b23e, 0x3d5a80, 0xc8553d, 0x7fb069, 0xe8a5a0, 0x5b4a8a, 0x2b2d33, 0xffffff, 0xd6c9a8, 0x9fc5d8, 0xb5446e, 0x447a5a, 0xe07a2f];
const BOTTOMS = [0x2a3442, 0x3b4a5e, 0x5d6b7a, 0x1d2026, 0xcdbf9e, 0xe8e2d2, 0x6b5a45, 0x8a9aa6, 0x39424e, 0x7a4a3a, 0xb8a47a];
const SHOES = [0x1c1c1f, 0x3a2a20, 0xe8e6e0, 0x6b4a32, 0x2a3340, 0xb04a3a];

const base = (o) => ({
  sex: 'm', build: 'average', scale: 1, age: 'adult', stoop: 0, hair: 'short', hat: null, glasses: false, moustache: false,
  top: 'tee', bottom: 'pants', skin: 0xdda77b, hairColor: 0x1d1611, topColor: 0xf2efe6, bottomColor: 0x2a3442, shoeColor: 0x1c1c1f,
  accent: 0xffffff, extra: 0x222226, ...o,
});

const FIXED = {
  // Deniz Karaca: denim jacket over a white tee, dark jeans, short dark hair
  player: () => base({ top: 'jacket', topColor: 0x3f6a94, accent: 0xf4f1ea, bottomColor: 0x1c2533, shoeColor: 0xe9e6df, hair: 'short', hairColor: 0x17110d, skin: 0xd9a273, scale: 1.0 }),
  // Rıza Usta: sixties, grey moustache, flat cap, blue overalls over a checked shirt
  riza: () => base({ age: 'old', build: 'heavy', stoop: 0.5, top: 'overalls', topColor: 0xb9a58a, bottomColor: 0x2c5d9b, shoeColor: 0x2e2620, hair: 'balding', hairColor: 0xa9aaab, moustache: true, hat: 'flatcap', extra: 0x5c5346, skin: 0xcf9869, scale: 0.97 }),
  // Selin Aksoy: thirties, ponytail, olive bomber jacket
  selin: () => base({ sex: 'f', build: 'slim', top: 'bomber', topColor: 0x5b6b3a, accent: 0x1c1d21, bottomColor: 0x23262d, shoeColor: 0x16171a, hair: 'ponytail', hairColor: 0x2a1a10, skin: 0xe2b189, scale: 0.955 }),
  // Haldun "Baron" Vural: fifties, white linen suit, slicked silver hair, sunglasses
  baron: () => base({ age: 'old', build: 'heavy', top: 'suit', topColor: 0xf1ece0, accent: 0x243447, bottomColor: 0xece6d8, shoeColor: 0x6a4428, hair: 'slick', hairColor: 0xc9cbcc, glasses: true, skin: 0xc98f62, scale: 1.02 }),
  // Komiser Aydan Tekin: forties, beige trench coat
  komiser: () => base({ sex: 'f', build: 'average', top: 'trench', topColor: 0xc9b089, accent: 0x2b3a4e, bottomColor: 0x25282e, shoeColor: 0x1a1a1c, hair: 'bun', hairColor: 0x3a2618, skin: 0xe0ac7e, scale: 0.975 }),
  worker: (r) => base({ build: r.pick(['average', 'heavy', 'average']), top: 'vest', topColor: r.pick([0x3d5a80, 0x6b6f76, 0x7a4a3a]), accent: r.pick([0xff7a1a, 0xe8e21a]), extra: 0xe9edf0, bottomColor: r.pick([0x39424e, 0x2a3442, 0x5d5448]), shoeColor: 0x4a3524, hat: 'hardhat', hair: 'short', hairColor: r.pick(HAIR), moustache: r.chance(0.4), skin: r.pick(SKIN), scale: r.range(0.96, 1.04), hatColor: r.pick([0xf2c230, 0xf4f4f0, 0xf08a1c]) }),
  tourist: (r) => {
    const f = r.chance(0.5);
    return base({ sex: f ? 'f' : 'm', build: r.pick(['slim', 'average', 'heavy']), top: f && r.chance(0.4) ? 'tank' : 'tee', topColor: r.pick([0xff6f59, 0x1fd6c7, 0xf7c948, 0xff8fab, 0x52b788, 0x4ea8de]), bottom: 'shorts', bottomColor: r.pick([0xe8e2d2, 0xcdbf9e, 0x8fb8d0, 0xf2f2f2]), shoeColor: r.pick([0xe8e6e0, 0xb07a4d]), hat: 'sunhat', hatColor: r.pick([0xe9d9a6, 0xf2ead2, 0xd6b97a]), hair: f ? 'long' : 'short', hairColor: r.pick(HAIR), glasses: r.chance(0.6), skin: r.pick([0xf4d3b6, 0xf0c8a4, 0xe9a98a, 0xe6b68c]), scale: (f ? 0.95 : 1) * r.range(0.97, 1.03) });
  },
  cop: (r) => base({ sex: r.chance(0.25) ? 'f' : 'm', build: r.pick(['average', 'average', 'heavy']), top: 'uniform', topColor: 0x1c2a4a, accent: 0xd9b24a, extra: 0x0e1422, bottomColor: 0x161f36, shoeColor: 0x0c0c0e, hat: 'policecap', hatColor: 0x16213d, hair: 'short', hairColor: r.pick(HAIR), moustache: r.chance(0.35), skin: r.pick(SKIN), scale: r.range(0.97, 1.04) }),
  // police special forces (Özel Harekât): dark navy tactical uniform, black plate carrier, helmet, balaclava, gloves
  swat: (r) => base({ build: r.pick(['average', 'heavy', 'average']), top: 'tactical', topColor: 0x1b2436, accent: 0x272b31, bottomColor: 0x18202f, shoeColor: 0x0d0d0f, hat: 'helmet', hatColor: 0x1a1e25, hair: 'bald', hairColor: 0xc9d0d8, mask: true, gloves: true, skin: r.pick(SKIN), scale: r.range(1.0, 1.05) }),
  // army soldier: woodland camo uniform, olive plate carrier, olive helmet, brown boots
  soldier: (r) => base({ build: r.pick(['average', 'average', 'heavy', 'slim']), top: 'tactical', topColor: 0x7c7a55, accent: 0x4d5235, bottomColor: 0x7c7a55, shoeColor: 0x2e2419, hat: 'helmet', hatColor: 0x4f5634, hair: 'short', hairColor: r.pick(HAIR), moustache: r.chance(0.3), gloves: r.chance(0.5), camo: true, skin: r.pick(SKIN), scale: r.range(0.98, 1.05) }),
  // crew A: black tracksuits with red stripes, shaved or short hair
  gang_a: (r) => base({ build: r.pick(['slim', 'average', 'average']), top: 'track', bottom: 'track', topColor: 0x15161a, bottomColor: 0x15161a, accent: 0xd3232e, shoeColor: 0xf0f0ee, hair: r.pick(['short', 'bald', 'short']), hairColor: r.pick([0x17120e, 0x241a12]), hat: r.chance(0.3) ? 'beanie' : null, hatColor: 0xd3232e, skin: r.pick(SKIN), scale: r.range(0.97, 1.04) }),
  // crew B: dark leather jackets over mustard, mustard beanies
  gang_b: (r) => base({ build: r.pick(['average', 'heavy', 'heavy']), top: 'jacket', topColor: 0x33241b, accent: 0xd9a21f, bottomColor: 0x3a4250, shoeColor: 0x2a1c12, hair: r.pick(['short', 'slick']), hairColor: r.pick([0x17120e, 0x3a2717]), hat: r.chance(0.6) ? 'beanie' : null, hatColor: 0xd9a21f, glasses: r.chance(0.35), moustache: r.chance(0.3), skin: r.pick(SKIN), scale: r.range(0.99, 1.06) }),
};

function civilian(r) {
  const f = r.chance(0.5);
  const ageRoll = r.next();
  const age = ageRoll < 0.22 ? 'old' : ageRoll < 0.5 ? 'young' : 'adult';
  const build = r.pick(age === 'old' ? ['average', 'heavy', 'heavy', 'slim'] : ['slim', 'average', 'average', 'heavy']);
  const hairColor = age === 'old' ? r.pick(GREY_HAIR) : r.pick(HAIR);
  const hair = f ? r.pick(['long', 'ponytail', 'bun', 'long', 'short']) : (age === 'old' ? r.pick(['balding', 'short', 'bald', 'balding']) : r.pick(['short', 'short', 'short', 'slick', 'bald']));
  let top, bottom;
  if (f) {
    top = r.pick(['tee', 'tank', 'dress', 'dress', 'long', 'tee', 'jacket']);
    bottom = top === 'dress' ? 'skirt' : r.pick(['pants', 'shorts', 'skirt', 'pants']);
  } else {
    top = r.pick(['tee', 'tee', 'long', 'tank', 'jacket', 'tee', 'long']);
    bottom = r.pick(age === 'old' ? ['pants'] : ['pants', 'pants', 'shorts']);
  }
  const topColor = r.pick(TOPS);
  let bottomColor = r.pick(BOTTOMS);
  if (bottom === 'skirt' && r.chance(0.5)) bottomColor = r.pick(TOPS);
  const hat = r.chance(0.16) ? (f ? 'sunhat' : r.pick(age === 'old' ? ['flatcap', 'flatcap', 'sunhat'] : ['sunhat', 'beanie', 'flatcap'])) : null;
  return base({
    sex: f ? 'f' : 'm', build, age, stoop: age === 'old' ? r.range(0.25, 0.7) : r.range(0, 0.15), hair, hairColor, hat,
    hatColor: hat === 'sunhat' ? r.pick([0xe9d9a6, 0xf2ead2]) : r.pick([0x3a3d44, 0x6b5a45, 0x2b3a4e, 0x7a2f2f]),
    glasses: r.chance(0.22), moustache: !f && r.chance(age === 'old' ? 0.5 : 0.18), top, bottom, topColor, bottomColor,
    accent: top === 'jacket' ? r.pick([0xf2efe6, 0x2b2d33, 0xd95b43, 0xf0b23e]) : r.pick(TOPS), shoeColor: r.pick(SHOES), skin: r.pick(SKIN),
    scale: (f ? 0.945 : 1) * r.range(0.955, 1.045),
  });
}

/** Appearance description for a preset; seeded presets ('civilian', 'cop', gangs, 'worker', 'tourist') vary with `seed`. */
export function resolveLook(preset = 'civilian', seed = 1) {
  const rng = new RNG(((seed | 0) * 2654435761 + 97) >>> 0);
  rng.next(); rng.next();
  const make = FIXED[preset];
  const look = make ? make(rng) : civilian(rng);
  if (look.hatColor !== undefined) look.extra = look.hat && look.top !== 'vest' && look.top !== 'uniform' ? look.hatColor : look.extra;
  if (look.top === 'vest' && look.hat) look.extra = 0xe9edf0;
  look.preset = make ? preset : 'civilian';
  return look;
}

// ------------------------------------------------------------------------------------------------ outfits
export const OUTFIT_KEYS = Object.freeze(['top', 'bottom', 'hat', 'glasses', 'topColor', 'bottomColor', 'shoeColor', 'accent', 'hatColor']);
const OK_TOPS = { tee: 1, tank: 1, long: 1, jacket: 1, trench: 1, suit: 1, bomber: 1, track: 1, vest: 1, uniform: 1, overalls: 1, dress: 1, tactical: 1 };
const OK_BOTTOMS = { pants: 1, shorts: 1, skirt: 1, track: 1 };
const OK_HATS = { flatcap: 1, policecap: 1, hardhat: 1, sunhat: 1, beanie: 1, helmet: 1 };
const isHex = (v) => typeof v === 'number' && v >= 0 && v <= 0xffffff;

/** New look = base look (the preset's own, kept in look.baseLook) with the outfit's fields on top. null → the base. */
export function applyOutfit(look, outfit) {
  const baseLook = (look && look.baseLook) || look || base({});
  const out = { ...baseLook };
  delete out.baseLook;
  if (outfit && typeof outfit === 'object') {
    if (OK_TOPS[outfit.top]) out.top = outfit.top;
    if (OK_BOTTOMS[outfit.bottom]) out.bottom = outfit.bottom;
    if (outfit.hat === null || OK_HATS[outfit.hat]) out.hat = outfit.hat;
    if (typeof outfit.glasses === 'boolean') out.glasses = outfit.glasses;
    for (const k of ['topColor', 'bottomColor', 'shoeColor', 'accent']) if (isHex(outfit[k])) out[k] = outfit[k];
    if (out.top === 'dress' && out.bottom !== 'skirt') out.bottom = 'skirt';
    if (out.hat) out.extra = isHex(outfit.hatColor) ? outfit.hatColor : (baseLook.hat ? baseLook.extra : 0x2b2d33);
    else if (baseLook.hat) out.extra = 0x222226;
  }
  out.baseLook = baseLook;
  return out;
}

/** Re-dress a Character in place (geometry swap from the shared cache + part colours). Returns false when it cannot. */
export function setOutfit(character, outfit) {
  if (!character || !character.model || typeof character.model.setLook !== 'function' || !character.look) return false;
  const cur = character.look;
  if (!cur.baseLook) { const b = { ...cur }; delete b.baseLook; cur.baseLook = b; }
  const next = applyOutfit(cur, outfit || null);
  for (const k of Object.keys(cur)) if (!(k in next)) delete cur[k];
  Object.assign(cur, next);
  character.model.setLook(cur);
  character.outfit = outfit || null;
  if (typeof character.redress === 'function') character.redress();   // realistic skin (characterSkins.js)
  return true;
}

const geoKey = (l) => `${l.sex}|${l.build}|${l.hair}|${l.hat}|${l.glasses ? 1 : 0}|${l.moustache ? 1 : 0}|${l.top}|${l.bottom}|${l.age === 'old' ? 1 : 0}|${l.mask ? 1 : 0}|${l.gloves ? 1 : 0}`;
const geoCache = new Map();    // key → { geometry, refs }
// Perf (wave 3): a silhouette whose last user went away is kept (up to IDLE_KEEP of them, oldest dropped first)
// instead of being disposed at once — peds / cops / traffic drivers despawn and respawn with the same few
// silhouettes all the time, and rebuilding the lofted geometry is a 5–30 ms hitch on a phone.
const IDLE_KEEP = 24;
const idleGeo = [];             // keys with refs === 0, oldest first
function releaseGeo(key, entry) {
  if (--entry.refs > 0) return;
  entry.refs = 0;
  idleGeo.push(key);
  while (idleGeo.length > IDLE_KEEP) {
    const k = idleGeo.shift(), e = geoCache.get(k);
    if (e && e.refs <= 0) { e.geometry.dispose(); geoCache.delete(k); }
  }
}
function acquireGeo(key, look) {
  let e = geoCache.get(key);
  if (!e) { e = { geometry: buildGeometry(look), refs: 0 }; geoCache.set(key, e); }
  else if (e.refs <= 0) { const i = idleGeo.indexOf(key); if (i >= 0) idleGeo.splice(i, 1); }
  e.refs++;
  return e;
}
let lastTriangles = 0;

export function modelStats() { return { geometries: geoCache.size, triangles: lastTriangles }; }

// ------------------------------------------------------------------------------------------------ material
function patchShader(shader) {
  shader.uniforms.uPart = this.userData.uPart;
  shader.uniforms.uTint = this.userData.uTint;
  shader.uniforms.uCamo = this.userData.uCamo;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float partId;\nattribute float shade;\nuniform vec3 uPart[8];\nvarying vec3 vPartColor;\nvarying vec4 vCamo;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPartColor = uPart[int(partId + 0.5)] * shade;\nvCamo = vec4(position, (abs(partId - 2.0) < 0.5 || abs(partId - 3.0) < 0.5) ? 1.0 : 0.0);');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vPartColor;\nvarying vec4 vCamo;\nuniform vec4 uTint;\nuniform float uCamo;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 partC = vPartColor;\n' + CAMO_GLSL + '\ndiffuseColor.rgb *= mix(partC, uTint.rgb, uTint.a);');
}
// woodland camouflage (uniform branch: characters without camo skip it): blotches from summed sines of the bind-pose
// position, so the pattern sticks to the cloth
const CAMO_GLSL = `if (uCamo > 0.5 && vCamo.w > 0.5) {
  vec3 q = vCamo.xyz * 9.0;
  float cn = sin(q.x * 1.7 + sin(q.y * 1.3) * 1.9) + sin(q.y * 2.1 + sin(q.z * 1.9 + q.x) * 1.6) + sin(q.z * 1.9 + q.y * 0.7) * 0.8;
  partC *= cn > 1.05 ? vec3(0.3, 0.3, 0.28) : cn > 0.15 ? vec3(0.55, 0.68, 0.5) : cn < -0.95 ? vec3(0.9, 0.72, 0.52) : vec3(1.0);
}`;
const programKey = () => 'lodos-character';
const _c = new THREE.Color();

let lambertShading = false;
/** Potato (quality.lambert): procedural bodies built from now on use Lambert shading instead of PBR (same patch,
 *  same draw count). Called by characterSkins.js (createSkinLibrary) from the quality preset. */
export function setCharacterLambert(on) { lambertShading = !!on; }
function makeMaterial() {
  const m = lambertShading
    ? new THREE.MeshLambertMaterial({ color: 0xffffff })
    : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0.0 });
  m.userData.uPart = { value: new Float32Array(24) };
  m.userData.uTint = { value: new THREE.Vector4(0, 0, 0, 0) };
  m.userData.uCamo = { value: 0 };
  m.onBeforeCompile = patchShader;
  m.customProgramCacheKey = programKey;
  return m;
}

function writeColors(arr, look, material) {
  if (material) material.userData.uCamo.value = look.camo ? 1 : 0;
  const set = (i, hex, mul = 1) => { _c.setHex(hex); arr[i * 3] = _c.r * mul; arr[i * 3 + 1] = _c.g * mul; arr[i * 3 + 2] = _c.b * mul; };
  set(P_SKIN, look.skin); set(P_HAIR, look.hairColor); set(P_TOP, look.topColor); set(P_BOTTOM, look.bottomColor);
  set(P_SHOE, look.shoeColor); set(P_ACCENT, look.accent); set(P_EXTRA, look.extra); set(P_DARK, 0x0b0b0d);
}

/** Build one character model. Geometry is shared between characters with the same silhouette. */
export function buildCharacterModel(look) {
  let key = geoKey(look);
  let entry = acquireGeo(key, look);
  lastTriangles = entry.geometry.index.count / 3;

  const bones = [], rest = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const [p, x, y, z] = SKELETON[i];
    const bone = new THREE.Bone();
    if (p >= 0) { const q = SKELETON[p]; bone.position.set(x - q[1], y - q[2], z - q[3]); bones[p].add(bone); } else bone.position.set(x, y, z);
    rest.push(bone.position.clone());
    bones.push(bone);
  }
  const material = makeMaterial();
  writeColors(material.userData.uPart.value, look, material);
  const mesh = new THREE.SkinnedMesh(entry.geometry, material);
  mesh.castShadow = true; mesh.receiveShadow = false;
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.boundingSphere = entry.geometry.boundingSphere.clone();
  mesh.boundingBox = entry.geometry.boundingBox.clone();
  mesh.name = 'character';

  const group = new THREE.Group();
  group.name = 'character';
  group.add(mesh);
  group.scale.setScalar(look.scale || 1);

  const hand = (bone, s) => { const o = new THREE.Object3D(); o.position.set(s * -0.012, -0.085, 0.022); o.rotation.x = Math.PI / 2; bone.add(o); return o; };
  const rightHand = hand(bones[B.HAR], -1), leftHand = hand(bones[B.HAL], 1);
  let disposed = false;
  return {
    group, mesh, bones, rest, rightHand, leftHand, look, material,
    setColors(l) { writeColors(material.userData.uPart.value, l, material); },
    /** Swap silhouette + colours (outfits). Bones, bind pose and material stay; one draw call as before. */
    setLook(l) {
      if (disposed || !l) return;
      const k = geoKey(l);
      if (k !== key) {
        const e = acquireGeo(k, l);
        releaseGeo(key, entry);
        entry = e; key = k;
        mesh.geometry = e.geometry;
        lastTriangles = e.geometry.index.count / 3;
      }
      writeColors(material.userData.uPart.value, l, material);
    },
    /** Multiply-tint the whole character (e.g. charred / wet / highlight); null clears it. */
    setTint(hex, amount = 1) { const t = material.userData.uTint.value; if (hex == null) t.w = 0; else { _c.setHex(hex); t.set(_c.r, _c.g, _c.b, amount); } },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (group.parent) group.parent.remove(group);
      mesh.skeleton.dispose();
      material.dispose();
      releaseGeo(key, entry);
    },
  };
}
