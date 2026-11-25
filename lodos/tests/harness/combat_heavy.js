// Heavy weapons: the rocket launcher ('rocket') and the bolt-action sniper rifle ('sniper') with the real characters,
// combat, player, camera, vehicles, fx and the police helicopter on the flat test ground.
//   node tools/harness.mjs tests/harness/combat_heavy.js --seconds 600            (desktop: RMB scope)
//   node tools/harness.mjs tests/harness/combat_heavy.js --seconds 600 --mobile   (touch: aim toggles the scope)
// Checks: catalogue (prices, ids, cycling), rocket → car destroyed, rocket → group radius damage, rocket → moving
// police helicopter (lead) shot down, rocket reload time + warhead, sniper one-shot head kill at 150 m through the scope,
// bolt cadence, 5-round magazine + reload, scope zoom / overlay / crosshair rules, rocket pool reuse, no errors.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat, WEAPONS, WEAPON_IDS } from '../../src/gameplay/combat.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createHeli } from '../../src/ai/heli.js';
import { pickFx, pickAudio, fakeWanted, hideBoot, refreshStaticAabbs } from './combat_fakes.js';
import { pickVehicles } from './combat_vehicles.js';

function fakeInput(game) {
  const held = new Set(), now = new Set(), queued = new Set();
  const input = {
    name: 'input', moveX: 0, moveY: 0, lookX: 0, lookY: 0, throttle: 0, brake: 0, steer: 0, handbrake: false,
    context: 'foot', scheme: game.isTouch ? 'touch' : 'keyboard', vibrations: 0,
    down: (a) => held.has(a), pressed: (a) => now.has(a), released: () => false,
    setContext(c) { input.context = c; }, setEnabled() {}, vibrate() { input.vibrations++; }, setPrompt() {}, requestPointerLock() {},
    hold(a, on = true) { if (on) held.add(a); else held.delete(a); }, tap(a) { queued.add(a); },
    frameUpdate() { now.clear(); for (const a of queued) now.add(a); queued.clear(); },
  };
  return input;
}

const game = await bootWith({
  input: fakeInput, audio: pickAudio, physics: createPhysics, world: createWorld, fx: pickFx, vehicles: pickVehicles,
  characters: createCharacters, combat: createCombat, player: createPlayer, cameraRig: createCameraRig, wanted: fakeWanted,
}, { start: false, mode: 'play' });
hideBoot();
refreshStaticAabbs(game);
const { player, input, combat, characters: C, vehicles: V } = game;
const rig = game.cameraRig;
const R = { fails: [], scheme: input.scheme, zoomApi: typeof rig.setZoom === 'function' };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } else console.log('[ok] ' + name); };
const adv = (s) => game.advance(s);
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(label); };
const r2 = (v) => Math.round(v * 100) / 100;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));          // CSS transitions run in real time
/** Close-up of the player from the front-right (cinematic camera), then back to the follow camera. */
async function closeUp(label, side = 1) {
  const p = player.character.position, y = player.character.yaw || 0;
  const fx = Math.sin(y), fz = Math.cos(y), rx = -Math.cos(y), rz = Math.sin(y);
  rig.cinematic({ position: [p.x + fx * 1.7 + rx * 1.3 * side, p.y + 1.75, p.z + fz * 1.7 + rz * 1.3 * side], lookAt: [p.x + fx * 0.3, p.y + 1.35, p.z + fz * 0.3], fov: 45, blend: 0 });
  game.advance(1 / 60);
  await shot(label);
  rig.endCinematic(0);
}
const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3();
/** Turn the camera so the screen centre looks at p (a few settle iterations). */
function look(p) {
  for (let i = 0; i < 5; i++) {
    rig.aimRay(_o, _d);
    _t.subVectors(p, _o);
    const yawT = Math.atan2(_t.x, _t.z), pitchT = Math.atan2(_t.y, Math.hypot(_t.x, _t.z));
    const yawC = Math.atan2(_d.x, _d.z), pitchC = Math.asin(Math.max(-1, Math.min(1, _d.y)));
    rig.yaw += yawT - yawC; rig.pitch += pitchT - pitchC;
    adv(1 / 60);
  }
}
const kills = [];
game.events.on('combat:kill', (e) => kills.push({ victim: e.victim && (e.victim.name || e.victim.kind), weapon: e.weapon }));
const hits = [];
game.events.on('combat:hit', (e) => { if (e.owner === player.character) hits.push({ target: e.target, head: !!e.headshot, dmg: Math.round(e.damage), weapon: e.weapon }); });

try {
  // ---- catalogue
  const prices = Object.fromEntries(WEAPON_IDS.map((id) => [id, WEAPONS[id].price]));
  R.prices = prices;
  check('ids', WEAPON_IDS.includes('sniper') && WEAPON_IDS.includes('rocket'), WEAPON_IDS);
  check('prices', prices.fist === 0 && prices.pistol === 450 && prices.smg === 1400 && prices.shotgun === 1800 && prices.rifle === 3200 && prices.sniper > 6000 && prices.rocket > 11000, prices);
  check('turkish names', WEAPONS.sniper.name === 'Keskin Nişancı Tüfeği' && WEAPONS.rocket.name === 'Roketatar');

  player.spawn({ x: 0, z: 0, yaw: 0 });
  adv(0.5);
  const ch = player.character, inv = player.inventory;
  inv.give('pistol', 50); inv.give('sniper', 30); inv.give('rocket', 6);
  const order = [];
  inv.select('fist');
  for (let i = 0; i < 4; i++) { inv.next(); order.push(inv.current); }
  check('cycling', order.join(',') === 'pistol,sniper,rocket,fist', order);
  R.rocketAmmo = { ...inv.ammo('rocket') };

  // ================================================================== ROCKET
  inv.select('rocket');
  player.drawWeapon(); adv(0.05);
  adv(1.0);
  check('rocket drawn', player.weaponDrawn && inv.current === 'rocket', [player.weaponDrawn, inv.current]);
  const wh = inv.model && inv.model.userData.warhead;
  check('warhead loaded', !!wh && wh.visible, !!wh);
  // --- car at 45 m, player aims + fires through the real input path
  const car = V.spawn('sedan', { position: [0, 0, 45], yaw: Math.PI / 2 });
  adv(0.5);
  input.hold('aim');
  rig.yaw = 0; rig.pitch = 0; adv(0.6);
  look(_t.set(0, 0.9, 45).clone());
  await shot('rocket_aim');
  await closeUp('rocket_pose');
  look(_t.set(0, 0.9, 45).clone());
  const launched0 = combat.rockets.stats.launched;
  input.tap('fire'); adv(1 / 60);
  check('rocket launched', combat.rockets.stats.launched === launched0 + 1 && combat.rockets.active === 1, combat.rockets.stats);
  check('mag empty → reload', inv.ammo('rocket').mag === 0 && inv.isReloading, [inv.ammo('rocket'), inv.isReloading]);
  check('warhead hidden after launch', !wh.visible);
  adv(0.12); look(_t.set(0, 0.9, 45).clone());
  await shot('rocket_flight');
  let tHit = 0;
  for (let i = 0; i < 120 && combat.rockets.active > 0; i++) { adv(1 / 60); tHit += 1 / 60; }
  R.rocketFlight = r2(tHit + 0.12);
  adv(0.05);
  await shot('rocket_blast');
  for (let i = 0; i < 30; i++) adv(1 / 30);
  R.car = { alive: car.alive, health: Math.round(car.health) };
  check('car destroyed', car.alive === false, R.car);
  input.hold('aim', false);
  // reload: total 3.2 s, warhead back
  const rs = inv._reloadStart;
  adv(0.9); await closeUp('rocket_reload_mid');
  R.reloadMidK = r2(inv.reloadProgress);
  while (inv.isReloading && game.time.elapsed - rs < 6) adv(1 / 30);
  R.rocketReload = r2(game.time.elapsed - rs);
  check('rocket reload ≈ 3.2 s', Math.abs(R.rocketReload - 3.2) < 0.1 && inv.ammo('rocket').mag === 1 && wh.visible, [R.rocketReload, inv.ammo('rocket')]);
  V.despawn(car);

  // --- group: 5 gang members around (14, 0, 30); rocket into the ground in their middle
  const group = [];
  const offs = [[0, 0], [1.6, 0.4], [-1.5, 0.8], [0.4, -1.7], [3.6, 2.4]];
  for (const [dx, dz] of offs) group.push(C.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [14 + dx, 0, 30 + dz], health: 100 }));
  adv(0.3);
  ch.chest(_o); _d.set(14, 0.2, 30).sub(_o).normalize();
  inv._nextShot = 0;
  check('direct fire() launches', combat.fire(ch, _o.clone().addScaledVector(_d, 0.8), _d, { inventory: inv }), inv.ammo('rocket'));
  for (let i = 0; i < 90 && combat.rockets.active > 0; i++) adv(1 / 60);
  adv(0.3);
  R.group = group.map((c) => ({ alive: c.alive, hp: Math.round(c.health), state: c.state }));
  const dead = group.filter((c) => !c.alive).length, hurt = group.filter((c) => c.health < 100).length;
  check('group radius damage', dead >= 4 && hurt === 5, R.group);
  await shot('rocket_group');
  for (const c of group) C.remove(c);
  while (inv.isReloading) adv(1 / 30);

  // --- police helicopter at 45 m altitude, 70 m away, flying sideways at 14 m/s: lead it
  game.wanted.setLevel(5);
  const heli = createHeli(game, { x: -20, z: 70, y: 45, light: null });
  const hv = new THREE.Vector3(14, 0, 0);
  const moveHeli = (dt) => {
    if (heli.state !== 'fly') return;
    heli.position.addScaledVector(hv, dt); heli.group.position.copy(heli.position); heli.velocity.copy(hv);
    if (heli.body) { heli.body.position.set(heli.position.x, heli.position.y, heli.position.z); heli.body.aabbNeedsUpdate = true; }
  };
  // the police system is not booted here: expose the helicopter the way police.heli does (unit.heli)
  try { Object.defineProperty(game, 'police', { value: { name: 'police', heli: { heli } }, configurable: true, writable: true }); } catch (e) { game.police = { heli: { heli } }; }
  moveHeli(0);
  adv(0.1);
  const tgt = combat.autoAim(ch, { range: 160, cone: 0.6, air: true, direction: new THREE.Vector3(-0.2, 0, 1) });
  check('autoAim air finds heli', tgt === heli, tgt && tgt.name);
  ch.chest(_o); _o.y += 0.4;
  combat.leadAim(_o, heli, 'rocket', _d);
  const straight = new THREE.Vector3().subVectors(heli.position, _o).normalize();
  R.leadAngleDeg = r2(Math.acos(Math.min(1, straight.dot(_d))) * 57.3);
  inv._nextShot = 0;
  check('fire at heli', combat.fire(ch, _o, _d, { inventory: inv, spreadMul: 0 }));
  look(heli.position);
  for (let i = 0; i < 150 && combat.rockets.active > 0; i++) { moveHeli(1 / 60); adv(1 / 60); }
  for (let i = 0; i < 25; i++) { moveHeli(1 / 60); adv(1 / 60); }
  for (let i = 0; i < 40 && heli.state === 'fly'; i++) { moveHeli(1 / 60); adv(1 / 60); }   // chain fuse 0.32–0.57 s
  look(heli.position);
  await shot('rocket_heli');
  R.heli = { alive: heli.alive, state: heli.state, health: Math.round(heli.health) };
  check('heli down', heli.alive === false && heli.state !== 'fly', R.heli);
  for (let i = 0; i < 60; i++) { heli.update(1 / 30); adv(1 / 30); }
  heli.dispose && heli.dispose();
  game.wanted.setLevel(0);
  while (inv.isReloading) adv(1 / 30);
  R.rocketKills = kills.length;

  // pool: 6 fast launches never exceed 4 meshes
  for (let i = 0; i < 6; i++) { inv.ammo('rocket').mag = 1; inv._nextShot = 0; inv.isReloading = false; ch.chest(_o); combat.fire(ch, _o.clone().add(new THREE.Vector3(0, 30, 2)), new THREE.Vector3(0.3 * (i - 3), 1, 0.4), { inventory: inv }); adv(1 / 60); }
  R.pool = { meshes: combat.rockets.list.length, active: combat.rockets.active };
  check('pool ≤ 4', combat.rockets.list.length <= 4, R.pool);
  for (let i = 0; i < 300 && combat.rockets.active > 0; i++) adv(1 / 30);
  check('pool drained', combat.rockets.active === 0, combat.rockets.active);
  adv(4);

  // ================================================================== SNIPER
  inv.select('sniper'); adv(0.05); player.drawWeapon();
  adv(1.0);
  while (inv.isReloading) adv(0.1);
  inv.ammo('sniper').mag = 5;
  rig.yaw = 0; rig.pitch = 0; adv(0.4);
  const far = C.create({ preset: 'gang_b', team: 'gang', kind: 'npc', position: [2, 0, 150], health: 100 });
  adv(0.4);
  // hip: third-person crosshair visible, no scope
  check('hip: crosshair, no scope', document.getElementById('player-crosshair').classList.contains('on') && !document.getElementById('player-scope').classList.contains('on'));
  if (input.scheme === 'touch') input.tap('aim'); else input.hold('aim');
  adv(0.5);
  far.head(_t); look(_t.clone());
  adv(1.1);                                                     // hold the scope: spread → ~0
  far.head(_t); look(_t.clone());
  const scopeOn = document.getElementById('player-scope').classList.contains('on');
  const crossOn = document.getElementById('player-crosshair').classList.contains('on');
  R.scope = { on: scopeOn, crosshair: crossOn, fov: r2(game.camera.fov), zoomFov: rig.zoomFov, scoped: player.foot ? player.foot.scoped : undefined };
  check('scope on, crosshair hidden, zoomed', scopeOn && !crossOn && game.camera.fov < 30, R.scope);
  await wait(400);
  await shot('sniper_scope');
  const h0 = hits.length;
  far.head(_t); look(_t.clone());
  input.tap('fire'); adv(1 / 60); adv(0.3);
  const sh = hits.slice(h0).filter((h) => h.target === far);
  R.sniperHit = sh.map((h) => ({ head: h.head, dmg: h.dmg }));
  check('one-shot head kill at 150 m', far.alive === false && sh.length === 1 && sh[0].head, { alive: far.alive, hits: R.sniperHit });
  await shot('sniper_kill');
  // body shot ~90 at 150 m
  const body = C.create({ preset: 'gang_a', team: 'gang', kind: 'npc', position: [-3, 0, 150], health: 1000 });
  adv(1.5);
  body.chest(_t); look(_t.clone()); adv(0.9); body.chest(_t); look(_t.clone());
  const h1 = hits.length;
  input.tap('fire'); adv(1 / 60); adv(0.2);
  const bh = hits.slice(h1).filter((h) => h.target === body);
  R.sniperBody = bh.map((h) => ({ head: h.head, dmg: h.dmg }));
  check('body shot ≈ 90', bh.length === 1 && !bh[0].head && Math.abs(bh[0].dmg - 90) <= 5, R.sniperBody);
  // bolt mid-cycle screenshot (scoped out to see the rifle)
  if (input.scheme === 'touch') input.tap('aim'); else input.hold('aim', false);
  adv(0.3);
  check('scope off → FOV restored', !document.getElementById('player-scope').classList.contains('on') && game.camera.fov > 30, r2(game.camera.fov));
  C.remove(body);
  // bolt cadence: hold the trigger with combat.fire every frame for 6 s
  inv.ammo('sniper').mag = 5; inv.ammo('sniper').reserve = 30; inv._nextShot = 0;
  const times = [];
  const offShot = game.events.on('combat:shot', (e) => { if (e.owner === ch) times.push(game.time.elapsed); });
  let boltShot = false;
  for (let i = 0; i < 6 * 30; i++) {
    input.tap('fire'); adv(1 / 30);
    if (!boltShot && times.length === 2 && game.time.elapsed - times[1] > 0.5) { boltShot = true; await closeUp('sniper_bolt', -1); }
  }
  const gaps = []; for (let i = 1; i < times.length; i++) gaps.push(r2(times[i] - times[i - 1]));
  R.boltGaps = gaps;
  check('bolt cadence ≈ 1.4 s', gaps.length >= 3 && gaps.slice(0, 4).every((g) => g >= 1.33 && g <= 1.48), gaps);
  // 5-round mag then reload (2.6 s)
  const rs2 = game.time.elapsed;
  for (let i = 0; i < 9 * 30 && inv.ammo('sniper').mag > 0; i++) { input.tap('fire'); adv(1 / 30); }
  check('mag 5 then reload', inv.ammo('sniper').mag === 0 && inv.isReloading, [inv.ammo('sniper'), inv.isReloading]);
  R.shotsBeforeReload = times.length;
  const rst = inv._reloadStart;
  adv(1.0); await shot('sniper_reload');
  while (inv.isReloading && game.time.elapsed - rst < 6) adv(1 / 30);
  R.sniperReload = r2(game.time.elapsed - rst);
  check('sniper reload ≈ 2.6 s', Math.abs(R.sniperReload - 2.6) < 0.1 && inv.ammo('sniper').mag === 5, [R.sniperReload, inv.ammo('sniper')]);
  offShot();
  R.vibrations = input.vibrations;
} catch (e) {
  R.fails.push('EXCEPTION ' + (e && e.stack || e));
  console.error(e && e.stack || e);
}
R.errors = game.errors ? game.errors.slice(0, 5) : [];
R.pass = R.fails.length === 0 && R.errors.length === 0;
window.__harnessResult = R;
window.__harnessDone = true;
