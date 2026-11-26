// Close-up pose sheet for gear.js: pedalling rider at four crank angles (side view, legs on the pedals), the skydive
// box / dive poses, hanging under the canopy, the jetpack hover (front / back). Visual check only (+ no errors).
//   node tools/harness.mjs tests/harness/gear_pose.js --seconds 600 --mobile
import { setup, finish } from './gear_common.js';

const { game, player, run, shot, check, R, axes } = await setup();
const G = game.gear, V = game.vehicles;
const cam = (p, l, fov = 40) => game.cameraRig.cinematic({ position: p, lookAt: l, fov, blend: 0 });
// the subject keeps falling while the shot renders: stop it for the close-up (the pose does not depend on the speed)
const still = () => { const b = player.character.body; if (b) { b.velocity.set(0, 0, 0); } };
try {
  const rw = game.world.poi('airport_runway_start');
  const x0 = rw.x + 220, z0 = rw.z + 30;
  game.sky.setTime(11);
  // ---- pedalling: four crank angles, side view from the rider's left
  for (const type of ['kumru', 'karaca']) {
    player.teleport(x0, undefined, z0 - 3, Math.PI / 2); await run(0.3);
    const v = V.spawn(type, { position: [x0, 0.3, z0], yaw: Math.PI / 2, color: 0x1d6f78 });
    await run(0.5); player.enterVehicle(v, { instant: true }); await run(1.2);
    const st = G.bicycles.list.get(v);
    for (const [i, a] of [[0, 0], [1, Math.PI / 2], [2, Math.PI], [3, Math.PI * 1.5]]) {
      st.ang = a; await run(0.4);
      cam([v.position.x, 1.05, v.position.z - 3.1], [v.position.x, 0.75, v.position.z], 42);
      await run(0.05); await shot(`pose_${type}_${i}`);
    }
    game.cameraRig.endCinematic(0);
    player.exitVehicle({ instant: true }); await run(0.3); V.despawn(v);
  }
  // ---- skydive: box and dive
  G.skydive(700); await run(2.5);
  const p = player.position;
  still(); cam([p.x + 3.2, p.y + 2.2, p.z + 1.2], [p.x, p.y + 0.9, p.z], 40); await run(0.03); await shot('pose_freefall_box');
  axes.moveY = 1; await run(1.5);
  still(); cam([p.x + 3.2, p.y + 2.2, p.z + 1.2], [p.x, p.y + 0.9, p.z], 40); await run(0.03); await shot('pose_freefall_dive');
  axes.moveY = null; axes.moveX = 1; await run(1);
  still(); cam([p.x - 1.5, p.y + 3.2, p.z - 3], [p.x, p.y + 0.9, p.z], 40); await run(0.03); await shot('pose_freefall_turn');
  axes.moveX = null;
  game.cameraRig.endCinematic(0);
  G.openParachute(); await run(3);
  still(); cam([p.x + 5, p.y + 3, p.z + 5], [p.x, p.y + 3.2, p.z], 55); await run(0.03); await shot('pose_canopy_side');
  still(); cam([p.x + 1.8, p.y + 1.2, p.z + 1.8], [p.x, p.y + 1.3, p.z], 45); await run(0.03); await shot('pose_canopy_pilot');
  axes.moveX = -1; await run(1.2);
  still(); cam([p.x + 5, p.y + 3, p.z + 5], [p.x, p.y + 3.2, p.z], 55); await run(0.03); await shot('pose_canopy_turn');
  axes.moveX = null;
  game.cameraRig.endCinematic(0);
  axes.moveY = 1; await run(240, () => G.parachute === 'none', 0.25); axes.moveY = null;
  check('landed', G.parachute === 'none' && player.alive);
  // ---- jetpack hover
  player.teleport(x0, undefined, z0, Math.PI / 2); await run(0.6);
  G.equipJetpack(true); await run(0.3);
  await window.__key('Space', 'down'); await run(1.6); await window.__key('Space', 'up'); await run(1);
  const q = player.position, f = [Math.sin(player.yaw), Math.cos(player.yaw)];
  cam([q.x + f[0] * 3, q.y + 1.4, q.z + f[1] * 3], [q.x, q.y + 1, q.z], 45); await run(0.03); await shot('pose_jet_front');
  cam([q.x - f[0] * 2.6 + f[1] * 1.2, q.y + 1.6, q.z - f[1] * 2.6 - f[0] * 1.2], [q.x, q.y + 0.9, q.z], 45); await run(0.03); await shot('pose_jet_back');
  game.cameraRig.endCinematic(0);
} catch (e) { check('exception', false, String(e && e.stack || e)); }
finish(game, R);
