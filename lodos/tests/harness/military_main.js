// Military base (ai/military.js) in the full game (bootAll). Uses layout.militaryBases[0] when the world has it,
// otherwise a fake base built over an open area of the real city (military.setBase).
//   A far away → no soldiers · B approach → soldiers spawn (pooled jobs), gate warning · C enter on foot → 5 stars at once,
//   soldiers attack, alarm, police heli + tank, army heli + jeeps · D rocket trooper fires at a player car
//   E leave + evade → level held for the lock, then drops · F aircraft overhead low → 5 stars, high → nothing
//   G reward: crate pickups give the rocket launcher, the parked tank can be stolen · H 3-minute soak (caps / no growth)
//   node tools/harness.mjs tests/harness/military_main.js --seconds 1500 [--quality low]
import * as THREE from 'three';
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const R = { fails: [], n: {} };
const r2 = (v) => Math.round(v * 100) / 100;
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } else console.log('[ok] ' + name); return ok; };
const adv = (s) => { const n = Math.max(1, Math.round(s / 0.25)); for (let i = 0; i < n; i++) game.advance(s / n); };
const shot = async (label) => { game.cameraRig.snap && game.cameraRig.snap(false); game.render(1 / 60); game.render(1 / 60); await window.__shot(label); };
const SEC = (label) => console.log('---- ' + label + ' @' + r2(game.time.elapsed));

try {
  const { player, wanted, police, military, npcs, vehicles, characters } = game;
  game.ui.menus && typeof game.ui.menus.close === 'function' && game.ui.menus.close();
  game.setMode('play');
  const layout = game.world.layout;
  let real = Array.isArray(layout.militaryBases) && layout.militaryBases.length > 0;
  R.n.realBase = real;
  if (!real) {
    // fake base over the largest open rect area
    const types = ['park', 'plaza', 'parking', 'truck_park'];
    let best = null;
    for (const a of layout.areas || []) {
      if (types.indexOf(a.type) < 0 || a.shape !== 'rect') continue;
      const s = Math.min(a.w, 100) * Math.min(a.d, 80) * (a.type === 'park' ? 2 : 1);
      if (!best || s > best.s) best = { a, s };
    }
    const a = best ? best.a : { x: 0, z: 0, w: 90, d: 70, yaw: 0 };
    const hw = Math.min(a.w, 100) / 2, hd = Math.min(a.d, 80) / 2, c = Math.cos(a.yaw || 0), s = Math.sin(a.yaw || 0);
    const P = (lx, lz) => [a.x + lx * c + lz * s, a.z - lx * s + lz * c];
    const poly = [P(-hw, -hd), P(hw, -hd), P(hw, hd), P(-hw, hd)];
    // gate in the middle of the edge nearest a road node
    let gate = null, gd = Infinity;
    for (let i = 0; i < 4; i++) {
      const m = [(poly[i][0] + poly[(i + 1) % 4][0]) / 2, (poly[i][1] + poly[(i + 1) % 4][1]) / 2];
      for (const nd of layout.nodes) { const d = Math.hypot(nd.x - m[0], nd.z - m[1]); if (d < gd) { gd = d; gate = m; } }
    }
    military.setBase({ polygon: poly, gate: { x: gate[0], z: gate[1], width: 8 }, spawnPoints: [], helipad: { x: a.x + hw * 0.5 * c, z: a.z - hw * 0.5 * s } });
    R.n.fake = { area: best && best.a.name, type: best && best.a.type, poly: poly.map((p) => p.map(r2)) };
  }
  adv(0.3);
  const base = military.bases[0];
  check('base loaded', !!base, military.bases.length);
  const g = base.gate;
  R.n.base = { cx: r2(base.cx), cz: r2(base.cz), radius: r2(base.radius), gate: [r2(g.x), r2(g.z)], posts: base.posts.length, slots: base.slots.length, caps: { ...military.caps } };
  player.character.invulnerable = true;
  player.takeDamage = () => 0;      // the test player cannot die (wasted would reset the wanted level)
  const evlog = []; R.n.events = evlog;
  for (const e of ['player:wasted', 'player:busted', 'player:spawned', 'military:alarm', 'flow:respawned']) game.events.on(e, (p) => evlog.push(e + (p && p.on !== undefined ? ':' + p.on : '') + ' @' + r2(game.time.elapsed) + ' hp' + r2(player.health) + ' ' + r2(player.position.x) + ',' + r2(player.position.z)));
  const gy = (x, z) => game.world.heightAt(x, z);
  const tp = (x, z, yaw = 0) => { player.teleport(x, gy(x, z), z, yaw); game.cameraRig.snap && game.cameraRig.snap(true); };
  const facing = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

  // ---------------------------------------------------------------- A. far away
  SEC('A');
  const fx = base.cx + g.ox * 900, fz = base.cz + g.oz * 900;
  const far = game.world.findSpawn({ x: fx, z: fz }, { kind: 'foot', min: 0, max: 200 }) || { x: fx, z: fz };
  tp(far.x, far.z);
  adv(3);
  R.n.A = { dist: r2(Math.hypot(far.x - base.cx, far.z - base.cz)), soldiers: military.soldiers.length, active: military.active };
  check('A: no soldiers / dormant when far', military.soldiers.length === 0 && !military.active, R.n.A);

  // ---------------------------------------------------------------- B. approach: spawn + warning
  SEC('B');
  tp(g.x + g.ox * 200, g.z + g.oz * 200, g.yaw + Math.PI);
  adv(1);
  const activeAt200 = military.active;
  adv(4);
  R.n.B = { active: activeAt200, soldiers: military.soldiers.length, parked: Object.keys(military.parked).filter((k) => military.parked[k]).join(','), crate: !!military.crate.weapon };
  check('B: base wakes within 400 m, soldiers + parked vehicles + crate', activeAt200 && military.soldiers.length >= 5 && R.n.B.parked === 'jeep,truck,tank' && R.n.B.crate, R.n.B);
  const subs = [];
  const origSub = game.ui.subtitle; game.ui.subtitle = (who, text, s) => { subs.push(who + ': ' + text); return origSub(who, text, s); };
  tp(g.x + g.ox * 11, g.z + g.oz * 11, g.yaw + Math.PI);
  adv(0.6);
  R.n.Bw = { warnings: military.stats.warnings, subs: subs.slice(), level: wanted.level };
  check('B: gate warning (subtitle) and no stars yet', military.stats.warnings === 1 && subs.some((s) => s.includes('Burası askeri bölge! Geri dön!')) && wanted.level === 0, R.n.Bw);
  adv(0.5);
  await shot('B_gate_warning');
  {
    // close-up of the nearest soldiers (camo uniform, helmet, vest, rifle)
    const pp = player.position;
    const near = military.soldiers.filter((n) => n.alive).sort((x, y) => x.character.position.distanceTo(pp) - y.character.position.distanceTo(pp))[0];
    if (near) {
      const c = near.character.position, f = new THREE.Vector3(Math.sin(near.character.yaw), 0, Math.cos(near.character.yaw));
      game.cameraRig.cinematic({ position: new THREE.Vector3(c.x + f.x * 3.2 + f.z * 1.2, c.y + 1.7, c.z + f.z * 3.2 - f.x * 1.2), lookAt: new THREE.Vector3(c.x, c.y + 1.1, c.z), fov: 40 });
      adv(0.1); await shot('B_soldier_closeup');
      game.cameraRig.endCinematic(0); adv(0.1);
    }
  }

  // ---------------------------------------------------------------- C. enter on foot
  SEC('C');
  player.inventory.give('rifle', 900); player.inventory.select('rifle');
  tp(g.x - g.ox * 10, g.z - g.oz * 10, g.yaw + Math.PI);
  adv(0.25);
  R.n.C0 = { level: wanted.level, hold: wanted.holdLevel, holdT: r2(wanted.holdTime), alarm: military.alarm, inside: military.inside };
  check('C: entering → 5 stars instantly + hold + alarm', wanted.level === 5 && wanted.holdLevel === 5 && military.alarm, R.n.C0);
  adv(3);
  const attacking = () => military.soldiers.filter((n) => n.alive && n.target === player.character).length;
  R.n.C1 = { attacking: attacking(), shotsBySoldiers: military.soldiers.reduce((s, n) => s + n.stats.shots, 0), health: player.health };
  check('C: soldiers attack', R.n.C1.attacking >= 3 && R.n.C1.shotsBySoldiers > 0, R.n.C1);
  await shot('C_soldiers_attack');
  // face the gate for the alarm beacons
  tp(g.x - g.ox * 22, g.z - g.oz * 22, g.yaw);
  adv(0.5);
  {
    const bc = base.beacons[0], y0 = gy(bc.x, bc.z);
    game.cameraRig.cinematic({ position: new THREE.Vector3(bc.x - g.ox * 14 + g.sx * 4, y0 + 3, bc.z - g.oz * 14 + g.sz * 4), lookAt: new THREE.Vector3(bc.x, y0 + 3, bc.z), fov: 55 });
    for (let i = 0; i < 12; i++) { game.advance(1 / 60); }
    const lm = military.props && military.props.lamps.material;
    for (let k = 0; k < 60 && lm && lm.color.r < 0.6; k++) game.advance(1 / 60);
    await shot('C_alarm');
    game.cameraRig.endCinematic(0);
  }
  adv(12);
  R.n.C2 = { policeHeli: !!police.heli, policeTank: !!police.tank, armyHeli: !!military.heli, jeeps: military.jeeps.length, units: police.units.map((u) => u.kind).join(','), level: wanted.level, alarmLoop: !!military.alarm };
  check('C: police heli + tank and army heli + jeep respond', R.n.C2.policeHeli && R.n.C2.policeTank && (R.n.C2.armyHeli || !military.caps.heli) && R.n.C2.jeeps >= 1, R.n.C2);
  adv(6);
  if (military.heli) {
    const h = military.heli;
    // look at the army heli from the player
    const cam = game.camera;
    game.cameraRig.cinematic && game.cameraRig.cinematic({ position: new THREE.Vector3(player.position.x, player.position.y + 3, player.position.z), lookAt: h.position, fov: 45 });
    adv(0.1); await shot('C_army_heli');
    game.cameraRig.endCinematic && game.cameraRig.endCinematic(0);
    R.n.heliPos = [r2(h.position.x), r2(h.position.y), r2(h.position.z), h.mode, h.state];
    void cam;
  }
  if (police.heli) R.n.policeHeli = { mode: police.heli.heli && police.heli.heli.mode };

  // ---------------------------------------------------------------- D. rocket trooper vs a player car
  SEC('D');
  const car = vehicles.spawn('sedan', { position: [g.x - g.ox * 40 + g.sx * 15, 0.5, g.z - g.oz * 40 + g.sz * 15], yaw: g.yaw });
  player.enterVehicle(car, { instant: true });
  car.takeDamage = () => 0; car.explode = () => {};
  const r0 = military.stats.rockets;
  let rt = 0;
  while (rt < 30 && military.stats.rockets === r0) { adv(0.5); rt += 0.5; }
  const tr = military.rocketTrooper;
  R.n.D = { rpg: military.rpgState, rpgDist: tr && r2(tr.character.position.distanceTo(car.position)), rockets: military.stats.rockets - r0, t: rt, rpgAlive: military.soldiers.some((n) => n.inventory && n.inventory.has('rocket') && n.alive) };
  check('D: rocket fired at the player car', R.n.D.rockets >= 1 || !R.n.D.rpgAlive, R.n.D);
  player.exitVehicle({ instant: true }); adv(0.3);

  // ---------------------------------------------------------------- G. reward
  SEC('G');
  const tank = military.parked.tank, cw = military.crate.weapon;
  if (cw) { tp(cw.position.x, cw.position.z); adv(0.6); }
  const am = military.crate.ammo;
  if (am) { tp(am.position.x, am.position.z); adv(0.6); }
  R.n.G = { hasRocket: player.inventory.has('rocket'), ammo: player.inventory.ammo('rocket') && { ...player.inventory.ammo('rocket') } };
  check('G: crate gives the rocket launcher', R.n.G.hasRocket, R.n.G);
  await shot('G_crate');
  if (tank) {
    tp(tank.position.x + 4, tank.position.z + 4);
    adv(0.2);
    player.enterVehicle(tank, { instant: true });
    adv(1);
    R.n.Gt = { inTank: player.vehicle === tank, hp: tank.health, mode: tank.mode };
    tank.controls.throttle = 1; adv(2); tank.controls.throttle = 0;
    check('G: parked tank can be stolen', player.vehicle === tank, R.n.Gt);
    player.exitVehicle({ instant: true }); adv(0.5);
  } else check('G: tank parked', false, null);

  // ---------------------------------------------------------------- E. leave + evade
  SEC('E');
  tp(far.x, far.z);
  adv(1);
  police.clear(); police.setEnabled(false);
  const leftAt = game.time.elapsed;
  adv(1);
  R.n.E0 = { level: wanted.level, holdT: r2(wanted.holdTime), active: military.active, soldiers: military.soldiers.length, alarm: military.alarm };
  check('E: base asleep after leaving, soldiers gone', !military.active && military.soldiers.length === 0, R.n.E0);
  adv(24);
  R.n.E1 = { t: r2(game.time.elapsed - leftAt), level: wanted.level, state: wanted.state, holdT: r2(wanted.holdTime), searchLeft: r2(wanted.searchTimeLeft) };
  check('E: level held at 5 during the lock', wanted.level === 5, R.n.E1);
  let et = 0;
  while (et < 90 && wanted.level > 0) { adv(1); et += 1; }
  R.n.E2 = { droppedAfter: r2(game.time.elapsed - leftAt), level: wanted.level, armyHeli: !!military.heli, jeeps: military.jeeps.length };
  check('E: evaded → stars drop after the lock', wanted.level === 0 && R.n.E2.droppedAfter >= 30, R.n.E2);
  adv(5);
  R.n.E3 = { alarm: military.alarm, jeeps: military.jeeps.length, heli: !!military.heli };
  police.setEnabled(true);

  // ---------------------------------------------------------------- F. aircraft overhead
  SEC('F');
  if (game.aircraft && !game.aircraft.isStub) {
    wanted.reset(); adv(0.2);
    const plane = game.aircraft.spawn('marti', { position: [base.cx - g.ox * 250, gy(base.cx, base.cz) + 260, base.cz - g.oz * 250], yaw: g.yaw, speed: 45, airborne: true });
    player.enterVehicle(plane, { instant: true }); adv(0.2);
    plane.teleport(base.cx, gy(base.cx, base.cz) + 260, base.cz, g.yaw); adv(0.6);
    const highLevel = wanted.level;
    plane.teleport(base.cx - g.ox * 200, gy(base.cx, base.cz) + 90, base.cz - g.oz * 200, g.yaw); adv(0.4);
    plane.teleport(base.cx, gy(base.cx, base.cz) + 90, base.cz, g.yaw); adv(0.6);
    R.n.F = { highLevel, lowLevel: wanted.level, alt: r2(plane.position.y - gy(plane.position.x, plane.position.z)) };
    check('F: aircraft: 260 m over the base → nothing, 90 m → 5 stars', highLevel === 0 && wanted.level === 5, R.n.F);
    player.exitVehicle({ instant: true });
    game.aircraft.despawn(plane);
    tp(far.x, far.z); adv(1); wanted.reset(); police.clear(); adv(1);
  }

  // ---------------------------------------------------------------- H. 3-minute soak in and around the base
  SEC('H');
  const census = () => ({ soldiers: military.soldiers.length, npcs: npcs.list.length, chars: characters.list.length, vehicles: vehicles.list.length, scene: game.scene.children.length, bodies: game.physics.world.bodies.length, units: police.units.length, jeeps: military.jeeps.length });
  const c0 = census();
  let maxS = 0, maxV = 0, maxN = 0;
  const pts = [[-12, 0], [-30, 15], [-45, -20], [20, 0], [-20, 30]];
  for (let k = 0; k < 36; k++) {
    const p = pts[k % pts.length], inside = k % 6 !== 5;
    const x = inside ? g.x - g.ox * (12 - p[0]) + g.sx * p[1] * 0.6 : g.x + g.ox * 60, z = inside ? g.z - g.oz * (12 - p[0]) + g.sz * p[1] * 0.6 : g.z + g.oz * 60;
    tp(x, z, game.rng.next() * 6.28);
    adv(5);
    const c = census();
    maxS = Math.max(maxS, c.soldiers); maxV = Math.max(maxV, c.vehicles); maxN = Math.max(maxN, c.npcs);
    if (player.health < 30) player.heal && player.heal(100);
  }
  const c1 = census();
  R.n.H = { before: c0, after: c1, maxSoldiers: maxS, maxVehicles: maxV, maxNpcs: maxN, stats: { ...military.stats }, cap: military.caps.soldiers, thinkMs: r2(military.stats.thinkMs) };
  check('H: soak keeps caps', maxS <= military.caps.soldiers + military.caps.jeeps * 2 + 1, R.n.H);
  await shot('H_soak_end');
  // walk away: everything goes
  tp(far.x, far.z); police.clear(); adv(3);
  for (let i = 0; i < 40 && (military.jeeps.length || military.heli); i++) adv(2);
  R.n.H2 = census();
  check('H: all despawned when far', R.n.H2.soldiers === 0 && military.jeeps.length === 0 && !military.parked.tank, R.n.H2);
} catch (err) {
  R.fails.push('EXCEPTION ' + (err && err.stack || err));
  console.error(err && err.stack || err);
}
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message);
if (R.errors.length) R.fails.push('game.errors: ' + R.errors.join(' | '));
R.ok = R.fails.length === 0;
window.__harnessResult = R;
window.__harnessDone = true;
