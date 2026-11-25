// Şimşek jet smoke test (full game): dev-menu "Jet (yerde)" → seated → scripted takeoff → climb → screenshots (day + a
// close-up of the model) → "Jet (havada)" → hands-off level flight. No errors.
//   node tools/harness.mjs tests/harness/aircraft_jet.js --seconds 600
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, closeMenus } = Q;
const { player, flow } = game;
const air = game.aircraft;
const kmh = (v) => Math.round(v * 3.6);
try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2); if (flow.finish) flow.finish();
  closeMenus(); if (game.missions.active) game.missions.abort(); if (game.mode !== 'play') game.setMode('play'); await run(1); closeMenus();
  game.sky.setTime(10);
  const pl = game.devmenu.cheats.spawnAircraft('simsek', 'ground');
  check('jet spawned on a road', pl && pl.type === 'simsek' && pl.onGround && game.world.isRoad(pl.position.x, pl.position.z), pl && pl.runway);
  await run(0.5);
  game.cameraRig.cinematic({ position: [pl.position.x + 9, pl.position.y + 2.5, pl.position.z + 8], lookAt: pl, fov: 50 });
  await run(0.2); await shot('jet_parked'); game.cameraRig.endCinematic(0);
  player.enterVehicle(pl, { instant: true }); await run(0.3);
  check('seated, air context', player.vehicle === pl && game.input.context === 'air', game.input.context);
  const S = { pitch: 0, roll: 0, yaw: 0, throttle: 1, brake: 0 };
  pl.scripted = S;
  let lift = 0;
  for (let t = 0; t < 30 && pl.onGround; t += 0.1) { S.pitch = pl.airspeed > pl.def.flight.vRot * 0.93 ? 0.6 : 0; await run(0.1); }
  lift = kmh(pl.airspeed);
  for (let t = 0; t < 12; t += 0.1) { S.pitch = pl.vs < 8 ? 0.35 : 0.05; await run(0.1); }
  R.notes.jet = { liftoffKmh: lift, alt: Math.round(pl.position.y), kmh: kmh(pl.airspeed), alive: pl.alive };
  check('jet took off and climbs', !pl.onGround && pl.alive && lift > 150 && lift < 200 && pl.position.y > 40, R.notes.jet);
  await shot('jet_climb');
  game.devmenu.cheats.spawnAircraft('simsek', 'air'); await run(0.3);
  const p2 = air.list[0];
  const y0 = p2.position.y;
  await run(5);
  R.notes.jetAir = { y0: Math.round(y0), y5: Math.round(p2.position.y), kmh: kmh(p2.airspeed), seated: player.vehicle === p2 };
  check('jet airborne spawn holds level hands-off', player.vehicle === p2 && Math.abs(p2.position.y - y0) < 30 && p2.alive, R.notes.jetAir);
  await shot('jet_air');
} catch (err) { check('script error', false, String(err && err.stack || err)); }
Q.finish();
