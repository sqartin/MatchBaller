// Bicycles: the three models side by side (close-ups), ride the city bike (hold → effort-limited pace, Shift mashing →
// faster, top ≤ 45 km/h), pedalling close-up, bunny hop (BMX), MTB vs city bike off-road in Belgrad, falling off in a
// crash, bike rack spawn; no errors.
//   node tools/harness.mjs tests/harness/gear_bike.js --seconds 900 --mobile [--quality potato]
import { setup, finish } from './gear_common.js';

const { game, player, run, shot, check, R, axes, press, pos } = await setup();
const G = game.gear, V = game.vehicles;
const kmh = (v) => Math.round(Math.abs(v.speed) * 3.6 * 10) / 10;
async function ride(type, x, z, yaw) {
  if (player.inVehicle) { player.exitVehicle({ instant: true }); await run(0.3); }
  player.teleport(x, undefined, z, yaw); await run(0.4);
  const v = V.spawn(type, { position: [x + Math.sin(yaw) * 3, game.world.heightAt(x, z) + 0.3, z + Math.cos(yaw) * 3], yaw, color: 0x1d6f78 });
  await run(0.3);
  player.enterVehicle(v, { instant: true }); await run(0.5);
  return v;
}
try {
  const sq = game.world.poi('airport_runway_start');
  const x0 = sq.x + 200, z0 = sq.z;
  // ---- the three models, parked side by side (LOD0 close-ups)
  player.teleport(x0, undefined, z0 - 8, 0); await run(0.5);
  const park = ['kumru', 'cekirge', 'karaca'].map((t, i) => V.spawn(t, { position: [x0 + i * 1.6, 0.3, z0], yaw: Math.PI / 2, mode: 'parked', color: [0x1d6f78, 0xb3120c, 0xe2a640][i] }));
  await run(1.5);
  check('three bicycles spawned', park.every((v) => v && v.def.pedal && G.bicycles.list.has(v)), park.map((v) => v && v.type));
  R.n.tris = park.map((v) => v.model && v.model.type);
  game.cameraRig.cinematic({ position: [x0 + 1.6, 1.3, z0 - 3.6], lookAt: [x0 + 1.6, 0.55, z0], fov: 50, blend: 0 }); await run(0.4);
  await shot('bike_lineup');
  for (const [i, n] of [[0, 'kumru'], [1, 'cekirge'], [2, 'karaca']]) {
    game.cameraRig.cinematic({ position: [x0 + i * 1.6 + 0.4, 1.0, z0 - 1.9], lookAt: [x0 + i * 1.6, 0.55, z0], fov: 45, blend: 0 }); await run(0.3);
    await shot('bike_model_' + n);
  }
  game.cameraRig.endCinematic(0);
  for (const v of park) V.despawn(v);

  // ---- city bike: hold vs mash
  const v = await ride('kumru', x0, z0 + 20, Math.PI / 2);
  check('riding the city bike', player.inVehicle && player.vehicle === v && game.input.context === 'vehicle');
  axes.throttle = 1; axes.brake = 0;
  await run(9);
  const hold = kmh(v);
  check('hold pace (effort-limited)', hold > 18 && hold < 36, hold);
  await shot('bike_ride');
  for (let i = 0; i < 24; i++) { await window.__key('ShiftLeft', 'down'); await run(0.1); await window.__key('ShiftLeft', 'up'); await run(0.15); }
  const mash = kmh(v);
  check('mashing is faster, still a bicycle', mash > hold + 2 && mash < 46, { hold, mash });
  R.n.speeds = { hold, mash };
  // pedalling close-up (side view, tracking)
  game.cameraRig.cinematic({ position: [v.position.x + Math.cos(v.yaw) * 3.2, 1.1, v.position.z - Math.sin(v.yaw) * 3.2], lookAt: v, fov: 45, blend: 0 });
  await run(0.15); await shot('bike_pedal_a'); await run(0.12); await shot('bike_pedal_b');
  game.cameraRig.endCinematic(0);
  axes.throttle = null; axes.brake = null;
  await run(3);

  // ---- BMX bunny hop
  const b = await ride('cekirge', x0 + 40, z0 + 40, Math.PI / 2);
  axes.throttle = 1; await run(4);
  const gy = game.world.heightAt(b.position.x, b.position.z);
  let maxY = 0;
  await window.__key('Space', 'down'); await run(0.05); await window.__key('Space', 'up');
  for (let i = 0; i < 8; i++) { await run(0.05); maxY = Math.max(maxY, b.position.y - gy); if (i === 3) await shot('bike_hop'); }
  check('bunny hop lifts the BMX', maxY > 0.35, { maxY });
  axes.throttle = null; await run(2);

  // ---- off-road: Belgrad park relief (MTB keeps the pace, city bike bogs down)
  const ox = -2950 + 150, oz = -2050 - 60;
  const res = {};
  for (const t of ['karaca', 'kumru']) {
    const w = await ride(t, ox, oz, 0);
    axes.throttle = 1; await run(8);
    res[t] = { kmh: kmh(w), surf: game.world.surfaceAt(w.position.x, w.position.z) };
    if (t === 'karaca') await shot('bike_mtb_offroad');
    axes.throttle = null;
    player.exitVehicle({ instant: true }); await run(0.3); V.despawn(w);
  }
  check('MTB faster off-road than the city bike', res.karaca.kmh > res.kumru.kmh + 3, res);

  // ---- crash: ride into a parked truck → thrown off
  const c = await ride('karaca', x0, z0 - 40, Math.PI / 2);
  const tx = x0 + 45;
  V.spawn('truck', { position: [tx, 0.5, z0 - 40], yaw: 0, mode: 'parked' });
  const spLog = [];
  axes.throttle = 1;
  for (let i = 0; i < 24; i++) { await window.__key('ShiftLeft', 'down'); await run(0.1); await window.__key('ShiftLeft', 'up'); await run(0.12); spLog.push(kmh(c)); if (!player.inVehicle) break; }
  R.n.crashSpeeds = spLog.join(',');
  await run(6, () => !player.inVehicle);
  check('thrown off in the crash', !player.inVehicle && (player.character.state === 'ragdoll' || player.health < 100), { st: player.character.state, hp: player.health, kmh: kmh(c) });
  await shot('bike_crash');
  axes.throttle = null;
  await run(4);

  // ---- ambient cyclist (light AI on the road lanes)
  {
    if (player.inVehicle) { player.exitVehicle({ instant: true }); await run(0.3); }
    const cq = game.world.poi('clock_square');
    player.spawn({ x: cq.x, z: cq.z, yaw: 0 }); await run(1);
    const cy = G.bicycles.cyclists;
    await run(40, () => cy.length > 0, 0.25);
    check('ambient cyclist spawned', cy.length > 0, cy.length);
    if (cy.length) {
      const c = cy[0], p0 = c.v.position.clone();
      await run(5);
      const moved = c.v.position.distanceTo(p0);
      check('cyclist rides along the lane', moved > 8 && c.v.driver === c.ch, { moved, kmh: kmh(c.v), st: c.d && c.d.state });
      const v = c.v;
      game.cameraRig.cinematic({ position: [v.position.x + Math.cos(v.yaw) * 4, v.position.y + 1.6, v.position.z - Math.sin(v.yaw) * 4], lookAt: v, fov: 50, blend: 0 });
      await run(0.2); await shot('bike_cyclist'); game.cameraRig.endCinematic(0);
    }
  }

  // ---- bike racks
  const rack = G.spots.find((s) => s.kind === 'rack' && s.poi === 'ferry_pier');
  if (rack) {
    player.teleport(rack.x + 5, undefined, rack.z + 5, 0); await run(2.5);
    check('rack bicycle parked', !!rack.bike && rack.bike.def.pedal, rack && { x: rack.x, z: rack.z });
    if (rack.bike) { game.cameraRig.cinematic({ position: [rack.x + 3, 1.6, rack.z + 3], lookAt: [rack.x, 0.5, rack.z], fov: 50, blend: 0 }); await run(0.3); await shot('bike_rack'); game.cameraRig.endCinematic(0); }
  }
} catch (e) { check('exception', false, String(e && e.stack || e)); }
finish(game, R);
