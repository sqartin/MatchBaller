// lod — central level-of-detail + HLOD (hierarchical LOD) manager. System 'lod' (game.lod), lateUpdate after the camera rig.
//
// One place decides which version of every big static thing is drawn, from camera distance / projected screen size,
// per-quality distance scales (LOD_PROFILES, keyed by game.quality.name) and hysteresis (no flicker at a boundary):
//   · building chunks (world/buildings.js, 200 m): near (full detail) → mid (no balconies / signs / roof clutter /
//     parapets, cheaper shader branch: no wall normal map, no grime fetch) → far shell (walls + roof) → HLOD.
//     near < detailDistance·0.7, mid < detailDistance·1.3 (detailDistance is already per preset).
//   · terrain chunks (world/terrain.js, 200 m): lane markings / zebras / painted arrows are sorted to the end of each
//     chunk's index buffer (terrainBuild.js) and dropped with a draw range beyond markDist (0.4 × drawDistance).
//   · landmarks (world/landmarks.js: mosques, towers, bridge towers, fortresses, …): a simplified far mesh per landmark
//     (vertex clustering on a grid scaled to the landmark size, normals bucketed per octant so flat faces stay flat:
//     domes / minarets keep their silhouette with a fraction of the segments), swapped in when the landmark covers
//     fewer than profile.lmPx pixels (and at the latest at the HLOD distance).
//   · HLOD (hierarchy of 400 m → 800 m → 1600 m nodes, built lazily at load time, time-sliced to 2–4 ms per frame):
//     every node owns merged proxies of what lies in it — bld = the far shells of its building chunks (same facade
//     material), ter = its terrain without markings (terrain material; 400 m level only), lm = its simplified
//     landmarks (landmark material, world space). Because a proxy is exactly the far version of its members, a node
//     takes over as soon as ALL its members would be drawn in their far version anyway: bld beyond the mid → far
//     distance, ter beyond the marking distance, lm beyond the largest landmark far distance inside. The largest
//     active node wins (a parent hides its children), so a far district is 1 draw call per type instead of 4 chunks
//     + 4 terrain chunks + n landmarks. No popping: proxy and members are identical geometry with the same material.
//     Building proxies stay visible up to profile.skyline metres (beyond the fog far plane they are faint, fog-capped
//     silhouettes that reach full fog at 0.85 × skyline — atmoSkyCap, skyAtmo.js — so the cut is invisible), so the
//     skyline across the strait is there — also on potato, where the per-chunk path hid every building beyond 260 m.
//     (Fog pass: skyline pulled in from 1100 / 1300 / 1700 / 2100 / 2400 m to ~2 × drawDistance after the map fill
//     quadrupled the buildings; far shells never cast shadows.) Landmark proxies have no distance limit (as before), terrain stops at drawDistance.
//     L1 terrain proxies keep the markings (sorted last, dropped by draw range beyond the marking distance), so terrain
//     merges into 400 m cells early (0.15 × drawDistance; profile.terMerge (potato / low): always, also the cell under the
//     camera — 1 draw per 400 m instead of 4 chunks); there are no bigger terrain nodes. The mountain
//     backdrop strips (always drawn) are merged once per side.
//   · vehicles (entities/vehicles.js): LOD0 / LOD1 as before; LOD2 (one box-ish paint mesh, no contact blob) beyond
//     profile.veh2 m.  characters: hidden beyond profile.charHide × drawDistance, animation at ~4 Hz beyond
//     profile.charFreeze m.  props (world/props.js): trees beyond profile.treeImp m become crossed-quad impostors
//     (one InstancedMesh for every tree kind), tiny props are dropped below profile.pxMin pixels (screen size).
//     particles (fx/particles.js): spawn counts fade out between fxNear and fxFar × drawDistance; decals fade out by
//     view distance in their shader.
// Culling: every proxy / mid / far mesh is registered with core/culling.js (frustum + Hi-Z occlusion, addStatic).
// Streaming (wave 3, world/streaming.js): building near / mid meshes exist only near the camera (chunk.near / chunk.mid
//   null otherwise, chunk.ver bumps on change): a chunk whose wanted level is not built yet shows the next coarser one
//   (mid → far). L1 terrain proxies are merged on demand (one per frame at most) when their node comes within
//   drawDistance + 60 m and released (CPU + GPU) beyond + 300 m, so terrain memory follows the camera; building far
//   shells, building / landmark HLOD proxies and landmark far meshes are resident (they are the skyline).
//
// API (game.lod)
//   enabled                       LOD / HLOD on (default true). setEnabled(false) restores the legacy per-chunk paths
//   ready                         proxies built and LOD in charge
//   profile                       current LOD_PROFILES entry (follows game.quality)
//   stats { ms, buildMs, nodes [L1, L2, L3], shown { bld [L1, L2, L3], ter [..], lm [..] }, bldNear, bldMid, bldFar,
//           lmNear, lmFar, terNear, terFar, proxyTris, lmFarTris, lmNearTris, ready }
//   manages(kind)                 true when the lod system drives 'buildings' | 'terrain' | 'landmarks' visibility now
//   select(prev, d, edges)        level index for distance d over ascending edges with the profile hysteresis
//   screenPx(size, dist)          projected size in CSS pixels of an object of `size` metres at `dist` metres
//   distForPx(size, px)           distance at which an object of `size` metres covers `px` pixels
//   fxFactor(x, y, z)             0..1 particle spawn multiplier by camera distance
//   vehLod2Dist(), charHideDist(), charFreezeDist(), treeImpostorDist()   per-profile distances (metres)
//   levels                        HLOD nodes per level [L1[], L2[], L3[]] (read-only, diagnostics)
//   invalidate()                  re-evaluate every level on the next frame (camera jumps are caught by the 1.5 m rule)
//   → event 'lod:changed' (api) after setEnabled (props re-apply their radii / impostors)
// Helpers: simplifyCluster(geometry, cellSize) → BufferGeometry (position / normal / color / aux kept), mergeGeometries;
//   simplifyClusterGen / mergeGeometriesGen: the same as generators (yield every few thousand vertices).
// CPU (perf pass): the HLOD build and the on-demand terrain proxies run as generator jobs sliced into ≈ 0.2 ms steps under
//   a per-quality frame budget (BUILD_MS: potato 2 ms … ultra 4 ms; no single 30–50 ms merge on a phone any more); the
//   per-frame level evaluation (apply) only runs when the camera moved ≥ 1.5 m, every 8th frame (streamed chunk versions)
//   or after invalidate() / quality / resize / lod changes. stats.applies counts evaluations.
import * as THREE from 'three';

export const LOD_PROFILES = Object.freeze({
  potato: { terMerge: true, scale: 0.6, pxMin: 5, hyst: 0.12, near: 0.7, mid: 1.3, hlod: 0.5, skyline: 520, lmPx: 70, veh2: 40, charHide: 0.42, charFreeze: 45, fxNear: 0.3, fxFar: 0.6, treeImp: 45, mark: 0.4 },
  low: { terMerge: true, scale: 0.75, pxMin: 4, hyst: 0.1, near: 0.7, mid: 1.3, hlod: 0.58, skyline: 640, lmPx: 56, veh2: 55, charHide: 0.5, charFreeze: 60, fxNear: 0.33, fxFar: 0.66, treeImp: 60, mark: 0.4 },
  medium: { scale: 1, pxMin: 3, hyst: 0.1, near: 0.7, mid: 1.3, hlod: 0.7, skyline: 980, lmPx: 44, veh2: 80, charHide: 0.6, charFreeze: 90, fxNear: 0.38, fxFar: 0.75, treeImp: 90, mark: 0.42 },
  high: { scale: 1.25, pxMin: 2, hyst: 0.08, near: 0.7, mid: 1.3, hlod: 0.8, skyline: 1350, lmPx: 32, veh2: 110, charHide: 0.6, charFreeze: 130, fxNear: 0.42, fxFar: 0.8, treeImp: 130, mark: 0.45 },
  ultra: { scale: 1.5, pxMin: 1.5, hyst: 0.08, near: 0.7, mid: 1.3, hlod: 0.88, skyline: 1750, lmPx: 24, veh2: 140, charHide: 0.6, charFreeze: 170, fxNear: 0.45, fxFar: 0.85, treeImp: 170, mark: 0.5 },
});
export function lodProfile(q) { return LOD_PROFILES[q && q.name] || LOD_PROFILES.medium; }

const LEVELS = [400, 800, 1600];   // HLOD node sizes (m)
const TYPES = ['bld', 'ter', 'lm'];
const BUILD_MS = { potato: 2, low: 2.5, medium: 3, high: 4, ultra: 4 };   // time box per frame (ms) while proxies are built (jobs are generators sliced into ≈ 0.2 ms steps)

// ------------------------------------------------------------------------------------------- geometry helpers
/**
 * Vertex-clustering simplification: vertices snap to a grid of `cell` metres (and to one of 8 normal octants, so the
 * faces of a box or the facets of a minaret do not average into one smooth blob); triangles that collapse are dropped.
 * Keeps position, normal, color, aux (whichever exist). Returns a new indexed BufferGeometry.
 */
export function simplifyCluster(g, cell) { return drain(simplifyClusterGen(g, cell)); }
/** Drive a generator job to completion; returns its return value. */
function drain(it) { for (;;) { const r = it.next(); if (r.done) return r.value; } }
const SLICE = 6000;                 // vertices / indices per generator step (≈ 0.1–0.3 ms on a phone)
/** simplifyCluster as a generator: yields every SLICE vertices / triangles (time-sliced HLOD build), returns the geometry. */
export function* simplifyClusterGen(g, cell) {
  const P = g.attributes.position, N = g.attributes.normal, Cc = g.attributes.color, A = g.attributes.aux;
  const n = P.count, inv = 1 / cell;
  const map = new Map(), rep = new Int32Array(n);
  let m = 0;
  const acc = { p: [], n: [], c: [], a: [], k: [] };
  for (let i = 0; i < n; i++) {
    if (i % SLICE === SLICE - 1) yield;
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const nx = N ? N.getX(i) : 0, ny = N ? N.getY(i) : 1, nz = N ? N.getZ(i) : 0;
    const oct = (nx > 0.2 ? 1 : nx < -0.2 ? 2 : 0) + (ny > 0.2 ? 3 : ny < -0.2 ? 6 : 0) + (nz > 0.2 ? 9 : nz < -0.2 ? 18 : 0);
    const key = (((Math.floor(x * inv) + 16384) * 32768 + (Math.floor(y * inv) + 16384)) * 32768 + (Math.floor(z * inv) + 16384)) * 27 + oct;
    let r = map.get(key);
    if (r === undefined) { r = m++; map.set(key, r); acc.p.push(0, 0, 0); acc.n.push(0, 0, 0); acc.c.push(0, 0, 0); acc.a.push(0); acc.k.push(0); }
    rep[i] = r;
    acc.p[r * 3] += x; acc.p[r * 3 + 1] += y; acc.p[r * 3 + 2] += z;
    acc.n[r * 3] += nx; acc.n[r * 3 + 1] += ny; acc.n[r * 3 + 2] += nz;
    if (Cc) { acc.c[r * 3] += Cc.getX(i); acc.c[r * 3 + 1] += Cc.getY(i); acc.c[r * 3 + 2] += Cc.getZ(i); }
    if (A) acc.a[r] += A.getX(i);
    acc.k[r]++;
  }
  const pos = new Float32Array(m * 3), nor = new Float32Array(m * 3), col = Cc ? new Float32Array(m * 3) : null, aux = A ? new Float32Array(m) : null;
  for (let r = 0; r < m; r++) {
    const k = 1 / acc.k[r];
    pos[r * 3] = acc.p[r * 3] * k; pos[r * 3 + 1] = acc.p[r * 3 + 1] * k; pos[r * 3 + 2] = acc.p[r * 3 + 2] * k;
    const nx = acc.n[r * 3], ny = acc.n[r * 3 + 1], nz = acc.n[r * 3 + 2], l = Math.hypot(nx, ny, nz) || 1;
    nor[r * 3] = nx / l; nor[r * 3 + 1] = ny / l; nor[r * 3 + 2] = nz / l;
    if (col) { col[r * 3] = acc.c[r * 3] * k; col[r * 3 + 1] = acc.c[r * 3 + 1] * k; col[r * 3 + 2] = acc.c[r * 3 + 2] * k; }
    if (aux) aux[r] = acc.a[r] * k;
  }
  const idx = g.index ? g.index.array : null, tn = idx ? idx.length / 3 : n / 3;
  const out = [];
  const seen = new Set();
  for (let t = 0; t < tn; t++) {
    if (t % SLICE === SLICE - 1) yield;
    const a = rep[idx ? idx[t * 3] : t * 3], b = rep[idx ? idx[t * 3 + 1] : t * 3 + 1], c = rep[idx ? idx[t * 3 + 2] : t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    // drop exact duplicates (same three clusters, any rotation)
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mi = a + b + c - lo - hi;
    const dk = (lo * 2097152 + mi) * 2097152 + hi;
    if (m < 2097152 && seen.has(dk)) continue;
    seen.add(dk);
    out.push(a, b, c);
  }
  const res = new THREE.BufferGeometry();
  res.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  res.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (col) res.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (aux) res.setAttribute('aux', new THREE.BufferAttribute(aux, 1));
  res.setIndex(new THREE.BufferAttribute(m > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1));
  yield* boundsGen(res);
  return res;
}

/**
 * Merge geometries that share attribute layouts into one indexed geometry. parts: [{ geometry, matrix?, count? }]
 * (count = number of index entries to take from the start, default all). Attributes keep their array type /
 * normalisation; positions (and normals, when float) are transformed by matrix. Returns null when empty.
 */
const _bv = new THREE.Vector3();
/** computeBoundingBox + computeBoundingSphere of a (position-only, non-morphed) geometry, sliced: same results. */
function* boundsGen(g) {
  const P = g.attributes.position, n = P.count;
  const box = g.boundingBox || (g.boundingBox = new THREE.Box3());
  box.makeEmpty();
  for (let i = 0; i < n; i++) { if (i % (SLICE * 2) === SLICE * 2 - 1) yield; box.expandByPoint(_bv.fromBufferAttribute(P, i)); }
  const sph = g.boundingSphere || (g.boundingSphere = new THREE.Sphere());
  box.getCenter(sph.center);
  let maxSq = 0;
  for (let i = 0; i < n; i++) { if (i % (SLICE * 2) === SLICE * 2 - 1) yield; maxSq = Math.max(maxSq, sph.center.distanceToSquared(_bv.fromBufferAttribute(P, i))); }
  sph.radius = Math.sqrt(maxSq);
}
export function mergeGeometries(parts, names) { return drain(mergeGeometriesGen(parts, names)); }
/** mergeGeometries as a generator (yields every ~SLICE vertices / indices), returns the geometry (or null). */
export function* mergeGeometriesGen(parts, names) {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.geometry.attributes.position.count; ni += p.count ?? (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count); }
  if (!nv || !ni) return null;
  const g0 = parts[0].geometry, out = new THREE.BufferGeometry();
  const arrays = {};
  for (const nm of names) {
    const a = g0.attributes[nm]; if (!a) continue;
    arrays[nm] = { arr: new a.array.constructor(nv * a.itemSize), size: a.itemSize, norm: a.normalized };
    yield;                                            // (big HLOD merges: tens of MB zero-filled per attribute)
  }
  const index = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  yield;
  const _v = new THREE.Vector3(), _n = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const p of parts) {
    const g = p.geometry, cnt = g.attributes.position.count, M = p.matrix || null;
    if (M) _n.getNormalMatrix(M);
    for (const nm in arrays) {
      const src = g.attributes[nm], dst = arrays[nm];
      if (!src) continue;
      if (M && nm === 'position') {
        for (let i = 0; i < cnt; i++) { if (i % SLICE === SLICE - 1) yield; _v.fromBufferAttribute(src, i).applyMatrix4(M); dst.arr[(vo + i) * 3] = _v.x; dst.arr[(vo + i) * 3 + 1] = _v.y; dst.arr[(vo + i) * 3 + 2] = _v.z; }
      } else if (M && nm === 'normal' && !src.normalized) {
        for (let i = 0; i < cnt; i++) { if (i % SLICE === SLICE - 1) yield; _v.fromBufferAttribute(src, i).applyMatrix3(_n).normalize(); dst.arr[(vo + i) * 3] = _v.x; dst.arr[(vo + i) * 3 + 1] = _v.y; dst.arr[(vo + i) * 3 + 2] = _v.z; }
      } else { dst.arr.set(src.array.subarray(0, cnt * dst.size), vo * dst.size); if (cnt > SLICE * 4) yield; }
    }
    const take = p.count ?? (g.index ? g.index.count : cnt);
    if (g.index) { const ia = g.index.array; for (let i = 0; i < take; i++) { if (i % (SLICE * 4) === SLICE * 4 - 1) yield; index[io + i] = ia[i] + vo; } }
    else for (let i = 0; i < take; i++) index[io + i] = i + vo;
    vo += cnt; io += take;
    yield;
  }
  for (const nm in arrays) out.setAttribute(nm, new THREE.BufferAttribute(arrays[nm].arr, arrays[nm].size, arrays[nm].norm));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  yield* boundsGen(out);
  return out;
}

/** Fog-factor cap of the skyline materials (HLOD proxies, landmark far meshes): beyond the fog far plane they keep up to
 *  1 − SKYLINE_FOG_CAP of their own colour instead of turning into flat fog-coloured cut-outs (the far shore read as
 *  saturated blue boxes on potato / low, whose fog ends at a few hundred metres). Identical to the source material below
 *  the cap. Wave 3 fog pass: the cap is atmoSkyCap() (world/skyAtmo.js, driven by sky.js from fog.far and
 *  profile.skyline): it rises to 1 with distance, so a proxy is fully fogged (invisible against the sky dome's haze band)
 *  before it is dropped at profile.skyline, and with low height, so building bases sink into the ground haze where the
 *  terrain beyond the draw distance is not drawn. */
export const SKYLINE_FOG_CAP = 0.8;
const skyMats = new WeakMap();
/** A copy of `base` whose (atmosphere / legacy) fog factors are capped at SKYLINE_FOG_CAP; cached per base material. */
export function skylineMaterial(base, tag) {
  if (!base) return base;
  let m = skyMats.get(base);
  if (m) return m;
  m = base.clone();
  if (base.defines) m.defines = { ...base.defines };
  const inner = base.onBeforeCompile, key = base.customProgramCacheKey ? base.customProgramCacheKey.bind(base) : null;
  m.onBeforeCompile = (sh, r) => {
    if (inner) inner.call(m, sh, r);
    let chunk = THREE.ShaderChunk.fog_fragment, n = 0;
    // atmoSkyCap() exists where the atmosphere chunks are installed (skyAtmo.js); else the constant cap
    const cap = chunk.includes('vAtmoW') && THREE.ShaderChunk.fog_pars_fragment.includes('atmoSkyCap') ? 'atmoSkyCap()' : SKYLINE_FOG_CAP.toFixed(3);
    chunk = chunk.replace(/float fogFactor = ([^;]+);/g, (a, e) => { n++; return 'float fogFactor = min( ' + e + ', ' + cap + ' );'; });
    chunk = chunk.replace(/float aHf = ([^;]+);/, (a, e) => { n++; return 'float aHf = min( ' + e + ', ' + cap + ' );'; });
    if (n) sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', chunk);
  };
  m.customProgramCacheKey = () => (key ? key() : base.type + (inner ? inner.toString().length : 0)) + '-skyline-' + tag;
  skyMats.set(base, m);
  return m;
}

const triCount = (g) => (g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0);


// ------------------------------------------------------------------------------------------- system
export function createLod(game) {
  const stats = {
    ms: 0, buildMs: 0, nodes: [0, 0, 0], shown: { bld: [0, 0, 0], ter: [0, 0, 0], lm: [0, 0, 0] },
    bldNear: 0, bldMid: 0, bldFar: 0, lmNear: 0, lmFar: 0, terNear: 0, terFar: 0, proxyTris: 0, lmFarTris: 0, lmNearTris: 0, ready: false, terProxies: 0, terBuildMs: 0, applies: 0, stepMax: 0, stepAt: 0,
  };
  const levels = [[], [], []], maps = [new Map(), new Map(), new Map()];
  const bChunks = [], tChunks = [], lmItems = [], hills = [];   // hills: { mesh (merged), parts: [original meshes] }
  let jobs = null, ready = false, failed = false, group = null, pxPerRad = 400, frame = 0;
  const mats = { bld: null, ter: null, lm: null };
  const ATTRS = { bld: ['position', 'normal', 'uv', 'aSuv', 'color', 'aFx'], ter: ['position', 'normal', 'aTint', 'aMat'], lm: ['position', 'normal', 'color', 'aux'] };
  const proxyMeshes = [];

  const q = () => game.quality || {};
  const P = () => lodProfile(q());
  const W = () => (game.world && !game.world.isStub ? game.world : null);

  function nodeAt(lv, x, z) {
    const s = LEVELS[lv], ix = Math.floor(x / s), iz = Math.floor(z / s), key = ix * 10007 + iz;
    let n = maps[lv].get(key);
    if (!n) {
      n = { lv, ix, iz, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, parent: null, kids: [], bld: [], ter: [], lm: [],
        mesh: { bld: null, ter: null, lm: null }, act: { bld: false, ter: false, lm: false }, cov: { bld: false, ter: false, lm: false }, d: 0, lmT: 0 };
      maps[lv].set(key, n); levels[lv].push(n);
    }
    return n;
  }
  const grow = (c, x0, z0, x1, z1) => { if (x0 < c.x0) c.x0 = x0; if (z0 < c.z0) c.z0 = z0; if (x1 > c.x1) c.x1 = x1; if (z1 > c.z1) c.z1 = z1; };
  function proxy(geo, type, lv) {
    if (!geo || !mats[type]) return null;
    const m = new THREE.Mesh(geo, mats[type]);
    m.name = 'hlod' + (lv + 1) + '-' + type; m.matrixAutoUpdate = false; m.castShadow = false; m.receiveShadow = lv === 0; m.visible = false;
    m.userData.skyline = type !== 'ter';     // skyline material: core/culling.js drops it once fully fogged (ATMO.sky.y)
    group.add(m); proxyMeshes.push(m);
    stats.proxyTris += triCount(geo);
    return m;
  }

  // ------------------------------------------------------------------------------------------- build (lazy, time-boxed)
  function planJobs() {
    const w = W();
    const bld = w && w.buildings && !w.buildings.isStub ? w.buildings : null;
    const ter = w && w.terrain && !w.terrain.isStub ? w.terrain : null;
    const lms = w && w.landmarks && !w.landmarks.isStub ? w.landmarks : null;
    const list = [];
    list.push(() => {
      group = new THREE.Group(); group.name = 'hlod'; group.matrixAutoUpdate = false;
      game.scene.add(group);
      if (bld && bld.chunks && bld.chunks.length && 'mid' in bld.chunks[0]) {
        mats.bld = skylineMaterial(bld.farMaterial || bld.material, 'bld');
        for (const c of bld.chunks) {
          const cell = nodeAt(0, (c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2);
          const it = { chunk: c, cell, level: -1, ver: -1 };
          // far shells only ever draw beyond the mid distance (> shadowDistance on every preset): keep them out of the
          // shadow pass (fog pass / map-fill follow-up — 4× the buildings)
          if (c.far) c.far.castShadow = false;
          cell.bld.push(it); grow(cell, c.minX, c.minZ, c.maxX, c.maxZ); bChunks.push(it);
        }
      }
      if (ter && ter.chunks) {
        // mountain backdrop strips (always drawn): merged once per side, N / S / E / W
        const sides = new Map();
        for (const c of ter.chunks) {
          const mm = /^terrain:hill([NSEW])/.exec(c.mesh.name);
          if (!c.backdrop || !mm) continue;
          const k = mm[1] + ':' + c.mesh.material.uuid;
          if (!sides.has(k)) sides.set(k, []);
          sides.get(k).push(c.mesh);
        }
        for (const list of sides.values()) {
          if (list.length < 2) continue;
          const g = mergeGeometries(list.map((m) => ({ geometry: m.geometry })), ATTRS.ter);
          if (!g) continue;
          const m = new THREE.Mesh(g, list[0].material);
          m.name = 'hlod-hills'; m.matrixAutoUpdate = false; m.receiveShadow = list[0].receiveShadow; m.castShadow = false; m.visible = false;
          group.add(m); proxyMeshes.push(m);
          hills.push({ mesh: m, parts: list });
        }
        for (const c of ter.chunks) {
          if (c.backdrop || !/^terrain:-?\d+,-?\d+$/.test(c.mesh.name) || !(c.farCount >= 0)) continue;
          mats.ter = mats.ter || c.mesh.material;
          if (c.mesh.material !== mats.ter) continue;
          const bb = c.mesh.geometry.boundingBox || (c.mesh.geometry.computeBoundingBox(), c.mesh.geometry.boundingBox);
          const cell = nodeAt(0, c.cx, c.cz);
          const it = { chunk: c, cell, x0: bb.min.x, z0: bb.min.z, x1: bb.max.x, z1: bb.max.z, far: false };
          cell.ter.push(it); grow(cell, bb.min.x, bb.min.z, bb.max.x, bb.max.z); tChunks.push(it);
        }
      }
    });
    if (lms && typeof lms.lodMeshes === 'function') {
      list.push(() => {
        mats.lm = skylineMaterial(lms.material || null, 'lm');
        for (const m of lms.lodMeshes()) {
          m.updateWorldMatrix(true, false);
          const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
          const s = g.boundingSphere.clone().applyMatrix4(m.matrixWorld);
          const bb = (g.boundingBox || (g.computeBoundingBox(), g.boundingBox)).clone().applyMatrix4(m.matrixWorld);
          const cell = nodeAt(0, s.center.x, s.center.z);
          const it = { mesh: m, far: null, cell, x0: bb.min.x, z0: bb.min.z, x1: bb.max.x, z1: bb.max.z, r: s.radius, level: -1, farD: 0 };
          cell.lm.push(it); grow(cell, bb.min.x, bb.min.z, bb.max.x, bb.max.z); lmItems.push(it);
          stats.lmNearTris += triCount(g);
          list.push(function* () {
            const fg = yield* simplifyClusterGen(g, Math.min(3, Math.max(0.5, s.radius / 22)));
            const fm = new THREE.Mesh(fg, skylineMaterial(m.material, 'lm'));
            fm.name = 'lm-far'; fm.matrixAutoUpdate = false; fm.matrix.copy(m.matrix); fm.matrixWorld.copy(m.matrixWorld);
            fm.castShadow = false; fm.receiveShadow = true; fm.visible = false; fm.userData.skyline = true;
            m.parent.add(fm);
            it.far = fm; stats.lmFarTris += triCount(fg);
          });
        }
      });
    }
    // hierarchy + proxies (after the landmark far meshes exist), bottom-up
    list.push(() => {
      for (let lv = 1; lv < LEVELS.length; lv++) {
        for (const c of levels[lv - 1]) {
          const p = nodeAt(lv, (c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2);
          c.parent = p; p.kids.push(c); grow(p, c.x0, c.z0, c.x1, c.z1);
        }
      }
      for (let lv = 0; lv < LEVELS.length; lv++) for (const n of levels[lv]) list.push(() => buildNode(n, false));
      list.push(finish);
    });
    return list;
  }

  /** Geometry that stands for node k: its own proxy, else its children's (a parent covers every descendant). */
  function collect(k, type) { return k.mesh[type] ? [k.mesh[type].geometry] : k.kids.flatMap((c) => collect(c, type)); }
  /** Generator job: the proxies of node n (terOnly: just the on-demand L1 terrain proxy, see terJobs). */
  /** Can a level-lv node's bld / lm proxy ever be shown with the current profile? (apply: active only when
   *  d + size/2 < skyline and d beyond the far threshold — big nodes never qualify on the short potato / low skylines) */
  function canShow(lv, type) {
    if (lv === 0) return true;
    const Q = q(), pr = P(), dd = Q.drawDistance || 480, detail = Q.detailDistance || 130, sky = Q.viewCap ? dd : Math.max(pr.skyline, dd);
    const t = type === 'bld' ? detail * pr.mid : 60;
    return t * (1 - pr.hyst) < sky - LEVELS[lv] * 0.5;
  }
  function* buildNode(n, terOnly, only = null) {
    for (const type of TYPES) {
      if (terOnly && type !== 'ter') continue;        // on-demand terrain proxy (terBuild)
      if (only && type !== only) continue;
      if (!terOnly && n.lv > 0 && type !== 'ter' && !canShow(n.lv, type)) { n.skip = n.skip || {}; n.skip[type] = true; continue; }   // built later if the quality changes (lateJobs)
      if (type === 'ter' && n.lv > 0) continue;       // terrain: 400 m nodes only (bigger ones drew too much off-screen / beyond-fog ground)
      let parts;
      if (n.lv === 0) {
        if (type === 'bld') parts = n.bld.map((it) => ({ geometry: it.chunk.far.geometry }));
        else if (type === 'ter') {
          // full terrain incl. markings: all marking-free parts first, then every chunk's markings → farCount
          if (!n.ter.length) continue;
          if (!terOnly) { n.terLazy = true; continue; }      // merged on demand near the camera (see terJobs)
          const g = yield* mergeGeometriesGen(n.ter.map((it) => ({ geometry: it.chunk.mesh.geometry })), ATTRS.ter);
          if (!g) continue;
          const ia = g.index.array, keep = [], marks = [];
          let off = 0, vo = 0;
          for (const it of n.ter) {
            const gc = it.chunk.mesh.geometry, cnt = gc.index.count;
            for (let k = 0; k < cnt; k++) { if (k % (SLICE * 4) === SLICE * 4 - 1) yield; (k < it.chunk.farCount ? keep : marks).push(ia[off + k]); }
            off += cnt; vo += gc.attributes.position.count;
          }
          yield;
          n.terFarCount = keep.length; n.terFar = false; g.userData.farCount = keep.length;
          ia.set(keep, 0); ia.set(marks, keep.length);
          n.mesh.ter = proxy(g, 'ter', 0);
          continue;
        }
        else parts = n.lm.filter((it) => it.far).map((it) => ({ geometry: it.far.geometry, matrix: it.mesh.matrixWorld }));
      } else parts = n.kids.flatMap((k) => collect(k, type)).map((g) => ({ geometry: g, count: type === 'ter' && g.userData.farCount >= 0 ? g.userData.farCount : undefined }));
      if (n.lv > 0 && parts.length < 2) continue;          // a parent with one child would just duplicate it
      if (parts.length) n.mesh[type] = proxy(yield* mergeGeometriesGen(parts, ATTRS[type]), type, n.lv);
      if (n.skip) n.skip[type] = false;
    }
  }
  /** After a quality change: build the skipped big-node proxies that can now be shown (bottom-up, time-sliced). */
  const lateJobs = [];
  function planLate() {
    for (let lv = 1; lv < LEVELS.length; lv++) for (const n of levels[lv]) {
      if (!n.skip) continue;
      for (const type of ['bld', 'lm']) if (n.skip[type] && !n.mesh[type] && canShow(lv, type)) {
        n.skip[type] = false;
        lateJobs.push(function* () {
          yield* buildNode(n, false, type);
          const m = n.mesh[type], cul = game.culling && !game.culling.isStub && typeof game.culling.addStatic === 'function' ? game.culling : null;
          if (m && cul) cul.addStatic(m, { kind: 'hlod' });
          dirty = true;
        });
      }
    }
  }
  let lateCur = null;
  function lateStep(B) {
    const t0 = performance.now();
    while (performance.now() - t0 < B) {
      if (!lateCur) { if (!lateJobs.length) return; lateCur = lateJobs.shift()(); }
      if (lateCur.next().done) lateCur = null;
    }
  }

  // ---- on-demand L1 terrain proxies (generator jobs: sliced into the per-frame build budget like the initial build)
  const terQueue = [];
  let terJob = null, terNode = null;
  function terDone(n) {
    const m = n.mesh.ter;
    if (m) {
      n.terFar = false;
      const cul = game.culling && !game.culling.isStub && typeof game.culling.addStatic === 'function' ? game.culling : null;
      if (cul && ready) cul.addStatic(m, { kind: 'hlod' });
      stats.terProxies++;
      dirty = true;
    }
  }
  function terRelease(n) {
    const m = n.mesh.ter; if (!m) return;
    const cul = game.culling && !game.culling.isStub && typeof game.culling.removeStatic === 'function' ? game.culling : null;
    if (cul) cul.removeStatic(m);
    if (m.parent) m.parent.remove(m);
    const i = proxyMeshes.indexOf(m); if (i >= 0) { proxyMeshes[i] = proxyMeshes[proxyMeshes.length - 1]; proxyMeshes.pop(); }
    stats.proxyTris -= triCount(m.geometry);
    m.geometry.dispose();
    n.mesh.ter = null; n.act.ter = false; stats.terProxies--;
  }
  function terJobs(terMax) {
    const L = levels[0];
    for (let i = 0; i < L.length; i++) {
      const n = L[i];
      if (!n.terLazy || n === terNode) continue;
      if (!n.mesh.ter && !n.terQ && n.d < terMax + 60) { n.terQ = true; terQueue.push(n); }
      else if (n.mesh.ter && n.d > terMax + 300) terRelease(n);
    }
  }
  /** Advance the on-demand terrain proxy builds within `budget` ms (nearest queued node first). */
  function terStep(budget, terMax) {
    const t0 = performance.now();
    while (performance.now() - t0 < budget) {
      if (!terJob) {
        if (!terQueue.length) return;
        let bi = 0; for (let i = 1; i < terQueue.length; i++) if (terQueue[i].d < terQueue[bi].d) bi = i;
        const n = terQueue[bi]; terQueue[bi] = terQueue[terQueue.length - 1]; terQueue.pop(); n.terQ = false;
        if (n.mesh.ter || n.d >= terMax + 120) continue;
        terNode = n; terJob = buildNode(n, true); stats.terBuildT0 = performance.now(); stats.terBuildWork = 0;
      }
      const a = performance.now();
      const r = terJob.next();
      stats.terBuildWork += performance.now() - a;
      if (r.done) { const n = terNode; terJob = null; terNode = null; terDone(n); stats.terBuildMs = Math.max(stats.terBuildMs || 0, stats.terBuildWork); }
    }
  }

  function finish() {
    // culling: proxies + landmark far meshes are frustum / occlusion tested like the chunks they stand for
    const cul = game.culling && !game.culling.isStub && typeof game.culling.addStatic === 'function' ? game.culling : null;
    if (cul) {
      for (const m of proxyMeshes) cul.addStatic(m, { kind: 'hlod' });
      for (const it of lmItems) if (it.far) cul.addStatic(it.far, { kind: 'landmark' });
    }
    for (let lv = 0; lv < LEVELS.length; lv++) stats.nodes[lv] = levels[lv].length;
    ready = true; stats.ready = true;
  }

  let cur = null;                  // generator job in progress
  // menu backdrop (before play): hitches do not matter there, so the HLOD build gets a bigger slice and the skyline is
  // complete sooner; in play the per-quality budget keeps every frame smooth
  const budget = () => (game.mode === 'menu' || game.mode === 'boot' ? 8 : BUILD_MS[q().name] || 3);
  function buildStep() {
    if (!jobs) {
      const w = W();
      if (!w || !w.buildings || w.buildings.isStub || !w.buildings.chunks) { failed = true; return; }
      jobs = planJobs();
    }
    const t0 = performance.now(), B = budget();
    while (performance.now() - t0 < B) {
      try {
        const a = performance.now();
        if (cur) { if (cur.next().done) cur = null; }
        else if (!jobs.length) break;
        else { const r = jobs.shift()(); if (r && typeof r.next === 'function') cur = r; }
        const d = performance.now() - a; if (d > stats.stepMax) { stats.stepMax = d; stats.stepAt = jobs.length; }
      } catch (err) { failed = true; cur = null; game._report && game._report('lod', 'build', err); jobs.length = 0; return; }
    }
    stats.buildMs += performance.now() - t0;
  }

  // ------------------------------------------------------------------------------------------- per frame
  let camX = 0, camY = 0, camZ = 0, dirty = true, lastApply = -1e9;
  const APPLY_MOVE = 1.5, APPLY_FRAMES = 8;
  function boxDist(o) {
    const dx = camX < o.x0 ? o.x0 - camX : camX > o.x1 ? camX - o.x1 : 0;
    const dz = camZ < o.z0 ? o.z0 - camZ : camZ > o.z1 ? camZ - o.z1 : 0;
    return Math.sqrt(dx * dx + dz * dz);
  }
  function boxDist4(c) {
    const dx = camX < c.minX ? c.minX - camX : camX > c.maxX ? camX - c.maxX : 0;
    const dz = camZ < c.minZ ? c.minZ - camZ : camZ > c.maxZ ? camZ - c.maxZ : 0;
    return Math.sqrt(dx * dx + dz * dz);
  }
  function select(prev, d, edges) {
    const h = P().hyst;
    let lvl = 0;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      // moving outwards needs d beyond e·(1+h); staying out needs d beyond e·(1−h)
      const thr = prev > i ? e * (1 - h) : e * (1 + h);
      if (d > thr) lvl = i + 1; else break;
    }
    return lvl;
  }
  const setVis = (m, v) => { if (m && m.visible !== v) m.visible = v; };
  const E3 = [0, 0, 0], E1 = [0];
  const hy = (on, d, T, h) => (on ? d > T * (1 - h) : d > T * (1 + h));

  function apply() {
    const Q = q(), pr = P(), h = pr.hyst;
    const dd = Q.drawDistance || 480, detail = Q.detailDistance || 130;
    const hl = Math.max(dd * pr.hlod, detail * pr.mid * 1.15), sky = Q.viewCap ? dd : Math.max(pr.skyline, dd);
    const Tb = detail * pr.mid, Tt = Math.max(60, dd * pr.mark), Tt1 = pr.terMerge ? -1 : Math.max(40, dd * 0.15), terMax = dd + 10;
    // landmark far distances (screen size, at the latest hl) → node thresholds = the largest inside
    for (let i = 0; i < lmItems.length; i++) { const it = lmItems[i]; it.farD = it.far ? Math.min(hl, Math.max(60, distForPx(it.r * 2, pr.lmPx))) : Infinity; }
    for (let lv = 0; lv < LEVELS.length; lv++) {
      const L = levels[lv];
      for (let i = 0; i < L.length; i++) {
        const n = L[i]; let t = 0;
        if (lv === 0) { for (let k = 0; k < n.lm.length; k++) if (n.lm[k].farD > t) t = n.lm[k].farD; } else for (let k = 0; k < n.kids.length; k++) if (n.kids[k].lmT > t) t = n.kids[k].lmT;
        n.lmT = t;
        n.d = boxDist(n);
        // a big node only merges what lies (mostly) inside the skyline radius: else its children draw (fewer triangles
        // beyond the fog for a few more draw calls)
        n.act.bld = hy(n.act.bld, n.d, Tb, h) && (lv === 0 || n.d + LEVELS[lv] * 0.5 < sky); n.act.ter = hy(n.act.ter, n.d, lv === 0 ? Tt1 : Math.max(Tt, hl), h); n.act.lm = hy(n.act.lm, n.d, t, h) && (lv === 0 || n.d + LEVELS[lv] * 0.5 < sky);
        // L1 terrain proxies keep their markings (sorted last) and drop them by draw range beyond the marking distance
        if (lv === 0 && n.mesh.ter) { const f = n.d > Tt; if (f !== n.terFar) { n.terFar = f; n.mesh.ter.geometry.setDrawRange(0, f ? n.terFarCount : Infinity); } }
      }
    }
    terJobs(terMax);
    // top-down: a node is covered when an ancestor (with a proxy) is active; shown = active, has a proxy, not covered
    for (const type of TYPES) { const s = stats.shown[type]; s[0] = s[1] = s[2] = 0; }
    for (let lv = LEVELS.length - 1; lv >= 0; lv--) {
      const L = levels[lv];
      for (let i = 0; i < L.length; i++) {
        const n = L[i], p = n.parent;
        for (let t = 0; t < 3; t++) {
          const type = TYPES[t];
          const cov = !!p && (p.cov[type] || (p.act[type] && !!p.mesh[type]));
          n.cov[type] = cov;
          // landmark proxies have no distance limit here: core/culling.js drops the fully fogged ones that stay inside
          // the sky's horizon haze band (tall silhouettes — bridge towers, minarets — above it are kept)
          const lim = type === 'bld' ? n.d < sky : type === 'ter' ? n.d < terMax : true;
          const show = n.act[type] && !cov && lim;
          setVis(n.mesh[type], show);
          if (show && n.mesh[type]) stats.shown[type][lv]++;
        }
      }
    }
    for (let i = 0; i < hills.length; i++) {
      const hb = hills[i];
      if (!hb.mesh.visible) { hb.mesh.visible = true; for (const m of hb.parts) m.visible = false; }
    }
    // ---- building chunks: near / mid / far (/ merged into an HLOD node / beyond the draw distance)
    E3[0] = detail * pr.near; E3[1] = Tb; E3[2] = dd + 15;
    stats.bldNear = stats.bldMid = stats.bldFar = 0;
    for (let i = 0; i < bChunks.length; i++) {
      const it = bChunks[i], c = it.chunk, cell = it.cell;
      const lvl = (cell.act.bld && cell.mesh.bld) || cell.cov.bld ? 4 : select(it.level, boxDist4(c), E3);
      if (lvl !== it.level || c.ver !== it.ver) {
        it.level = lvl; it.ver = c.ver;
        // streamed out (world/streaming.js): draw the next coarser level that exists
        const show = lvl === 0 ? (c.near ? 0 : c.mid ? 1 : 2) : lvl === 1 ? (c.mid ? 1 : 2) : lvl;
        c.state = show === 0 ? 1 : show === 1 ? 3 : show === 2 ? 2 : 0;
        setVis(c.near, show === 0); setVis(c.mid, show === 1); setVis(c.far, show === 2);
      }
      if (lvl === 0) stats.bldNear++; else if (lvl === 1) stats.bldMid++; else if (lvl === 2) stats.bldFar++;
    }
    // ---- terrain chunks: full / without markings (/ merged / beyond the draw distance)
    stats.terNear = stats.terFar = 0;
    E1[0] = Tt;
    for (let i = 0; i < tChunks.length; i++) {
      const it = tChunks[i], c = it.chunk, m = c.mesh, cell = it.cell;
      const dx = c.cx - camX, dy = c.cy - camY, dz = c.cz - camZ, r = terMax + c.radius;
      const vis = !((cell.act.ter && cell.mesh.ter) || cell.cov.ter) && dx * dx + dy * dy + dz * dz < r * r;
      setVis(m, vis);
      if (!vis) continue;
      const f = select(it.far ? 1 : 0, boxDist(it), E1) === 1;
      if (f !== it.far) { it.far = f; m.geometry.setDrawRange(0, f ? c.farCount : Infinity); }
      if (f) stats.terFar++; else stats.terNear++;
    }
    // ---- landmarks: near / simplified far (/ merged)
    stats.lmNear = stats.lmFar = 0;
    for (let i = 0; i < lmItems.length; i++) {
      const it = lmItems[i];
      if (!it.far) continue;
      const cell = it.cell;
      let lvl;
      if ((cell.act.lm && cell.mesh.lm) || cell.cov.lm) lvl = 2;
      else { E1[0] = it.farD; lvl = select(it.level, boxDist(it), E1); }
      if (lvl !== it.level) { it.level = lvl; setVis(it.mesh, lvl === 0); setVis(it.far, lvl === 1); }
      if (lvl === 0) stats.lmNear++; else if (lvl === 1) stats.lmFar++;
    }
  }

  /** Give every member back to its owner's legacy path (LOD off). */
  function release() {
    for (const L of levels) for (const n of L) { for (const t of TYPES) { setVis(n.mesh[t], false); n.act[t] = false; n.cov[t] = false; } }
    for (const it of bChunks) { it.level = -1; it.chunk.state = -1; setVis(it.chunk.mid, false); }
    for (const it of tChunks) { if (it.far) { it.far = false; it.chunk.mesh.geometry.setDrawRange(0, Infinity); } }
    for (const it of lmItems) { it.level = -1; setVis(it.mesh, true); setVis(it.far, false); }
    for (const hb of hills) { hb.mesh.visible = false; for (const m of hb.parts) m.visible = true; }
    const w = W();
    if (w && w.buildings && typeof w.buildings.legacyLod === 'function') w.buildings.legacyLod();
    if (w && w.terrain && typeof w.terrain.update === 'function') w.terrain.update();
  }

  function updatePx() {
    const cam = game.camera;
    const el = game.renderer && game.renderer.domElement;
    const h = (el && el.clientHeight) || (game.viewport && game.viewport.height) || 540;
    const fov = (cam && cam.fov ? cam.fov : 60) * Math.PI / 180;
    pxPerRad = h / (2 * Math.tan(fov / 2));
  }
  function screenPx(size, dist) { return dist > 1e-3 ? (size / dist) * pxPerRad : 1e9; }
  function distForPx(size, px) { return (size * pxPerRad) / Math.max(0.1, px); }

  const api = {
    name: 'lod',
    enabled: true,
    stats, levels,
    get ready() { return ready; },
    get profile() { return P(); },
    LOD_PROFILES,
    manages(kind) { return api.enabled && ready && (kind === 'buildings' || kind === 'terrain' || kind === 'landmarks'); },
    setEnabled(on) {
      on = !!on;
      if (on === api.enabled) return;
      api.enabled = on;
      if (!on && ready) release();
      else for (const it of bChunks) it.level = -1;
      dirty = true;
      if (game.events) game.events.emit('lod:changed', api);
    },
    select(prev, d, edges) { return select(prev, d, edges); },
    screenPx, distForPx,
    fxFactor(x, y, z) {
      if (!api.enabled) return 1;
      const pr = P(), dd = q().drawDistance || 480, c = game.camera.position;
      const d = Math.hypot(x - c.x, y - c.y, z - c.z), n = dd * pr.fxNear, f = dd * pr.fxFar;
      return d <= n ? 1 : d >= f ? 0 : 1 - (d - n) / (f - n);
    },
    vehLod2Dist() { return api.enabled ? P().veh2 : Infinity; },
    charHideDist() { const Q = q(); return (Q.drawDistance || 480) * (Q.viewCap ? 1 : api.enabled ? P().charHide : 0.6); },
    charFreezeDist() { return api.enabled ? P().charFreeze : Infinity; },
    treeImpostorDist() { return api.enabled ? P().treeImp : Infinity; },
    tinyPropDist(size) { return api.enabled ? distForPx(size, P().pxMin) : Infinity; },

    init() {
      updatePx();
      if (game.events) for (const ev of ['quality:changed', 'lod:changed', 'resize']) game.events.on(ev, () => { dirty = true; if (ready && ev === 'quality:changed') planLate(); });
    },
    lateUpdate() {
      if (!game.ready && game.ready !== undefined) return;
      const t0 = performance.now();
      frame++;
      if ((frame & 31) === 1) { const o = pxPerRad; updatePx(); if (o !== pxPerRad) dirty = true; }
      try {
        if (!ready) { if (!failed) buildStep(); }
        if (ready && api.enabled) {
          // every level choice is distance-based with ≥ 8 % hysteresis on edges of tens of metres: re-evaluate when the
          // camera moved ≥ APPLY_MOVE m, every APPLY_FRAMES frames (streamed chunks: chunk.ver) or when invalidated
          const p = game.camera.position, dx = p.x - camX, dy = p.y - camY, dz = p.z - camZ;
          if (dirty || dx * dx + dy * dy + dz * dz >= APPLY_MOVE * APPLY_MOVE || frame - lastApply >= APPLY_FRAMES) {
            camX = p.x; camY = p.y; camZ = p.z; dirty = false; lastApply = frame;
            apply(); stats.applies++;
          }
          if (terJob || terQueue.length) terStep(Math.max(1, budget() * 0.75), (q().drawDistance || 480) + 10);
          else if (lateCur || lateJobs.length) lateStep(budget());
        }
      } catch (err) { failed = true; game._report && game._report('lod', 'lateUpdate', err); }
      stats.ms = performance.now() - t0;
    },
    /** Re-evaluate every LOD level on the next frame (the camera jumped, a mesh was swapped …). */
    invalidate() { dirty = true; },
    dispose() {
      for (const m of proxyMeshes) m.geometry.dispose();
      for (const it of lmItems) if (it.far) { it.far.geometry.dispose(); if (it.far.parent) it.far.parent.remove(it.far); }
      if (group && group.parent) group.parent.remove(group);
      proxyMeshes.length = 0; for (const L of levels) L.length = 0; ready = false;
    },
  };
  return api;
}
