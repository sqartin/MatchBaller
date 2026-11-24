// QA: carjack a traffic car standing at a junction in the real city (diagnostics for qa_play).
//   node tools/harness.mjs tests/harness/qa_carjack.js --seconds 400
import { bootQA } from './qa_common.js';
const Q = await bootQA();
const { game, R, check, run, tap, putFoot, shot } = Q;
const { player, world } = game;
const T = { x: 0, y: 0, z: 0 };
try {
  game.flow.startup({}); await run(0.5); game.flow.newGame(); await run(2.5); game.flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(0.5); Q.closeMenus();
  const at = world.poi('safehouse'); putFoot(at.x, at.z, 0);
  const tries = [];
  for (let k = 0; k < 3; k++) {
    let v = null;
    await run(90, () => (v = game.traffic.list.find((t) => t.alive && t.driver && t.mode === 'kinematic' && Math.abs(t.speed) < 0.3 && Math.hypot(t.position.x - player.position.x, t.position.z - player.position.z) < 600) || null));
    if (!v) { tries.push('none'); continue; }
    const V = v.doorPosition('left', Q.V); putFoot(V.x, V.z, v.yaw); await run(0.1);
    const log = [];
    log.push(['cand', player.enterCandidate === v, v.speed.toFixed(2), v.driver && v.driver.isTrafficDriver]);
    tap('interact');
    for (let i = 0; i < 40 && !player.inVehicle; i++) { await run(0.15); if (i % 5 === 0) log.push([i, player.enterCandidate === v, +v.speed.toFixed(2), +Math.hypot(player.position.x - v.position.x, player.position.z - v.position.z).toFixed(1), player.character && player.character.state]); }
    tries.push({ ok: player.inVehicle && player.vehicle === v, log });
    if (player.inVehicle) { await shot('carjack_' + k); player.exitVehicle({ instant: true }); }
  }
  R.notes.tries = tries;
  check('carjack works', tries.some((t) => t.ok), tries);
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
