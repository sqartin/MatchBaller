// QA look-around: screenshots of shore spots in the real city (Moda beach, both promenades, Kız Kulesi islet, the port
// quay corner) + the player standing at each spot.   node tools/harness.mjs tests/harness/qa_shots.js --seconds 400
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, run, shot, putFoot } = Q;
const { world, player } = game;
const spots = [
  ['moda_beach', 346, 667, -Math.PI / 2],
  ['moda_beach_b', 360, 630, Math.PI / 2],
  ['uskudar_prom', 240, -60, -Math.PI / 2],
  ['besiktas_prom', -230, -200, Math.PI / 2],
  ['bebek_prom', -260, -650, Math.PI / 2],
  ['sarayburnu_prom', 280, 400, 0],
  ['port_corner', 330, 436, Math.PI],
  ['islet', 128, 40, -Math.PI / 2],
];
try {
  game.flow.startup({}); await run(0.5); game.flow.newGame(); await run(2.5); game.flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(0.5); Q.closeMenus();
  game.sky.setTime && game.sky.setTime(11);
  R.notes.spots = [];
  for (const [name, x0, z0, yaw] of spots) {
    let x = x0, z = z0;
    if (name.endsWith('_prom')) {   // snap to the promenade strip: walk inland from the water until dry sidewalk
      for (let k = 0; k < 80 && (world.isWater(x, z) || world.surfaceAt(x, z) !== 'sidewalk'); k++) x += Math.sin(yaw + Math.PI) * 1.5;
    }
    putFoot(x, z, yaw); await run(1.5);
    game.cameraRig.yaw = yaw; game.cameraRig.pitch = -0.12;
    await run(0.4);
    const sy = world.surfaceY ? world.surfaceY(player.position.x, player.position.z) : 0;
    R.notes.spots.push([name, Math.round(player.position.x), Math.round(player.position.z), +(player.position.y - sy).toFixed(2), world.surfaceAt(x, z)]);
    await shot('look_' + name);
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
