#!/usr/bin/env node
// Packs realistic character models for src/entities/characterSkins.js:
//   sources (tools/fetch-characters.sh → assets/characters-src/, git-ignored): Microsoft Rocketbox avatars (MIT, FBX +
//   TGA), Rocketbox idle / talk clips (Biped FBX), three.js Xbot.glb (Mixamo-derived walk / run clips).
//   output assets/models/characters/:
//     index.json            avatars (catalogue + per-avatar skeleton fit) and clips (baked into the procedural skeleton)
//     <id>.bin              mesh: Float32 position · Int8 normal · Uint16 uv · Uint8 joints · Uint8 weights · Uint16 index
//     <id>_512.jpg          texture atlas 768×512 (body 512² | head 256² top right | extras bottom right), all presets
//     <id>_1024.jpg         1536×1024 atlas (only avatars flagged `hi`: the player and the story cast)
//     clips.bin             Float32 frames × (19 bones × Euler XYZ + hips offset xyz) in the procedural skeleton
//
//   node tools/pack-characters.mjs [--only id,id]
//
// Mesh processing: the FBX skin (81 bones) is reduced to 22 body bones (fingers / face / toes-only weights move to the
// nearest kept ancestor), the eyelash (opacity) layer is dropped, vertices are welded and simplified with meshoptimizer
// (body ≤ BODY_TRIS, head ≤ HEAD_TRIS, head triangles last so the runtime can draw body and head separately for the
// player's outfit swap), units → metres.
// Skeleton fit: for every kept bone that maps onto a procedural bone (characterModel BONE) the pack stores the
// "rest-equivalent" world rotation A (bind rotation swung so the limb points like the procedural rest pose: arms down)
// and the joint offset o from the procedural joint; at run time world(bone) = procBone.matrixWorld · T(o) · R(A) · S(f).
// Clips: sampled with THREE.AnimationMixer at 30 fps on the source rig, retargeted through the same rest-equivalent
// rotations into local Euler angles of the procedural skeleton (+ hips offset), so one baked clip drives every avatar.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { REST_SKELETON, BONE as B } from '../src/entities/characterModel.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'assets', 'characters-src');
const OUT = path.join(root, 'assets', 'models', 'characters');
const BODY_TRIS = 4000, HEAD_TRIS = 1500;
const argv = process.argv.slice(2);
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;

// id, Rocketbox folder, sex, top, bottom, roles, hi-res atlas
const AVATARS = [
  ['m01', 'Male_Adult_01', 'm', 'tee', 'shorts', 'civ tourist'],
  ['m02', 'Male_Adult_02', 'm', 'long', 'pants', 'civ'],
  ['m03', 'Male_Adult_03', 'm', 'suit', 'pants', 'baron outfit', 1],
  ['m04', 'Male_Adult_04', 'm', 'jacket', 'pants', 'civ gang_b outfit', 1],
  ['m05', 'Male_Adult_05', 'm', 'vest', 'pants', 'riza outfit', 1],
  ['m06', 'Male_Adult_06', 'm', 'long', 'pants', 'civ outfit', 1],
  ['m07', 'Male_Adult_07', 'm', 'jacket', 'pants', 'player outfit', 1],
  ['m08', 'Male_Adult_08', 'm', 'long', 'pants', 'civ'],
  ['m09', 'Male_Adult_09', 'm', 'tee', 'pants', 'civ outfit', 1],
  ['m10', 'Male_Adult_10', 'm', 'track', 'track', 'gang_a outfit', 1],
  ['m12', 'Male_Adult_12', 'm', 'jacket', 'pants', 'civ gang_b'],
  ['m14', 'Male_Adult_14', 'm', 'long', 'pants', 'civ civ_old'],
  ['m16', 'Male_Adult_16', 'm', 'tee', 'pants', 'civ outfit', 1],
  ['m17', 'Male_Adult_17', 'm', 'track', 'pants', 'civ outfit', 1],
  ['m18', 'Male_Adult_18', 'm', 'long', 'pants', 'gang_a'],
  ['m20', 'Male_Adult_20', 'm', 'long', 'pants', 'civ'],
  ['bm02', 'Business_Male_02', 'm', 'suit', 'pants', 'civ civ_old outfit', 1],
  ['sm04', 'Sports_Male_04', 'm', 'tank', 'shorts', 'tourist outfit', 1],
  ['cm05', 'Construction_Male_05', 'm', 'overalls', 'pants', 'worker outfit', 1],
  ['cm08', 'Construction_Male_08', 'm', 'vest', 'pants', 'worker'],
  ['pm02', 'Police_Male_02', 'm', 'tactical', 'pants', 'swat'],
  ['pm03', 'Police_Male_03', 'm', 'uniform', 'pants', 'cop'],
  ['am01', 'Military_Male_01', 'm', 'tactical', 'pants', 'soldier'],
  ['am03', 'Military_Male_03', 'm', 'tactical', 'pants', 'soldier'],
  ['f01', 'Female_Adult_01', 'f', 'long', 'pants', 'civ'],
  ['f02', 'Female_Adult_02', 'f', 'long', 'skirt', 'civ'],
  ['f04', 'Female_Adult_04', 'f', 'jacket', 'pants', 'selin', 1],
  ['f05', 'Female_Adult_05', 'f', 'jacket', 'pants', 'civ'],
  ['f07', 'Female_Adult_07', 'f', 'jacket', 'pants', 'civ'],
  ['f08', 'Female_Adult_08', 'f', 'tee', 'pants', 'civ'],
  ['f09', 'Female_Adult_09', 'f', 'trench', 'pants', 'komiser', 1],
  ['f12', 'Female_Adult_12', 'f', 'jacket', 'shorts', 'civ tourist'],
  ['f13', 'Female_Adult_13', 'f', 'tee', 'pants', 'civ'],
  ['f17', 'Female_Adult_17', 'f', 'tee', 'pants', 'civ tourist'],
  ['fp01', 'Female_Party_01', 'f', 'tank', 'shorts', 'tourist'],
  ['mf01', 'Medical_Female_01', 'f', 'long', 'pants', 'nurse'],
  ['sf01', 'Security_Female_01', 'f', 'uniform', 'pants', 'cop'],
  ['pf01', 'Police_Female_01', 'f', 'tactical', 'pants', 'swat'],
  ['bf01', 'Business_Female_01', 'f', 'suit', 'pants', 'civ'],
];

// insignia painted over with neighbouring cloth (national flags, unit patches): body texture, normalised
// [x0, y0, x1, y1, srcX, srcY] (y down)
const PATCHES = {
  am01: [[0.125, 0.52, 0.215, 0.635, 0.03, 0.65], [0.795, 0.53, 0.895, 0.645, 0.80, 0.68]],
  am03: [[0.13, 0.495, 0.22, 0.595, 0.03, 0.47], [0.78, 0.505, 0.875, 0.615, 0.875, 0.455]],
};
function patch(t, list) {
  for (const [x0, y0, x1, y1, sx, sy] of list || []) {
    const X0 = Math.round(x0 * t.w), Y0 = Math.round(y0 * t.h), X1 = Math.round(x1 * t.w), Y1 = Math.round(y1 * t.h);
    const SX = Math.round(sx * t.w), SY = Math.round(sy * t.h);
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const d = (y * t.w + x) * 3, s = ((SY + y - Y0) * t.w + (SX + x - X0)) * 3;
      t.data[d] = t.data[s]; t.data[d + 1] = t.data[s + 1]; t.data[d + 2] = t.data[s + 2];
    }
  }
  return t;
}

// procedural bone → source bone names (Rocketbox Biped, Mixamo)
const L = (rb, mx) => ({ rb, mx });
const CANON = {
  [B.HIPS]: L('Bip01_Pelvis', 'Hips'), [B.SPINE]: L('Bip01_Spine', 'Spine'), [B.CHEST]: L('Bip01_Spine2', 'Spine2'),
  [B.NECK]: L('Bip01_Neck', 'Neck'), [B.HEAD]: L('Bip01_Head', 'Head'),
  [B.SHL]: L('Bip01_L_Clavicle', 'LeftShoulder'), [B.UAL]: L('Bip01_L_UpperArm', 'LeftArm'), [B.LAL]: L('Bip01_L_Forearm', 'LeftForeArm'), [B.HAL]: L('Bip01_L_Hand', 'LeftHand'),
  [B.SHR]: L('Bip01_R_Clavicle', 'RightShoulder'), [B.UAR]: L('Bip01_R_UpperArm', 'RightArm'), [B.LAR]: L('Bip01_R_Forearm', 'RightForeArm'), [B.HAR]: L('Bip01_R_Hand', 'RightHand'),
  [B.ULL]: L('Bip01_L_Thigh', 'LeftUpLeg'), [B.LLL]: L('Bip01_L_Calf', 'LeftLeg'), [B.FTL]: L('Bip01_L_Foot', 'LeftFoot'),
  [B.ULR]: L('Bip01_R_Thigh', 'RightUpLeg'), [B.LLR]: L('Bip01_R_Calf', 'RightLeg'), [B.FTR]: L('Bip01_R_Foot', 'RightFoot'),
};
// limb bones are swung so their direction (towards `child`) matches the procedural rest pose
const SWING = {
  [B.SHL]: B.UAL, [B.UAL]: B.LAL, [B.LAL]: B.HAL, [B.HAL]: 'hand', [B.SHR]: B.UAR, [B.UAR]: B.LAR, [B.LAR]: B.HAR, [B.HAR]: 'hand',
  [B.ULL]: B.LLL, [B.LLL]: B.FTL, [B.ULR]: B.LLR, [B.LLR]: B.FTR,
};
const HAND_CHILD = { [B.HAL]: L('Bip01_L_Finger2', 'LeftHandMiddle1'), [B.HAR]: L('Bip01_R_Finger2', 'RightHandMiddle1') };
const KEEP = ['Bip01_Pelvis', 'Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2', 'Bip01_Neck', 'Bip01_Head',
  'Bip01_L_Clavicle', 'Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand', 'Bip01_R_Clavicle', 'Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand',
  'Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot', 'Bip01_L_Toe0', 'Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot', 'Bip01_R_Toe0',
  'Bip01_L_Finger0', 'Bip01_L_Finger2', 'Bip01_R_Finger0', 'Bip01_R_Finger2'];
// all four fingers bend together (one knuckle joint per hand, curled at run time), the thumb is its own joint
const mergeName = (n) => n.replace(/^(Bip01_[LR]_Finger)[134]\d*$/, '$12');

const procJoint = (i) => new THREE.Vector3(REST_SKELETON[i][1], REST_SKELETON[i][2], REST_SKELETON[i][3]);
const procParent = (i) => REST_SKELETON[i][0];
function procDir(i) {
  const c = SWING[i];
  if (c === 'hand') return procJoint(i).sub(procJoint(i === B.HAL ? B.LAL : B.LAR)).normalize();
  return procJoint(c).sub(procJoint(i)).normalize();
}

// ------------------------------------------------------------------------------------------------ loaders (data only)
THREE.TextureLoader.prototype.load = function () { return new THREE.Texture(); };
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
async function loadFBX(file) {
  const buf = await readFile(file);
  const obj = quiet(() => new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), ''));
  obj.updateMatrixWorld(true);
  return obj;
}
async function loadGLB(file) {
  const buf = await readFile(file);
  return new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
}
function decodeTGA(buf) {
  const idLen = buf[0], type = buf[2], w = buf.readUInt16LE(12), h = buf.readUInt16LE(14), bpp = buf[16], desc = buf[17];
  const ch = bpp / 8, top = (desc & 0x20) !== 0;
  if ((type !== 2 && type !== 10) || (ch !== 3 && ch !== 4)) throw new Error('unsupported TGA type ' + type + '/' + bpp);
  const raw = Buffer.alloc(w * h * ch);
  let p = 18 + idLen;
  if (type === 2) buf.copy(raw, 0, p, p + raw.length);
  else {
    let o = 0;
    while (o < raw.length) {
      const c = buf[p++], n = (c & 127) + 1;
      if (c & 128) { for (let i = 0; i < n; i++) { buf.copy(raw, o, p, p + ch); o += ch; } p += ch; } else { buf.copy(raw, o, p, p + n * ch); o += n * ch; p += n * ch; }
    }
  }
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const sy = top ? y : h - 1 - y;
    for (let x = 0; x < w; x++) { const s = (sy * w + x) * ch, d = (y * w + x) * 3; out[d] = raw[s + 2]; out[d + 1] = raw[s + 1]; out[d + 2] = raw[s]; }
  }
  return { data: out, w, h };
}

// ------------------------------------------------------------------------------------------------ rest-equivalent fit
/** bind = Map(name → Matrix4 bind world, metres). Returns per canonical bone { name, A (Quaternion), pos (rest-equiv) }. */
function restEquivalent(bind, kind) {
  const out = {};
  const get = (i) => bind.get(CANON[i][kind]);
  // world rotation A per canonical bone + rest-equivalent joint positions by FK through the swings
  const order = [B.HIPS, B.SPINE, B.CHEST, B.NECK, B.HEAD, B.SHL, B.UAL, B.LAL, B.HAL, B.SHR, B.UAR, B.LAR, B.HAR, B.ULL, B.LLL, B.FTL, B.ULR, B.LLR, B.FTR];
  const pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  for (const i of order) {
    const m = get(i);
    if (!m) throw new Error('missing bone ' + CANON[i][kind]);
    m.decompose(pos, q, s);
    let A = q.clone();
    if (SWING[i] !== undefined) {
      const c = SWING[i];
      const cm = c === 'hand' ? bind.get(HAND_CHILD[i][kind]) : get(c);
      const cp = new THREE.Vector3().setFromMatrixPosition(cm);
      const d = cp.sub(pos).normalize();
      // the swing that turns the bind direction into the procedural one, applied in world space; the parent's swing
      // already turned the bone, so measure the bind direction after the accumulated parent swing
      const par = procParent(i);
      const parSwing = par >= 0 && out[par] ? out[par].swingAcc : new THREE.Quaternion();
      const dNow = d.clone().applyQuaternion(parSwing);
      const sw = new THREE.Quaternion().setFromUnitVectors(dNow, procDir(i));
      const acc = sw.clone().multiply(parSwing);
      A = acc.clone().multiply(q);
      out[i] = { A, swingAcc: acc };
    } else {
      const par = procParent(i);
      const acc = par >= 0 && out[par] && (i === B.FTL || i === B.FTR) ? out[par].swingAcc.clone() : new THREE.Quaternion();
      // feet: keep the bind rotation (flat on the ground), but follow the leg swing so they stay attached
      A = (i === B.FTL || i === B.FTR) ? q.clone() : acc.clone().multiply(q);
      out[i] = { A, swingAcc: (i === B.FTL || i === B.FTR) ? new THREE.Quaternion() : acc };
    }
  }
  // rest-equivalent joint positions: parent joint + parent swing · bind offset
  const P = {};
  for (const i of order) {
    const bp = new THREE.Vector3().setFromMatrixPosition(get(i));
    const par = procParent(i);
    if (par < 0) { P[i] = bp; continue; }
    const pb = new THREE.Vector3().setFromMatrixPosition(get(par));
    const parSw = out[par].swingAcc;
    P[i] = bp.sub(pb).applyQuaternion(parSw).add(P[par]);
  }
  for (const i of order) out[i].pos = P[i];
  return out;
}

// ------------------------------------------------------------------------------------------------ avatar
async function packAvatar([id, dir, sex, top, bottom, roles, hi]) {
  const sdir = path.join(SRC, 'rocketbox', dir);
  const fbx = await loadFBX(path.join(sdir, dir + '.fbx'));
  const meshes = [];
  fbx.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  if (!meshes.length) throw new Error('no skinned mesh');
  // bind world matrices by bone name (FBX units)
  const bindRaw = new Map(), boneObj = new Map();
  for (const m of meshes) m.skeleton.bones.forEach((b, j) => { if (!bindRaw.has(b.name)) { bindRaw.set(b.name, m.skeleton.boneInverses[j].clone().invert()); boneObj.set(b.name, b); } });
  // units
  const box = new THREE.Box3();
  for (const m of meshes) { const g = m.geometry.clone(); g.applyMatrix4(m.bindMatrix); g.computeBoundingBox(); box.union(g.boundingBox); }
  const unit = box.max.y - box.min.y > 10 ? 0.01 : 1;
  const height = (box.max.y - box.min.y) * unit;
  const S = new THREE.Matrix4().makeScale(unit, unit, unit);
  const bind = new Map();
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  for (const [n, m] of bindRaw) { m.decompose(_p, _q, _s); bind.set(n, new THREE.Matrix4().compose(_p.multiplyScalar(unit), _q, new THREE.Vector3(1, 1, 1))); }
  // kept bones in DFS order, parent first
  const keptIdx = new Map();
  const kept = [];
  const visit = (b) => { if (KEEP.includes(b.name) && !keptIdx.has(b.name)) { keptIdx.set(b.name, kept.length); kept.push(b.name); } for (const c of b.children) if (c.isBone) visit(c); };
  let rootBone = boneObj.get('Bip01_Pelvis'); while (rootBone.parent && rootBone.parent.isBone) rootBone = rootBone.parent;
  visit(rootBone);
  if (kept.length !== KEEP.length) throw new Error('kept ' + kept.length + ' bones: ' + KEEP.filter((k) => !keptIdx.has(k)).join(','));
  const keptAncestor = (name) => { if (keptIdx.has(mergeName(name))) return keptIdx.get(mergeName(name)); let b = boneObj.get(name); while (b && !keptIdx.has(b.name)) b = b.parent; return b ? keptIdx.get(b.name) : 0; };
  const keptParent = kept.map((n) => { let b = boneObj.get(n).parent; while (b && b.isBone && !keptIdx.has(b.name)) b = b.parent; return b && b.isBone ? keptIdx.get(b.name) : -1; });

  // ---- textures → atlas cells
  const matNames = [];
  for (const m of meshes) for (const mt of (Array.isArray(m.material) ? m.material : [m.material])) if (!matNames.includes(mt.name)) matNames.push(mt.name);
  const files = await readdir(sdir);
  const texOf = (mn) => files.find((f) => f.toLowerCase() === (mn + '_color.tga').toLowerCase()) || files.find((f) => f.toLowerCase().startsWith((mn + '_color_').toLowerCase()) && f.toLowerCase().endsWith('.tga'));
  const isHead = (mn) => /_head$/i.test(mn), isDrop = (mn) => /opacity|shotgun|machinegun|rifle/i.test(mn), isBody = (mn) => /_body$/i.test(mn);
  const extras = matNames.filter((mn) => !isHead(mn) && !isDrop(mn) && !isBody(mn) && texOf(mn));
  if (extras.length > 4) throw new Error('too many materials ' + matNames.join(','));
  // cells in atlas uv (u right, v up): body left square, head top-right, extras in a 1 or 2×2 grid bottom-right
  const cells = {};
  for (const mn of matNames) {
    if (isDrop(mn) || !texOf(mn)) continue;
    if (isBody(mn)) cells[mn] = [0, 0, 2 / 3, 1];
    else if (isHead(mn)) cells[mn] = [2 / 3, 0.5, 1, 1];
    else {
      const k = extras.indexOf(mn);
      if (extras.length === 1) cells[mn] = [2 / 3, 0, 1, 0.5];
      else cells[mn] = [2 / 3 + (k % 2) / 6, 0.25 - Math.floor(k / 2) * 0.25, 2 / 3 + (k % 2 + 1) / 6, 0.5 - Math.floor(k / 2) * 0.25];
    }
  }
  async function atlas(Sz) {
    const W = Sz * 1.5, H = Sz, comps = [];
    for (const mn in cells) {
      const c = cells[mn], t = decodeTGA(await readFile(path.join(sdir, texOf(mn))));
      if (isBody(mn)) patch(t, PATCHES[id]);
      const x = Math.round(c[0] * W), y = Math.round((1 - c[3]) * H), w = Math.round((c[2] - c[0]) * W), h = Math.round((c[3] - c[1]) * H);
      const img = await sharp(t.data, { raw: { width: t.w, height: t.h, channels: 3 } }).resize(w, h, { kernel: 'lanczos3' }).raw().toBuffer();
      comps.push({ input: img, raw: { width: w, height: h, channels: 3 }, left: x, top: y });
    }
    const base = sharp({ create: { width: W, height: H, channels: 3, background: '#808080' } }).composite(comps);
    return { jpg: await base.clone().jpeg({ quality: Sz > 512 ? 80 : 84, mozjpeg: true }).toBuffer(), raw: await sharp(await base.clone().png().toBuffer()).removeAlpha().toColourspace('srgb').raw().toBuffer(), W, H };
  }
  const at512 = await atlas(512);

  // ---- vertices (bind space, metres), welded
  const keyMap = new Map();
  const vp = [], vn = [], vu = [], vj = [], vw = [];
  const bodyIdx = [], headIdx = [];
  let uvOut = 0;
  const v = new THREE.Vector3(), nn = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const m of meshes) {
    const g = m.geometry, pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const bm = new THREE.Matrix4().multiplyMatrices(S, m.bindMatrix);
    nm.getNormalMatrix(m.bindMatrix);
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : pos.count, materialIndex: 0 }];
    for (const gr of groups) {
      const mn = mats[gr.materialIndex] && mats[gr.materialIndex].name;
      if (!cells[mn]) continue;
      const c = cells[mn];
      const insetU = 1.5 / at512.W, insetV = 1.5 / at512.H;
      const list = isHead(mn) ? headIdx : bodyIdx;
      for (let k = gr.start; k < gr.start + gr.count; k++) {
        const i = g.index ? g.index.getX(k) : k;
        v.fromBufferAttribute(pos, i).applyMatrix4(bm);
        nn.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
        let u0 = uv.getX(i), v0 = uv.getY(i);
        if (u0 < -0.001 || u0 > 1.001 || v0 < -0.001 || v0 > 1.001) uvOut++;
        u0 = Math.min(1, Math.max(0, u0)); v0 = Math.min(1, Math.max(0, v0));
        const au = c[0] + insetU + u0 * (c[2] - c[0] - 2 * insetU), av = c[1] + insetV + v0 * (c[3] - c[1] - 2 * insetV);
        // joints → kept bones, merge duplicates, keep 4 largest
        const inf = new Map();
        for (let w = 0; w < 4; w++) {
          const wt = sw.getComponent(i, w);
          if (wt <= 0) continue;
          const b = m.skeleton.bones[si.getComponent(i, w)];
          const kb = keptAncestor(b.name);
          inf.set(kb, (inf.get(kb) || 0) + wt);
        }
        const js = [...inf.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
        let tw = js.reduce((a, e) => a + e[1], 0) || 1;
        const q8 = js.map((e) => Math.round(e[1] / tw * 255));
        q8[0] += 255 - q8.reduce((a, x) => a + x, 0);
        while (js.length < 4) { js.push([0, 0]); q8.push(0); }
        const key = [v.x, v.y, v.z].map((x) => Math.round(x * 2e4)).join(',') + '|' + [nn.x, nn.y, nn.z].map((x) => Math.round(x * 200)).join(',') + '|' + Math.round(au * 2e4) + ',' + Math.round(av * 2e4);
        let vi = keyMap.get(key);
        if (vi === undefined) {
          vi = vp.length / 3; keyMap.set(key, vi);
          vp.push(v.x, v.y, v.z); vn.push(nn.x, nn.y, nn.z); vu.push(au, av);
          vj.push(js[0][0], js[1][0], js[2][0], js[3][0]); vw.push(q8[0], q8[1], q8[2], q8[3]);
        }
        list.push(vi);
      }
    }
  }
  // ---- simplify each part
  const P32 = new Float32Array(vp), ATT = new Float32Array((vp.length / 3) * 5);
  for (let i = 0; i < vp.length / 3; i++) { ATT[i * 5] = vn[i * 3] * 0.5; ATT[i * 5 + 1] = vn[i * 3 + 1] * 0.5; ATT[i * 5 + 2] = vn[i * 3 + 2] * 0.5; ATT[i * 5 + 3] = vu[i * 2] * 4; ATT[i * 5 + 4] = vu[i * 2 + 1] * 4; }
  const simp = (idx, target) => {
    const I = new Uint32Array(idx);
    if (I.length / 3 <= target) return I;
    const [out] = MeshoptSimplifier.simplifyWithAttributes(I, P32, 3, ATT, 5, [1, 1, 1, 1, 1], null, target * 3, 0.05, []);
    return out;
  };
  const bI = simp(bodyIdx, BODY_TRIS), hI = simp(headIdx, HEAD_TRIS);
  // compact vertices
  const remap = new Int32Array(vp.length / 3).fill(-1);
  const order = [];
  for (const I of [bI, hI]) for (const i of I) if (remap[i] < 0) { remap[i] = order.length; order.push(i); }
  const n = order.length, ntri = (bI.length + hI.length) / 3;
  if (n > 65535) throw new Error('too many vertices');
  const fPos = new Float32Array(n * 3), fNor = new Int8Array(n * 4), fUv = new Uint16Array(n * 2), fJ = new Uint8Array(n * 4), fW = new Uint8Array(n * 4);
  order.forEach((s, d) => {
    for (let k = 0; k < 3; k++) { fPos[d * 3 + k] = vp[s * 3 + k]; fNor[d * 4 + k] = Math.round(vn[s * 3 + k] * 127); }
    fUv[d * 2] = Math.round(vu[s * 2] * 65535); fUv[d * 2 + 1] = Math.round(vu[s * 2 + 1] * 65535);
    for (let k = 0; k < 4; k++) { fJ[d * 4 + k] = vj[s * 4 + k]; fW[d * 4 + k] = vw[s * 4 + k]; }
  });
  const fIdx = new Uint16Array(bI.length + hI.length);
  bI.forEach((x, k) => { fIdx[k] = remap[x]; });
  hI.forEach((x, k) => { fIdx[bI.length + k] = remap[x]; });
  const parts = [fPos, fNor, fUv, fJ, fW, fIdx];
  const layout = {}; let off = 0;
  const bufs = [];
  ['position', 'normal', 'uv', 'joints', 'weights', 'index'].forEach((k, i) => {
    const b = Buffer.from(parts[i].buffer, parts[i].byteOffset, parts[i].byteLength);
    layout[k] = off; bufs.push(b); off += b.length;
    const pad = (4 - (off % 4)) % 4; if (pad) { bufs.push(Buffer.alloc(pad)); off += pad; }
  });
  await writeFile(path.join(OUT, id + '.bin'), Buffer.concat(bufs));
  await writeFile(path.join(OUT, id + '_512.jpg'), at512.jpg);
  if (hi) await writeFile(path.join(OUT, id + '_1024.jpg'), (await atlas(1024)).jpg);

  // ---- skeleton fit
  // fit: the head joint lands at the procedural head height (hit boxes, seat headroom); proportions are kept
  const headY = new THREE.Vector3().setFromMatrixPosition(bind.get('Bip01_Head')).y;
  const f = procJoint(B.HEAD).y / headY;
  const fit = restEquivalent(bind, 'rb');
  const canonOf = new Map(Object.entries(CANON).map(([i, nm2]) => [nm2.rb, +i]));
  const bones = kept.map((name, k) => {
    const bm = bind.get(name);
    const e = { n: name.replace('Bip01_', ''), p: keptParent[k], ibm: bm.clone().invert().toArray().map((x) => +x.toFixed(6)) };
    const ci = canonOf.get(name);
    if (ci !== undefined) {
      const fi = fit[ci];
      const o = fi.pos.clone().multiplyScalar(f).sub(procJoint(ci));
      e.map = ci; e.o = o.toArray().map((x) => +x.toFixed(5)); e.a = fi.A.toArray().map((x) => +x.toFixed(6));
    } else {
      const loc = bind.get(kept[keptParent[k]]).clone().invert().multiply(bm);
      e.map = -1; e.l = loc.toArray().map((x) => +x.toFixed(6));
    }
    return e;
  });

  // ---- hands: finger curl axes (bone-local, + = towards the palm) and the grip point in the procedural hand frame
  const grip = {};
  for (const side of ['L', 'R']) {
    const P = (n) => new THREE.Vector3().setFromMatrixPosition(bind.get(`Bip01_${side}_${n}`));
    const h = P('Hand'), f2 = P('Finger2'), f1 = P('Finger1'), f4 = P('Finger4'), f0 = P('Finger0'), f01 = P('Finger01');
    const d = f2.clone().sub(h).normalize();
    const across = f1.clone().sub(f4); across.addScaledVector(d, -across.dot(d)).normalize();
    const palm = new THREE.Vector3().crossVectors(across, d).multiplyScalar(side === 'L' ? -1 : 1).normalize();
    const setCurl = (bn, dir, k) => {
      const e = bones[keptIdx.get(`Bip01_${side}_${bn}`)];
      const ax = new THREE.Vector3().crossVectors(dir, palm).normalize();
      const rq = new THREE.Quaternion(); bind.get(`Bip01_${side}_${bn}`).decompose(new THREE.Vector3(), rq, new THREE.Vector3());
      ax.applyQuaternion(rq.invert());
      e.curl = ax.toArray().map((x) => +(x * k).toFixed(5));
      e.side = side;
    };
    setCurl('Finger2', d, 1);
    setCurl('Finger0', f01.clone().sub(f0).normalize(), 0.45);
    // grip: between the wrist and the knuckles, a little into the palm
    const gp = h.clone().addScaledVector(f2.clone().sub(h), 0.55).addScaledVector(palm, 0.022);
    const ci = side === 'L' ? B.HAL : B.HAR, fi = fit[ci];
    const hq = new THREE.Quaternion(); bind.get(`Bip01_${side}_Hand`).decompose(new THREE.Vector3(), hq, new THREE.Vector3());
    const local = gp.sub(h).applyQuaternion(hq.clone().invert());                // hand-bone local (bind)
    const inProc = local.multiplyScalar(f).applyQuaternion(fi.A).add(fi.pos.clone().multiplyScalar(f).sub(procJoint(ci)));
    grip[side === 'L' ? 'l' : 'r'] = inProc.toArray().map((x) => +x.toFixed(4));
  }

  // ---- dominant colours (for the procedural far LOD and outfit matching), sampled from the atlas at the vertices
  const acc = {};
  const add = (k, r, g, b) => { const a = acc[k] || (acc[k] = [0, 0, 0, 0]); a[0] += r; a[1] += g; a[2] += b; a[3]++; };
  const boneCat = (j) => { const nm2 = kept[j]; if (/Spine2|Spine1|Clavicle|UpperArm/.test(nm2)) return 'top'; if (/Thigh|Calf/.test(nm2)) return 'bottom'; if (/Foot|Toe/.test(nm2)) return 'shoe'; return null; };
  const headTop = Math.max(...Array.from({ length: n }, (_, i) => fPos[i * 3 + 1]));
  for (let i = 0; i < n; i++) {
    const px = Math.min(at512.W - 1, Math.floor(fUv[i * 2] / 65535 * at512.W)), py = Math.min(at512.H - 1, Math.floor((1 - fUv[i * 2 + 1] / 65535) * at512.H));
    const o3 = (py * at512.W + px) * 3, r = at512.raw[o3], g = at512.raw[o3 + 1], bl = at512.raw[o3 + 2];
    const isH = fUv[i * 2] / 65535 > 2 / 3 && fUv[i * 2 + 1] / 65535 > 0.5;
    if (isH) {
      const y = fPos[i * 3 + 1], z = fPos[i * 3 + 2];
      if (y > headTop - 0.06) add('hair', r, g, bl); else if (z > 0.06 && y < headTop - 0.1) add('skin', r, g, bl);
    } else if (fW[i * 4] > 200) { const cat = boneCat(fJ[i * 4]); if (cat) add(cat, r, g, bl); }
  }
  const hex = (k, d) => { const a = acc[k]; if (!a || !a[3]) return d; return ((Math.round(a[0] / a[3]) << 16) | (Math.round(a[1] / a[3]) << 8) | Math.round(a[2] / a[3])); };
  const colors = { skin: hex('skin', 0xd9a273), hair: hex('hair', 0x1d1611), top: hex('top', 0x808080), bottom: hex('bottom', 0x303030), shoe: hex('shoe', 0x202020) };
  console.log(`${id.padEnd(5)} ${dir.padEnd(20)} tris ${String(ntri).padStart(5)} (head ${hI.length / 3}) verts ${n}  h ${height.toFixed(2)} m  uvOut ${uvOut}  mats ${matNames.join(',')}`);
  return { file: `${id}.bin`, tex: hi ? { 512: `${id}_512.jpg`, 1024: `${id}_1024.jpg` } : { 512: `${id}_512.jpg` }, src: 'rocketbox/' + dir, sex, top, bottom, roles: roles.split(' '),
    verts: n, tris: ntri, headStart: bI.length, headCount: hI.length, layout, height: +height.toFixed(3), crown: +((height - headY) * f).toFixed(3), f: +f.toFixed(4), grip, colors, bones };
}

// ------------------------------------------------------------------------------------------------ clips
const N3 = 19 * 3, CH = N3 + 3;
const ORDER = [B.HIPS, B.SPINE, B.CHEST, B.NECK, B.HEAD, B.SHL, B.UAL, B.LAL, B.HAL, B.SHR, B.UAR, B.LAR, B.HAR, B.ULL, B.LLL, B.FTL, B.ULR, B.LLR, B.FTR];
/** Sample `clip` on `rootObj` (bone lookup by name) → Float32Array frames × CH in procedural local Euler + hips offset. */
function bakeClip(rootObj, clip, nameOf, fit, hipRef, legScale, { loco }) {
  const FPS = loco ? 30 : 15, dur = loco ? clip.duration : Math.min(clip.duration, 12);
  const mixer = new THREE.AnimationMixer(rootObj);
  const act = mixer.clipAction(clip); act.play();
  const bones = {};
  rootObj.traverse((o) => { for (const i of ORDER) if (o.name === nameOf(i)) bones[i] = o; });
  const frames = Math.max(2, Math.round(dur * FPS));
  const out = new Float32Array(frames * CH);
  const D = {}, q = new THREE.Quaternion(), e = new THREE.Euler(), inv = new THREE.Quaternion(), loc = new THREE.Quaternion();
  const hips = [], feet = [];
  for (let f = 0; f < frames; f++) {
    mixer.setTime((f / frames) * dur);
    rootObj.updateMatrixWorld(true);
    for (const i of ORDER) {
      bones[i].getWorldQuaternion(q);
      D[i] = q.clone().multiply(inv.copy(fit[i].A).invert());
      const par = procParent(i);
      loc.copy(par >= 0 ? inv.copy(D[par]).invert() : inv.identity()).multiply(D[i]);
      e.setFromQuaternion(loc, 'XYZ');
      out[f * CH + i * 3] = e.x; out[f * CH + i * 3 + 1] = e.y; out[f * CH + i * 3 + 2] = e.z;
    }
    hips.push(new THREE.Vector3().setFromMatrixPosition(bones[B.HIPS].matrixWorld));
    feet.push([new THREE.Vector3().setFromMatrixPosition(bones[B.FTL].matrixWorld), new THREE.Vector3().setFromMatrixPosition(bones[B.FTR].matrixWorld)]);
  }
  // hips offset: loops are in place; x / z about the mean, y against the standing reference (walk / run crouch a bit)
  const mean = hips.reduce((a, h) => a.add(h), new THREE.Vector3()).multiplyScalar(1 / frames);
  for (let f = 0; f < frames; f++) {
    const h = hips[f];
    out[f * CH + N3] = (h.x - mean.x) * legScale;
    out[f * CH + N3 + 1] = (h.y - (loco ? hipRef : mean.y)) * legScale;
    out[f * CH + N3 + 2] = (h.z - mean.z) * legScale;
  }
  const meta = { frames, fps: FPS, dur: +dur.toFixed(4) };
  if (loco) {
    // stance foot (lower one) slides back at the walking speed; phase0 = left foot furthest forward
    const sp = [];
    let best = -1e9, ph0 = 0;
    for (let f = 0; f < frames; f++) {
      const g = (f + 1) % frames, lower = feet[f][0].y < feet[f][1].y ? 0 : 1;
      const dz = (feet[g][lower].z - hips[g].z) - (feet[f][lower].z - hips[f].z);
      sp.push(-dz * frames / dur);
      const lead = (feet[f][0].z - feet[f][1].z);
      if (lead > best) { best = lead; ph0 = f / frames; }
    }
    sp.sort((a, b) => a - b);
    const speed = sp[Math.floor(sp.length * 0.6)] * legScale;
    meta.speed = +speed.toFixed(3); meta.stride = +(speed * dur).toFixed(3); meta.phase0 = +ph0.toFixed(4);
  }
  return { data: out, meta };
}

async function packClips(rbRef) {
  const list = {}, chunks = [];
  let off = 0;
  const push = (name, r) => { list[name] = { ...r.meta, offset: off }; chunks.push(Buffer.from(r.data.buffer)); off += r.data.length; console.log(`clip ${name.padEnd(8)} ${JSON.stringify(r.meta)}`); };
  const procHip = REST_SKELETON[B.ULL][2];
  // Mixamo locomotion (three.js Xbot)
  const xb = path.join(SRC, 'three', 'Xbot.glb');
  if (existsSync(xb)) {
    const g = await loadGLB(xb);
    const sk = []; g.scene.traverse((o) => { if (o.isSkinnedMesh) sk.push(o); });
    g.scene.updateMatrixWorld(true);
    const bind = new Map();
    const mxName = (n) => n.replace(/^mixamorig:?/, '');
    for (const m of sk) m.skeleton.bones.forEach((b, j) => { const nmx = mxName(b.name); if (!bind.has(nmx)) bind.set(nmx, m.skeleton.boneInverses[j].clone().invert()); });
    // bind may carry the armature's cm→m scale: strip it
    const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
    for (const [k, m] of bind) { m.decompose(_p, _q, _s); m.compose(_p, _q, new THREE.Vector3(1, 1, 1)); }
    const fit = restEquivalent(bind, 'mx');
    const hipRef = new THREE.Vector3().setFromMatrixPosition(bind.get('LeftUpLeg')).y;
    const hipsRef = new THREE.Vector3().setFromMatrixPosition(bind.get('Hips')).y;
    const legScale = procHip / hipRef;
    const nameOf = (i) => { let hit = null; g.scene.traverse((o) => { if (!hit && o.isBone && mxName(o.name) === CANON[i].mx) hit = o.name; }); return hit; };
    const names = {}; for (const i of ORDER) names[i] = nameOf(i);
    for (const [clipName, as] of [['walk', 'walk'], ['run', 'run'], ['idle', 'mx_idle']]) {
      const clip = g.animations.find((a) => a.name === clipName);
      if (clip) push(as, bakeClip(g.scene, clip, (i) => names[i], fit, hipsRef, legScale, { loco: clipName !== 'idle' }));
    }
  }
  // Rocketbox idles / talk (Biped): rest-equivalent rotations from a reference avatar of the same sex
  for (const [file, as, sexRef] of [['m_idle_neutral_01', 'idle_m', 'm'], ['f_idle_neutral_01', 'idle_f', 'f'], ['m_gestic_talk_neutral_01', 'talk_m', 'm'], ['f_gestic_talk_neutral_01', 'talk_f', 'f']]) {
    const fp = path.join(SRC, 'anims', file + '.fbx');
    if (!existsSync(fp) || !rbRef[sexRef]) continue;
    const obj = await loadFBX(fp);
    const clip = obj.animations && obj.animations[0];
    if (!clip) { console.log('no clip in', file); continue; }
    // the clip skeleton may be in centimetres: measure its own thigh height at t = 0
    let thighY = 0; obj.updateMatrixWorld(true); obj.traverse((o) => { if (o.name === 'Bip01_L_Thigh') thighY = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).y; });
    const legScale = procHip / (thighY > 0.2 ? thighY : new THREE.Vector3().setFromMatrixPosition(rbRef[sexRef].bind.get('Bip01_L_Thigh')).y);
    push(as, bakeClip(obj, clip, (i) => CANON[i].rb, rbRef[sexRef].fit, 0, legScale, { loco: false }));
  }
  await writeFile(path.join(OUT, 'clips.bin'), Buffer.concat(chunks));
  return { file: 'clips.bin', channels: CH, list };
}

// ------------------------------------------------------------------------------------------------ main
await mkdir(OUT, { recursive: true });
await MeshoptSimplifier.ready;
const idxFile = path.join(OUT, 'index.json');
const prev = existsSync(idxFile) ? JSON.parse(await readFile(idxFile, 'utf8')) : { avatars: {} };
const index = { version: 1, note: 'tools/pack-characters.mjs — see assets/CREDITS.md', avatars: only ? prev.avatars || {} : {}, clips: null };
for (const a of AVATARS) {
  if (only && !only.includes(a[0])) continue;
  if (!existsSync(path.join(SRC, 'rocketbox', a[1], a[1] + '.fbx'))) { console.log('missing source', a[1]); continue; }
  try { index.avatars[a[0]] = await packAvatar(a); } catch (err) { console.log('FAILED', a[0], err.message); }
}
// reference Biped fits for the Rocketbox clips
const rbRef = {};
for (const [sx, dir] of [['m', 'Male_Adult_07'], ['f', 'Female_Adult_01']]) {
  const fp = path.join(SRC, 'rocketbox', dir, dir + '.fbx');
  if (!existsSync(fp)) continue;
  const fbx = await loadFBX(fp);
  const bind = new Map(); let unit = 1;
  fbx.traverse((o) => { if (o.isSkinnedMesh) { o.geometry.computeBoundingBox(); if (o.geometry.boundingBox.max.y > 10) unit = 0.01; o.skeleton.bones.forEach((b, j) => { if (!bind.has(b.name)) bind.set(b.name, o.skeleton.boneInverses[j].clone().invert()); }); } });
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  for (const [k, m] of bind) { m.decompose(_p, _q, _s); m.compose(_p.multiplyScalar(unit), _q, new THREE.Vector3(1, 1, 1)); }
  rbRef[sx] = { bind, fit: restEquivalent(bind, 'rb') };
}
index.clips = await packClips(rbRef);
await writeFile(idxFile, JSON.stringify(index));
console.log('avatars', Object.keys(index.avatars).length, 'clips', Object.keys(index.clips.list).join(','));
