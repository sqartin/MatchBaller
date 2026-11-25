// LOD / HLOD perf harness (full game, boot() from bootAll). ~12 fixed viewpoints incl. the northern Boğaz (FSM bridge,
// Rumeli Hisarı), elevated and across-the-strait views. Per view: main-pass draw calls, triangles, shadow-pass draw
// calls, CPU ms (game.advance one frame = logic + LOD update; render JS + submit), LOD stats (game.lod.stats) and a
// screenshot. With game.lod present, the same views are also measured with LOD/HLOD switched off (legacy 2-level
// building swap etc.) so before/after come from one scene: rows { view, off?, on }.
//   node tools/harness.mjs tests/harness/lod_perf.js --mobile --quality potato --seconds 1500 --name lod_perf_potato
// Headless software GL: absolute ms are meaningless, compare relative numbers.
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const cam = game.camera, renderer = game.renderer, gl = renderer.getContext();
const L = game.world.layout;
const REPS = globalThis.__lodReps || 7;
globalThis.__lodCatDetail = true;   // unnamed meshes listed as Mesh:<material>:<vertices>

const C = { on: false, calls: 0, shadow: 0, tris: 0, shadowTris: 0, cats: new Map() };
const origRBD = renderer.renderBufferDirect;
function catOf(o) {
  let n = o;
  while (n && n.parent && n.parent !== game.scene) n = n.parent;
  const m = Array.isArray(o.material) ? o.material[0] : o.material;
  if (n && n.name === 'hlod') return o.name;
  return (n && n.name) || o.name || (o.isInstancedMesh ? 'inst' : o.isSkinnedMesh ? 'skinned' : o.type) + (globalThis.__lodCatDetail ? ':' + (m && m.type) + ':' + (o.geometry && o.geometry.attributes.position ? o.geometry.attributes.position.count : 0) : '');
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
    const t = trisOf(geometry, object, group);
    if (scene === null) { C.shadow++; C.shadowTris += t; }
    else { C.calls++; C.tris += t; const k = catOf(object); const e = C.cats.get(k) || { c: 0, t: 0 }; e.c++; e.t += t; C.cats.set(k, e); }
  }
  return origRBD.call(this, camera, scene, geometry, material, object, group);
};
const px1 = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// ---------------------------------------------------------------- viewpoints
const distKey = (x, z) => { const d = game.world.districtAt(x, z); return d && (d.key || d.id); };
function streetView(name, keys, kinds = ['street', 'avenue'], radius = 60, hour = 13) {
  let best = null, bs = -1;
  for (const e of L.edges) {
    if (!kinds.includes(e.kind) || e.ya > 0 || e.yb > 0 || e.length < 30) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (!keys.includes(distKey(mx, mz))) continue;
    let s = 0;
    for (const b of L.buildings) { const dx = b.x - mx, dz = b.z - mz; if (dx * dx + dz * dz < radius * radius) s += 1 + b.height / 20; }
    if (s > bs) { bs = s; best = e; }
  }
  if (!best) return null;
  const x = best.ax + (best.bx - best.ax) * 0.35, z = best.az + (best.bz - best.az) * 0.35;
  return { name, px: x, pz: z, dx: best.dirX, dz: best.dirZ, back: 5.5, up: 2.3, hour };
}
const lm = (type, key) => L.landmarks.find((l) => l.type === type && (!key || l.key === key));
const views = [];
const add = (v) => { if (v) views.push(v); };
add(streetView('sultanahmet', ['sultanahmet', 'fatih']));
add(streetView('beyoglu', ['beyoglu']));
add(streetView('levent', ['levent', 'sisli']));
add(streetView('kadikoy', ['kadikoy', 'moda']));
const pier = L.pois.find((q) => q.name === 'ferry_pier');
if (pier) { const yaw = pier.yaw + Math.PI; add({ name: 'uskudar_pier', px: pier.x, pz: pier.z, dx: Math.sin(yaw), dz: Math.cos(yaw), back: 5.5, up: 2.3, hour: 13 }); }
{ const br = L.bridges[0]; if (br) add({ name: 'bridge', px: br.ax + (br.bx - br.ax) * 0.3, pz: br.z + 3, dx: 1, dz: 0, back: 6, up: 2.5, hour: 13 }); }
{ const g = lm('galata_tower'); if (g) add({ name: 'elevated', px: g.x + 40, pz: g.z - 60, dx: -0.3, dz: 1, back: 60, up: 110, pitch: -0.55, hour: 13, abs: true }); }
if (pier) add({ name: 'strait_skyline', px: pier.x + 25, pz: pier.z - 120, dx: -1, dz: -0.15, back: 6, up: 3, pitch: 0.02, hour: 17.5 });
{ const br = L.bridges[1]; if (br) add({ name: 'fsm_bridge', px: br.ax + (br.bx - br.ax) * 0.25, pz: br.z + 3, dx: 1, dz: 0, back: 6, up: 2.5, hour: 15 }); }
{ const f = lm('fortress', 'rumeli'); if (f) add({ name: 'rumeli_hisari', px: f.x + 70, pz: f.z + 60, dx: -0.75, dz: -0.65, back: 6, up: 3, pitch: 0.05, hour: 16 }); }
{ const br = L.bridges[1]; if (br) add({ name: 'north_aerial', px: br.xm + 60, pz: br.z - 40, dx: -0.1, dz: 1, back: 80, up: 160, pitch: -0.32, hour: 14, abs: true }); }
add(streetView('levent_night', ['levent', 'sisli'], ['street', 'avenue'], 60, 22));

let view = null;
function applyCam() {
  if (!view) return;
  const n = Math.hypot(view.dx, view.dz) || 1, dx = view.dx / n, dz = view.dz / n;
  const gy = game.world.surfaceY ? game.world.surfaceY(view.px, view.pz) : game.world.heightAt(view.px, view.pz);
  const x = view.px - dx * view.back, z = view.pz - dz * view.back, y = (view.abs ? 0 : gy) + view.up;
  cam.position.set(x, y, z);
  const pitch = view.pitch ?? -0.08;
  cam.lookAt(x + dx * 30, y + Math.tan(pitch) * 30, z + dz * 30);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: view.px, y: gy, z: view.pz });
}
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
game.addSystem('perfCam', { lateUpdate: applyCam });

const lodSys = () => (game.lod && !game.lod.isStub ? game.lod : null);
const MODES = lodSys() && !globalThis.__lodOnlyOn ? ['off', 'on'] : ['on'];
function setMode(m) {
  const l = lodSys(); if (l) l.setEnabled(m === 'on');
  // settle: LOD selection + HLOD fades run in update; a few logic frames + renders
  for (let i = 0; i < 3; i++) { game.advance(1 / 60); applyCam(); game.render(1 / 60); }
  sync();
}

async function measureView(v) {
  view = v;
  game.sky.setTime(v.hour);
  Q.putFoot(v.px, v.pz, Math.atan2(v.dx, v.dz));
  game.player.heal?.(100);
  await Q.run(3);
  applyCam();
  const row = { view: v.name };
  for (const m of MODES) {
    setMode(m);
    const upd = [], ren = [], lms = [];
    for (let r = 0; r < REPS; r++) {
      const t0 = performance.now(); game.advance(1 / 60); const t1 = performance.now();
      applyCam(); game.render(1 / 60); const t2 = performance.now(); sync();
      upd.push(t1 - t0); ren.push(t2 - t1);
      const l = lodSys(); if (l) lms.push(l.stats.ms);
      await Q.yieldNow();
    }
    C.on = true; C.calls = C.shadow = C.tris = C.shadowTris = 0; C.cats.clear();
    applyCam(); game.render(1 / 60); sync(); C.on = false;
    const top = [...C.cats.entries()].sort((a, b) => b[1].c - a[1].c).slice(0, 10).map(([k, e]) => `${k}:${e.c}c/${Math.round(e.t / 1000)}k`).join(' ');
    row[m] = { calls: C.calls, tris: Math.round(C.tris), shadowCalls: C.shadow, shadowTris: Math.round(C.shadowTris), updMs: +med(upd).toFixed(2), renMs: +med(ren).toFixed(2), top };
    const l = lodSys(); if (l && m === 'on') row[m].lod = { ...l.stats, ms: +med(lms).toFixed(3) };
    await window.__shot(`${game.quality.name}_${v.name}_${m}`);
  }
  return row;
}

R.quality = game.quality.name; R.rows = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.uiRoot.style.visibility = 'hidden';
  game.sky.setTimePaused?.(true);
  game.sky.setWeather?.('clear', 0);
  R.lodInit = lodSys() ? { ...lodSys().stats } : null;
  { const tc = game.world.terrain && game.world.terrain.chunks; if (tc) { const k = {}; for (const c of tc) { const n = c.mesh.name.replace(/-?\d+/g, '#'); k[n] = (k[n] || 0) + 1; } R.terrainChunks = k; } }
  R.buildingStats = { ...game.world.buildings.stats };
  for (const v of views) {
    try { R.rows.push(await measureView(v)); } catch (err) { R.fails.push(v.name + ': ' + (err && err.stack || err)); }
    console.log('[lod_perf] ' + JSON.stringify(R.rows[R.rows.length - 1]));
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.total = {};
for (const m of ['off', 'on']) {
  const rows = R.rows.filter((r) => r[m]); if (!rows.length) continue;
  const sum = (k) => +rows.reduce((a, r) => a + (r[m][k] || 0), 0).toFixed(1);
  R.total[m] = { calls: sum('calls'), tris: sum('tris'), shadowCalls: sum('shadowCalls'), updMs: sum('updMs'), renMs: sum('renMs') };
}
R.table = R.rows.map((r) => [r.view, ...MODES.map((m) => r[m] ? `${m}: ${r[m].calls}c ${Math.round(r[m].tris / 1000)}kt ${r[m].shadowCalls}s ${r[m].updMs}+${r[m].renMs}ms` : '')].join(' | '));
Q.finish();
