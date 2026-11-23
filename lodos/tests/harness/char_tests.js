// Numeric controller / gameplay tests for the characters system. Prints one JSON result; `fail` lists broken checks.
import * as CANNON from 'cannon-es';
import { bootChars, THREE, WALK, RUN, SPRINT, r2 } from './char_common.js';

const { game, C, box, spawnCar } = await bootChars();
const R = {}, fail = [];
const check = (name, ok, info) => { if (!ok) fail.push(info === undefined ? name : `${name}: ${JSON.stringify(info)}`); };
const step = (n = 1) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };
const events = { damaged: 0, died: 0, hit: 0, hitSpeed: 0 };
game.events.on('character:damaged', () => { events.damaged++; });
game.events.on('character:died', () => { events.died++; });
game.events.on('character:hitByVehicle', (e) => { events.hit++; events.hitSpeed = e.speed; });

// ---- speeds
const a = C.create({ preset: 'player', position: [0, 0, 0] });
step(30);
R.speed = {};
for (const [n, s] of [['walk', WALK], ['run', RUN], ['sprint', SPRINT]]) {
  a.teleport(0, 0, 0, 0); a.move(0, 1, s); step(90);
  const z0 = a.position.z; step(120);
  const v = (a.position.z - z0) / 2;
  R.speed[n] = { want: s, got: r2(v), state: a.state, y: r2(a.position.y) };
  check('speed ' + n, Math.abs(v - s) / s < 0.05, R.speed[n]);
}
// ---- stop distance from RUN, acceleration time
a.teleport(0, 0, 0, 0); a.move(0, 1, RUN); let t = 0; while (a.velocity.z < RUN * 0.95 && t < 120) { step(); t++; }
R.accelTimeRun = r2(t / 60);
step(60); const zs = a.position.z; a.move(0, 0, 0); step(90);
R.stopDistRun = r2(a.position.z - zs); R.stoppedSpeed = r2(a.speed);
check('stop', R.stopDistRun < 1 && a.speed < 0.05, R.stopDistRun);
// ---- turn-around
a.teleport(0, 0, 0, 0); a.move(0, 1, RUN); step(60); a.move(0, -1, RUN); t = 0; let tYaw = -1;
while (a.velocity.z > -RUN * 0.95 && t < 240) { step(); t++; if (tYaw < 0 && Math.abs(Math.abs(a.yaw) - Math.PI) < 0.15) tYaw = t; }
R.turnAround = { velSec: r2(t / 60), yawSec: r2(tYaw / 60) };
check('turn-around', t < 60 && tYaw > 0 && tYaw < 40, R.turnAround);
// ---- jump apex
a.move(0, 0, 0); a.teleport(0, 0, 0, 0); step(30);
const y0 = a.position.y; let apex = 0, air = 0; const jumped = a.jump();
for (let i = 0; i < 120; i++) { step(); apex = Math.max(apex, a.position.y - y0); if (!a.onGround) air++; }
R.jump = { jumped, apex: r2(apex), airSec: r2(air / 60), endY: r2(a.position.y) };
check('jump apex', apex > 0.9 && apex < 1.15 && a.onGround, R.jump);
// ---- kerbs and wall
box(10, 0.1, 9, 2, 0.1, 3); box(14, 0.15, 9, 2, 0.15, 3); box(18, 1, 8, 4, 1, 0.3, 0.6);
R.kerb = {};
for (const [n, x, h] of [['k20', 10, 0.2], ['k30', 14, 0.3]]) for (const s of [WALK, RUN]) {
  a.teleport(x, 0, 2, 0); a.move(0, 1, s); let maxVy = 0;
  for (let i = 0; i < Math.ceil(6.5 / s * 60); i++) { step(); maxVy = Math.max(maxVy, Math.abs(a.velocity.y)); }
  const k = { z: r2(a.position.z), y: r2(a.position.y), maxVy: r2(maxVy) };
  R.kerb[n + '@' + s] = k;
  check('kerb ' + n + '@' + s, a.position.z > 7.5 && Math.abs(a.position.y - h) < 0.04, k);
}
a.teleport(14, 0.3, 9, 0); a.move(0, 1, WALK); step(240);
R.kerbDown = { z: r2(a.position.z), y: r2(a.position.y), ground: a.onGround };
check('kerb down', a.position.z > 12.5 && Math.abs(a.position.y) < 0.03, R.kerbDown);
a.teleport(18, 0, 3, 0); a.move(0, 1, RUN); step(240);
R.wall = { x: r2(a.position.x), z: r2(a.position.z), y: r2(a.position.y) };
check('wall blocks + slides', Math.abs(a.position.x - 18) > 1.5 && a.position.y < 0.1, R.wall);
// ---- standing on a moving platform (kinematic vehicle-group box)
const plat = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Box(new CANNON.Vec3(1.5, 0.5, 3)) });
plat.collisionFilterGroup = game.physics.groups.VEHICLE; plat.collisionFilterMask = game.physics.masks.VEHICLE;
plat.position.set(-40, 0.5, 0); game.physics.addBody(plat, { entity: { kind: 'vehicle', name: 'platform' } });
a.move(0, 0, 0); a.teleport(-40, 1.0, 0, 0); step(30);
plat.velocity.set(0, 0, 6); step(120);
R.platform = { relZ: r2(a.position.z - plat.position.z), y: r2(a.position.y), hp: a.health, state: a.state };
check('rides platform', Math.abs(a.position.z - plat.position.z) < 0.6 && a.health === 100 && a.state === 'idle', R.platform);
plat.velocity.set(0, 0, 0); game.physics.removeBody(plat);
// ---- hit by a fast kinematic vehicle box
a.teleport(-60, 0, 0, 0); step(20);
const car = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Box(new CANNON.Vec3(0.9, 0.6, 2.2)) });
car.collisionFilterGroup = game.physics.groups.VEHICLE; car.collisionFilterMask = game.physics.masks.VEHICLE;
const carEnt = { kind: 'vehicle', name: 'testcar' };
car.position.set(-60, 0.8, -12); car.velocity.set(0, 0, 12); game.physics.addBody(car, { entity: carEnt });
let ragSeen = false, maxY = 0, lowY = 9;
for (let i = 0; i < 90; i++) { step(); if (a.state === 'ragdoll') ragSeen = true; maxY = Math.max(maxY, a.position.y); }
car.velocity.set(0, 0, 0); game.physics.removeBody(car);
R.vehicleHit = { ragSeen, events: events.hit, speed: r2(events.hitSpeed), hp: r2(a.health), z: r2(a.position.z), maxY: r2(maxY) };
check('vehicle hit', ragSeen && events.hit === 1 && a.health < 100 && a.health > 0 && events.damaged >= 1, R.vehicleHit);
t = 0; while (a.state === 'ragdoll' && t < 900) { step(); t++; lowY = Math.min(lowY, a.position.y); }
step(30);
R.getUp = { sec: r2(t / 60), state: a.state, y: r2(a.position.y), lowY: r2(lowY), ground: a.onGround, bodyUpright: r2(a.body.quaternion.w) };
check('gets up', a.state === 'idle' && Math.abs(a.position.y) < 0.03 && a.body.quaternion.w > 0.999, R.getUp);
// ---- vehicle round trip
const veh = spawnCar(-80, 0, 0.4);
step(60);
a.revive(); a.teleport(-84, 0, 0, 0); step(10);
const okIn = a.enterVehicle(veh, 0); step(30);
const b = C.create({ preset: 'selin', position: [-84, 0, 3] });
const okIn2 = b.enterVehicle(veh, 1); step(10);
const hd = a.head(new THREE.Vector3()), sp = veh.seatPosition(0, new THREE.Vector3());
R.enter = { okIn, okIn2, state: a.state, stateB: b.state, body: a.body === null, driver: veh.driver === a, occ: veh.occupants.length, headAboveSeat: r2(hd.y - sp.y), headDX: r2(Math.hypot(hd.x - sp.x, hd.z - sp.z)), parent: a.group.parent === veh.group };
check('enter', okIn && okIn2 && a.state === 'drive' && a.body === null && veh.driver === a && veh.occupants.length === 2 && hd.y - sp.y > 0.5 && hd.y - sp.y < 0.95, R.enter);
const okOut = a.exitVehicle('left'); b.exitVehicle('right'); step(40);
const door = veh.doorPosition('left', new THREE.Vector3());
R.exit = { okOut, state: a.state, body: !!a.body && a.body.world === game.physics.world, driver: veh.driver, occ: veh.occupants.length, dDoor: r2(Math.hypot(a.position.x - door.x, a.position.z - door.z)), y: r2(a.position.y), ground: a.onGround, parent: a.group.parent === game.scene, hp: a.health };
check('exit', okOut && a.state === 'idle' && R.exit.body && veh.driver === null && veh.occupants.length === 0 && R.exit.dDoor < 0.4 && Math.abs(a.position.y) < 0.03 && R.exit.parent, R.exit);
// blocked left door → other side
const wallB = game.physics.addStaticBox({ position: [door.x, 1, door.z], halfExtents: [0.5, 1, 0.5] });
a.enterVehicle(veh, 0); step(5); a.exitVehicle('left'); step(30);
const doorR = veh.doorPosition('right', new THREE.Vector3());
R.exitBlocked = { dRight: r2(Math.hypot(a.position.x - doorR.x, a.position.z - doorR.z)) };
check('exit blocked side', R.exitBlocked.dRight < 0.4, R.exitBlocked);
game.physics.removeBody(wallB);
// bail-out at speed (npc): ragdoll + damage
b.health = 100; b.enterVehicle(veh, 0); step(5);
veh.velocity.set(Math.sin(0.4) * 14, 0, Math.cos(0.4) * 14);
b.exitVehicle('left'); const bailState = b.state; step(5);
R.bail = { state: bailState, hp: r2(b.health), speed: r2(Math.hypot(b.velocity.x, b.velocity.z)) };
check('bail-out', bailState === 'ragdoll' && b.health < 100, R.bail);
// ---- fall damage
const c = C.create({ preset: 'cop', position: [-100, 7, 0] }); step(120);
R.fall = { hp: r2(c.health), y: r2(c.position.y), state: c.state };
check('fall damage', c.health < 100 && c.health > 20, R.fall);
// ---- armour and death
const d = C.create({ preset: 'gang_a', position: [-110, 0, 0] }); step(10);
d.armor = 50; const dealt = d.takeDamage(30, { type: 'bullet', direction: new THREE.Vector3(0, 0, 1) });
const afterArmor = { dealt, hp: d.health, armor: d.armor };
const died0 = events.died; d.takeDamage(500, { type: 'bullet', direction: new THREE.Vector3(0, 0, 1) });
const st0 = d.state; step(420);
R.death = { afterArmor, st0, state: d.state, alive: d.alive, body: d.body, died: events.died - died0, y: r2(d.group.position.y), again: d.takeDamage(10, { type: 'bullet' }) };
check('armor', dealt === 30 && afterArmor.hp === 100 && afterArmor.armor === 20, afterArmor);
check('death', st0 === 'ragdoll' && d.state === 'dead' && !d.alive && d.body === null && R.death.died === 1 && R.death.again === 0, R.death);
d.revive(); step(120);
R.revive = { state: d.state, hp: d.health, body: !!d.body };
check('revive', d.state === 'idle' && d.health === 100 && !!d.body, R.revive);
// ---- kinematic (far LOD) mode
const e = C.create({ preset: 'civilian', seed: 5, position: [-120, 0, 0], physics: false });
e.move(1, 0, WALK); step(120);
R.kinematic = { x: r2(e.position.x + 120), body: e.body, state: e.state };
check('kinematic', e.body === null && Math.abs(e.position.x + 120 - WALK * 2) < 0.2 && e.state === 'walk', R.kinematic);
e.setPhysics(true); step(60);
check('kinematic → physics', !!e.body && Math.abs(e.position.y) < 0.03, r2(e.position.y));
for (const x of [a, b, c, d, e]) C.remove(x);
veh.despawn();

// ---- 30 walkers: cost
const crowd = [];
for (let i = 0; i < 30; i++) crowd.push(C.create({ preset: i % 5 === 0 ? 'cop' : 'civilian', seed: 50 + i, position: [(i % 6) * 2 - 5, 0, 40 + Math.floor(i / 6) * 2] }));
game.camera.position.set(0, 4, 28); game.camera.lookAt(0, 1, 45);
const U = C.update, F = C.fixedUpdate; let ums = 0, fms = 0;
C.update = (dt) => { const t0 = performance.now(); U(dt); ums += performance.now() - t0; };
C.fixedUpdate = (h) => { const t0 = performance.now(); F(h); fms += performance.now() - t0; };
const rng = game.rng;
for (let i = 0; i < 30; i++) { const an = rng.next() * 6.283; crowd[i].move(Math.sin(an), Math.cos(an), WALK); }
const wall0 = performance.now();
for (let f = 0; f < 600; f++) {
  if (f % 90 === 0) for (let i = 0; i < 30; i++) { const an = Math.atan2(-crowd[i].position.x, 45 - crowd[i].position.z) + (rng.next() - 0.5); crowd[i].move(Math.sin(an), Math.cos(an), i % 4 === 0 ? RUN : WALK); }
  step();
}
const wallMs = (performance.now() - wall0) / 600;
game.render(1 / 60);
const base = (() => { for (const x of crowd) x.setVisible(false); game.render(1 / 60); const n = game.renderer.info.render.calls; for (const x of crowd) x.setVisible(true); game.render(1 / 60); return n; })();
R.crowd = { n: 30, statsUpdateMs: +C.stats.updateMs.toFixed(3), statsFixedMs: +C.stats.fixedMs.toFixed(3), tickMsAll: +wallMs.toFixed(3), animated: C.stats.animated, visible: C.stats.visible,
  drawCallsChars: game.renderer.info.render.calls - base, drawCallsTotal: game.renderer.info.render.calls, programs: game.renderer.info.programs.length, triangles: game.renderer.info.render.triangles };
check('crowd draw calls', R.crowd.drawCallsChars <= 60, R.crowd);

// ---- soak: 3000 frames of random commands
const veh2 = spawnCar(12, 45, 1);
const poses = ['talk', 'cower', 'hands_up', 'sit', 'lean', 'phone', 'point', 'cheer', null, null];
const imp = new THREE.Vector3(); let nan = 0, low = 0, far = 0;
for (let f = 0; f < 3000; f++) {
  for (let k = 0; k < 2; k++) {
    const x = crowd[rng.int(0, 29)], r = rng.next();
    if (r < 0.3) { const an = rng.next() * 6.283; x.move(Math.sin(an), Math.cos(an), [0, WALK, RUN, SPRINT][rng.int(0, 3)]); }
    else if (r < 0.38) x.jump();
    else if (r < 0.46) x.setPose(poses[rng.int(0, 9)]);
    else if (r < 0.54) { x.setAim(rng.chance(0.5), rng.range(-1, 1)); x.face(rng.chance(0.5) ? rng.range(-4, 4) : null); }
    else if (r < 0.6) x.punch();
    else if (r < 0.64) x.recoil();
    else if (r < 0.69) x.ragdoll(imp.set(rng.range(-600, 600), rng.range(0, 500), rng.range(-600, 600)), rng.range(0.5, 2));
    else if (r < 0.75) x.takeDamage(rng.range(1, 40), { type: rng.pick(['bullet', 'melee', 'explosion', 'vehicle']), direction: imp.set(rng.range(-1, 1), 0, rng.range(-1, 1)).normalize() });
    else if (r < 0.8) x.enterVehicle(veh2, rng.int(0, 3));
    else if (r < 0.86) x.exitVehicle(rng.chance(0.5) ? 'left' : 'right');
    else if (r < 0.9) x.teleport(rng.range(-8, 8), rng.chance(0.3) ? rng.range(0, 6) : 0, rng.range(38, 52), rng.range(-3, 3));
    else if (r < 0.94) x.setPhysics(rng.chance(0.5));
    else if (r < 0.97) x.revive();
    else if (r < 0.985) { x.head(imp); x.chest(imp); x.muzzle(imp); if (!(imp.x === imp.x)) nan++; }
    else x.move(NaN, undefined, Infinity);
  }
  if (f > 1500 && f < 1700) veh2.drive(-6, 0);
  if (f === 1700) veh2.drive(0, 0);
  if (f === 2200) veh2.despawn();
  step();
  if (f % 20 === 0) for (const x of crowd) {
    const p = x.position, g = x.group.position, q = x.group.quaternion;
    if (!(p.x === p.x && p.y === p.y && p.z === p.z && g.x === g.x && g.y === g.y && q.w === q.w && x.velocity.x === x.velocity.x && x.yaw === x.yaw)) nan++;
    if (p.y < -1) low++;
    if (Math.abs(p.x) > 310 || Math.abs(p.z) > 310) far++;
  }
}
const states = {}; for (const x of crowd) states[x.state] = (states[x.state] || 0) + 1;
R.soak = { nan, low, far, states, errors: game.errors.length, firstError: game.errors[0] ? String(game.errors[0].error || game.errors[0].message || JSON.stringify(game.errors[0])).slice(0, 300) : null, bodies: game.physics.world.bodies.length, inVehicle: crowd.filter((x) => x.vehicle).length };
check('soak', nan === 0 && low === 0 && far === 0 && game.errors.length === 0 && R.soak.inVehicle === 0, R.soak);
const nBefore = game.scene.children.length;
C.dispose();
R.dispose = { list: C.list.length, bodies: game.physics.world.bodies.length, sceneRemoved: nBefore - game.scene.children.length };
check('dispose', C.list.length === 0, R.dispose);
R.fail = fail;
window.__harnessResult = R;
window.__harnessDone = true;
