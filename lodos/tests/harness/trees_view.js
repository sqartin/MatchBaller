// Tree look + cost check (full game, boot() from bootAll): the start view (normal camera after "Yeni oyun"), then fixed
// cameras in the Belgrad forest, a city park with street trees, a palm promenade and a far view over the forest.
// Per view: draw calls / triangles (main pass), props stats, screenshot .harness/<name>/<quality>_<view>.png
//   node tools/harness.mjs tests/harness/trees_view.js --mobile --quality potato --seconds 900 --name trees_potato
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const renderer = game.renderer, cam = game.camera, L = game.world.layout;
const r2 = (v) => Math.round(v * 100) / 100;
let view = null;
function applyCam() {
  if (!view) return;
  const gy = game.world.heightAt(view.x, view.z);
  cam.position.set(view.x, (view.abs ? 0 : gy) + view.up, view.z);
  cam.lookAt(view.x + Math.sin(view.yaw) * 30, cam.position.y + Math.tan(view.pitch ?? -0.05) * 30, view.z + Math.cos(view.yaw) * 30);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: view.x, y: gy, z: view.z });
}
function stats() {
  for (let i = 0; i < 3; i++) game.render(1 / 60);
  const i = renderer.info.render;
  const p = game.world.props && game.world.props.stats ? { ...game.world.props.stats, grass: game.world.props.groundCover ? game.world.props.groundCover.tufts : null } : null;
  return { calls: i.calls, tris: i.triangles, props: p };
}
async function measure(v) {
  view = v;
  Q.putFoot(v.px ?? v.x, v.pz ?? v.z, v.yaw);
  if (game.world.streaming && game.world.streaming.ready) await game.world.streaming.ready(v.x, v.z, { radius: 200 });
  await Q.run(2.5);
  applyCam();
  const row = { view: v.name, ...stats() };
  await window.__shot(`${game.quality.name}_${v.name}`);
  console.log('[trees_view] ' + JSON.stringify(row));
  return row;
}

R.quality = game.quality.name; R.rows = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.sky.setTimePaused?.(true); game.sky.setTime?.(11.5); game.sky.setWeather?.('clear', 0);
  await Q.run(1);
  // start view: the real third-person camera where the new game puts the player
  R.rows.push({ view: 'start', ...stats() });
  await Q.shot(`${game.quality.name}_start`);
  console.log('[trees_view] ' + JSON.stringify(R.rows[0]));
  game.uiRoot.style.visibility = 'hidden';
  if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
  game.addSystem('treeCam', { lateUpdate: applyCam });
  const park = (L.areas || []).find((a) => a.id === 'park_gulhane');
  const views = [
    { name: 'forest', x: -3520, z: -2160, yaw: Math.PI / 2, up: 1.7, pitch: 0.02 },
    { name: 'forest_edge', x: -2440, z: -2215, yaw: Math.PI * 0.75, up: 2.2, pitch: 0.0 },
    park && { name: 'park', x: park.x + 30, z: park.z + 4, yaw: -Math.PI / 2, up: 1.8, pitch: 0.03 },
    { name: 'far', x: -2380, z: -2200, yaw: -Math.PI / 2, up: 28, pitch: -0.12 },
  ].filter(Boolean);
  for (const v of views) {
    try { R.rows.push(await measure(v)); } catch (err) { R.fails.push(v.name + ': ' + (err && err.stack || err)); }
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.counts = game.world.props && game.world.props.counts ? { ...game.world.props.counts } : null;
Q.finish();
