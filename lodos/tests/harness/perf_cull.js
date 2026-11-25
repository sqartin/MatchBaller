// Culling perf harness (full game): renders ~10 fixed play viewpoints and records, per view,
//   main-pass draw calls, triangles, objects / instances submitted, shadow-pass draw calls,
//   CPU ms of update (game.advance 1 frame) and of render (JS + command submission), medians of N repeats,
//   culling stats (game.culling, when present: tested / occluded / frustumCulled / ms),
//   pixel difference culling ON vs OFF (must be ~ the noise floor = two identical renders, film grain) and screenshots.
//   node tools/harness.mjs tests/harness/perf_cull.js --mobile --quality medium --seconds 1500
// With game.culling present every view is measured in three interleaved modes inside the SAME scene:
//   off = all culling off (the pre-culling renderer paths) · fr = frustum / shadow-distance work only · on = + occlusion.
// Without it (older builds) one 'base' mode is measured. Result rows: { view, off|fr|on|base: { calls, tris, shadowCalls,
// shadowTris, objs, inst, updMs, renMs, totMs, cull? }, noise, diffOnOff }; R.total sums per mode.
// The player stands at each viewpoint (traffic / peds spawn around them); the camera is a fixed 3rd-person pose
// (cameraRig disabled). Headless software GL: only the relative numbers mean anything.
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const cam = game.camera, renderer = game.renderer, gl = renderer.getContext();
const L = game.world.layout;
const REPS = 7;
globalThis.__topN = 60;

// ---------------------------------------------------------------- draw-call instrumentation
const C = { on: false, calls: 0, shadow: 0, tris: 0, shadowTris: 0, inst: 0, objs: new Set(), cats: new Map() };
const origRBD = renderer.renderBufferDirect;
function catOf(o) {
  let n = o, top = o;
  while (n && n.parent && n.parent !== game.scene) { if (n.name && !top.name) top = n; n = n.parent; }
  if (n && n.name) return n.name;
  if (o.name) return o.name;
  const m = Array.isArray(o.material) ? o.material[0] : o.material;
  return (o.isInstancedMesh ? 'inst' : o.isSkinnedMesh ? 'skinned' : o.type) + ':' + (m ? m.type.replace('Material', '') : '') + ':' + (o.geometry && o.geometry.attributes.position ? o.geometry.attributes.position.count : 0);
}
function trisOf(geo, obj, group) {
  if (!obj.isMesh) return 0;
  let n = geo.index ? geo.index.count : geo.attributes.position ? geo.attributes.position.count : 0;
  if (group) n = Math.min(n, group.count);
  n = Math.min(n, geo.drawRange.count);
  const k = obj.isInstancedMesh ? obj.count : geo.isInstancedBufferGeometry ? (geo.instanceCount === Infinity ? 1 : geo.instanceCount) : 1;
  return (n / 3) * k;
}
renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
  if (C.on && object) {
    let root = object; while (root.parent) root = root.parent;
    if (root === game.scene) {
      const t = trisOf(geometry, object, group);
      if (scene === null) { C.shadow++; C.shadowTris += t; const k = 'S:' + catOf(object); const e = C.cats.get(k) || { calls: 0, tris: 0, inst: 0 }; e.calls++; e.tris += t; e.inst += object.isInstancedMesh ? object.count : 1; C.cats.set(k, e); }
      else {
        C.calls++; C.tris += t; C.objs.add(object); C.inst += object.isInstancedMesh ? object.count : 1;
        const k = catOf(object); const e = C.cats.get(k) || { calls: 0, tris: 0, inst: 0 }; e.calls++; e.tris += t; e.inst += object.isInstancedMesh ? object.count : 1; C.cats.set(k, e);
      }
    }
  }
  return origRBD.call(this, camera, scene, geometry, material, object, group);
};
const px1 = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// ---------------------------------------------------------------- viewpoints
const distKey = (x, z) => { const d = game.world.districtAt(x, z); return d && (d.key || d.id); };
function bestStreet(keys, kinds, radius) {
  let best = null, bs = -1;
  for (const e of L.edges) {
    if (!kinds.includes(e.kind) || e.ya > 0 || e.yb > 0 || e.length < 30) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (!keys.includes(distKey(mx, mz))) continue;
    let s = 0;
    for (const b of L.buildings) { const dx = b.x - mx, dz = b.z - mz; if (dx * dx + dz * dz < radius * radius) s += 1 + b.height / 20; }
    if (s > bs) { bs = s; best = e; }
  }
  return best;
}
function streetView(name, keys, kinds = ['street', 'avenue'], radius = 60, hour = 13) {
  const e = bestStreet(keys, kinds, radius);
  if (!e) return null;
  const f = 0.35, x = e.ax + (e.bx - e.ax) * f, z = e.az + (e.bz - e.az) * f;
  return { name, px: x, pz: z, dx: e.dirX, dz: e.dirZ, back: 5.5, up: 2.3, hour, district: distKey(x, z), road: e.name };
}
const lm = (type) => L.landmarks.find((l) => l.type === type);
const views = [];
const add = (v) => { if (v) views.push(v); };
add(streetView('sultanahmet', ['sultanahmet', 'fatih']));
add(streetView('beyoglu', ['beyoglu']));
add(streetView('levent', ['levent', 'sisli']));
add(streetView('kadikoy', ['kadikoy', 'moda']));
{
  const p = L.pois.find((q) => q.name === 'ferry_pier');
  if (p) { const yaw = p.yaw + Math.PI; add({ name: 'uskudar_pier', px: p.x, pz: p.z, dx: Math.sin(yaw), dz: Math.cos(yaw), back: 5.5, up: 2.3, hour: 13, district: 'uskudar' }); }
}
{
  const br = L.bridges[0];
  if (br) { const x = br.ax + (br.bx - br.ax) * 0.3; add({ name: 'bridge', px: x, pz: br.z + 3, dx: 1, dz: 0, back: 6, up: 2.5, hour: 13, district: 'bogaz' }); }
}
{
  const g = lm('galata_tower');
  if (g) add({ name: 'elevated', px: g.x + 40, pz: g.z - 60, dx: -0.3, dz: 1, back: 60, up: 110, pitch: -0.55, hour: 13, district: 'beyoglu', abs: true });
}
{
  // Anatolian shore near Üsküdar looking west across the strait at the European skyline
  const p = L.pois.find((q) => q.name === 'ferry_pier');
  if (p) add({ name: 'strait_skyline', px: p.x + 25, pz: p.z - 120, dx: -1, dz: -0.15, back: 6, up: 3, pitch: 0.02, hour: 17.5, district: 'uskudar' });
}
add(streetView('oldtown_alley', ['sultanahmet', 'fatih', 'beyoglu'], ['alley', 'street'], 25));
for (const v of views) if (/beyoglu|levent$|oldtown|sultanahmet|kadikoy/.test(v.name)) v.sweep = true;
add(streetView('levent_night', ['levent', 'sisli'], ['street', 'avenue'], 60, 22));

let view = null;
const P = { x: 0, y: 0, z: 0 };
function applyCam() {
  if (!view) return;
  const n = Math.hypot(view.dx, view.dz) || 1, dx = view.dx / n, dz = view.dz / n;
  const gy = game.world.surfaceY ? game.world.surfaceY(view.px, view.pz) : game.world.heightAt(view.px, view.pz);
  P.x = view.px - dx * view.back; P.z = view.pz - dz * view.back; P.y = (view.abs ? 0 : gy) + view.up;
  cam.position.set(P.x, P.y, P.z);
  const pitch = view.pitch ?? -0.08;
  cam.lookAt(P.x + dx * 30, P.y + Math.tan(pitch) * 30, P.z + dz * 30);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: view.px, y: gy, z: view.pz });
}
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
game.addSystem('perfCam', { lateUpdate: applyCam });

const cul = () => (game.culling && !game.culling.isStub ? game.culling : null);
function setAllCulling(on) { const c = cul(); if (c) c.setEnabled(on, { all: true }); }
let frameW = 0, frameH = 0, bufA = null, bufB = null;
function grab(buf) {
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  if (!buf || buf.length !== w * h * 4) buf = new Uint8Array(w * h * 4);
  frameW = w; frameH = h;
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  return buf;
}
function diff(a, b) {
  let sum = 0, bad = 0; const n = frameW * frameH;
  for (let i = 0; i < n * 4; i += 4) {
    const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    sum += d; if (d > 48) bad++;
  }
  return { mean: +(sum / (n * 3)).toFixed(3), badPct: +((bad / n) * 100).toFixed(3) };
}

async function measureView(v) {
  view = v;
  game.sky.setTime(v.hour);
  Q.putFoot(v.px, v.pz, Math.atan2(v.dx, v.dz));
  game.player.heal?.(100);
  await Q.run(4);
  applyCam();
  for (let i = 0; i < 2; i++) { game.render(1 / 60); sync(); }
  const c0 = cul();
  // modes: off = all culling off (≈ the old renderer paths), fr = extra frustum / shadow-distance work only, on = + occlusion
  const MODES = c0 ? ['off', 'fr', 'on'] : ['base'];
  const setMode = (m) => { if (!c0) return; if (m === 'off') c0.setEnabled(false, { all: true }); else { c0.setEnabled(true, { all: true }); if (m === 'fr') c0.setEnabled(false); } game.render(1 / 60); game.render(1 / 60); sync(); };
  const T = {};
  for (const m of MODES) T[m] = { upd: [], ren: [], tot: [], cms: [] };
  for (let r = 0; r < REPS; r++) {
    for (const m of MODES) {
      setMode(m);
      const t0 = performance.now();
      game.advance(1 / 60);
      const t1 = performance.now();
      game.render(1 / 60);
      const t2 = performance.now();
      sync();
      const t3 = performance.now();
      T[m].upd.push(t1 - t0); T[m].ren.push(t2 - t1); T[m].tot.push(t3 - t0);
      if (c0) T[m].cms.push(c0.stats.ms);
      await Q.yieldNow();
    }
  }
  const row = { view: v.name };
  for (const m of MODES) {
    setMode(m);
    C.on = true; C.calls = C.shadow = C.tris = C.shadowTris = C.inst = 0; C.objs.clear(); C.cats.clear();
    game.render(1 / 60); sync();
    C.on = false;
    const top = [...C.cats.entries()].sort((a, b) => b[1].calls - a[1].calls || b[1].tris - a[1].tris).slice(0, globalThis.__topN || 8).map(([k, e]) => `${k}:${e.calls}c/${Math.round(e.tris / 1000)}k/${e.inst}i`);
    row[m] = {
      calls: C.calls, tris: Math.round(C.tris), shadowCalls: C.shadow, shadowTris: Math.round(C.shadowTris), objs: C.objs.size, inst: C.inst,
      updMs: +med(T[m].upd).toFixed(2), renMs: +med(T[m].ren).toFixed(2), totMs: +med(T[m].tot).toFixed(1), top: m === 'on' || m === 'base' ? top : undefined,
    };
    if (c0 && m !== 'off') row[m].cull = { ...c0.stats, ms: +med(T[m].cms).toFixed(3), rasterMs: +c0.stats.rasterMs.toFixed(3) };
  }
  if (c0) {
    // pixel A/B: the same frame (no advance) rendered with culling ON and OFF
    setMode('on'); bufA = grab(bufA);
    game.render(1 / 60); bufB = grab(bufB);
    row.noise = diff(bufA, bufB);
    setMode('off'); bufB = grab(bufB);
    row.diffOnOff = diff(bufA, bufB);
    await window.__shot(`${tag}_${v.name}_off`);
    setMode('on');
    // yaw sweep (8 × 45°): culling ON vs OFF must stay at the noise floor from every direction
    if (v.sweep) {
      const dx0 = v.dx, dz0 = v.dz; let worst = 0, worstMean = 0;
      for (let k = 1; k < 8; k++) {
        const a = Math.atan2(dx0, dz0) + k * Math.PI / 4;
        view = { ...v, dx: Math.sin(a), dz: Math.cos(a) }; applyCam();
        setMode('on'); bufA = grab(bufA);
        setMode('off'); bufB = grab(bufB);
        const d = diff(bufA, bufB); if (d.badPct > worst) worst = d.badPct; if (d.mean > worstMean) worstMean = d.mean;
      }
      view = v; applyCam(); setMode('on');
      row.sweep = { worstBadPct: worst, worstMean };
    }
  }
  await window.__shot(`${tag}_${v.name}`);
  return row;
}

const tag = (game.quality.name || 'q') + (cul() ? '_after' : '_before');
R.quality = game.quality.name; R.rows = []; R.views = views.map((v) => `${v.name}@${Math.round(v.px)},${Math.round(v.pz)} ${v.district || ''} ${v.road || ''}`);
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.uiRoot.style.visibility = 'hidden';
  game.sky.setTimePaused?.(true);
  game.sky.setWeather?.('clear', 0);
  for (const v of views) {
    try { R.rows.push(await measureView(v)); } catch (err) { R.fails.push(v.name + ': ' + (err && err.stack || err)); }
    console.log('[perf_cull] ' + JSON.stringify(R.rows[R.rows.length - 1]));
  }
  if (cul()) R.cullInfo = { enabled: game.culling.enabled, setting: game.settings.occlusion };
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.programs = renderer.info.programs ? renderer.info.programs.length : null;
R.total = {};
for (const m of ['base', 'off', 'fr', 'on']) {
  const rows = R.rows.filter((r) => r[m]); if (!rows.length) continue;
  const sum = (k) => +rows.reduce((a, r) => a + (r[m][k] || 0), 0).toFixed(1);
  R.total[m] = { calls: sum('calls'), tris: sum('tris'), shadowCalls: sum('shadowCalls'), shadowTris: sum('shadowTris'), inst: sum('inst'), updMs: sum('updMs'), renMs: sum('renMs'), totMs: sum('totMs') };
}
Q.finish();
