// Full game (bootAll) smoke for the player's weapons: spawn on a sidewalk, holstered → draw (nextWeapon), crosshair,
// head shot on a real gang NPC, enter / exit a vehicle (weapon stays holstered, crosshair hidden), walking from the
// chase camera. Actions are injected on top of the real input system.
//   node tools/harness.mjs tests/harness/player_full.js --seconds 400 [--mobile --name player_full_mobile]
import * as THREE from 'three';
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const R = { fails: [] };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const adv = (s) => game.advance(s);
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(label); };
const crossOn = () => { const e = document.getElementById('player-crosshair'); return !!e && e.classList.contains('on'); };
try {
  const { player, input } = game; const rig = game.cameraRig;
  // inject actions: tap = pressed for one frame, hold = down until released
  const held = new Set(), taps = new Set(), now = new Set();
  const rp = input.pressed.bind(input), rd = input.down.bind(input);
  input.pressed = (a) => now.has(a) || rp(a);
  input.down = (a) => held.has(a) || now.has(a) || rd(a);
  game.addSystem('inject', { frameUpdate() { now.clear(); for (const a of taps) now.add(a); taps.clear(); } });
  const tap = (a) => taps.add(a);
  game.ui.menus && typeof game.ui.menus.close === 'function' && game.ui.menus.close();
  game.setMode('play');
  const sp = game.world.findSpawn({ x: 0, z: 0 }, { kind: 'foot', max: 120 }) || { x: 0, z: 0, yaw: 0 };
  player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw });
  adv(1.0);
  R.spawn = [+player.position.x.toFixed(1), +player.position.y.toFixed(2), +player.position.z.toFixed(1)];
  player.inventory.give('pistol', 120); player.inventory.give('smg', 200);
  player.inventory.select('pistol');
  adv(0.3);
  check('holstered after pickup', !player.weaponDrawn && !crossOn(), [player.weaponDrawn]);
  rig.snap(true); adv(0.4);
  await shot('spawn_holstered');
  tap('nextWeapon'); adv(0.8);
  check('nextWeapon draws smg', player.inventory.current === 'smg' && player.weaponDrawn && crossOn(), [player.inventory.current, player.weaponDrawn, crossOn()]);
  await shot('drawn_smg');
  // walk + run with the weapon out (chase camera)
  const mv = game.input; const prevMY = Object.getOwnPropertyDescriptor(mv, 'moveY');
  let fakeY = 1;
  try { Object.defineProperty(mv, 'moveY', { configurable: true, get: () => fakeY }); } catch (e) { /* read-only */ }
  adv(1.2); await shot('walk_smg');
  fakeY = 0; adv(0.4);
  // a gang member 11 m ahead, crosshair on his chest, autoAim on
  const f = rig.forwardXZ, p = player.position;
  const npc = game.npcs.spawn({ preset: 'gang_a', team: 'gang', position: [p.x + f.x * 11, p.y, p.z + f.z * 11], yaw: Math.atan2(-f.x, -f.z), behavior: 'idle', hold: true, health: 100 });
  const ch = npc && (npc.character || npc);
  adv(0.4);
  const tgt = new THREE.Vector3(), cp = new THREE.Vector3();
  for (let i = 0; i < 6 && ch && ch.chest; i++) { ch.chest(tgt); rig.aimRay(cp, null); rig.yaw = Math.atan2(tgt.x - cp.x, tgt.z - cp.z); rig.pitch = Math.atan2(tgt.y - cp.y, Math.hypot(tgt.x - cp.x, tgt.z - cp.z)); adv(0.1); }
  await shot('target');
  let head = null;
  const off = game.events.on('combat:hit', (e) => { if (e.owner === player.character && head === null) head = !!e.headshot; });
  player.inventory.select('pistol'); adv(0.6);
  tap('fire'); adv(0.3);
  off();
  R.firstShotHead = head;
  check('first shot head (full game)', head === true, head);
  await shot('after_shot');
  // into a vehicle and out again
  const v = game.vehicles.list && game.vehicles.list.find((x) => x && x.alive !== false && x.position.distanceTo(p) < 60);
  if (v) {
    player.enterVehicle(v, { instant: true }); adv(0.6);
    check('crosshair hidden in vehicle', !crossOn() && !player.weaponDrawn);
    player.exitVehicle({ instant: true }); adv(0.6);
    check('still holstered after exit', !player.weaponDrawn && !(player.inventory.model && player.inventory.model.parent), [player.weaponDrawn]);
  } else R.noVehicle = true;
  if (prevMY) Object.defineProperty(mv, 'moveY', prevMY); else delete mv.moveY;
  R.errors = game.errors.length;
  R.firstError = game.errors[0] ? String(game.errors[0].error && game.errors[0].error.stack || game.errors[0].error || JSON.stringify(game.errors[0])).slice(0, 400) : null;
  check('no game errors', game.errors.length === 0, R.firstError);
} catch (err) { R.fails.push('threw: ' + (err && err.stack || err)); }
window.__harnessResult = R;
window.__harnessDone = true;
