// Wave 3: police witness reaction in the FULL game (bootAll):
//   A shoot a civilian in front of a foot patrol → officers open fire within ~1 s
//   B punch a civilian in front of a foot patrol → they close in and arrest (no gunfire)
//   C steal a car in front of a patrol car → it chases with the siren on
//   D kill a cop next to a foot patrol + a patrol car → every nearby unit engages
//   node tools/harness.mjs tests/harness/police_react.js --seconds 900
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, putFoot, closeMenus } = Q;
const { player, wanted, police, events, characters, combat, physics, flow } = game;
const r2 = (v) => Math.round(v * 100) / 100;
const crimes = []; events.on('wanted:crime', (e) => crimes.push({ reason: e.reason, who: e.witnessed, violent: e.violent, t: r2(game.time.elapsed) }));
let busted = 0; events.on('player:busted', () => busted++);
const o = new THREE.Vector3(), dir = new THREE.Vector3(), T = new THREE.Vector3();
const A = new THREE.Vector3(), B = new THREE.Vector3();
const STATIC = physics.groups ? physics.groups.STATIC : 1;
function clearLine(x0, z0, x1, z1) {
  A.set(x0, game.world.heightAt(x0, z0) + 1.5, z0); B.set(x1, game.world.heightAt(x1, z1) + 1.3, z1);
  return !physics.raycast(A, B, { mask: STATIC });
}
function shootChar(ch) {
  ch.chest(T);
  player.character.face && player.character.face(Math.atan2(T.x - player.position.x, T.z - player.position.z));
  player.character.muzzle(o);
  dir.set(T.x - o.x, T.y - o.y, T.z - o.z).normalize();
  return combat.fire(player.character, o, dir, { inventory: player.inventory });
}
const dbg = (u) => u.officers.map((n) => ({ b: n.behavior, tg: n.target === player.character, los: n.los, tac: n.tactic, lof: n.stats && n.stats.lofHolds, shots: n.stats && n.stats.shots,
  d: r2(n.character.position.distanceTo(player.position)), w: n.inventory && n.inventory.current, seat: !!n.character.vehicle, st: n.character.state,
  react: r2((n.reactAt || 0) - game.time.elapsed), acc: r2(n.accuracy) }));
const shots = (u) => u.officers.reduce((s, n) => s + (n.stats ? n.stats.shots : 0), 0);
function look(x, z) { game.cameraRig.yaw = Math.atan2(x - player.position.x, z - player.position.z); game.cameraRig.pitch = -0.1; }
/** Put the player `dist` m from (x, z) somewhere with a clear line to it (and the road around). */
function placeNear(x, z, dist) {
  for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8, px = x + Math.sin(a) * dist, pz = z + Math.cos(a) * dist;
    if (game.world.isWater && game.world.isWater(px, pz)) continue;
    if (!clearLine(px, pz, x, z) || !clearLine(px + 3, pz, x, z)) continue;
    putFoot(px, pz, Math.atan2(x - px, z - pz));
    return true;
  }
  return false;
}
async function freshPatrol() {
  police.clear(); wanted.reset(); await run(0.3);
  let ok = false;
  for (let i = 0; i < 6 && !ok; i++) { ok = police.force('patrol'); if (!ok) { putFoot(player.position.x + 30, player.position.z, 0); await run(0.3); } }
  if (!ok) return null;
  const u = police.units[police.units.length - 1];
  await run(1, () => u.pending === 0);
  await run(1.5);
  return u;
}
function civilianAt(x, z) {
  return characters.create({ preset: 'civilian', seed: 7 + crimes.length, team: 'civilian', position: [x, game.world.heightAt(x, z), z] });
}

try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2.2); flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(1); closeMenus();
  police.ambient = false;
  player.inventory.give('pistol', 400); player.inventory.select('pistol');
  const road = game.world.nav.nearestRoad(player.position.x, player.position.z);
  putFoot(road.x + 6, road.z, 0); await run(1);
  Q.watch('react');

  // ------------------------------------------------------------- A. gunfire murder in front of a foot patrol
  let u = await freshPatrol();
  player.character.invulnerable = true;
  check('A: foot patrol spawned', !!u, police.units.length);
  if (u) {
    const lp = u.officers[0].character.position;
    const placed = placeNear(lp.x, lp.z, 20);
    await run(0.3);
    const civ = civilianAt(player.position.x + 2.5, player.position.z + 2.5);
    await run(0.3);
    look(lp.x, lp.z);
    const t0 = game.time.elapsed;
    let firstShot = -1, n = 0;
    while (civ.alive && n < 6 && firstShot < 0) { shootChar(civ); n++; for (let s = 0; s < 4 && firstShot < 0; s++) { game.advance(0.05); if (shots(u) > 0) firstShot = game.time.elapsed - t0; } }
    for (let s = 0; s < 40 && firstShot < 0; s++) { game.advance(0.05); if (shots(u) > 0) firstShot = game.time.elapsed - t0; }
    R.notes.A = { placed, dist: r2(lp.distanceTo(player.position)), civDead: !civ.alive, level: wanted.level, violent: wanted.violent, mode: u.mode, stance: u.stance,
      officers: dbg(u), firstShot: r2(firstShot), crimes: crimes.slice(-3) };
    check('A: cop witness → stars', wanted.level >= 1 && crimes.some((c) => c.who === 'cop'), R.notes.A);
    check('A: patrol engages (attack behaviour, target = player)', u.mode === 'onfoot' && u.officers.every((x) => x.behavior === 'attack' && x.target === player.character), R.notes.A);
    check('A: officers open fire within ~1.3 s', firstShot >= 0 && firstShot < 1.6, R.notes.A);
    await run(0.4); await shot('A_shootout');
    await run(2);
    R.notes.A.shots3s = shots(u);
    characters.remove(civ);
  }
  player.character.invulnerable = false;
  if (!player.alive || player.wasted) { await run(12, () => player.alive && !player.wasted && flow.state === 'play'); }

  // ------------------------------------------------------------- B. fist fight → arrest
  u = await freshPatrol();
  if (u) {
    const lp = u.officers[0].character.position;
    placeNear(lp.x, lp.z, 14);
    player.inventory.select('fist');
    await run(0.3);
    const yaw = player.character.yaw;
    const civ = civilianAt(player.position.x + Math.sin(yaw) * 0.9, player.position.z + Math.cos(yaw) * 0.9);
    await run(0.2);
    look(lp.x, lp.z);
    const b0 = busted;
    for (let i = 0; i < 3; i++) { player.character.face && player.character.face(Math.atan2(civ.position.x - player.position.x, civ.position.z - player.position.z)); combat.melee(player.character); await run(0.5); }
    const lvl = wanted.level;
    let shotsB = 0, arrestT = -1;
    const t0 = game.time.elapsed;
    let minD = 99;
    for (let s = 0; s < 120 && busted === b0; s++) { await run(0.1); shotsB = shots(u); for (const n of u.officers) minD = Math.min(minD, n.character.position.distanceTo(player.position)); }
    R.notes.Bdbg = { minD: r2(minD), officers: dbg(u), prog: police.arrestProgress, sinceShot: wanted.timeSinceShot, pv: player.inVehicle, alive: player.alive };
    if (busted > b0) arrestT = game.time.elapsed - t0;
    R.notes.B = { lvl, violent: wanted.violent, crimes: crimes.slice(-2), stance: u.stance, mode: u.mode, shotsB, arrestT: r2(arrestT), civHp: r2(civ.health) };
    check('B: punch witnessed → star, not violent', lvl >= 1 && crimes.some((c) => c.reason === 'assault' && !c.violent), R.notes.B);
    check('B: officers arrest (busted, no gunfire)', busted > b0 && shotsB === 0, R.notes.B);
    await shot('B_arrest');
    characters.remove(civ);
    await run(14, () => player.alive && !player.busted && flow.state === 'play');
    closeMenus();
    player.inventory.give('pistol', 200); player.inventory.select('pistol');
  }

  // ------------------------------------------------------------- C. car theft in front of a patrol car
  police.clear(); wanted.reset(); await run(0.3);
  let car = null;
  for (let i = 0; i < 6 && !car; i++) { if (police.force('patrolCar')) car = police.units[police.units.length - 1]; else { putFoot(player.position.x + 40, player.position.z, 0); await run(0.3); } }
  check('C: patrol car spawned', !!car, police.units.length);
  if (car) {
    await run(2, () => car.pending === 0);
    await run(1);
    const pv = car.vehicle, py = pv.yaw;
    const fx = Math.sin(py), fz = Math.cos(py);
    const sx = pv.position.x + fx * 18, sz = pv.position.z + fz * 18;
    const vic = game.vehicles.spawn('sedan', { position: [sx + fz * 1.5, game.world.heightAt(sx, sz) + 0.6, sz - fx * 1.5], yaw: py });
    const drv = civilianAt(sx + fz * 4, sz - fx * 4);
    drv.enterVehicle(vic, 0);
    pv.controls && (pv.controls.handbrake = true);
    game.aiDrivers.detach(pv); car.driver = null; car.order = '';      // keep it parked for the set-up
    putFoot(sx + fz * 4.5, sz - fx * 4.5, Math.atan2(-fz, fx));
    look(pv.position.x, pv.position.z);
    await run(0.3);
    car.driver = game.aiDrivers.attach(pv); pv.controls && (pv.controls.handbrake = false);
    player.enterVehicle(vic);
    await run(6, () => player.inVehicle);
    const lvl = wanted.level;
    Q.drive({ throttle: 1, steer: 0 });
    const tc = game.time.elapsed;
    await run(8, () => car.mode === 'chase' && car.driver && car.driver.mode === 'chase' && pv.lights && pv.lights.siren);
    const chaseT = r2(game.time.elapsed - tc);
    R.notes.C = { inVeh: player.inVehicle, jacked: crimes.slice(-2), lvl, mode: car.mode, siren: !!(pv.lights && pv.lights.siren), drv: car.driver && car.driver.mode, chaseT };
    check('C: car theft seen → chase with siren', player.inVehicle && lvl >= 1 && car.mode === 'chase' && R.notes.C.siren && R.notes.C.drv === 'chase', R.notes.C);
    await shot('C_chase');
    await run(3);
    Q.release();
    R.notes.C.after3 = { mode: car.mode, drv: car.driver && car.driver.mode, d: r2(pv.position.distanceTo(player.position)) };
    police.clear(); wanted.reset(); await run(0.3);
    player.exitVehicle({ instant: true }); await run(0.5);
  }
  if (!player.alive || player.busted || flow.state !== 'play') { await run(14, () => player.alive && !player.busted && flow.state === 'play'); closeMenus(); }
  player.health = player.maxHealth;

  // ------------------------------------------------------------- D. kill a cop: everybody nearby engages
  police.clear(); wanted.reset(); await run(0.3);
  u = await freshPatrol();
  player.character.invulnerable = true;      // keep the player standing so the whole response can be watched
  let pc = null;
  if (u) {
    const lp = u.officers[0].character.position;
    placeNear(lp.x, lp.z, 18);
    await run(0.2);
    // a patrol car parked 25 m away, crew seated
    for (let i = 0; i < 8 && !pc; i++) if (police.force('patrolCar')) pc = police.units[police.units.length - 1];
    if (pc) {
      await run(2, () => pc.pending === 0);
      for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6, nr = game.world.nav.nearestRoad(player.position.x + Math.sin(a) * 26, player.position.z + Math.cos(a) * 26);
        if (!nr) continue;
        const dd = Math.hypot(nr.x - player.position.x, nr.z - player.position.z);
        if (dd < 16 || dd > 40 || game.vehicles.nearest({ x: nr.x, y: 0, z: nr.z }, 6)) continue;
        pc.vehicle.teleport(nr.x, game.world.heightAt(nr.x, nr.z) + 0.5, nr.z, nr.yaw);
        if (pc.driver) pc.driver.stop();
        break;
      }
      await run(0.5);
    }
    look(lp.x, lp.z);
    const victim = u.officers[0].character;
    let n = 0;
    while (victim.alive && n < 30) { shootChar(victim); n++; await run(0.12); }
    await run(1.5);
    const alive = u.officers.filter((x) => x.alive);
    R.notes.D = { killed: !victim.alive, lvl: wanted.level, violent: wanted.violent, footMode: u.mode,
      foot: dbg(u), shotsFoot: shots(u),
      car: pc ? { mode: pc.mode, siren: !!(pc.vehicle && pc.vehicle.lights && pc.vehicle.lights.siren), d: r2(pc.position.distanceTo(player.position)) } : null,
      reactions: police.stats.reactions };
    check('D: cop killed → ≥2 stars, violent', !victim.alive && wanted.level >= 2 && wanted.violent, R.notes.D);
    check('D: surviving foot officers engage', alive.length === 0 || alive.every((x) => x.behavior === 'attack' && x.target === player.character), R.notes.D);
    check('D: patrol car joins (not ambient)', !pc || pc.mode !== 'ambient', R.notes.D);
    await run(2.5);
    if (pc) {
      R.notes.D.car3 = { mode: pc.mode, officers: dbg(pc), shots: shots(pc) };
      check('D: patrol car crew gets out and fires', pc.officers.some((x) => !x.character.vehicle && x.behavior === 'attack') && shots(pc) > 0, R.notes.D.car3);
    }
    await shot('D_copkill');
  }
  player.character.invulnerable = false;
  R.notes.wastedOrBusted = { busted, wasted: player.wasted };
  // ------------------------------------------------------------- E. level clears → nobody re-engages
  player.health = player.maxHealth;
  wanted.clear(); await run(4);
  const engaged = police.units.reduce((s, x) => s + x.officers.filter((n) => n.alive && n.target).length, 0);
  R.notes.E = { units: police.units.map((x) => x.kind + ':' + x.mode), engaged };
  check('E: level 0 → officers calm', engaged === 0, R.notes.E);
  R.stats = { ...police.stats };
} catch (err) {
  check('exception', false, String(err && err.stack || err).slice(0, 600));
}
Q.finish();
