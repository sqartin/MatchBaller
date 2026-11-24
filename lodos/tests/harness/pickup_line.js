// Pickups. Run: node tools/harness.mjs tests/harness/pickup_line.js --seconds 120
// Line-up screenshots of every type (day + dim light), collection by a (fake) player walking through them, the
// on-foot / in-vehicle radii, "stay on the ground when full", respawn timing, ttl expiry, clear(tag), remove(),
// the draw-call budget with 40 visible pickups and a spawn / collect soak with zero growth in object counts.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { createCombat, WEAPONS } from '../../src/gameplay/combat.js';
import { createPickups } from '../../src/gameplay/pickups.js';
import {
  real, pickCharacters, pickFx, pickAudio, pickUI, fakeInput, fakeCameraRig, fakeWanted, fakePlayer, hideBoot, census,
} from './combat_fakes.js';

const game = await bootWith({
  input: fakeInput, audio: pickAudio, physics: createPhysics, world: createWorld, fx: pickFx, characters: pickCharacters,
  combat: createCombat, pickups: createPickups, player: fakePlayer, wanted: fakeWanted, cameraRig: fakeCameraRig, ui: pickUI,
}, { camera: { position: [0, 2.2, -7.5], lookAt: [0, 0.7, 0] }, start: false });
hideBoot();
const { pickups, player, events } = game;
const R = { real: { ...real }, errors: [] };
const fail = (msg) => { R.errors.push(msg); console.error('[FAIL] ' + msg); };
const step = (frames = 1) => game.advance(frames / 60);
const r2 = (v) => Math.round(v * 100) / 100;
const cam = (p, l) => { game.camera.position.fromArray(p); game.camera.lookAt(new THREE.Vector3().fromArray(l)); };
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await __shot(label); };
const walkTo = (x, z) => { player.character.teleport(x, 0, z); step(3); };

const notes = [];
const uiNotify = game.ui.notify;
game.ui.notify = (text, opts) => { notes.push(text); return uiNotify.call(game.ui, text, opts); };
const collected = [];
events.on('pickup:collected', (e) => collected.push({ type: e.type, amount: e.amount, id: e.pickup.id }));

// ------------------------------------------------------------------ 1. line-up (day + dim light)
walkTo(0, -40);
const row = [
  ['money', { amount: 250 }], ['health', {}], ['armor', {}], ['ammo', { weapon: 'pistol', amount: 24 }], ['package', {}],
  ['weapon', { weapon: 'pistol' }], ['weapon', { weapon: 'smg' }], ['weapon', { weapon: 'shotgun' }], ['weapon', { weapon: 'rifle' }],
];
const line = row.map(([type, opts], i) => pickups.spawn(type, [(i - 4) * 1.5, 0, 0], { ...opts, tag: 'line' }));
step(40);
await shot('lineup_day');
// the same line seen from 30 m (does it read on a phone?)
cam([0, 1.7, -30], [0, 0.8, 0]);
await shot('lineup_30m');
// dim light: turn the harness daylight down to a night level
const lights = [];
game.scene.traverse((o) => { if (o.isLight) lights.push([o, o.intensity]); });
const bg = game.scene.background, fog = game.scene.fog;
for (const [l, i] of lights) l.intensity = i * 0.06;
game.scene.background = new THREE.Color(0x070b12); game.scene.fog = null;
if (typeof game.fx.setAmbient === 'function') game.fx.setAmbient(0.1);
cam([0, 2.2, -7.5], [0, 0.7, 0]);
await shot('lineup_dim');
cam([0, 1.7, -30], [0, 0.8, 0]);
await shot('lineup_dim_30m');
for (const [l, i] of lights) l.intensity = i;
game.scene.background = bg; game.scene.fog = fog;
if (typeof game.fx.setAmbient === 'function') game.fx.setAmbient(null);
R.lineup = { count: pickups.count('line'), drawCalls: 0 };

// ------------------------------------------------------------------ 2. collection on foot
player.health = 40; player.armor = 0; player.money = 0;
const inv = player.inventory;
for (let i = 0; i < line.length; i++) walkTo(line[i].position.x, 0);
step(30);
R.collect = {
  notes: notes.slice(), money: player.money, health: player.health, armor: player.armor,
  weapons: inv.list().slice(), pistol: { ...inv.ammo('pistol') }, events: collected.length, left: pickups.count('line'),
  packages: { ...pickups.packages },
};
const expectNotes = ['+250 ₺', 'Sağlık +50', 'Zırh +50', 'Tabanca mermisi +24', 'Lodos feneri 1/1',
  `Tabanca +${WEAPONS.pistol.defaultAmmo} mermi`, `Hafif Makineli +${WEAPONS.smg.defaultAmmo} mermi`, `Pompalı +${WEAPONS.shotgun.defaultAmmo} mermi`, `Piyade Tüfeği +${WEAPONS.rifle.defaultAmmo} mermi`];
if (JSON.stringify(notes) !== JSON.stringify(expectNotes)) fail('notifications: ' + JSON.stringify(notes));
if (player.money !== 250 || player.health !== 90 || player.armor !== 50) fail('player stats after collection');
if (inv.list().length !== 5) fail('weapons not granted: ' + inv.list());
// ammo collected before owning the pistol is merged when the pistol is found: 24 + default
if (inv.ammo('pistol').mag + inv.ammo('pistol').reserve !== 24 + WEAPONS.pistol.defaultAmmo) fail('pistol ammo total ' + JSON.stringify(inv.ammo('pistol')));
if (collected.length !== 9 || pickups.count('line') !== 0) fail(`collected ${collected.length}, left ${pickups.count('line')}`);

// ------------------------------------------------------------------ 3. radii, full health, vehicle rule
walkTo(40, 0);
const pm = pickups.spawn('money', [40, 0, 1.6], { amount: 100 });
step(20);
const farMiss = pm.active;                       // 1.6 m away on foot: not collected
walkTo(40, 0.4); step(2);
const nearHit = !pm.active;                      // 1.2 m: collected
player.health = 100; player.armor = 100;
const ph = pickups.spawn('health', [40, 0, 0.4]), pa = pickups.spawn('armor', [40, 0, 0.4]);
step(30);
const fullStays = ph.active && pa.active;
player.health = 60; step(2);
const healsWhenHurt = !ph.active && player.health === 100;
pa.remove();
// vehicle: money / package within 2.8 m, nothing else
player.inVehicle = true; player.position.set(60, 0.5, 0);
const vm = pickups.spawn('money', [60, 0, 2.5], { amount: 50 }), vp = pickups.spawn('package', [60, 0, -2.5]), vh = pickups.spawn('ammo', [60, 0, 0.5], { weapon: 'smg' });
const vFar = pickups.spawn('money', [60, 0, 3.2], { amount: 50 });
step(30);
R.rules = { farMiss, nearHit, fullStays, healsWhenHurt, vehicleMoney: !vm.active, vehiclePackage: !vp.active, vehicleAmmoIgnored: vh.active, vehicleFarIgnored: vFar.active };
player.inVehicle = false;
if (!farMiss || !nearHit || !fullStays || !healsWhenHurt || vm.active || vp.active || !vh.active || !vFar.active) fail('rules: ' + JSON.stringify(R.rules));
vh.remove(); vFar.remove();

// ------------------------------------------------------------------ 4. respawn timing, onCollect, ttl, clear(tag), remove()
walkTo(80, 0);
let cbCount = 0, tCollected = 0;
const pr = pickups.spawn('money', [80, 0, 0.5], { amount: 10, respawn: 5, tag: 'resp', onCollect: () => { cbCount++; if (cbCount === 1) tCollected = game.time.elapsed; } });
step(20);
const goneAfterCollect = !pr.active && pickups.list.indexOf(pr) >= 0;
walkTo(80, 30);                                  // walk away so it is not re-collected at once
let tBack = -1;
for (let f = 0; f < 600 && tBack < 0; f++) { step(1); if (pr.active) tBack = game.time.elapsed; }
walkTo(80, 0); step(20);
const second = pr.collected;
const pt = pickups.spawn('ammo', [90, 0, 0], { weapon: 'rifle', ttl: 2, tag: 'ttl' });
step(60); const ttlAlive = pickups.list.indexOf(pt) >= 0;
step(80); const ttlGone = pickups.list.indexOf(pt) < 0;
for (let i = 0; i < 6; i++) pickups.spawn('money', [100 + i, 0, 0], { tag: i < 4 ? 'a' : 'b' });
const before = { a: pickups.count('a'), b: pickups.count('b') };
pickups.clear('a');
const afterA = { a: pickups.count('a'), b: pickups.count('b') };
const one = pickups.spawn('health', [110, 0, 0]); one.remove();
const removed = pickups.list.indexOf(one) < 0;
pickups.clear();
R.lifecycle = { goneAfterCollect, respawnAfter: r2(tBack - tCollected), collectedTwice: second, onCollect: cbCount, ttlAlive, ttlGone, before, afterA, removed, afterClearAll: pickups.count() };
if (!goneAfterCollect || Math.abs(tBack - tCollected - 5) > 0.1 || second !== 2 || cbCount !== 2) fail('respawn: ' + JSON.stringify(R.lifecycle));
if (!ttlAlive || !ttlGone) fail('ttl');
if (before.a !== 4 || afterA.a !== 0 || afterA.b !== 2 || !removed || pickups.count() !== 0) fail('clear / remove');

// ------------------------------------------------------------------ 5. loot from an armed gang member
const thug = game.characters.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [120, 0, 0] });
const ti = game.combat.createInventory(thug); ti.give('smg', 60);
const civ = game.characters.create({ preset: 'civilian', team: 'civilian', position: [124, 0, 0] });
step(2);
civ.takeDamage(1e9, { source: player.character, type: 'bullet', weapon: 'pistol' });
const lootCiv = pickups.count('loot');
thug.takeDamage(1e9, { source: player.character, type: 'bullet', weapon: 'pistol' });
const loot = pickups.list.filter((p) => p.tag === 'loot').map((p) => ({ type: p.type, weapon: p.weapon, amount: p.amount }));
step(60 * 59); const lootAt59 = pickups.count('loot');
step(60 * 2); const lootAt61 = pickups.count('loot');
R.loot = { fromCivilian: lootCiv, drops: loot, at59s: lootAt59, at61s: lootAt61 };
if (lootCiv !== 0 || !loot.some((l) => l.type === 'ammo' && l.weapon === 'smg') || lootAt59 < 1 || lootAt61 !== 0) fail('loot: ' + JSON.stringify(R.loot));
ti.dispose(); game.characters.remove(thug); game.characters.remove(civ);

// ------------------------------------------------------------------ 6. draw calls with 40 visible pickups
walkTo(0, -60);
const types = ['money', 'health', 'armor', 'ammo', 'package', 'weapon'], guns = ['pistol', 'smg', 'shotgun', 'rifle'];
for (let i = 0; i < 40; i++) pickups.spawn(types[i % 6], [(i % 10 - 4.5) * 1.6, 0, Math.floor(i / 10) * 2.2], { weapon: guns[i % 4], tag: 'field' });
step(40);
let pickupDraws = 0;
game.scene.traverse((o) => { if (o.isInstancedMesh && o.name.startsWith('pickups:') && o.visible && o.count > 0) pickupDraws++; });
cam([0, 6, -9], [0, 0.5, 3.5]);
await shot('field_40');
R.lineup.drawCalls = pickupDraws;
if (pickupDraws > 10) fail(`pickup draw calls ${pickupDraws}`);
pickups.clear('field');

// ------------------------------------------------------------------ 7. soak: 600 spawn / collect / expire cycles, no growth
step(120);
const c0 = census(game);
player.health = 50;
for (let i = 0; i < 600; i++) {
  const t = types[i % 6];
  pickups.spawn(t, [0, 0, -60 + (i % 3 === 0 ? 0.3 : 6)], { weapon: guns[i % 4], ttl: i % 3 === 0 ? 0 : 0.2, silent: i % 2 === 0, tag: 'soak' });
  if (t === 'health') player.health = 50;
  if (t === 'armor') player.armor = 0;
  step(2);
}
step(120);
const c1 = census(game);
R.soak = { before: c0, after: c1, left: pickups.count() };
for (const k of ['objects', 'listeners', 'geometries', 'textures', 'bodies']) if (c1[k] > c0[k]) fail(`soak growth in ${k}: ${c0[k]} → ${c1[k]}`);
if (pickups.count() !== 0) fail('soak leftovers ' + pickups.count());

// dispose path
pickups.dispose();
let leftover = 0;
game.scene.traverse((o) => { if (o.name && o.name.startsWith('pickups')) leftover++; });
R.dispose = { leftover };
if (leftover) fail('dispose left objects in the scene');

R.gameErrors = game.errors.length;
R.ok = R.errors.length === 0 && game.errors.length === 0;
window.__harnessResult = R;
window.__harnessDone = true;
