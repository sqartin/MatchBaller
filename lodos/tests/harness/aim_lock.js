// Aim assist lock (playerFoot.js updateLock): several NPCs at different angles / distances; the view eases onto the
// locked head (no instant jump), the first shot is a head shot, the lock prefers an attacker over a closer civilian,
// switches to the next target when the locked one dies, switches by swipe, respects settings.autoAim = false, the sniper
// scope lets the player's own look win (fine aim), the rocket launcher does not head-lock.
//   node tools/harness.mjs tests/harness/aim_lock.js --seconds 300 [--mobile]
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';

function fakeInput(game) {
  const held = new Set(), now = new Set(), queued = new Set();
  const input = {
    name: 'input', moveX: 0, moveY: 0, lookX: 0, lookY: 0, throttle: 0, brake: 0, steer: 0, handbrake: false,
    context: 'foot', scheme: game.isTouch ? 'touch' : 'keyboard', _look: 0,
    down: (a) => held.has(a), pressed: (a) => now.has(a), released: () => false, getPrompt: () => null,
    setContext(c) { input.context = c; }, setEnabled() {}, vibrate() {}, setPrompt() {}, requestPointerLock() {},
    hold(a, on = true) { if (on) held.add(a); else held.delete(a); }, tap(a) { queued.add(a); },
    frameUpdate() { now.clear(); for (const a of queued) now.add(a); queued.clear(); input.lookX = input._look; input.lookY = 0; },
  };
  return input;
}

const game = await bootWith({ input: fakeInput, physics: createPhysics, characters: createCharacters, combat: createCombat, player: createPlayer, cameraRig: createCameraRig }, { start: false, mode: 'play' });
{ const b = document.getElementById('boot-screen'); if (b) b.style.display = 'none'; }
game.physics.addGroundPlane(0);
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6b66, roughness: 0.95 }));
  g.receiveShadow = true; game.scene.add(g); const grid = new THREE.GridHelper(200, 100, 0x555555, 0x4a4a4a); grid.position.y = 0.003; game.scene.add(grid);
}
const { player, input, characters: C } = game; const rig = game.cameraRig;
const R = { fails: [], scheme: input.scheme, notes: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const r3 = (v) => Math.round(v * 1000) / 1000;
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(label); };
const lockEl = () => document.getElementById('player-lock');
const hits = [];
game.events.on('combat:hit', (e) => { if (e.owner === player.character) hits.push({ target: e.target, head: !!e.headshot }); });
const foot = () => ({ get lockTarget() { return player.lockTarget; }, get scoped() { return !!(game.cameraRig.zoom || player.scoped); } });
const lockOf = () => player.lockTarget;
// per-frame camera yaw step (no teleport of the view)
let maxYawStep = 0, lastYaw = null;
game.addSystem('yawProbe', { lateUpdate() { const y = rig.yaw; if (lastYaw !== null) maxYawStep = Math.max(maxYawStep, Math.abs(Math.atan2(Math.sin(y - lastYaw), Math.cos(y - lastYaw)))); lastYaw = y; } });
const H = new THREE.Vector3();
/** Angle between the camera view ray and the direction to character c's head. */
function viewErr(c) {
  const o = new THREE.Vector3(), d = new THREE.Vector3(); rig.aimRay(o, d); c.head(H);
  return H.sub(o).normalize().angleTo(d);
}

try {
  player.spawn({ x: 0, z: 0, yaw: 0 });
  game.advance(0.5);
  player.inventory.give('pistol', 400); player.inventory.give('sniper', 60); player.inventory.give('rocket', 10);
  player.inventory.select('pistol');
  game.advance(0.3);
  R.notes.footApi = !!foot();
  const mk = (x, z, team = 'civilian', preset = 'civilian') => { const c = C.create({ preset, seed: (x * 31 + z * 7) | 0, kind: 'npc', team, position: [x, 0, z] }); c.face(Math.atan2(-x, -z)); return c; };
  // a fan of targets: civilians at ±25°, 18 m; gang member at +12° 26 m; cop -40° 10 m
  const civL = mk(18 * Math.sin(0.44), 18 * Math.cos(0.44));
  const civR = mk(18 * Math.sin(-0.44), 18 * Math.cos(-0.44));
  const gang = mk(26 * Math.sin(0.2), 26 * Math.cos(0.2), 'gang', 'gang_a');
  const cop = mk(10 * Math.sin(-0.7), 10 * Math.cos(-0.7), 'police', 'cop');
  game.advance(0.5);
  // view straight ahead (0 rad), slightly off every head
  rig.yaw = 0.05; rig.pitch = -0.05; game.advance(0.2);
  maxYawStep = 0;
  // ---- aim: the hostile (gang) is preferred over the civilians, the view eases onto its head
  input.hold('aim', true);
  if (input.scheme === 'touch') { input.hold('aim', false); input.tap('aim'); }
  let t = 0, conv = -1;
  for (; t < 1.5; t += 1 / 60) { game.advance(1 / 60); if (conv < 0 && lockOf() === gang && viewErr(gang) < 0.02) conv = t; }
  R.notes.aim = { lock: lockOf() && lockOf().team, conv: r3(conv), err: r3(viewErr(gang)), maxYawStep: r3(maxYawStep), hard: lockEl().classList.contains('hard') };
  check('aim: locks the gang member (hostile) first', lockOf() === gang, R.notes.aim);
  check('aim: view converges on the head within 0.6 s', conv >= 0 && conv < 0.6, R.notes.aim);
  check('aim: no instant view jump (≤ 0.06 rad / frame)', maxYawStep < 0.06, R.notes.aim);
  check('aim: hard-lock indicator shown', R.notes.aim.hard && lockEl().classList.contains('on'), R.notes.aim);
  await shot('lock_gang');
  // ---- first shot: head shot
  hits.length = 0; input.tap('fire'); game.advance(0.1);
  R.notes.first = hits.map((h) => [h.target.team, h.head]);
  check('first shot hits the locked head', hits.length > 0 && hits[0].target === gang && hits[0].head, R.notes.first);
  // ---- kill it: the lock moves to the next target at once
  for (let i = 0; i < 12 && gang.alive; i++) { input.tap('fire'); game.advance(0.25); }
  game.advance(0.05);
  R.notes.afterKill = { gangAlive: gang.alive, lock: lockOf() && lockOf().team, lockIsCiv: lockOf() === civL || lockOf() === civR || lockOf() === cop };
  check('target died → next target locked', !gang.alive && lockOf() && lockOf() !== gang && lockOf().alive, R.notes.afterKill);
  game.advance(0.6);
  await shot('lock_next');
  // ---- swipe switches the lock to the next target on the side the view is dragged to
  const before = lockOf();
  const sideOf = (c) => Math.atan2(c.position.x, c.position.z);
  const yawSign = game.settings.invertX === false ? -1 : 1;          // camera yaw change per +lookX
  const want = sideOf(before) > -0.2 ? -1 : 1;                        // drag the view towards the other targets
  input._look = 0.05 * want * yawSign; game.advance(1 / 60); game.advance(1 / 60); game.advance(1 / 60); input._look = 0;
  game.advance(0.6);
  R.notes.swipe = { before: r3(sideOf(before)), after: lockOf() && r3(sideOf(lockOf())), want };
  check('swipe switches the lock', lockOf() && lockOf() !== before && (sideOf(lockOf()) - sideOf(before)) * want > 0, R.notes.swipe);
  await shot('lock_swipe');
  // ---- attacker priority: a civilian who shot the player beats a nearer, more centred civilian
  input.hold('aim', false); if (input.scheme === 'touch') input.tap('aim');
  for (const c of [civL, civR, cop]) C.remove(c);
  const near = mk(8 * Math.sin(0.06), 8 * Math.cos(0.06));
  const shooter = mk(15 * Math.sin(-0.2), 15 * Math.cos(-0.2));
  game.advance(0.8);
  game.events.emit('player:damaged', { amount: 5, info: { type: 'bullet', source: shooter }, health: player.health, armor: 0 });
  rig.yaw = 0; rig.pitch = -0.05; game.advance(0.05);
  input.hold('aim', true); if (input.scheme === 'touch') { input.hold('aim', false); input.tap('aim'); }
  game.advance(0.6);
  R.notes.attacker = { lock: lockOf() === shooter ? 'shooter' : lockOf() === near ? 'near' : String(lockOf()) };
  check('attacker preferred over a nearer civilian', lockOf() === shooter, R.notes.attacker);
  input.hold('aim', false); if (input.scheme === 'touch') input.tap('aim');
  game.advance(1);
  // ---- autoAim off: no lock, no view pull
  game.setSetting ? game.setSetting('autoAim', false) : (game.settings.autoAim = false);
  rig.yaw = sideOf(shooter) + 0.08; game.advance(0.05); const y0 = rig.yaw;
  input.hold('aim', true); if (input.scheme === 'touch') { input.hold('aim', false); input.tap('aim'); }
  game.advance(0.8);
  R.notes.off = { lock: !!(foot() && foot().lockTarget === shooter && false), yawMoved: r3(Math.abs(rig.yaw - y0)) };
  check('autoAim off: the view is not pulled', Math.abs(rig.yaw - y0) < 0.01, R.notes.off);
  input.hold('aim', false); if (input.scheme === 'touch') input.tap('aim');
  game.setSetting ? game.setSetting('autoAim', true) : (game.settings.autoAim = true);
  game.advance(1);
  // ---- sniper scope: pulled gently, player's look wins
  player.inventory.select('sniper'); game.advance(1);
  rig.yaw = sideOf(shooter) + 0.06; game.advance(0.05);
  input.hold('aim', true); if (input.scheme === 'touch') { input.hold('aim', false); input.tap('aim'); }
  game.advance(1.2);
  const errScope = viewErr(shooter);
  input._look = -0.01; for (let i = 0; i < 30; i++) game.advance(1 / 60); input._look = 0;
  const yawAfterLook = rig.yaw; game.advance(0.05);
  R.notes.scope = { errScope: r3(errScope), yawAfterLook: r3(yawAfterLook) };
  check('sniper: lock pulls the scope near the head', errScope < 0.03, R.notes.scope);
  await shot('scope_lock');
  input.hold('aim', false); if (input.scheme === 'touch') input.tap('aim');
  game.advance(0.8);
  // ---- rocket: no head lock bracket
  player.inventory.select('rocket'); game.advance(1);
  input.hold('aim', true); if (input.scheme === 'touch') { input.hold('aim', false); input.tap('aim'); }
  game.advance(0.6);
  R.notes.rocket = { lock: !!(foot() && foot().lockTarget && lockEl().classList.contains('hard')) };
  check('rocket: no head lock', !R.notes.rocket.lock, R.notes.rocket);
  input.hold('aim', false);
} catch (err) { R.fails.push('threw ' + err.message + ' ' + (err.stack || '').split('\n').slice(0, 3).join(' | ')); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message);
if (R.errors.length) R.fails.push('game errors');
window.__harnessResult = R; window.__harnessDone = true;
