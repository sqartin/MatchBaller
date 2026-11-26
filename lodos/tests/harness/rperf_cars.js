// Close-up check of the merged-wheel vehicle rendering: a few car types side by side, steering + spinning wheels,
// draw calls per car. node tools/harness.mjs tests/harness/rperf_cars.js --mobile --quality potato --seconds 300
import { bootQA } from './qa_common.js';
import { setLod2Batching } from '../../src/entities/vehicleModels.js';
const Q = await bootQA();
const { game, R } = Q;
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  Q.closeMenus(); game.sky.setTimePaused?.(true); game.sky.setTime(12);
  const L = game.world.layout;
  const e = L.edges.filter((q) => q.kind === 'avenue' && q.length > 120 && !(q.ya > 0) && !(q.yb > 0))[2];
  const yaw = Math.atan2(e.dirX, e.dirZ), fx = e.dirX, fz = e.dirZ;
  const sx = e.ax + fx * 30, sz = e.az + fz * 30;
  await game.world.streaming.ready(sx, sz, { radius: 150 });
  Q.putFoot(sx - fz * 6, sz + fx * 6, yaw); await Q.run(1);
  const pl = game.player, p = { x: sx, y: game.world.heightAt(sx, sz), z: sz };
  const types = ['sedan', 'taxi', 'hatch', 'sport', 'police', 'suv'];
  const list = [];
  types.forEach((t, i) => {
    const x = p.x + fx * (i - 2.5) * 6, z = p.z + fz * (i - 2.5) * 6;
    const v = game.vehicles.spawn(t, { position: [x, game.world.heightAt(x, z) + 0.6, z], yaw });
    if (v) list.push(v);
  });
  await Q.run(1.5);
  game.cameraRig.lateUpdate = () => {};
  const cam = game.camera; cam.position.set(p.x - fz * 12, p.y + 3.5, p.z + fx * 12); cam.lookAt(p.x, p.y + 0.5, p.z); cam.updateMatrixWorld(true);
  for (const v of list) { v.model.setLOD(0); }
  // steer + spin the wheels visually
  for (const v of list) for (let i = 0; i < 4; i++) { const w = v.model.wheels[i]; if (i < 2) w.pivot.rotation.y = 0.35; w.spin.rotation.x = 1.1; }
  game.render(1 / 60); await window.__shot('cars_' + game.quality.name);
  { const b = game.scene.getObjectByName('vehicle-blobs'); R.blobs = b ? { count: b.count, vis: b.visible, m0: Array.from(b.instanceMatrix.array.slice(12, 15)).map((x) => +x.toFixed(2)), car0: [list[0].position.x, list[0].position.z].map((x) => +x.toFixed(2)) } : null; }
  R.calls = game.renderer.info.render.calls; R.tris = game.renderer.info.render.triangles;
  R.lods = list.map((v) => v.type + ':' + v.model.lod);
  cam.position.set(list[0].position.x + 3.5, list[0].position.y + 1.2, list[0].position.z + 2.5); cam.lookAt(list[0].position.x, list[0].position.y + 0.4, list[0].position.z); cam.updateMatrixWorld(true);
  game.render(1 / 60); await window.__shot('car_close_' + game.quality.name);
  // far: LOD2 batch (instanced boxes)
  cam.position.set(p.x - fz * 70, p.y + 6, p.z + fx * 70); cam.lookAt(p.x, p.y + 0.5, p.z); cam.updateMatrixWorld(true);
  await Q.run(0.3); game.cameraRig.lateUpdate = () => {}; cam.position.set(p.x - fz * 70, p.y + 6, p.z + fx * 70); cam.lookAt(p.x, p.y + 0.5, p.z); cam.updateMatrixWorld(true);
  game.render(1 / 60); game.render(1 / 60); await window.__shot('cars_far_' + game.quality.name);
  setLod2Batching(false); for (const v of list) { v.model.setLOD(1); v.model.setLOD(2); }
  game.render(1 / 60); game.render(1 / 60); await window.__shot('cars_far_nobatch_' + game.quality.name);
  setLod2Batching(true); for (const v of list) { v.model.setLOD(1); v.model.setLOD(2); }
  { const im = game.scene.getObjectByName('vehicle-lod2'); R.lod2 = im ? { count: im.count, col: Array.from(im.instanceColor.array.slice(0, 9)).map((x) => +x.toFixed(2)), m0: Array.from(im.instanceMatrix.array.slice(0, 16)).map((x) => +x.toFixed(2)), mat: im.material.type, vis: im.visible } : null; }
  R.farLods = list.map((v) => v.type + ':' + v.model.lod + ':' + v.group.visible);
  cam.position.set(list[0].position.x + 3.5, list[0].position.y + 1.2, list[0].position.z + 2.5); cam.lookAt(list[0].position.x, list[0].position.y + 0.4, list[0].position.z); cam.updateMatrixWorld(true);
  await Q.run(0.3); cam.position.set(list[0].position.x + 3.5, list[0].position.y + 1.2, list[0].position.z + 2.5); cam.lookAt(list[0].position.x, list[0].position.y + 0.4, list[0].position.z); cam.updateMatrixWorld(true);
  const sl = game.vehicles.update; game.vehicles.update = () => {};
  list[0].model.setLOD(2); game.render(1 / 60); game.render(1 / 60); await window.__shot('car_lod2_close_' + game.quality.name);
  game.vehicles.update = sl; list[0].model.setLOD(0);
  list[0].model.setDamage(0.7); game.render(1 / 60); await window.__shot('car_dent_' + game.quality.name);
} catch (err) { R.fails.push(String(err && err.stack || err)); }
Q.finish();
