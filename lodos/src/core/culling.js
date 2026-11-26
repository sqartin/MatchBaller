// culling — mobile-friendly CPU visibility culling on top of three's per-object sphere test.
// System 'culling' (src/systems.js). Work happens in beforeRender() / afterRender(), which core/game.js calls around
// every frame's render (so it always sees the final camera of the frame, paused or not).
//
// Per frame
//   1. Occluder pass (when occlusion is on): the ~40 tallest / nearest buildings in front of the camera
//      (layout.buildings: oriented rect + eaves height, shrunk to stay INSIDE the drawn walls; towers to their top
//      tier) are rasterised as boxes into a small depth-only buffer (160×≈74 medium+, 128×≈60 low; core/cullRaster.js)
//      and reduced to a max-depth Hi-Z pyramid. Time-boxed (budget.rasterMs).
//   2. Tests (AABB → screen rect + nearest view depth vs Hi-Z, 1-pixel + depth margin, conservative):
//      building chunks (near + far), terrain chunks, landmark meshes,
//      characters, vehicles, ring / checkpoint markers, static instanced batches split into cells (containers,
//      cranes; see registerInstanced), and world.props' 32 m instance cells (props.cull(api) compacts its instance
//      buffers to the visible cells). Objects are hidden only after being occluded on 2 consecutive frames
//      (hysteresis); they reappear the first frame they are not.
//   3. Hidden objects get visible = false for the render and are restored in afterRender(), so the systems that own
//      them never see the change. renderer.shadowMap.render is wrapped: occluded / off-screen shadow casters are shown
//      again for the shadow pass (their shadows can still fall into view), while characters beyond
//      budget.charShadow m and vehicles beyond budget.vehShadow m are hidden from the shadow pass only.
//
// API (game.culling)
//   enabled                       occlusion culling on (setting 'occlusion', default true)
//   frustum                       extra frustum / distance / shadow-distance culling on (debug A/B; default true)
//   setEnabled(on, { all? })      occlusion on/off; with all: true also the extra frustum work (pixel A/B tests)
//   stats { tested, occluded, frustumCulled, distanceCulled, occluders, shadowSkipped, ms, rasterMs, instCells, instHidden }
//   debug { depthImage(outUint8), width, height }       software depth buffer (grey = near) for tools
//   testBox(x0, y0, z0, x1, y1, z1, occlude=true) → 0 visible · 1 occluded · 2 off-screen     (valid inside a frame)
//   testBoxShadow(x0, y0, z0, x1, y1, z1) → bool: box or its sun shadow (swept to the ground) may be on screen
//   registerInstanced(instancedMesh, { cell = 40, pad = 2 }) → handle | null    static instances only; compacts
//                                 the instance buffer to the visible cells (frustum; + occlusion when it casts no shadow)
//   isOccluded(object3D) → bool   hidden as occluded on the last rendered frame (characters skip animation with it)
//   addStatic(mesh, { kind?, sphere?, dynamic? })   register one more static mesh (frustum + occlusion tested, its own
//                                 visible flag respected) — core/lod.js adds HLOD proxies and landmark far meshes
//   removeStatic(mesh)            unregister (mesh disposed: streamed-out building chunks, released HLOD proxies)
//   addCluster(mesh, { cell?, pad?, kind?, fogMode? })   (rendering pass) a mesh spanning a big area tested as a cluster of
//                                 world boxes (instances / triangles per cell, or owner index ranges in
//                                 mesh.userData.cullRanges = [start, count, …] → drawRange spans the ranges in view)
//   fogCull                       fog-distance culling on (default true; see below)
//   debug.clusters()              registered clusters (diagnostics)
// Building chunks are registered with all three LOD meshes (near, mid, far).
// Rendering pass (mobile perf):
//   · fog-distance culling: beyond fog.far a fogged fragment is exactly the fog / haze colour; a box beyond it whose top
//     stays inside the sky dome's horizon haze band (elevation < uHazeBand.x) is skipped — statics, clusters, instanced
//     cells, vehicles, characters, props cells (testBox). Skyline materials (userData.skyline: HLOD proxies, landmark
//     far meshes) use ATMO.sky.y (their fog cap reaches 1 there) instead of fog.far. Unfogged / additive / backdrop: never.
//   · landmark sites that span the map (turbines, pylons + wires, moored boats, cranes, airfield / military grounds,
//     signs, blink lights) and the shop fronts are clusters instead of one always-visible city-sized sphere.
//   · empty compacted instanced batches are not submitted; shader programs of the whole scene are compiled once at
//     start and once after the LOD proxies exist (no first-sight compile hitches); nothing runs while the camera only
//     sees a shop interior layer.
// Streaming (wave 3, world/streaming.js): meshes come and go. addStatic is idempotent (a mesh is registered once);
//   removeStatic(mesh) drops a mesh that was disposed (building near / mid chunks); a registered mesh that is merely
//   out of the scene (terrain chunk streamed out) is skipped for free (no parent).
import * as THREE from 'three';
import { createCullRaster } from './cullRaster.js';
import { isLowEnd } from './config.js';
import { ATMO } from '../world/skyAtmo.js';

const _vp = new THREE.Matrix4();
const _v = new THREE.Vector3();
const OCC_MAX = 64;

export function createCulling(game) {
  const raster = createCullRaster(192, 128);
  const stats = { tested: 0, occluded: 0, frustumCulled: 0, distanceCulled: 0, occluders: 0, shadowSkipped: 0, ms: 0, rasterMs: 0, instCells: 0, instHidden: 0 };
  const statics = [];                      // { obj, x0, y0, z0, x1, y1, z1, sphere, fog, cast, occN }
  const instanced = [];
  const hidden = [], castHidden = [], shadowCut = [];
  const occFrame = new WeakMap();        // object → frame it was hidden as occluded
  const budget = { rasterMs: 0.8, totalMs: 1.6, occluders: 40, range: 260, charShadow: 40, vehShadow: 70, margin: 1.5 };
  let ready = false, inFrame = false, occOn = false, lastInitTry = -1;
  // occluder data (layout buildings)
  let oN = 0, ox = null, oz = null, ohx = null, ohz = null, oc = null, os = null, oh = null;
  const candI = new Int32Array(OCC_MAX), candS = new Float32Array(OCC_MAX);
  let shadowWrapped = false, origShadowRender = null;

  function q() { return game.quality || {}; }
  function settingOn() { const s = game.settings && game.settings.occlusion; return s !== false; }

  // ------------------------------------------------------------------------------------------- registration
  function boxFromObject(rec) {
    const o = rec.obj;
    o.updateWorldMatrix(true, false);
    const g = o.geometry;
    if (rec.sphere) {
      const s = o.isInstancedMesh && o.boundingSphere ? o.boundingSphere : (g.boundingSphere || (g.computeBoundingSphere(), g.boundingSphere));
      _v.copy(s.center).applyMatrix4(o.matrixWorld);
      const e = o.matrixWorld.elements;
      const sc = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
      const r = s.radius * sc + 0.5;
      rec.x0 = _v.x - r; rec.y0 = _v.y - r; rec.z0 = _v.z - r; rec.x1 = _v.x + r; rec.y1 = _v.y + r; rec.z1 = _v.z + r;
      return;
    }
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox, e = o.matrixWorld.elements;
    // world AABB of a transformed local AABB (Arvo)
    const cxl = (bb.min.x + bb.max.x) / 2, cyl = (bb.min.y + bb.max.y) / 2, czl = (bb.min.z + bb.max.z) / 2;
    const ex = (bb.max.x - bb.min.x) / 2, ey = (bb.max.y - bb.min.y) / 2, ez = (bb.max.z - bb.min.z) / 2;
    const wx = e[0] * cxl + e[4] * cyl + e[8] * czl + e[12], wy = e[1] * cxl + e[5] * cyl + e[9] * czl + e[13], wz = e[2] * cxl + e[6] * cyl + e[10] * czl + e[14];
    const rx = Math.abs(e[0]) * ex + Math.abs(e[4]) * ey + Math.abs(e[8]) * ez + 0.25;
    const ry = Math.abs(e[1]) * ex + Math.abs(e[5]) * ey + Math.abs(e[9]) * ez + 0.25;
    const rz = Math.abs(e[2]) * ex + Math.abs(e[6]) * ey + Math.abs(e[10]) * ez + 0.25;
    rec.x0 = wx - rx; rec.y0 = wy - ry; rec.z0 = wz - rz; rec.x1 = wx + rx; rec.y1 = wy + ry; rec.z1 = wz + rz;
  }
  const staticOf = new Map();             // mesh → rec (idempotent registration, removal)
  function removeStatic(obj) {
    const rec = staticOf.get(obj); if (!rec) return;
    staticOf.delete(obj);
    const i = statics.indexOf(rec); if (i >= 0) statics.splice(i, 1);
  }
  function addStatic(obj, o = {}) {
    if (!obj || !obj.isMesh || obj.frustumCulled === false || !obj.geometry) return;
    const old = staticOf.get(obj);
    if (old) { boxFromObject(old); return; }
    const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const rec = { obj, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, sphere: !!o.sphere, dynamic: !!o.dynamic, fog: fogModeOf(obj, o), cast: !!obj.castShadow, occN: 0, kind: o.kind || '', cl: null, clN: 0 };
    boxFromObject(rec);
    statics.push(rec); staticOf.set(obj, rec);
  }
  /** Fog-distance mode of a mesh: 0 = never (unfogged / backdrop / additive), 1 = regular fog (fully fogged beyond
   *  fog.far), 2 = skyline material (core/lod.js skylineMaterial: fully fogged beyond ATMO.sky.y). */
  function fogModeOf(obj, o) {
    if (o.fogMode !== undefined) return o.fogMode;
    const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!m || m.fog === false || m.blending === THREE.AdditiveBlending || m.name === 'terrain-backdrop' || obj.name === 'hlod-hills') return 0;
    return obj.userData && obj.userData.skyline ? 2 : 1;
  }
  /**
   * Register a mesh that spans a big area (merged site geometry, a city-wide InstancedMesh with a few instances) as a
   * CLUSTER of world boxes: it is drawn when any box is on screen, inside the fog and not occluded. Boxes come from
   * the instances (InstancedMesh: instance positions + geometry radius + pad, so instances may move a little — boats
   * bobbing, rotors spinning, arrows bobbing) or the triangles (Mesh: every triangle lies inside its centroid's cell
   * box). Static placement only (the owner must not move the mesh / its instances far). Idempotent.
   */
  function addCluster(obj, o = {}) {
    if (!obj || !obj.isMesh || !obj.geometry || !obj.geometry.attributes.position) return null;
    const old = staticOf.get(obj); if (old && old.cl) return old;
    if (old) removeStatic(obj);
    obj.updateWorldMatrix(true, false);
    o = { ...o };
    const cell = o.cell || 64, pad = o.pad ?? 1.5;
    const g = obj.geometry, P = g.attributes.position, e = obj.matrixWorld.elements;
    const cells = new Map();
    const grow = (k, x0, y0, z0, x1, y1, z1) => {
      let c = cells.get(k);
      if (!c) { c = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; cells.set(k, c); }
      if (x0 < c[0]) c[0] = x0; if (y0 < c[1]) c[1] = y0; if (z0 < c[2]) c[2] = z0;
      if (x1 > c[3]) c[3] = x1; if (y1 > c[4]) c[4] = y1; if (z1 > c[5]) c[5] = z1;
    };
    const key = (x, z) => Math.floor(x / cell) * 100003 + Math.floor(z / cell);
    if (obj.isInstancedMesh) {
      if (!g.boundingSphere) g.computeBoundingSphere();
      const bs = g.boundingSphere, a = obj.instanceMatrix.array, n = obj.count;
      for (let i = 0; i < n; i++) {
        const b = i * 16;
        const sc = Math.sqrt(Math.max(a[b] * a[b] + a[b + 1] * a[b + 1] + a[b + 2] * a[b + 2], a[b + 4] * a[b + 4] + a[b + 5] * a[b + 5] + a[b + 6] * a[b + 6], a[b + 8] * a[b + 8] + a[b + 9] * a[b + 9] + a[b + 10] * a[b + 10]));
        if (sc < 1e-6) continue;    // hidden instance (scale 0)
        const lx = a[b] * bs.center.x + a[b + 4] * bs.center.y + a[b + 8] * bs.center.z + a[b + 12];
        const ly = a[b + 1] * bs.center.x + a[b + 5] * bs.center.y + a[b + 9] * bs.center.z + a[b + 13];
        const lz = a[b + 2] * bs.center.x + a[b + 6] * bs.center.y + a[b + 10] * bs.center.z + a[b + 14];
        const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12], y = e[1] * lx + e[5] * ly + e[9] * lz + e[13], z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
        const r = bs.radius * sc + pad;
        grow(key(x, z), x - r, y - r, z - r, x + r, y + r, z + r);
      }
    } else if (Array.isArray(obj.userData.cullRanges) && obj.userData.cullRanges.length && g.index) {
      // owner-defined index ranges (one box each, in order): drawRange = span of the ranges in view
      const R = obj.userData.cullRanges, idx = g.index.array;
      const ranges = [];
      for (let q = 0; q + 1 < R.length; q += 2) {
        const st = R[q], cnt = R[q + 1], b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let k = st; k < st + cnt; k++) {
          const v = idx[k], x0 = P.getX(v), y0 = P.getY(v), z0 = P.getZ(v);
          const x = e[0] * x0 + e[4] * y0 + e[8] * z0 + e[12], y = e[1] * x0 + e[5] * y0 + e[9] * z0 + e[13], z = e[2] * x0 + e[6] * y0 + e[10] * z0 + e[14];
          if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z; if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z;
        }
        if (b[0] > b[3]) continue;
        b[0] -= pad; b[1] -= pad; b[2] -= pad; b[3] += pad; b[4] += pad; b[5] += pad;
        cells.set(q, b); ranges.push(st, cnt);
      }
      if (ranges.length) o = { ...o, ranges: Int32Array.from(ranges) };
    } else {
      const idx = g.index ? g.index.array : null, tn = idx ? idx.length / 3 : P.count / 3;
      const wx = new Float32Array(P.count), wy = new Float32Array(P.count), wz = new Float32Array(P.count);
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
        wx[i] = e[0] * x + e[4] * y + e[8] * z + e[12]; wy[i] = e[1] * x + e[5] * y + e[9] * z + e[13]; wz[i] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      for (let t = 0; t < tn; t++) {
        const i0 = idx ? idx[t * 3] : t * 3, i1 = idx ? idx[t * 3 + 1] : t * 3 + 1, i2 = idx ? idx[t * 3 + 2] : t * 3 + 2;
        grow(key((wx[i0] + wx[i1] + wx[i2]) / 3, (wz[i0] + wz[i1] + wz[i2]) / 3),
          Math.min(wx[i0], wx[i1], wx[i2]) - pad, Math.min(wy[i0], wy[i1], wy[i2]) - pad, Math.min(wz[i0], wz[i1], wz[i2]) - pad,
          Math.max(wx[i0], wx[i1], wx[i2]) + pad, Math.max(wy[i0], wy[i1], wy[i2]) + pad, Math.max(wz[i0], wz[i1], wz[i2]) + pad);
      }
    }
    if (!cells.size) return null;
    const cl = new Float32Array(cells.size * 6);
    let k = 0;
    for (const c of cells.values()) { cl.set(c, k * 6); k++; }
    const rec = { obj, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, sphere: false, dynamic: false, fog: fogModeOf(obj, o), cast: !!obj.castShadow, occN: 0, kind: o.kind || 'cluster', cl, clN: k, ranges: o.ranges || null };
    statics.push(rec); staticOf.set(obj, rec);
    return rec;
  }

  function init() {
    const w = game.world;
    if (!w || w.isStub || !w.layout) return false;
    // occluders: building footprints, shrunk to stay inside the drawn walls
    const list = w.layout.buildings || [];
    oN = 0;
    ox = new Float32Array(list.length); oz = new Float32Array(list.length); ohx = new Float32Array(list.length); ohz = new Float32Array(list.length);
    oc = new Float32Array(list.length); os = new Float32Array(list.length); oh = new Float32Array(list.length);
    const bplan = w.buildings && typeof w.buildings.plan === 'function' ? w.buildings.plan : null;
    for (const b of list) {
      if (!(b.w > 4 && b.d > 4 && b.height > 4)) continue;
      // variety massing that does not fill the full rect/height (split lots, sites, L, courtyard) must not occlude
      if (bplan) { let m = null; try { const pl = bplan(b); m = pl && pl.v && pl.v.mass; } catch (e) { m = null; } if (m === 'site' || m === 'split' || m === 'L' || m === 'court') continue; }
      const tower = b.style === 'tower';
      const k = tower ? 0.66 : 1;
      const hx = b.w / 2 * k - Math.max(0.6, b.w * 0.05), hz = b.d / 2 * k - Math.max(0.6, b.d * 0.05);
      if (hx < 1 || hz < 1) continue;
      ox[oN] = b.x; oz[oN] = b.z; ohx[oN] = hx; ohz[oN] = hz; oc[oN] = Math.cos(b.yaw || 0); os[oN] = Math.sin(b.yaw || 0); oh[oN] = b.height * 0.95;
      oN++;
    }
    // static meshes
    const bld = w.buildings;
    if (bld && bld.chunks) for (const c of bld.chunks) { addStatic(c.near, { kind: 'building' }); if (c.mid) addStatic(c.mid, { kind: 'building' }); addStatic(c.far, { kind: 'building' }); }
    const ter = w.terrain;
    if (ter && ter.group) for (const m of ter.group.children) addStatic(m, { kind: 'terrain' });
    const lm = w.landmarks;
    if (lm && lm.objects) {
      const seen = new Set();
      const visit = (o) => {
        if (!o || !o.isObject3D) return;
        o.traverse((m) => {
          if (!m.isMesh || seen.has(m)) return;
          seen.add(m);
          if (m.isInstancedMesh && m.count > 64 && m.boundingSphere && m.boundingSphere.radius > 60 && registerInstanced(m, { cell: 40, pad: 3 })) return;
          // spread-out sites (turbines, pylons + wires, moored boats, cranes, airfield / military grounds, signs): a
          // cluster of boxes instead of one city-sized sphere that is always "in view"
          if (worldRadius(m) > 90 && addCluster(m, { kind: 'landmark', cell: 64, pad: m.isInstancedMesh ? 3 : 1.5 })) return;
          addStatic(m, { sphere: true, dynamic: true, kind: 'landmark' });
        });
      };
      for (const k in lm.objects) { const v = lm.objects[k]; if (Array.isArray(v)) v.forEach(visit); else visit(v); }
    }
    // shop fronts (world/buildingShopfronts.js): a handful of shops merged city-wide into 3 draws
    checkShopfronts();
    wrapShadows();
    ready = true;
    return true;
  }
  function worldRadius(m) {
    m.updateWorldMatrix(true, false);
    let bs = null;
    if (m.isInstancedMesh) { if (!m.boundingSphere) m.computeBoundingSphere(); bs = m.boundingSphere; }
    else { const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); bs = g.boundingSphere; }
    return bs ? bs.radius * m.matrixWorld.getMaxScaleOnAxis() : 0;
  }
  let sfGroup = null;
  function checkShopfronts() {
    const ac = game.activities, it = ac && !ac.isStub && ac.interiors ? ac.interiors : game.interiors;
    const sf = it && !it.isStub ? it.shopfronts : null, g = sf && sf.group ? sf.group : null;
    if (g === sfGroup) return;
    if (sfGroup) sfGroup.traverse((m) => { if (m.isMesh) removeStatic(m); });
    sfGroup = g;
    if (g) registerShopfronts(g);
  }
  /** Register every mesh of a group that spans a big area as a cluster (idempotent). */
  function registerShopfronts(group) {
    group.traverse((m) => { if (m.isMesh && worldRadius(m) > 90) addCluster(m, { kind: 'shopfront', cell: 48, pad: m.isInstancedMesh ? 2.5 : 1 }); });
  }

  function wrapShadows() {
    const sm = game.renderer && game.renderer.shadowMap;
    if (!sm || shadowWrapped) return;
    origShadowRender = sm.render;
    sm.render = function (lights, scene, camera) {
      if (!inFrame || (!castHidden.length && !shadowCut.length)) return origShadowRender.call(sm, lights, scene, camera);
      for (let i = 0; i < castHidden.length; i++) castHidden[i].visible = true;
      for (let i = 0; i < shadowCut.length; i++) shadowCut[i].visible = false;
      try { return origShadowRender.call(sm, lights, scene, camera); } finally {
        for (let i = 0; i < castHidden.length; i++) castHidden[i].visible = false;
        for (let i = 0; i < shadowCut.length; i++) shadowCut[i].visible = true;
      }
    };
    shadowWrapped = true;
  }

  // ------------------------------------------------------------------------------------------- instanced batches
  /** Split a STATIC InstancedMesh into spatial cells; per frame only the visible cells' instances are uploaded. */
  function registerInstanced(im, o = {}) {
    if (!im || !im.isInstancedMesh || im.count < 2) return null;
    const n = im.count, cell = o.cell || 40, pad = o.pad ?? 2, src = im.instanceMatrix.array;
    const g = im.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
    const gr = g.boundingSphere.radius;
    const keyOf = new Map(), cells = [];
    for (let i = 0; i < n; i++) {
      const x = src[i * 16 + 12], z = src[i * 16 + 14];
      const k = Math.floor(x / cell) * 100003 + Math.floor(z / cell);
      let c = keyOf.get(k);
      if (!c) { c = { ids: [], x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity, vis: 1, occN: 0 }; keyOf.set(k, c); cells.push(c); }
      c.ids.push(i);
      const e = i * 16, sc = Math.sqrt(Math.max(src[e] * src[e] + src[e + 1] * src[e + 1] + src[e + 2] * src[e + 2], src[e + 4] * src[e + 4] + src[e + 5] * src[e + 5] + src[e + 6] * src[e + 6], src[e + 8] * src[e + 8] + src[e + 9] * src[e + 9] + src[e + 10] * src[e + 10]));
      const r = gr * sc + pad, y = src[e + 13];
      const gc = g.boundingSphere.center;
      const cx = x + gc.x * sc, cy = y + gc.y * sc, cz = z + gc.z * sc;
      if (cx - r < c.x0) c.x0 = cx - r; if (cy - r < c.y0) c.y0 = cy - r; if (cz - r < c.z0) c.z0 = cz - r;
      if (cx + r > c.x1) c.x1 = cx + r; if (cy + r > c.y1) c.y1 = cy + r; if (cz + r > c.z1) c.z1 = cz + r;
    }
    const rec = {
      im, n, cells, mats: src.slice(0, n * 16), cols: im.instanceColor ? im.instanceColor.array.slice(0, n * 3) : null,
      ids: cells.map((c) => Int32Array.from(c.ids)), all: true, dirty: true,
    };
    for (const c of cells) c.ids = null;
    instanced.push(rec);
    return rec;
  }
  function compactInstanced(rec, showAll) {
    const im = rec.im, dst = im.instanceMatrix.array, cd = rec.cols ? im.instanceColor.array : null;
    let k = 0;
    for (let c = 0; c < rec.cells.length; c++) {
      if (!showAll && !rec.cells[c].vis) continue;
      const ids = rec.ids[c];
      for (let j = 0; j < ids.length; j++) {
        const i = ids[j], s = i * 16, d = k * 16;
        for (let e = 0; e < 16; e++) dst[d + e] = rec.mats[s + e];
        if (cd) { cd[k * 3] = rec.cols[i * 3]; cd[k * 3 + 1] = rec.cols[i * 3 + 1]; cd[k * 3 + 2] = rec.cols[i * 3 + 2]; }
        k++;
      }
    }
    im.count = k;
    im.instanceMatrix.clearUpdateRanges(); im.instanceMatrix.addUpdateRange(0, Math.max(1, k) * 16); im.instanceMatrix.needsUpdate = true;
    if (cd) { im.instanceColor.clearUpdateRanges(); im.instanceColor.addUpdateRange(0, Math.max(1, k) * 3); im.instanceColor.needsUpdate = true; }
    rec.all = showAll;
    return k;
  }
  function cullInstanced(rec, full, occ) {
    const im = rec.im;
    if (!full) { if (!rec.all) compactInstanced(rec, true); return; }
    if (!im.visible && rec.all) return;
    let changed = rec.dirty;
    const cast = im.castShadow && sunCasts();
    for (let c = 0; c < rec.cells.length; c++) {
      const cl = rec.cells[c];
      let vis;
      if (fogged(1, cl.x0, cl.y0, cl.z0, cl.x1, cl.y1, cl.z1)) vis = 0;
      else if (cast) vis = testBoxShadow(cl.x0, cl.y0, cl.z0, cl.x1, cl.y1, cl.z1) ? 1 : 0;
      else {
        const r = raster.testBox(cl.x0, cl.y0, cl.z0, cl.x1, cl.y1, cl.z1, budget.margin, occ);
        if (r === 1) { cl.occN++; vis = cl.occN >= 2 ? 0 : 1; } else { cl.occN = 0; vis = r === 2 ? 0 : 1; }
      }
      stats.instCells++;
      if (!vis) stats.instHidden++;
      if (vis !== cl.vis) { cl.vis = vis; changed = true; }
    }
    if (changed || rec.all) { compactInstanced(rec, false); rec.dirty = false; }
    if (im.count === 0 && im.visible) hide(im, false);      // nothing left in view: skip the empty draw
  }

  // ------------------------------------------------------------------------------------------- tests
  let sunX = 0, sunY = 1, sunZ = 0;
  function sunCasts() {
    const sky = game.sky, sun = sky && !sky.isStub ? sky.sun : null;
    return !!(sun && sun.castShadow && game.renderer.shadowMap.enabled);
  }
  /** Frustum test of a box swept along the sun direction down to its lowest y (its possible shadow footprint). */
  function testBoxShadow(x0, y0, z0, x1, y1, z1) {
    if (raster.testBox(x0, y0, z0, x1, y1, z1, 0, false) !== 2) return true;
    if (sunY < 0.05) return false;
    const len = Math.min((y1 - Math.min(y0, 0)) / sunY, (q().shadowDistance || 70) * 1.5);
    const dx = -sunX * len, dz = -sunZ * len;
    return raster.testBox(Math.min(x0, x0 + dx), Math.min(y0, 0) - 0.5, Math.min(z0, z0 + dz), Math.max(x1, x1 + dx), y1, Math.max(z1, z1 + dz), 0, false) !== 2;
  }

  function hide(obj, cast, occludedNow) {
    obj.visible = false; hidden.push(obj);
    if (occludedNow) occFrame.set(obj, game.time.frame);
    if (cast) castHidden.push(obj);
  }

  function selectOccluders(cam) {
    const cx = cam.x, cz = cam.z, e = game.camera.matrixWorld.elements;
    let fx = -e[8], fz = -e[10]; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    const K = Math.min(OCC_MAX, budget.occluders), R = budget.range;
    let n = 0;
    for (let i = 0; i < oN; i++) {
      const dx = ox[i] - cx, dz = oz[i] - cz, r = ohx[i] + ohz[i];
      if (dx > R + r || dx < -R - r || dz > R + r || dz < -R - r) continue;
      if (dx * fx + dz * fz < -r) continue;                     // behind the camera
      const d = Math.max(Math.hypot(dx, dz) - r * 0.5, 4);
      if (d > R) continue;
      const s = (oh[i] < cam.y ? oh[i] * 0.5 : oh[i]) * r / (d * d);
      if (n < K) { let j = n++; while (j > 0 && candS[j - 1] < s) { candS[j] = candS[j - 1]; candI[j] = candI[j - 1]; j--; } candS[j] = s; candI[j] = i; }
      else if (s > candS[K - 1]) { let j = K - 1; while (j > 0 && candS[j - 1] < s) { candS[j] = candS[j - 1]; candI[j] = candI[j - 1]; j--; } candS[j] = s; candI[j] = i; }
    }
    return n;
  }

  // ------------------------------------------------------------------------------------------- shader warm-up
  // Programs used to compile the first time something appeared (a far LOD level, a proxy, the night glow, a car's
  // near LOD) — a 20–300 ms hitch each on a phone GPU. renderer.compileAsync() prepares EVERY material in the scene
  // (hidden ones too; KHR_parallel_shader_compile lets the driver build them in the background): once when culling
  // starts (game ready) and once more when core/lod.js has built its proxies / far meshes.
  let warmStage = 0;
  function warmup() {
    if (warmStage >= 2) return;
    const lod = game.lod, lodReady = !lod || lod.isStub || !lod.enabled || lod.ready;
    if (warmStage === 1 && !lodReady) return;
    warmStage = lodReady ? 2 : 1;
    const r = game.renderer;
    if (!r || typeof r.compileAsync !== 'function') return;
    const t = performance.now();
    try {
      // without KHR_parallel_shader_compile compile() alone (no status polling, no console warning); the driver still
      // compiles in the GPU process and the first draw only waits for what is not done yet
      const par = r.extensions && r.extensions.has && r.extensions.has('KHR_parallel_shader_compile');
      if (par) { const p = r.compileAsync(game.scene, game.camera); if (p && p.catch) p.catch(() => {}); } else r.compile(game.scene, game.camera);
    } catch (err) { /* optional */ }
    stats.warmMs = Math.round(performance.now() - t);
  }

  // ------------------------------------------------------------------------------------------- fog distance
  // Beyond fog.far a fogged fragment is exactly the fog / haze target colour (world/skyAtmo.js: aW = 1), so a mesh
  // whose nearest point lies beyond it draws nothing but fog: skip it (fog2: skyline materials, fully fogged beyond
  // ATMO.sky.y). Radial distance, like the fog (vFogDepth = length of the view-space position).
  // A fully fogged mesh is not invisible though: it shows the fog / haze colour, which the sky dome only takes inside
  // its horizon haze band (skyDome.js skyHaze: weight exp(−dir.y / band)). So a fogged box is skipped only when its top
  // stays inside that band seen from the camera (elevation < band): far domes, sites, boats, low roofs go; tall
  // silhouettes above the haze (bridge towers, minarets, TV tower, turbines) stay as faint ghosts, as designed.
  let viewCap = false, fogFar2 = Infinity, skyFar2 = Infinity, camPX = 0, camPY = 0, camPZ = 0, hazeK = 0.03;
  function updateFog() {
    const f = game.scene.fog;
    viewCap = !!(game.quality && game.quality.viewCap);
    const far = f && f.isFog && f.far > 0 ? f.far + 2 : Infinity;
    fogFar2 = api.fogCull && far < Infinity ? far * far : Infinity;
    const sy = ATMO.sky.y > ATMO.sky.x + 1 ? ATMO.sky.y + 4 : Infinity;
    skyFar2 = api.fogCull && sy < Infinity ? sy * sy : Infinity;
    const sky = game.sky, dome = sky && !sky.isStub && sky.dome && sky.dome.mesh, u = dome && dome.material && dome.material.uniforms;
    const hb = u && u.uHazeBand ? u.uHazeBand.value : null;
    hazeK = hb && hb.y > 0.05 && hb.x > 0 ? hb.x : 0.012;
  }
  /** true when the box lies entirely beyond the fog of its mode (1 = fog, 2 = skyline) and inside the haze band */
  function fogged(mode, x0, y0, z0, x1, y1, z1) {
    if (!mode) return false;
    const lim = mode === 2 ? skyFar2 : fogFar2;
    if (lim === Infinity) return false;
    const dx = camPX < x0 ? x0 - camPX : camPX > x1 ? camPX - x1 : 0;
    const dy = camPY < y0 ? y0 - camPY : camPY > y1 ? camPY - y1 : 0;
    const dz = camPZ < z0 ? z0 - camPZ : camPZ > z1 ? camPZ - z1 : 0;
    const h2 = dx * dx + dz * dz;
    if (h2 + dy * dy <= lim) return false;
    if (viewCap) return true;                // user view distance: nothing beyond the fog, tall silhouettes included
    const top = y1 - camPY;
    return top <= 0 || top * top < hazeK * hazeK * h2;
  }
  /** cluster test: 0 visible · 1 occluded · 2 off-screen / fogged (any visible box wins) */
  function testCluster(r, occ) {
    if (r.ranges) return testRanges(r, occ);
    const cl = r.cl; let res = 2;
    for (let k = 0; k < r.clN; k++) {
      const b = k * 6;
      if (fogged(r.fog, cl[b], cl[b + 1], cl[b + 2], cl[b + 3], cl[b + 4], cl[b + 5])) continue;
      const t = raster.testBox(cl[b], cl[b + 1], cl[b + 2], cl[b + 3], cl[b + 4], cl[b + 5], budget.margin, occ);
      if (t === 0) return 0;
      if (t === 1) res = 1;
    }
    return res;
  }

  /** ranged cluster: every box is tested; the geometry's draw range spans the ranges in view */
  function testRanges(r, occ) {
    const cl = r.cl, R = r.ranges; let res = 2, lo = Infinity, hi = -1;
    for (let k = 0; k < r.clN; k++) {
      const b = k * 6;
      if (fogged(r.fog, cl[b], cl[b + 1], cl[b + 2], cl[b + 3], cl[b + 4], cl[b + 5])) continue;
      const t = raster.testBox(cl[b], cl[b + 1], cl[b + 2], cl[b + 3], cl[b + 4], cl[b + 5], budget.margin, occ);
      if (t === 1 && res === 2) res = 1;
      if (t !== 0) continue;
      res = 0;
      if (R[k * 2] < lo) lo = R[k * 2];
      if (R[k * 2] + R[k * 2 + 1] > hi) hi = R[k * 2] + R[k * 2 + 1];
    }
    if (res === 0) { const g = r.obj.geometry; if (g.drawRange.start !== lo || g.drawRange.count !== hi - lo) g.setDrawRange(lo, hi - lo); }
    return res;
  }
  function fullRanges() { for (const r of statics) if (r.ranges) r.obj.geometry.setDrawRange(0, Infinity); }

  // ------------------------------------------------------------------------------------------- frame
  function beforeRender() {
    hidden.length = 0; castHidden.length = 0; shadowCut.length = 0;
    if (!api.frustum && !api.enabled) { resetAll(); return; }
    if (!ready) {
      if (!game.ready || game.time.frame === lastInitTry) return;
      lastInitTry = game.time.frame;
      try { if (!init()) return; } catch (err) { ready = false; game._report && game._report('culling', 'init', err); return; }
    }
    warmup();
    // inside a shop interior the camera sees only INTERIOR_LAYER (world/interiors.js): the city is not drawn at all
    if (!game.camera.layers.isEnabled(0)) { stats.ms = 0; return; }
    const t0 = performance.now();
    stats.tested = stats.occluded = stats.frustumCulled = stats.distanceCulled = stats.shadowSkipped = stats.instCells = stats.instHidden = 0;
    const cam = game.camera, Q = q();
    cam.updateMatrixWorld();
    _vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const W = Q.name === 'potato' ? 96 : Q.name === 'low' ? 128 : 160, H = Math.max(36, Math.min(120, Math.round(W / Math.max(0.5, cam.aspect || 1.6))));
    raster.begin(W, H, _vp.elements, cam.near);
    const cp = _v.setFromMatrixPosition(cam.matrixWorld), camX = cp.x, camY = cp.y, camZ = cp.z;
    camPX = camX; camPY = camY; camPZ = camZ;
    updateFog();
    checkShopfronts();
    const sky = game.sky;
    if (sky && !sky.isStub && sky.sunDirection) { sunX = sky.sunDirection.x; sunY = sky.sunDirection.y; sunZ = sky.sunDirection.z; }
    // ---- occluders
    occOn = api.enabled && oN > 0;
    stats.occluders = 0;
    if (occOn) {
      const n = selectOccluders(cp);
      for (let k = 0; k < n; k++) {
        const i = candI[k];
        raster.box(ox[i], oz[i], ohx[i], ohz[i], oc[i], os[i], 0.3, oh[i], camX, camY, camZ);
        stats.occluders++;
        if ((k & 7) === 7 && performance.now() - t0 > budget.rasterMs) break;
      }
      raster.finish();
    }
    stats.rasterMs = performance.now() - t0;
    const shadows = sunCasts();
    let occ = occOn;
    // ---- static meshes
    for (let i = 0; i < statics.length; i++) {
      const r = statics[i], o = r.obj;
      if (!o.visible || !o.parent) { r.occN = 0; continue; }
      if (r.dynamic) boxFromObject(r);
      stats.tested++;
      if ((i & 15) === 15 && occ && performance.now() - t0 > budget.totalMs) occ = false;
      if (api.frustum && !r.cl && fogged(r.fog, r.x0, r.y0, r.z0, r.x1, r.y1, r.z1)) { r.occN = 0; hide(o, false); stats.distanceCulled++; continue; }
      const res = r.cl ? testCluster(r, occ) : raster.testBox(r.x0, r.y0, r.z0, r.x1, r.y1, r.z1, budget.margin, occ);
      if (res === 2) { r.occN = 0; if (api.frustum) { hide(o, r.cast && shadows && !r.cl); stats.frustumCulled++; } continue; }
      if (res === 1) { if (++r.occN >= 2) { hide(o, r.cast && shadows, true); stats.occluded++; } } else r.occN = 0;
    }
    // ---- characters / vehicles / markers
    dynamics(camX, camY, camZ, occ && performance.now() - t0 < budget.totalMs, shadows);
    // ---- instanced batches + props cells
    const full = api.frustum || api.enabled;
    for (let i = 0; i < instanced.length; i++) cullInstanced(instanced[i], full, occ);
    const props = game.world && game.world.props;
    if (props && props.cull) props.cull(full ? api : null, occ);
    inFrame = true;
    stats.ms = performance.now() - t0;
  }


  const DB = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, occN: 0 };
  function testDyn(o, x, y, z, hr, y0, y1, occ, store) {
    stats.tested++;
    const res = raster.testBox(x - hr, y + y0, z - hr, x + hr, y + y1, z + hr, budget.margin, occ);
    if (res === 2) { stats.frustumCulled++; return 2; }
    if (res === 1) {
      const n = (store.get(o) || 0) + 1;
      store.set(o, n);
      if (n >= 2) { stats.occluded++; return 1; }
      return 0;
    }
    if (store.has(o)) store.delete(o);
    return 0;
  }
  const occCount = new WeakMap();

  function dynamics(camX, camY, camZ, occ, shadows) {
    const pl = game.player && !game.player.isStub ? game.player : null;
    const myChar = pl ? pl.character : null, myVeh = pl ? pl.vehicle : null;
    const cs2 = budget.charShadow * budget.charShadow, vs2 = budget.vehShadow * budget.vehShadow;
    const chars = game.characters && game.characters.list;
    if (chars) {
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i], g = c.group;
        if (!g || !g.visible || c === myChar || !c.position) continue;
        const p = c.position, dx = p.x - camX, dz = p.z - camZ, d2 = dx * dx + dz * dz;
        if (d2 < 64) continue;
        if (api.frustum && fogged(1, p.x - 1.1, p.y - 0.3, p.z - 1.1, p.x + 1.1, p.y + 2.2, p.z + 1.1)) { hide(g, false); stats.distanceCulled++; continue; }
        const res = testDyn(g, p.x, p.y, p.z, 1.1, -0.3, 2.2, occ, occCount);
        if (res === 1 || (res === 2 && api.frustum)) hide(g, shadows && d2 < cs2, res === 1);
        else if (shadows && d2 > cs2 && api.frustum) { shadowCut.push(g); stats.shadowSkipped++; }
      }
    }
    const vl = game.vehicles && game.vehicles.list;
    if (vl) {
      for (let i = 0; i < vl.length; i++) {
        const v = vl[i], g = v.group;
        if (!g || !g.visible || v === myVeh || v.isPlayerVehicle || !v.position) continue;
        const p = v.position, dx = p.x - camX, dz = p.z - camZ, d2 = dx * dx + dz * dz;
        if (d2 < 100) continue;
        const def = v.def || {}, hr = Math.max(def.length || 5, def.width || 2) * 0.5 + 0.6;
        if (api.frustum && fogged(1, p.x - hr, p.y - 0.8, p.z - hr, p.x + hr, p.y + (def.height || 2) + 1.2, p.z + hr)) { hide(g, false); stats.distanceCulled++; continue; }
        const res = testDyn(g, p.x, p.y, p.z, hr, -0.8, (def.height || 2) + 1.2, occ, occCount);
        if (res === 1 || (res === 2 && api.frustum)) hide(g, shadows && d2 < vs2, res === 1);
        else if (shadows && d2 > vs2 && api.frustum) { shadowCut.push(g); stats.shadowSkipped++; }
      }
    }
    const ml = game.markers && !game.markers.isStub && game.markers.list;
    if (ml && api.frustum) {
      for (let i = 0; i < ml.length; i++) {
        const m = ml[i], mesh = m._mesh;
        if (!mesh || !mesh.visible || (m.type !== 'ring' && m.type !== 'checkpoint') || !m.position) continue;
        const r = (m.radius || 3) * 1.45 + 0.5, p = m.position;
        const res = testDyn(mesh, p.x, p.y, p.z, r, -0.6, m.type === 'ring' ? 3 : (m.radius || 3) * 2.4 + 2.5, occ, occCount);
        if (res !== 0) hide(mesh, false);
      }
    }
  }

  function afterRender() {
    for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
    inFrame = false;
  }

  /** Culling switched off entirely: make sure every compacted buffer shows everything again. */
  let resetDone = true;
  function resetAll() {
    if (resetDone) return;
    for (let i = 0; i < instanced.length; i++) if (!instanced[i].all) compactInstanced(instanced[i], true);
    const props = game.world && game.world.props;
    if (props && props.cull) props.cull(null, false);
    fullRanges();
    resetDone = true;
  }

  const api = {
    name: 'culling',
    enabled: true,
    frustum: true,
    fogCull: true,
    stats, budget,
    debug: {
      depthImage(out) { return raster.debugImage(out); },
      get width() { return raster.width; }, get height() { return raster.height; },
      get statics() { return statics.length; }, get instanced() { return instanced.length; },
      clusters() { return statics.filter((r) => r.cl).map((r) => ({ name: r.obj.name || r.kind, boxes: r.clN, fog: r.fog, vis: r.obj.visible, box0: Array.from(r.cl.slice(0, 6)).map(Math.round) })); },
    },
    init() {
      api.enabled = settingOn();
      applyQuality();
      game.events.on('settings:changed', (e) => { if (e && e.key === 'occlusion') api.enabled = e.value !== false; });
      game.events.on('quality:changed', applyQuality);
    },
    setEnabled(on, o = {}) {
      api.enabled = !!on;
      if (o.all) api.frustum = !!on;
      if (!api.enabled && !api.frustum) resetAll(); else resetDone = false;
    },
    beforeRender() { try { beforeRender(); if (api.frustum || api.enabled) resetDone = false; } catch (err) { afterRender(); game._report && game._report('culling', 'beforeRender', err); } },
    afterRender,
    testBox(x0, y0, z0, x1, y1, z1, occlude = true) { return fogged(1, x0, y0, z0, x1, y1, z1) ? 2 : raster.testBox(x0, y0, z0, x1, y1, z1, budget.margin, occlude && occOn); },
    addCluster(obj, o = {}) { try { return addCluster(obj, o); } catch (err) { game._report && game._report('culling', 'addCluster', err); return null; } },
    testBoxShadow,
    registerInstanced,
    addStatic(obj, o = {}) { try { addStatic(obj, o); } catch (err) { game._report && game._report('culling', 'addStatic', err); } },
    removeStatic(obj) { try { removeStatic(obj); } catch (err) { game._report && game._report('culling', 'removeStatic', err); } },
    /** Hidden as occluded on the previous rendered frame (or this one). */
    isOccluded(obj) { const f = occFrame.get(obj); return f !== undefined && game.time.frame - f <= 1; },
    dispose() {
      if (shadowWrapped && game.renderer) game.renderer.shadowMap.render = origShadowRender;
      shadowWrapped = false;
    },
  };

  function applyQuality() {
    const Q = q();
    const low = isLowEnd(Q);
    budget.occluders = low ? 28 : 40;
    budget.rasterMs = low ? 0.6 : 0.8;
    budget.totalMs = low ? 1.2 : 1.6;
    budget.range = Math.min(300, (Q.drawDistance || 480) * 0.6);
    budget.charShadow = Math.max(25, Math.min(45, (Q.shadowDistance || 70) * 0.6));
    budget.vehShadow = Math.max(40, (Q.shadowDistance || 70));
  }
  return api;
}
