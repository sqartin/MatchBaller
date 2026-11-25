// Full game (bootAll): the rear-engine pair appears in the dev menu's vehicle list, spawns from its button, the player
// drives the Turbo flat out on the real map (active spoiler rises, no errors) and the RS is driven too.
//   node tools/harness.mjs tests/harness/vehmodel_akbaba_game.js --seconds 900
import { bootQA } from './qa_common.js';
const Q = await bootQA();
const { game, R, check, run, shot, drive, release } = Q;
const dev = game.devmenu, player = game.player;
const frames = (n) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };
game.flow.newGame(); await run(3);
for (let i = 0; i < 20 && (game.missions.active || game.mode !== 'play'); i++) { if (game.missions.active) game.missions.abort(); Q.closeMenus(); if (game.mode === 'cutscene') game.setMode('play'); await run(0.5); }
check('in play', game.mode === 'play', game.mode);
// find a long straight road edge for the drive test
const L = game.world.layout || game.layout;
let best = null;
if (L && L.edges) for (const e of L.edges) { const len = Math.hypot(e.bx - e.ax, e.bz - e.az); if (len > 260 && (!best || len > best.len) && e.width >= 9) best = { e, len }; }
if (best) { const e = best.e; Q.putFoot(e.ax + (e.bx - e.ax) * 0.1, e.az + (e.bz - e.az) * 0.1, Math.atan2(e.bx - e.ax, e.bz - e.az)); await run(1); }
R.notes.road = best ? { len: Math.round(best.len), district: best.e.district } : null;
dev.open(); frames(1);
const panel = document.getElementById('dev-menu');
const types = [...panel.querySelectorAll('[data-a="veh"]')].map((e) => e.dataset.v);
check('listed in dev menu', types.includes('akbaba_rs') && types.includes('akbaba_turbo'), types);
const got = {};
for (const t of ['akbaba_rs', 'akbaba_turbo']) {
  const n0 = game.vehicles.list.length;
  panel.querySelector(`[data-a="veh"][data-v="${t}"]`).click(); frames(1);
  const v = game.vehicles.list[game.vehicles.list.length - 1];
  check('spawned ' + t, game.vehicles.list.length === n0 + 1 && v.type === t, v && v.type);
  got[t] = v;
  if (t === 'akbaba_rs') { game.vehicles.despawn(v); }
}
dev.close(); frames(2);
await run(1); await shot('spawned_turbo');
const results = {};
for (const t of ['akbaba_turbo', 'akbaba_rs']) {
  let v = got[t];
  if (!v || !v.alive || v.type !== t) { dev.open(); frames(1); panel.querySelector(`[data-a="veh"][data-v="${t}"]`).click(); frames(1); dev.close(); v = game.vehicles.list[game.vehicles.list.length - 1]; }
  player.enterVehicle(v, { instant: true }); await run(0.5);
  check('player in ' + t, player.vehicle === v, player.vehicle && player.vehicle.type);
  drive({ throttle: 1, steer: 0 });
  let vmax = 0, t100 = -1;
  for (let i = 0; i < 70; i++) { await run(0.1); vmax = Math.max(vmax, v.speed); if (t100 < 0 && v.speed > 27.78) t100 = (i + 1) * 0.1; }
  const lift = v.model.group.children.find((o) => o.material && o.material.userData && o.material.userData.u).material.userData.u.uLights.value[11];
  results[t] = { vmaxKmh: Math.round(vmax * 3.6), t100, lift: +lift.toFixed(3), health: Math.round(v.health) };
  await shot('driving_' + t);
  drive({ throttle: 0, brake: 1 }); await run(3); release();
  player.exitVehicle({ instant: true }); await run(0.5);
  game.vehicles.despawn(v);
}
R.notes.drive = results;
check('turbo spoiler rose at speed', results.akbaba_turbo.lift > 0.03 || results.akbaba_turbo.vmaxKmh < 95, results.akbaba_turbo);
Q.finish();
