// Vehicle vs pedestrian in the real city (bootAll), on the Boğaz Köprüsü deck (long, straight, no traffic):
// cars at 10 / 20 / 40 / 70 km/h into standing peds (all must fall; damage reported), a car driving over a downed
// body and over a corpse (it must pass, wheels deal damage), the player and a cop knocked down / run over.
//   node tools/harness.mjs tests/harness/runover_city.js --seconds 900
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, putFoot, closeMenus } = Q;
const { player, characters, vehicles } = game;
const cam = game.camera;
const r2 = (v) => Math.round(v * 100) / 100;
const Z = -436;                      // a lane of the deck
let push = null;                     // { car, v, untilX }: cruise control (sets the body velocity every fixed step)
game.addSystem('qaCruise', {
  fixedUpdate() {
    if (!push) return;
    const b = push.car.body;
    if (push.car.position.x >= push.untilX) { push = null; return; }
    b.velocity.x = push.v; b.velocity.z = 0; b.angularVelocity.y = 0;
    b.wakeUp();
  },
});
const hits = [];
game.events.on('character:hitByVehicle', (e) => hits.push({ who: e.character.name, speed: r2(e.speed), runOver: !!e.runOver }));
const deckY = (x, z) => game.world.heightAt(x, z);
function spawnCar(type, x, z) {
  const c = vehicles.spawn(type, { position: [x, deckY(x, z) + 0.4, z], yaw: Math.PI / 2 });
  return c;
}
function ped(x, z, preset = 'civilian', kind = 'ped', seed = 5) {
  return characters.create({ preset, seed, kind, team: kind === 'cop' ? 'police' : 'civilian', position: [x, deckY(x, z), z], yaw: -Math.PI / 2 });
}
function view(x, z, dist = 9) { game.cameraRig.cinematic({ position: new THREE.Vector3(x - 2, deckY(x, z) + 3.2, z + dist), lookAt: new THREE.Vector3(x + 1, deckY(x, z) + 0.6, z), blend: 0 }); }
try {
  game.setMode('play'); closeMenus();
  for (const s of ['peds', 'traffic', 'police', 'npcs']) if (game[s] && game[s].setEnabled) game[s].setEnabled(false);
  if (game.wanted) game.wanted.suppressed = true;
  if (game.sky && game.sky.setTime) { game.sky.setTime(13); game.sky.setTimePaused && game.sky.setTimePaused(true); }
  putFoot(-60, Z - 6, 0); player.setControl(false);
  await run(1);
  Q.watch('runover');
  R.notes.hits = {};
  let X = -150;
  for (const kmh of [10, 20, 40, 70]) {
    const v = kmh / 3.6;
    const car = spawnCar('sedan', X, Z);
    const p = ped(X + 9, Z);
    await run(0.6);
    const h0 = p.health;
    push = { car, v, untilX: X + 9 - 3.2 };
    let fell = false, t = 0;
    for (; t < 3 && !fell; t += 0.1) { await run(0.1); fell = p.state === 'ragdoll' || p.state === 'dead'; }
    const sp0 = r2(Math.hypot(car.velocity.x, car.velocity.z));
    await run(0.4);
    if (kmh === 40) { view(X + 10, Z); await run(0.1); await shot('hit_40kmh'); game.cameraRig.endCinematic(0); }
    R.notes.hits[kmh + 'kmh'] = { fell, damage: r2(h0 - p.health), lastHit: r2(p.lastHitDamage), alive: p.alive, state: p.state, carSpeedAfter: sp0 };
    check(`ped falls at ${kmh} km/h`, fell, R.notes.hits[kmh + 'kmh']);
    await run(2);
    vehicles.despawn(car); characters.remove(p);
    X += 30;
  }
  const d = R.notes.hits;
  check('damage grows with speed', d['10kmh'].damage < 6 && d['20kmh'].damage > d['10kmh'].damage && d['40kmh'].damage > d['20kmh'].damage && (d['70kmh'].damage >= d['40kmh'].damage || !d['70kmh'].alive), d);
  check('70 km/h is deadly', !d['70kmh'].alive, d['70kmh']);

  // ---- drive over a downed body (left wheels over it)
  {
    const bx = -20;
    const p = ped(bx, Z);
    await run(0.5);
    p.ragdoll(new THREE.Vector3(0, 0, 60), 12);
    await run(2.2);
    const lie = [r2(p.position.x), r2(p.position.z)];
    const car = spawnCar('sedan', bx - 12, p.position.z + 0.78);
    await run(0.5);
    const h0 = p.health, n0 = p.runOverCount;
    push = { car, v: 15 / 3.6, untilX: bx + 8 };
    let shotDone = false;
    for (let t = 0; t < 6 && car.position.x < bx + 7; t += 0.1) {
      await run(0.1);
      if (!shotDone && car.position.x > bx - 1.2) { shotDone = true; view(bx, Z, 7); await run(0.1); await shot('over_body'); game.cameraRig.endCinematic(0); }
    }
    push = null;
    R.notes.overDowned = { lie, passed: car.position.x > bx + 6, carX: r2(car.position.x), speed: r2(Math.hypot(car.velocity.x, car.velocity.z)), damage: r2(h0 - p.health), wheels: p.runOverCount - n0, alive: p.alive, state: p.state };
    check('car passes over a downed body', R.notes.overDowned.passed, R.notes.overDowned);
    check('wheels deal run-over damage', R.notes.overDowned.wheels >= 2 && R.notes.overDowned.damage > 10, R.notes.overDowned);
    vehicles.despawn(car); characters.remove(p);
  }
  // ---- drive over a corpse at 25 km/h
  {
    const bx = 20;
    const p = ped(bx, Z, 'worker', 'ped', 9);
    await run(0.5);
    p.kill({ type: 'fall' });
    await run(4);
    const car = spawnCar('suv', bx - 14, p.position.z + 0.81);
    await run(0.5);
    const n0 = p.runOverCount;
    push = { car, v: 25 / 3.6, untilX: bx - 2.5 };
    for (let t = 0; t < 4 && car.position.x < bx + 6; t += 0.1) await run(0.1);
    push = null;
    R.notes.overCorpse = { passed: car.position.x > bx + 5, speed: r2(Math.hypot(car.velocity.x, car.velocity.z)), wheels: p.runOverCount - n0, state: p.state };
    check('car rolls over a corpse (no wall)', R.notes.overCorpse.passed && R.notes.overCorpse.speed > 3 && R.notes.overCorpse.wheels >= 1, R.notes.overCorpse);
    vehicles.despawn(car); characters.remove(p);
  }
  // ---- a cop at 20 km/h, the player at 30 km/h and then run over
  {
    const cop = ped(60, Z, 'cop', 'cop', 3);
    const car = spawnCar('hatch', 51, Z);
    await run(0.5);
    push = { car, v: 20 / 3.6, untilX: 60 - 3 };
    let fell = false;
    for (let t = 0; t < 3 && !fell; t += 0.1) { await run(0.1); fell = cop.state === 'ragdoll'; }
    R.notes.cop = { fell, damage: r2(cop.maxHealth - cop.health) };
    check('cop knocked down', fell, R.notes.cop);
    await run(1); vehicles.despawn(car); characters.remove(cop);
  }
  {
    putFoot(100, Z, -Math.PI / 2); await run(0.8);
    const ch = player.character, h0 = player.health;
    const car = spawnCar('van', 90, Z);
    await run(0.5);
    push = { car, v: 30 / 3.6, untilX: 100 - 3 };
    let fell = false;
    for (let t = 0; t < 3 && !fell; t += 0.1) { await run(0.1); fell = ch.state === 'ragdoll'; }
    await run(0.8);
    const hHit = player.health;
    ch.ragdoll(new THREE.Vector3(0, 0, 0), 10);          // keep the player down for the run-over pass
    await run(1);
    // run over the lying player with a second car
    const car2 = spawnCar('sedan', ch.position.x - 12, ch.position.z + 0.78);
    await run(0.4);
    push = { car: car2, v: 20 / 3.6, untilX: ch.position.x + 6 };
    for (let t = 0; t < 6 && car2.position.x < ch.position.x + 5 && ch.state === 'ragdoll'; t += 0.1) await run(0.1);
    push = null;
    R.notes.player = { fell, hitDamage: r2(h0 - hHit), runOverDamage: r2(hHit - player.health), wheels: ch.runOverCount, wasted: player.wasted };
    check('player knocked down', fell && h0 - hHit > 5, R.notes.player);
    check('player run over', R.notes.player.wheels >= 2 && R.notes.player.runOverDamage > 10, R.notes.player);
    vehicles.despawn(car); vehicles.despawn(car2);
  }
  R.notes.events = hits.length; R.notes.runOverEvents = hits.filter((h) => h.runOver).length;
  check('hitByVehicle events', hits.length >= 6, hits);
} catch (err) { R.fails.push('threw ' + err.message + ' ' + (err.stack || '').split('\n').slice(0, 3).join(' | ')); }
Q.finish();
