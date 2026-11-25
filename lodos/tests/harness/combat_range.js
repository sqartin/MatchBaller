// Combat firing range. Run: node tools/harness.mjs tests/harness/combat_range.js --seconds 120
// Verifies cadence, magazine / reload cycle, spread pattern, damage by distance, kills, vehicle + cabin damage,
// explosion damage table, chain reaction, melee, auto-aim, the ray budget, and takes screenshots.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { createCombat, WEAPONS, FIREARM_IDS, TUNING } from '../../src/gameplay/combat.js';
import { createPickups } from '../../src/gameplay/pickups.js';
import { weaponTriangles } from '../../src/gameplay/weaponModels.js';
import {
  real, pickCharacters, pickFx, pickAudio, pickUI, fakeInput, fakeCameraRig, fakeWanted, fakePlayer, spawnBarrel, hideBoot, refreshStaticAabbs, census,
} from './combat_fakes.js';
import { pickVehicles } from './combat_vehicles.js';

const game = await bootWith({
  input: fakeInput, audio: pickAudio, physics: createPhysics, world: createWorld, fx: pickFx, vehicles: pickVehicles, characters: pickCharacters,
  combat: createCombat, pickups: createPickups, player: fakePlayer, wanted: fakeWanted, cameraRig: fakeCameraRig, ui: pickUI,
}, { camera: { position: [22, 5, -4], lookAt: [30, 2.5, 25] }, start: false });
hideBoot();
refreshStaticAabbs(game);
const { combat, physics, characters, vehicles, events } = game;
const R = { real: { ...real }, errors: [] };
const fail = (msg) => { R.errors.push(msg); console.error('[FAIL] ' + msg); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const step = (frames = 1) => game.advance(frames / 60);
const r2 = (v) => Math.round(v * 100) / 100;
const cam = (p, l) => { game.camera.position.fromArray(p); game.camera.lookAt(new THREE.Vector3().fromArray(l)); };
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await __shot(label); };

const shooter = game.player.character;
const inv = game.player.inventory;
const origin = new THREE.Vector3(), dir = new THREE.Vector3(), tmp = new THREE.Vector3();
function place(c, x, z, yaw = 0) { c.teleport(x, 0, z, yaw); c.yaw = yaw; step(2); }
function aimAt(point) { shooter.muzzle(origin); dir.copy(point).sub(origin).normalize(); }
function arm(id, ammo = 9999) { inv.clear(); inv.give(id, ammo); inv.select(id); if (typeof shooter.setAim === 'function') shooter.setAim(true, 0); step(20); }

// event bookkeeping
const log = { hits: [], kills: [], shots: 0 };
events.on('combat:hit', (e) => log.hits.push({ target: e.target, damage: e.damage, headshot: e.headshot, weapon: e.weapon, owner: e.owner }));
events.on('combat:kill', (e) => log.kills.push({ owner: e.owner, victim: e.victim, weapon: e.weapon, t: game.time.elapsed }));
events.on('combat:shot', () => { log.shots++; });
const decalPoints = [];
const fxDecal = game.fx.decal.bind(game.fx);
game.fx.decal = (type, position, normal, size) => { if (type === 'bullet') decalPoints.push(position.clone()); return fxDecal(type, position, normal, size); };

R.weapons = Object.fromEntries(Object.values(WEAPONS).map((w) => [w.id, { name: w.name, model: w.model, triangles: weaponTriangles(w.id) }]));
const TRI_BUDGET = { sniper: 340, rocket: 340 };      // the long scope / launch tube use rounder cylinders
for (const id of FIREARM_IDS) if (!(weaponTriangles(id) > 0 && weaponTriangles(id) <= (TRI_BUDGET[id] || 200))) fail(`${id} triangle budget: ${weaponTriangles(id)}`);
// sections 2–3 (spread lanes, damage table, shots to kill) cover the classic hitscan guns; the sniper and the rocket
// launcher are covered by combat_heavy.js
const CLASSIC = ['pistol', 'smg', 'shotgun', 'rifle'];

// ------------------------------------------------------------------ 1. cadence + magazine / reload cycle
place(shooter, 30, 5, 0);
const wallPoint = new THREE.Vector3(30, 1.4, 25);
R.cadence = {};
for (const id of FIREARM_IDS) {
  const w = WEAPONS[id];
  arm(id, w.mag * 3);
  aimAt(wallPoint);
  const times = [];
  let guard = 0;
  while (inv.ammo(id).mag > 0 && guard++ < 4000) { if (combat.fire(shooter, origin, dir, { inventory: inv })) times.push(game.time.elapsed); step(1); }
  const rate = (times.length - 1) / (times[times.length - 1] - times[0]);
  const expected = w.rpm / 60;
  // reload cycle
  const reloadingNow = inv.isReloading;
  const t0 = game.time.elapsed;
  let g2 = 0;
  while (inv.isReloading && g2++ < 600) step(1);
  const reloadTook = game.time.elapsed - t0;
  const a = inv.ammo(id);
  R.cadence[id] = { shots: times.length, rate: r2(rate), expected: r2(expected), errPct: r2((rate / expected - 1) * 100), autoReload: reloadingNow, reloadTook: r2(reloadTook), reloadTime: w.reloadTime, mag: a.mag, reserve: a.reserve };
  if (times.length !== w.mag) fail(`${id}: fired ${times.length}, mag ${w.mag}`);
  if (Math.abs(rate / expected - 1) > 0.05) fail(`${id}: cadence ${rate} vs ${expected}`);
  if (!reloadingNow) fail(`${id}: no auto reload`);
  if (!near(reloadTook, w.reloadTime, 0.06)) fail(`${id}: reload took ${reloadTook}`);
  if (a.mag !== w.mag || a.reserve !== w.mag) fail(`${id}: after reload mag ${a.mag} reserve ${a.reserve}`);
}
// dry fire: no reserve → click, returns false
arm('pistol', 1); aimAt(wallPoint);
const dryA = combat.fire(shooter, origin, dir, { inventory: inv }); step(30);
const dryB = combat.fire(shooter, origin, dir, { inventory: inv });
R.dry = { first: dryA, second: dryB, reloading: inv.isReloading, mag: inv.ammo().mag };
if (!dryA || dryB || inv.isReloading) fail('dry fire behaviour');
// NaN / zero direction are refused without spending ammo
arm('pistol', 24);
const magBefore = inv.ammo().mag;
const bad = [combat.fire(shooter, origin, new THREE.Vector3(0, 0, 0), { inventory: inv }), combat.fire(shooter, origin, new THREE.Vector3(NaN, 0, 1), { inventory: inv }),
  combat.fire(shooter, new THREE.Vector3(NaN, 0, 0), dir, { inventory: inv }), combat.fire(null, origin, dir, { inventory: inv }), combat.fire(shooter, origin, dir, {}), combat.fire(shooter, origin, dir)];
if (bad.some(Boolean) || inv.ammo().mag !== magBefore) fail('bad input accepted by fire()');

// ------------------------------------------------------------------ 2. spread pattern on the wall (plotted)
TUNING.decalsPerFrame = 99;
R.spread = {};
const dotGeo = new THREE.SphereGeometry(0.035, 6, 4);
const dotColors = { pistol: 0x1fd6c7, smg: 0xffb23e, shotgun: 0xff5a5f, rifle: 0x7fe27a };
const lanes = { pistol: 26.2, smg: 28.7, shotgun: 31.3, rifle: 33.8 };
for (const id of CLASSIC) {
  const w = WEAPONS[id];
  place(shooter, lanes[id], 5, 0);
  arm(id, 9999);
  const centre = new THREE.Vector3(lanes[id], 2.2, 25);
  aimAt(centre);
  decalPoints.length = 0;
  const shotsWanted = id === 'shotgun' ? 5 : 30;
  let fired = 0, guard = 0, maxSpread = 0;
  while (fired < shotsWanted && guard++ < 6000) {
    if (!inv.isReloading && combat.fire(shooter, origin, dir, { inventory: inv })) { fired++; maxSpread = Math.max(maxSpread, inv.spread()); }
    step(1);
  }
  const dist = centre.distanceTo(origin);
  let sum = 0, max = 0;
  for (const p of decalPoints) {
    const r = Math.hypot(p.x - centre.x, p.y - centre.y);
    sum += r * r; max = Math.max(max, r);
    const m = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: dotColors[id], toneMapped: false }));
    m.position.set(p.x, p.y, p.z - 0.05); game.scene.add(m);
  }
  const limit = Math.tan(maxSpread) * dist;
  R.spread[id] = { pellets: decalPoints.length, rmsCm: r2(Math.sqrt(sum / Math.max(1, decalPoints.length)) * 100), maxCm: r2(max * 100), coneLimitCm: r2(limit * 100), baseMrad: r2(w.spread * 1000), hotMrad: r2(maxSpread * 1000) };
  if (decalPoints.length !== fired * w.pellets) fail(`${id}: ${decalPoints.length} wall hits for ${fired} shots`);
  if (max > limit * 1.05 + 0.02) fail(`${id}: pellet outside cone ${max} > ${limit}`);
}
// moving / recovering spread
arm('smg'); place(shooter, 30, 5, 0);
const sStill = inv.spread(); shooter.velocity.set(5, 0, 0); const sMove = inv.spread(); shooter.velocity.set(0, 0, 0);
R.spreadStates = { still: r2(sStill * 1000), moving: r2(sMove * 1000) };
if (!(sMove > sStill * 1.3)) fail('moving spread not larger');
step(60);
cam([30, 2.6, 15.5], [30, 2.3, 25]);
await shot('spread_wall');

// ------------------------------------------------------------------ 3. damage by distance, head shots, shots to kill
TUNING.decalsPerFrame = 4;
R.damage = {}; R.shotsToKill = {}; R.shotsFired = {};
const dummy = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [0, 0, 100], health: 1e7 });
place(shooter, -100, 60, 0);
for (const id of CLASSIC) {
  const w = WEAPONS[id];
  const row = {};
  place(shooter, -100, 60, 0);
  for (const frac of [0.1, 0.4, 0.7, 0.95]) {
    const d = Math.round(w.range * frac * 10) / 10;
    place(dummy, -100, 60 + 0.6 + d, Math.PI);
    arm(id);
    log.hits.length = 0;
    shooter.muzzle(origin); tmp.set(dummy.position.x, dummy.position.y + 1.0, dummy.position.z); dir.copy(tmp).sub(origin).normalize();
    combat.fire(shooter, origin, dir, { inventory: inv, spreadMul: 0 });
    const body = log.hits.reduce((s, h) => s + h.damage, 0);
    step(60); log.hits.length = 0;
    shooter.muzzle(origin); tmp.set(dummy.position.x, dummy.position.y + 1.62, dummy.position.z); dir.copy(tmp).sub(origin).normalize();
    combat.fire(shooter, origin, dir, { inventory: inv, spreadMul: 0 });
    const head = log.hits.reduce((s, h) => s + h.damage, 0);
    const wasHead = log.hits.some((h) => h.headshot);
    row[`${d}m`] = { body: r2(body), head: r2(head), headshot: wasHead };
    if (frac === 0.1 && !near(body, w.damage * w.pellets, 0.01)) fail(`${id}: point-blank damage ${body}`);
    if (!near(head, body * 2, 0.5) || !wasHead) fail(`${id}: head shot at ${d} m: ${head} vs body ${body}`);
    step(60);
  }
  R.damage[id] = row;
  // hits to kill a 100-health target at 8 m (shotgun: blasts at 4 m); body shots, real spread, standing still
  const victim = characters.create({ preset: 'gang_b', team: 'gang', kind: 'npc', position: [-90, 0, id === 'shotgun' ? 64.6 : 68.6], health: 100 });
  place(shooter, -90, 60, 0); step(4);
  arm(id);
  let n = 0, guard = 0;
  log.hits.length = 0;
  while (victim.alive && guard++ < 2000) {
    shooter.muzzle(origin); tmp.set(victim.position.x, victim.position.y + 1.25, victim.position.z); dir.copy(tmp).sub(origin).normalize();
    if (combat.fire(shooter, origin, dir, { inventory: inv })) n++;
    step(1);
  }
  // single-bullet weapons: bullets that connected; shotgun: blasts fired
  R.shotsToKill[id] = id === 'shotgun' ? n : log.hits.filter((h) => h.target === victim).length;
  R.shotsFired[id] = n;
  characters.remove(victim);
}
const expectKill = { pistol: 4, smg: 6, shotgun: 1, rifle: 3 };
// a stray head shot (spread) may save one bullet
for (const id of CLASSIC) if (R.shotsToKill[id] > expectKill[id] || R.shotsToKill[id] < expectKill[id] - 1) fail(`${id}: shots to kill ${R.shotsToKill[id]} (expected ${expectKill[id]})`);
R.kills = { count: log.kills.length, byShooter: log.kills.filter((k) => k.owner === shooter).length, weapons: log.kills.map((k) => k.weapon).join(',') };
if (log.kills.length !== 4 || R.kills.byShooter !== 4) fail(`kill events: ${log.kills.length}`);
characters.remove(dummy);

// ------------------------------------------------------------------ 4. vehicle damage + cabin rule
const car = vehicles.spawn('sedan', { position: [-60, 0, 70], yaw: Math.PI / 2 });
step(30);
place(shooter, -60, 58, 0);
arm('rifle');
const h0 = car.health;
let carShots = 0, guardV = 0;
while (carShots < 10 && guardV++ < 600) {
  shooter.muzzle(origin); tmp.set(car.position.x, car.position.y + 0.55, car.position.z); dir.copy(tmp).sub(origin).normalize();
  if (combat.fire(shooter, origin, dir, { inventory: inv, spreadMul: 0 })) carShots++;
  step(1);
}
R.vehicle = { shots: carShots, healthLost: r2(h0 - car.health), expected: r2(10 * WEAPONS.rifle.damage * TUNING.vehicleMul) };
if (!near(h0 - car.health, 10 * WEAPONS.rifle.damage * TUNING.vehicleMul, 1)) fail(`vehicle damage ${h0 - car.health}`);
// cabin: an occupant with huge health; fire 150 rounds at the glasshouse and 60 at the sills
const driver = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [-60, 0, 90], health: 1e7 });
step(2);
if (typeof driver.enterVehicle === 'function') driver.enterVehicle(car, 0);
if (!car.driver) { car.driver = driver; if (car.occupants.indexOf(driver) < 0) car.occupants.push(driver); }
step(5);
car.repair(); car.health = car.maxHealth;
const cabinStats = { high: 0, highHits: 0, low: 0, lowHits: 0 };
for (const [key, y, count] of [['high', car.def.height * 0.86, 150], ['low', car.def.height * 0.3, 60]]) {
  let n = 0, guard = 0;
  while (n < count && guard++ < 4000) {
    if (car.health < 400) { car.repair(); car.health = car.maxHealth; }
    shooter.muzzle(origin); tmp.set(car.position.x, car.position.y + y, car.position.z); dir.copy(tmp).sub(origin).normalize();
    log.hits.length = 0;
    if (!inv.isReloading && combat.fire(shooter, origin, dir, { inventory: inv, spreadMul: 0 })) { n++; if (log.hits.some((h) => h.target === driver)) cabinStats[key + 'Hits']++; }
    step(1);
  }
  cabinStats[key] = n;
}
R.cabin = { ...cabinStats, rate: r2(cabinStats.highHits / cabinStats.high) };
if (cabinStats.lowHits !== 0) fail('driver hit through the door sills');
if (Math.abs(cabinStats.highHits / cabinStats.high - TUNING.cabinChance) > 0.13) fail(`cabin hit rate ${cabinStats.highHits / cabinStats.high}`);
if (typeof driver.exitVehicle === 'function') driver.exitVehicle();
car.driver = null; car.occupants.length = 0;
characters.remove(driver); vehicles.despawn(car);

// ------------------------------------------------------------------ 5. explosion damage table + cover
R.explosion = {};
const ex = new THREE.Vector3(-20, 0.3, 12);     // 8 m in front of the (-30, 30) block? no: open ground west of it
const victims = [];
for (const d of [1, 2, 3, 4, 5, 6, 6.9, 8]) {
  const c = characters.create({ preset: 'civilian', team: 'civilian', position: [ex.x + d, 0, ex.z], health: 1e6 }); victims.push([d, c]);
}
// covered victim: 3 m behind the south face of the block at (-30, 30) (faces at z = 25..35) → stand at z = 37, blast at z = 23
const coverBlast = new THREE.Vector3(-30, 0.3, 22.5);
step(10);
log.hits.length = 0;
combat.explode(ex, { radius: 7, damage: 250, source: shooter });
for (const [d, c] of victims) {
  const h = log.hits.find((x) => x.target === c);
  const got = h ? h.damage : 0;
  const expected = d < 7 ? 250 * (1 - Math.pow(Math.hypot(d, 1.0 - 0.7) / 7, 2)) : 0;   // reference point: chest (1.0 m) vs blast centre (+0.4)
  R.explosion[`${d}m`] = { damage: r2(got), ragdolled: c.ragdolls };
  if (d >= 7.5 && got !== 0) fail('explosion damage outside radius');
  if (d < 6.5 && Math.abs(got - expected) > 14) fail(`explosion at ${d} m: ${got} vs ~${expected}`);
}
step(5);
cam([-24, 4, 2], [-17, 1, 12]);
await shot('explosion');
for (const [, c] of victims) characters.remove(c);
// cover test: two victims at the same distance (5.3 m) from a blast beside the block, one in the open, one behind the block's corner
const open = characters.create({ preset: 'civilian', team: 'civilian', position: [-30, 0, 17.2], health: 1e6 });
const covered = characters.create({ preset: 'civilian', team: 'civilian', position: [-24.2, 0, 26.2], health: 1e6 });
const blast2 = new THREE.Vector3(-27, 0.3, 21.5);
step(10);
// move the covered victim behind the east face: block spans x −35..−25, z 25..35 → (−24.2, 26.2) is beside the east face; blast at (−27, 21.5) sees it → use west instead
covered.teleport(-30, 0, 36); step(3);
blast2.set(-30, 0.3, 21.5);                    // block between blast (z 21.5) and victim (z 36)? distance 14.5 > radius: use a thin setup instead
physics.addStaticBox({ position: [-50, 1.5, 14], halfExtents: [2, 1.5, 0.3] });
const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.6), new THREE.MeshStandardMaterial({ color: 0x8d99a6 })); wallMesh.position.set(-50, 1.5, 14); game.scene.add(wallMesh);
refreshStaticAabbs(game);
open.teleport(-50, 0, 8); covered.teleport(-50, 0, 16); step(3);
log.hits.length = 0;
combat.explode(new THREE.Vector3(-50, 0.3, 12), { radius: 7, damage: 250, source: shooter });
const dOpen = (log.hits.find((x) => x.target === open) || { damage: 0 }).damage, dCov = (log.hits.find((x) => x.target === covered) || { damage: 0 }).damage;
R.explosionCover = { open4m: r2(dOpen), covered4m: r2(dCov), ratio: r2(dCov / dOpen) };
if (!near(dCov / dOpen, 0.2, 0.03)) fail(`cover attenuation ${dCov / dOpen}`);
characters.remove(open); characters.remove(covered);
step(60);

// ------------------------------------------------------------------ 6. chain reaction: 3 vehicles + 2 barrels in a row
log.kills.length = 0;
const chain = [];
for (let i = 0; i < 3; i++) chain.push(vehicles.spawn('sedan', { position: [60 + i * 4.6, 0, -60], yaw: 0, color: [0xb88a2a, 0x2f5d8a, 0x8c1c1c][i] }));
const barrels = [spawnBarrel(game, 60 + 3 * 4.6 - 1.2, -60), spawnBarrel(game, 60 + 3 * 4.6 + 1.6, -60)];
const bystander = characters.create({ preset: 'civilian', team: 'civilian', position: [60 + 4.6, 0, -55.5], health: 100 });
step(40);
cam([52, 5, -72], [66, 1, -60]);
await shot('chain_before');
const wreckedAt = new Map();
events.on('vehicle:destroyed', (e) => { if (e && e.vehicle) wreckedAt.set(e.vehicle, game.time.elapsed); });
const peakPerFrame = { n: 0 };
let lastCount = combat.stats.explosions;
const tChain = game.time.elapsed;
combat.explode(new THREE.Vector3(57.4, 0.5, -60), { radius: 7, damage: 250, source: shooter });
let shotTaken = false;
for (let f = 0; f < 240; f++) {
  step(1);
  const d = combat.stats.explosions - lastCount; lastCount = combat.stats.explosions;
  peakPerFrame.n = Math.max(peakPerFrame.n, d);
  if (!shotTaken && chain[1].alive === false) { shotTaken = true; await shot('chain_mid'); }
}
R.chain = {
  vehiclesDestroyed: chain.filter((v) => v.alive === false).length, barrelsDestroyed: barrels.filter((b) => !b.alive).length,
  times: chain.map((v) => (wreckedAt.has(v) ? r2(wreckedAt.get(v) - tChain) : -1)), barrelTimes: barrels.map((b) => r2(b.destroyedAt - tChain)),
  explosions: combat.stats.explosions, peakExplosionsPerFrame: peakPerFrame.n, bystanderAlive: bystander.alive,
  kills: log.kills.length, killsCredited: log.kills.filter((k) => k.owner === shooter).length,
};
if (R.chain.vehiclesDestroyed !== 3 || R.chain.barrelsDestroyed !== 2) fail('chain reaction incomplete');
if (peakPerFrame.n > 2) fail('chain cap exceeded');
if (bystander.alive) fail('bystander survived the chain');
if (R.chain.killsCredited < 4) fail(`chain kills credited to source: ${R.chain.killsCredited}`);
await shot('chain_after');
for (const v of chain) vehicles.despawn(v);
characters.remove(bystander);

// ------------------------------------------------------------------ 7. melee
const mTarget = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [100, 0, 1.2], health: 100 });
place(shooter, 100, 0, 0);
inv.clear();
log.hits.length = 0;
const m1 = combat.melee(shooter), m2 = combat.melee(shooter);
step(20);
const mHit = log.hits.find((h) => h.target === mTarget);
const viaFire = (step(40), combat.fire(shooter, origin, dir, { inventory: inv }));      // fists through fire() → melee
step(20);
place(shooter, 100, 0, Math.PI); step(40);
const before = mTarget.health;
combat.melee(shooter); step(20);
R.melee = { first: m1, secondImmediately: m2, damage: mHit ? r2(mHit.damage) : 0, viaFire, health: mTarget.health, hitBehind: mTarget.health !== before, punches: shooter.punches };
if (!m1 || m2 || !mHit || mHit.damage < 14 || mHit.damage > 20) fail('melee hit');
if (!viaFire) fail('fists via fire()');
if (mTarget.health !== before) fail('melee hit a target behind');
characters.remove(mTarget);

// ------------------------------------------------------------------ 8. auto-aim
place(shooter, 0, 0, 0);
const rig = game.cameraRig; if (rig.fake) rig.forwardXZ.set(0, 0, 1);
const A = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [3, 0, 18] });       // ~0.165 rad off, 18 m
const B = characters.create({ preset: 'gang_b', team: 'gang', kind: 'npc', position: [-9, 0, 20] });      // ~0.42 rad off
const civ = characters.create({ preset: 'civilian', team: 'civilian', position: [0, 0, 12] });
const cop = characters.create({ preset: 'cop', team: 'police', kind: 'cop', position: [0.5, 0, 9] });
const hidden = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [29, 0, 40] });  // behind the (30,30) block as seen from (26, 14)
step(5);
const name = (t) => (t === A ? 'A' : t === B ? 'B' : t === civ ? 'civilian' : t === cop ? 'cop' : t === hidden ? 'hidden' : t ? 'other' : null);
const a1 = name(combat.autoAim(shooter, {}));
game.wanted.level = 2; const a2 = name(combat.autoAim(shooter, {})); game.wanted.level = 0;
const a3 = name(combat.autoAim(shooter, { range: 10 }));
const a4 = name(combat.autoAim(shooter, { cone: 0.1 }));
const a5 = name(combat.autoAim(shooter, { teams: ['civilian'] }));
A.takeDamage(1e9, {}); step(2);
const a6 = name(combat.autoAim(shooter, {}));
place(shooter, 28.5, 14, 0); step(2);
const a7 = name(combat.autoAim(shooter, { cone: 0.3 }));         // only `hidden` is in the cone, but the block is in the way
const a8 = name(combat.autoAim(shooter, { cone: 0.3, direction: new THREE.Vector3(-1, 0, 0.16) }));
R.autoAim = { default: a1, wanted: a2, shortRange: a3, narrowCone: a4, teamsOverride: a5, afterAdead: a6, behindWall: a7, explicitDirection: a8 };
if (a1 !== 'A' || a2 !== 'cop' || a3 !== null || a4 !== null || a5 !== 'civilian' || a6 !== 'B' || a7 !== null) fail('autoAim: ' + JSON.stringify(R.autoAim));
for (const c of [A, B, civ, cop, hidden]) characters.remove(c);

// ------------------------------------------------------------------ 9. ray budget: 8 AI shotguns + the player in one frame
const squad = [];
for (let i = 0; i < 8; i++) {
  const c = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [-100 + i * 2, 0, -100] });
  const ci = combat.createInventory(c); ci.give('shotgun', 40); ci.infiniteReserve = true;
  squad.push([c, ci]);
}
place(shooter, -92, -110, 0); arm('shotgun'); step(30);
let accepted = 0;
const o2 = new THREE.Vector3(), d2 = new THREE.Vector3(0, 0, -1);
for (const [c, ci] of squad) { c.muzzle(o2); if (combat.fire(c, o2, d2, { inventory: ci })) accepted++; }
shooter.muzzle(origin);
const playerFired = combat.fire(shooter, origin, new THREE.Vector3(0, 0, -1), { inventory: inv });
R.budget = { aiAccepted: accepted, playerFired, raysThisFrame: combat.stats.rays, cap: TUNING.raysPerFrame, loot: 0 };
if (combat.stats.rays > TUNING.raysPerFrame || !playerFired || accepted === 8) fail('ray budget: ' + JSON.stringify(R.budget));
// loot: killing an armed gang member drops ammo (tag 'loot')
const lootBefore = game.pickups.count('loot');
squad[0][0].takeDamage(1e9, { source: shooter, type: 'bullet', weapon: 'pistol' });
R.budget.loot = game.pickups.count('loot') - lootBefore;
if (R.budget.loot < 1) fail('no loot dropped');
for (const [c, ci] of squad) { ci.dispose(); characters.remove(c); }
step(30);

// ------------------------------------------------------------------ 10. screenshot: burst with muzzle flash, tracers, impacts
const tgt = characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [24, 0, -18], health: 1e6 });
const tcar = vehicles.spawn('hatch', { position: [27.5, 0, -17], yaw: 0.5 });
place(shooter, 22, -8, Math.PI); arm('smg'); step(30);
cam([19.2, 2.3, -5.2], [25, 1.1, -17]);
let burst = 0;
for (let f = 0; f < 40; f++) {
  const aim = f % 12 < 5 ? tmp.set(tgt.position.x, tgt.position.y + 1.1, tgt.position.z) : f % 12 < 9 ? tmp.set(tcar.position.x, tcar.position.y + 0.7, tcar.position.z) : tmp.set(25, 1.5, -25);
  shooter.muzzle(origin); dir.copy(aim).sub(origin).normalize();
  if (combat.fire(shooter, origin, dir, { inventory: inv })) burst++;
  step(1);
  if (f === 21 || f === 31) await shot(f === 21 ? 'burst_a' : 'burst_b');
}
R.burst = { shots: burst, modelAttached: !!inv.model && inv.model.parent === shooter.rightHand };
if (shooter.rightHand && !R.burst.modelAttached) fail('weapon model not attached to rightHand');

// ------------------------------------------------------------------ 11. soak: 1000 shots, zero growth in object counts
vehicles.despawn(tcar);
place(shooter, 22, -8, Math.PI);
const soakAims = [new THREE.Vector3(tgt.position.x, 1.2, tgt.position.z), new THREE.Vector3(30, 3, -25), new THREE.Vector3(26, 0, -14)];
function soakRun(count) {
  let fired = 0, guard = 0;
  while (fired < count && guard++ < 60000) {
    const id = FIREARM_IDS[Math.floor(fired / 25) % 4];
    if (inv.current !== id) { inv.select(id); step(16); }
    if (inv.ammo(id).reserve < 60) inv.addAmmo(id, 200);
    shooter.muzzle(origin); dir.copy(soakAims[fired % 3]).sub(origin).normalize();
    if (combat.fire(shooter, origin, dir, { inventory: inv })) fired++;
    step(1);
  }
  step(240);
  return fired;
}
inv.clear(); for (const id of FIREARM_IDS) inv.give(id, 200);
soakRun(120);                                  // warm-up: pools, lazily built weapon models, shader variants
const census0 = census(game);
const soakShots = soakRun(1000);
const census1 = census(game);
R.soak = { shots: soakShots, before: census0, after: census1 };
if (soakShots !== 1000) fail(`soak fired ${soakShots}`);
for (const k of Object.keys(census0)) if (census1[k] > census0[k]) fail(`soak growth in ${k}: ${census0[k]} → ${census1[k]}`);

R.stats = { ...combat.stats };
R.feedback = { fx: game.fx.counts || null, audio: game.audio.counts || null, shakes: game.cameraRig.shakes, vibrations: game.input.vibrations };
R.gameErrors = game.errors.length;
R.ok = R.errors.length === 0 && game.errors.length === 0;
window.__harnessResult = R;
window.__harnessDone = true;
