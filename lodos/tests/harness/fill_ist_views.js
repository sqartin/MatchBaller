// "İstanbul havası" fill check (full game, boot() from bootAll): the start view (normal camera after "Yeni oyun"), then
// fixed street-level + aerial cameras over formerly empty patches (tests/harness/fill_strict.js lists them).
// Per view: draw calls / triangles (main pass, renderer.info), screenshot .harness/<name>/<quality>_<view>.png
//   node tools/harness.mjs tests/harness/fill_ist_views.js --mobile --quality potato --seconds 1500 --name fill_ist_potato
// globalThis.__views = 'a,b' limits the views (set via --name suffix-free edits; default all).
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const renderer = game.renderer, cam = game.camera;
let view = null;
function applyCam() {
  if (!view) return;
  const gy = game.world.heightAt(view.x, view.z);
  cam.position.set(view.x, gy + view.up, view.z);
  cam.lookAt(view.x + Math.sin(view.yaw) * 30, cam.position.y + Math.tan(view.pitch ?? -0.05) * 30, view.z + Math.cos(view.yaw) * 30);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: view.x, y: gy, z: view.z });
}
const CAT = { on: false, m: new Map() };
const origRBD = renderer.renderBufferDirect;
renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
  if (CAT.on && object && scene !== null) {
    let n = object; while (n && n.parent && n.parent !== game.scene) n = n.parent;
    const k = (n && n.name) || object.name || object.type;
    let t = geometry.index ? geometry.index.count : geometry.attributes.position ? geometry.attributes.position.count : 0;
    if (group) t = Math.min(t, group.count); t = Math.min(t, geometry.drawRange.count) / 3;
    if (object.isInstancedMesh) t *= object.count;
    const e = CAT.m.get(k) || [0, 0]; e[0]++; e[1] += Math.round(t); CAT.m.set(k, e);
  }
  return origRBD.call(this, camera, scene, geometry, material, object, group);
};
function stats() {
  for (let i = 0; i < 2; i++) game.render(1 / 60);
  CAT.m.clear(); CAT.on = true; game.render(1 / 60); CAT.on = false;
  const i = renderer.info.render;
  const cats = [...CAT.m.entries()].sort((a, b) => b[1][1] - a[1][1]).slice(0, 6).map(([k, v]) => `${k}:${v[0]}/${(v[1] / 1000).toFixed(1)}k`).join(' ');
  return { calls: i.calls, tris: i.triangles, cats };
}
async function measure(v) {
  view = v;
  Q.putFoot(v.px ?? v.x, v.pz ?? v.z, v.yaw);
  if (game.world.streaming && game.world.streaming.ready) await game.world.streaming.ready(v.x, v.z, { radius: 220 });
  await Q.run(2.5);
  applyCam();
  if (game.world.props && game.world.props.refresh) game.world.props.refresh();
  const row = { view: v.name, ...stats() };
  await window.__shot(`${game.quality.name}_${v.name}`);
  console.log('[fill_ist] ' + JSON.stringify(row));
  return row;
}

// street level (up 1.7) and aerial (up 70, looking down) over the biggest empty patches of the strict coverage map
const SPOTS = [
  ['yenikapi', -1179, 102], ['dudullu', 3199, -47], ['bayrampasa', -2739, -1088], ['kagithane', -2263, -514],
  ['umraniye', 2097, 238], ['eyup', -2168, 18], ['kartal', 3121, 369], ['beykoz', 599, -1468], ['kilyos', -1771, -3197], ['pendik', 3113, 1023],
];
R.quality = game.quality.name; R.rows = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.sky.setTimePaused?.(true); game.sky.setTime?.(11.5); game.sky.setWeather?.('clear', 0);
  await Q.run(1);
  R.rows.push({ view: 'start', ...stats() });
  await Q.shot(`${game.quality.name}_start`);
  console.log('[fill_ist] ' + JSON.stringify(R.rows[0]));
  game.uiRoot.style.visibility = 'hidden';
  if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
  game.addSystem('fillCam', { lateUpdate: applyCam });
  // along-the-street views in filled districts: a 'street' edge whose midpoint lies in the district, camera on the pavement
  const L = game.world.layout;
  for (const key of ['kagithane', 'umraniye', 'eyup', 'bayrampasa', 'pendik', 'beykoz', 'esenler']) {
    const es = L.edges.filter((e) => e.kind === 'street' && e.length > 90 && L.districtAt((e.ax + e.bx) / 2, (e.az + e.bz) / 2).key === key);
    const e = es[Math.floor(es.length / 2)]; if (!e) continue;
    const off = e.width / 2 + Math.max(1, e.sidewalk * 0.5), x = e.ax + e.dirX * 12 - e.dirZ * off, z = e.az + e.dirZ * 12 + e.dirX * off;
    try { R.rows.push(await measure({ name: 'along_' + key, x, z, yaw: Math.atan2(e.dirX, e.dirZ) - 0.12, up: 1.7, pitch: 0.06 })); } catch (err) { R.fails.push(key + ': ' + err); }
  }
  const only = (new URLSearchParams(location.search).get('views') || globalThis.__views || '').split(',').filter(Boolean);
  for (const [name, x, z] of SPOTS) {
    if (only.length && !only.includes(name)) continue;
    for (const v of [{ name: name + '_street', x: x - 40, z: z + 30, yaw: Math.PI * 0.8, up: 1.7, pitch: 0.02 }, { name: name + '_air', x: x - 70, z: z + 90, yaw: Math.PI * 0.8, up: 75, pitch: -0.55 }]) {
      try { R.rows.push(await measure(v)); } catch (err) { R.fails.push(v.name + ': ' + (err && err.stack || err)); }
    }
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
{ const s = game.world.buildings && game.world.buildings.stats; if (s) R.buildings = { n: s.buildings, chunks: s.chunks, triangles: s.triangles, midTriangles: s.midTriangles, farTriangles: s.farTriangles, colliders: s.colliders, initMs: s.initMs }; R.lod = game.lod && game.lod.stats ? JSON.stringify(game.lod.stats).slice(0, 600) : null; R.bootMs2 = R.bootMs; }
Q.finish();
