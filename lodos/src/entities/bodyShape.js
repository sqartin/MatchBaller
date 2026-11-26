// Body shape (fat / muscle girth) for skinned characters — used by gameplay/fitness.js for the player's body stats.
// The silhouette changes without new geometry: each bone's vertices are scaled ACROSS the bone (the two axes
// perpendicular to the bone's length, found from the bind pose), around the joint, inside the bone matrix:
//   boneMatrix = boneWorld · S · inverseBind          (realistic skins: procBoneWorld · X · S · inverseBind)
// so a bone's length, the animation, IK, attachments and hit volumes are untouched; only the flesh widens / narrows.
//
// API
//   girthProfile(fat 0..100, muscle 0..100, out?) → Float32Array(BONE_COUNT) radial factor per procedural bone (1 = none)
//   shapeMatrices(ibm: Matrix4[], parentOf(k) → k|-1, procOf(k) → bone|-1, girth, out: (Matrix4|null)[]) → out
//       out[k] = S_k · ibm[k] (null where the bone is not reshaped)
//   applyProceduralShape(model, girth|null)   procedural body (characterModel): overrides that mesh's skeleton.update
//   applyShape(character, girth|null)         procedural body + realistic skin (skin.setShape) of one Character
import * as THREE from 'three';
import { BONE as B, BONE_COUNT } from './characterModel.js';

const TORSO = new Set([B.HIPS, B.SPINE, B.CHEST, B.NECK]);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const _inv = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Vector3(), _s = new THREE.Matrix4(), _o = new THREE.Matrix4();

/** Radial girth factor per procedural bone for a body (fat / muscle 0..100). */
export function girthProfile(fat, muscle, out) {
  const g = out || new Float32Array(BONE_COUNT);
  g.fill(1);
  const f = clamp((fat - 15) / 85, -0.2, 1), m = clamp((muscle - 5) / 95, 0, 1);
  g[B.HIPS] = 1 + 0.42 * f + 0.04 * m;
  g[B.SPINE] = 1 + 0.72 * f + 0.12 * m;
  g[B.CHEST] = 1 + 0.32 * f + 0.3 * m;
  g[B.NECK] = 1 + 0.3 * f + 0.35 * m;
  g[B.SHL] = g[B.SHR] = 1 + 0.1 * f + 0.35 * m;
  g[B.UAL] = g[B.UAR] = 1 + 0.4 * f + 0.55 * m;
  g[B.LAL] = g[B.LAR] = 1 + 0.16 * f + 0.34 * m;
  g[B.ULL] = g[B.ULR] = 1 + 0.38 * f + 0.22 * m;
  g[B.LLL] = g[B.LLR] = 1 + 0.14 * f + 0.15 * m;
  return g;
}

/** Per-bone S·IBM for a skeleton described by its inverse-bind matrices (see header). */
export function shapeMatrices(ibm, parentOf, procOf, girth, out) {
  const n = ibm.length;
  out.length = n;
  for (let k = 0; k < n; k++) {
    let pk = procOf(k);
    for (let j = k, guard = 0; pk < 0 && guard < 8; guard++) { j = parentOf(j); if (j < 0) break; pk = procOf(j); }   // unmapped (spine1): parent's
    const g = pk >= 0 && girth ? girth[pk] : 1;
    if (!(Math.abs(g - 1) > 1e-3)) { out[k] = null; continue; }
    // the bone's length axis = direction to its main child joint, in this bone's local (bind) frame
    let best = -1, bestScore = -1;
    for (let c = 0; c < n; c++) {
      if (parentOf(c) !== k) continue;
      _inv.copy(ibm[c]).invert(); _p.setFromMatrixPosition(_inv);           // child joint (bind world)
      _inv.copy(ibm[k]).invert(); _q.setFromMatrixPosition(_inv);           // this joint (bind world)
      const dx = _p.x - _q.x, dy = _p.y - _q.y, dz = _p.z - _q.z;
      const score = TORSO.has(pk) ? Math.abs(dy) : dx * dx + dy * dy + dz * dz;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    let ax = 1;                    // default: local Y
    if (best >= 0) {
      _inv.copy(ibm[best]).invert(); _p.setFromMatrixPosition(_inv).applyMatrix4(ibm[k]);   // child joint in this bone's frame
      const x = Math.abs(_p.x), y = Math.abs(_p.y), z = Math.abs(_p.z);
      ax = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
    }
    _s.makeScale(ax === 0 ? 1 : g, ax === 1 ? 1 : g, ax === 2 ? 1 : g);
    const m = out[k] instanceof THREE.Matrix4 ? out[k] : new THREE.Matrix4();
    out[k] = m.multiplyMatrices(_s, ibm[k]);
  }
  return out;
}

/** Procedural body: reshape through an own skeleton.update (null restores the stock one). */
export function applyProceduralShape(model, girth) {
  const mesh = model && model.mesh, skel = mesh && mesh.skeleton;
  if (!skel) return false;
  if (!girth) { if (skel._shapeMats) { delete skel.update; skel._shapeMats = null; } return true; }
  const bones = skel.bones;
  const idx = new Map(bones.map((b, i) => [b, i]));
  const mats = shapeMatrices(skel.boneInverses, (k) => (bones[k] && bones[k].parent && idx.has(bones[k].parent) ? idx.get(bones[k].parent) : -1), (k) => (k < BONE_COUNT ? k : -1), girth, skel._shapeMats || []);
  if (!skel._shapeMats) {
    skel.update = function () {
      const bs = this.bones, inv = this.boneInverses, sm = this._shapeMats, arr = this.boneMatrices;
      for (let i = 0; i < bs.length; i++) {
        _o.multiplyMatrices(bs[i].matrixWorld, (sm && sm[i]) || inv[i]);
        _o.toArray(arr, i * 16);
      }
      if (this.boneTexture) this.boneTexture.needsUpdate = true;
    };
  }
  skel._shapeMats = mats;
  return true;
}

/** Procedural body + realistic skin of a Character. */
export function applyShape(ch, girth) {
  if (!ch || !ch.model) return false;
  applyProceduralShape(ch.model, girth);
  if (ch.skin && typeof ch.skin.setShape === 'function') ch.skin.setShape(girth);
  return true;
}
