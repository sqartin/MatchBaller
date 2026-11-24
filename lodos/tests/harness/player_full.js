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
  // an open sidewalk spot: nothing overhead, 14 m of clear line in the spawn direction (the city is still in flux)
  let sp = null;
  {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), all = { mask: game.physics.groups.STATIC | game.physics.groups.PROP };
    const gy = (x, z) => { a.set(x, 40, z); b.set(x, -10, z); const h = game.physics.raycast(a, b, all); return h ? h.point.y : 0; };
    for (let i = 0; i < 80 && !sp; i++) {
      const c = game.world.findSpawn({ x: Math.cos(i * 2.4) * (30 + i * 9), z: Math.sin(i * 2.4) * (30 + i * 9) }, { kind: 'foot', max: 60 });
      if (!c) continue;
      const y = gy(c.x, c.z);
      if (Math.abs(y - game.characters.groundAt(c.x, c.z)) > 0.25) continue;
      for (let k = 0; k < 8 && !sp; k++) {
        const yaw = (k / 8) * Math.PI * 2, fx = Math.sin(yaw), fz = Math.cos(yaw);
        a.set(c.x, y + 1.3, c.z); b.set(c.x + fx * 15, y + 1.3, c.z + fz * 15);
        if (game.physics.raycast(a, b, all)) continue;
        a.set(c.x - fx * 5, y + 2.2, c.z - fz * 5); b.set(c.x, y + 1.6, c.z);
        if (game.physics.raycast(a, b, all)) continue;
        if (Math.abs(gy(c.x + fx * 11, c.z + fz * 11) - y) > 0.3) continue;
        sp = { x: c.x, z: c.z, yaw };
      }
    }
  }
  sp = sp || { x: 0, z: 0, yaw: 0 };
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
  let v = game.vehicles.list && game.vehicles.list.find((x) => x && x.alive !== false && x.position.distanceTo(p) < 60);
  if (!v && typeof game.vehicles.spawn === 'function') {
    const id = 'muscle';
    v = game.vehicles.spawn(id, { position: [p.x - f.z * 4, p.y + 0.3, p.z + f.x * 4], yaw: Math.atan2(f.x, f.z) });
    adv(0.6);
  }
  if (v) {
    player.enterVehicle(v, { instant: true }); adv(0.6);
    check('crosshair hidden in vehicle', !crossOn() && !player.weaponDrawn);
    player.exitVehicle({ instant: true }); adv(0.6);
    check('still holstered after exit', !player.weaponDrawn && !(player.inventory.model && player.inventory.model.parent), [player.weaponDrawn]);
  } else R.noVehicle = true;
  if (prevMY) Object.defineProperty(mv, 'moveY', prevMY); else delete mv.moveY;
  // ---- camera against a wall: back the player up to the nearest building face, camera looking at the wall side
  {
    const a = new THREE.Vector3(), bb = new THREE.Vector3(), opts = { mask: game.physics.groups.STATIC };
    let best = null;
    for (let r = 0; r < 120 && !best; r += 15) for (let k = 0; k < 16 && !best; k++) {
      const ang = (k / 16) * Math.PI * 2, cx = p.x + Math.cos(ang) * r, cz = p.z + Math.sin(ang) * r;
      for (let j = 0; j < 8; j++) {
        const da = (j / 8) * Math.PI * 2;
        a.set(cx, p.y + 1.2, cz); bb.set(cx + Math.sin(da) * 12, p.y + 1.2, cz + Math.cos(da) * 12);
        const h = game.physics.raycast(a, bb, opts);
        if (!h || h.distance <= 3 || Math.abs(h.normal.y) > 0.2) continue;
        const sh = h.body && h.body.shapes && h.body.shapes.length === 1 ? h.body.shapes[0] : null;   // poles do not count
        if (sh && ((sh.halfExtents && Math.min(sh.halfExtents.x, sh.halfExtents.z) < 0.6) || typeof sh.radiusTop === 'number')) continue;
        const hd = h.distance, hx = h.point.x, hz = h.point.z, nx = h.normal.x, nz = h.normal.z;
        a.y = bb.y = p.y + 3.2;                                  // a real wall (not a railing): still there at 3.2 m
        const h2 = game.physics.raycast(a, bb, opts);
        if (!h2 || Math.abs(h2.distance - hd) > 0.4) continue;
        h.point.set(hx, 0, hz); h.normal.set(nx, 0, nz);
        { best = { x: h.point.x + h.normal.x * 0.9, z: h.point.z + h.normal.z * 0.9, yaw: Math.atan2(h.normal.x, h.normal.z), nx: h.normal.x, nz: h.normal.z }; break; }
      }
    }
    if (best) {
      player.teleport(best.x, undefined, best.z, best.yaw); rig.snap(true); adv(0.3);
      rig.yaw = best.yaw; rig.pitch = -0.2; adv(0.8);                         // camera behind = towards the wall
      const pivot = player.position.clone(); pivot.y += 1.5;
      const camPos = game.camera.position.clone();
      const through = game.physics.raycast(pivot, camPos, opts);
      R.wall = { boom: +rig.distance.toFixed(2), blocked: !!through };
      check('camera stays in front of the wall', rig.distance < 1.2 && !through, R.wall);
      await shot('camera_wall');
    } else R.wall = 'no wall found';
  }
  R.errors = game.errors.length;
  R.firstError = game.errors[0] ? String(game.errors[0].error && game.errors[0].error.stack || game.errors[0].error || JSON.stringify(game.errors[0])).slice(0, 400) : null;
  check('no game errors', game.errors.length === 0, R.firstError);
} catch (err) { R.fails.push('threw: ' + (err && err.stack || err)); }
window.__harnessResult = R;
window.__harnessDone = true;
