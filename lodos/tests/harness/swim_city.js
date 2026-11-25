// Swimming in the real city (bootAll): walk off the European quay into the Boğaz, swim 50 m out, swim to the
// Beşiktaş pier and climb out onto it; a civilian dropped into the sea swims ashore by itself; a car driven off the
// quay sinks while the player swims up.
//   node tools/harness.mjs tests/harness/swim_city.js --seconds 900
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, shot, putFoot, closeMenus } = Q;
const { player } = game;
const rig = game.cameraRig;
const T = new THREE.Vector3();
const r2 = (v) => Math.round(v * 100) / 100;
const pos = () => [r2(player.position.x), r2(player.position.y), r2(player.position.z)];
/** Stick input that moves the player towards (x, z) whatever the camera does. */
function steer(x, z, mag = 1) {
  const p = player.position, f = rig.forwardXZ;
  let dx = x - p.x, dz = z - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  drive({ moveY: (dx * f.x + dz * f.z) * mag, moveX: (-dx * f.z + dz * f.x) * mag });
}
async function goTo(x, z, maxSec, until, mag = 1) {
  for (let t = 0; t < maxSec; t += 0.1) {
    steer(x, z, mag);
    await run(0.1);
    if (until && until()) return true;
  }
  return !!(until && until());
}
try {
  game.setMode('play'); closeMenus();
  if (game.peds && game.peds.setEnabled) game.peds.setEnabled(false);
  if (game.traffic && game.traffic.setEnabled) game.traffic.setEnabled(false);
  if (game.police && game.police.setEnabled) game.police.setEnabled(false);
  if (game.wanted) game.wanted.suppressed = true;
  if (game.sky && game.sky.setTime) { game.sky.setTime(13); game.sky.setTimePaused && game.sky.setTimePaused(true); }
  const ch = () => player.character;
  putFoot(-227, -200, Math.PI / 2); rig.snap(true);
  await run(1);
  Q.watch('swim');
  const h0 = player.health;
  // ---- walk off the quay
  const splashes = []; const offS = game.events.on('character:swim', (e) => { if (e.character === ch()) splashes.push([e.swimming, r2(game.time.elapsed)]); });
  const inWater = await goTo(-180, -200, 8, () => ch().swimming);
  R.notes.entry = { inWater, pos: pos(), state: ch().state, health: player.health, healthBefore: h0 };
  check('walked into the water and swims', inWater && ch().state === 'swim', R.notes.entry);
  await run(1.5);
  R.notes.float = { y: r2(ch().position.y), head: r2(ch().head(T).y), sea: game.characters.seaLevel };
  check('floats with the head above water', ch().head(T).y > -0.45 && ch().position.y < -1.4, R.notes.float);
  check('no damage from jumping in', player.health === h0, [player.health, h0]);
  await shot('swim_tread');
  // ---- swim 50 m east
  const x0 = player.position.x, t0 = game.time.elapsed;
  const far = await goTo(x0 + 60, -200, 45, () => player.position.x > x0 + 50);
  const dt = game.time.elapsed - t0;
  R.notes.swim50 = { ok: far, seconds: r2(dt), speed: r2(50 / dt), pos: pos(), state: ch().state, weaponDrawn: player.weaponDrawn };
  check('swam 50 m', far && ch().swimming, R.notes.swim50);
  check('swim speed ≈ 1.8 m/s', 50 / dt > 1.4 && 50 / dt < 2.2, R.notes.swim50.speed);
  await shot('swim_crawl');
  // sprint stroke
  Q.hold('sprint', true); await goTo(x0 + 80, -212, 2);
  R.notes.sprint = r2(Math.hypot(player.velocity.x, player.velocity.z));
  Q.hold('sprint', false);
  check('sprint stroke faster', R.notes.sprint > 2.3, R.notes.sprint);
  // no weapons while swimming
  player.inventory.give('pistol', 30); player.inventory.select('pistol'); Q.tap('aim'); Q.tap('fire'); await run(0.3);
  check('no weapons while swimming', !player.weaponDrawn && !player.aiming, [player.weaponDrawn, player.aiming]);
  // ---- to the Beşiktaş pier (another shore) and out onto it
  const pier = game.world.layout.decks.find((d) => d.type === 'pier' && /Beşiktaş/.test(d.name) && d.w < 20);
  // the pier's south edge point closest to us
  const ux = Math.cos(pier.yaw), uz = -Math.sin(pier.yaw), vx = Math.sin(pier.yaw), vz = Math.cos(pier.yaw);
  const px = player.position.x, pz = player.position.z;
  let along = (px - pier.x) * vx + (pz - pier.z) * vz; along = Math.max(-pier.d / 2 + 5, Math.min(pier.d / 2 - 5, along));
  const side = ((px - pier.x) * ux + (pz - pier.z) * uz) > 0 ? 1 : -1;
  const ex = pier.x + vx * along + ux * side * (pier.w / 2 + 0.3), ez = pier.z + vz * along + uz * side * (pier.w / 2 + 0.3);
  const tx = pier.x + vx * along, tz = pier.z + vz * along;
  R.notes.pierTarget = [r2(ex), r2(ez)];
  let climbed = false, sawClimb = false;
  climbed = await goTo(tx, tz, 30, () => { if (ch().climbing) sawClimb = true; if (Math.round(game.time.elapsed * 10) % 50 === 0) console.log("swim", pos(), ch().state, ch()._push.toFixed(2)); return !ch().swimming && ch().onGround; });
  {
    const c = ch(), cs = game.characters, b = c.body, p = b.position, sea = cs.seaLevel;
    const f = Math.atan2(tx - p.x, tz - p.z), dx = Math.sin(f), dz = Math.cos(f);
    const rows = [];
    for (let r = 0; r <= 2.0; r += 0.25) rows.push([r, r2(cs.floorAt(p.x + dx * r, sea + 3.3, p.z + dz * r, b)), r2(game.world.heightAt(p.x + dx * r, p.z + dz * r))]);
    R.notes.diag = { p: [r2(p.x), r2(p.y), r2(p.z)], dir: [r2(dx), r2(dz)], rows };
  }
  await run(1.2);
  R.notes.out = { climbed, sawClimb, pos: pos(), state: ch().state, deckY: r2(game.world.heightAt(player.position.x, player.position.z)), health: player.health, splashes };
  check('climbed out onto the pier', climbed && sawClimb && player.position.y > -0.2 && !ch().swimming, R.notes.out);
  release(); await run(0.5);
  await shot('out_on_pier');
  offS();

  // ---- a civilian dropped in the sea swims ashore on its own
  const civ = game.characters.create({ preset: 'civilian', seed: 77, kind: 'ped', position: [-212, -1.8, -190] });
  await run(0.5);
  R.notes.civIn = { swimming: civ.swimming, state: civ.state };
  check('civilian swims', civ.swimming, R.notes.civIn);
  let civOut = false;
  for (let t = 0; t < 40 && !civOut; t += 1) { await run(1); civOut = !civ.swimming && civ.position.y > -0.3; }
  R.notes.civOut = { out: civOut, pos: [r2(civ.position.x), r2(civ.position.y), r2(civ.position.z)], state: civ.state, swimTime: r2(civ.swimTime) };
  check('civilian climbed ashore', civOut, R.notes.civOut);
  game.characters.remove(civ);

  // ---- a car driven off the quay sinks, the player swims up
  putFoot(-240, -200, Math.PI / 2); await run(0.5);
  const car = game.vehicles.spawn('sedan', { position: [-234, 0.4, -200], yaw: Math.PI / 2 });
  await run(0.5);
  player.enterVehicle(car, { instant: true }); await run(0.3);
  car.body.velocity.set(9, 0, 0); drive({ throttle: 0.6 });
  let left = false;
  for (let t = 0; t < 8 && !left; t += 0.1) { await run(0.1); left = !player.inVehicle; }
  drive({ throttle: 0 });
  await run(3.5);
  R.notes.sink = { left, inVehicle: player.inVehicle, swimming: ch().swimming, carAlive: car.alive, carY: r2(car.position.y), pos: pos(), wasted: player.wasted };
  check('player left the sinking car and swims', left && ch().swimming && !player.wasted, R.notes.sink);
  check('car lost in deep water', car.alive === false, R.notes.sink);
  await shot('car_sunk');
  // swim back and climb onto the quay
  const back = await goTo(-232, -200, 40, () => !ch().swimming && ch().onGround);
  await run(1);
  R.notes.quay = { back, pos: pos(), state: ch().state };
  check('climbed onto the quay', back && player.position.y > -0.2, R.notes.quay);
  release();
} catch (err) { R.fails.push('threw ' + err.message + ' ' + (err.stack || '').split('\n').slice(0, 3).join(' | ')); }
Q.finish();
