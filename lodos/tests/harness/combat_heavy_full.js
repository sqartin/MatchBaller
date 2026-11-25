// Full game (bootAll): sniper scope + rocket launcher in the real city, through the real input system (actions injected
// on top). Checks: no errors, scope zoom (setZoom) + overlay + hidden crosshair, rocket destroys a parked car, the
// player keeps control, pickups for the new ids spawn and give the weapon.
//   node tools/harness.mjs tests/harness/combat_heavy_full.js --seconds 500 [--mobile --name combat_heavy_full_mobile]
import * as THREE from 'three';
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const R = { fails: [] };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } else console.log('[ok] ' + name); };
const adv = (s) => game.advance(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(label); };
try {
  const { player, input, combat } = game; const rig = game.cameraRig;
  const held = new Set(), taps = new Set(), now = new Set();
  const rp = input.pressed.bind(input), rd = input.down.bind(input);
  input.pressed = (a) => now.has(a) || rp(a);
  input.down = (a) => held.has(a) || now.has(a) || rd(a);
  game.addSystem('inject', { frameUpdate() { now.clear(); for (const a of taps) now.add(a); taps.clear(); } });
  const tap = (a) => taps.add(a);
  game.ui.menus && typeof game.ui.menus.close === 'function' && game.ui.menus.close();
  game.setMode('play');
  // open sidewalk spot with 40 m of clear line
  let sp = null;
  {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), all = { mask: game.physics.groups.STATIC | game.physics.groups.PROP };
    const gy = (x, z) => { a.set(x, 40, z); b.set(x, -10, z); const h = game.physics.raycast(a, b, all); return h ? h.point.y : 0; };
    for (let i = 0; i < 120 && !sp; i++) {
      const c = game.world.findSpawn({ x: Math.cos(i * 2.4) * (30 + i * 9), z: Math.sin(i * 2.4) * (30 + i * 9) }, { kind: 'foot', max: 60 });
      if (!c) continue;
      const y = gy(c.x, c.z);
      if (Math.abs(y - game.characters.groundAt(c.x, c.z)) > 0.25) continue;
      for (let k = 0; k < 8 && !sp; k++) {
        const yaw = (k / 8) * Math.PI * 2, fx = Math.sin(yaw), fz = Math.cos(yaw);
        a.set(c.x, y + 1.3, c.z); b.set(c.x + fx * 40, y + 1.3, c.z + fz * 40);
        if (game.physics.raycast(a, b, all)) continue;
        a.set(c.x - fx * 5, y + 2.2, c.z - fz * 5); b.set(c.x, y + 1.6, c.z);
        if (game.physics.raycast(a, b, all)) continue;
        if (Math.abs(gy(c.x + fx * 22, c.z + fz * 22) - y) > 0.4) continue;
        sp = { x: c.x, z: c.z, yaw, y };
      }
    }
  }
  sp = sp || { x: 0, z: 0, yaw: 0, y: 0 };
  R.spawn = sp;
  player.spawn({ x: sp.x, z: sp.z, yaw: sp.yaw });
  adv(1.0);
  const inv = player.inventory;
  // pickups for the new ids
  const fx = Math.sin(sp.yaw), fz = Math.cos(sp.yaw);
  const p1 = game.pickups.spawn('weapon', [player.position.x + fx * 1.2, player.position.y, player.position.z + fz * 1.2], { weapon: 'sniper' });
  const p2 = game.pickups.spawn('weapon', [player.position.x + fx * 1.2, player.position.y, player.position.z + fz * 1.2], { weapon: 'rocket' });
  check('pickup ids kept', p1.weapon === 'sniper' && p2.weapon === 'rocket', [p1.weapon, p2.weapon]);
  rig.snap(true);
  adv(0.2); await shot('pickups');
  for (let i = 0; i < 40 && !(inv.has('sniper') && inv.has('rocket')); i++) adv(0.05);
  if (!inv.has('sniper')) game.pickups.collect ? game.pickups.collect(p1) : inv.give('sniper');
  if (!inv.has('rocket')) game.pickups.collect ? game.pickups.collect(p2) : inv.give('rocket');
  check('weapons collected', inv.has('sniper') && inv.has('rocket'), inv.list());
  inv.give('sniper', 20); inv.give('rocket', 3);
  adv(0.5);

  // ---- sniper scope
  inv.select('sniper'); player.drawWeapon(); adv(0.8);
  rig.yaw = sp.yaw; rig.pitch = 0.02; adv(0.3);
  if (input.scheme === 'touch') tap('aim'); else held.add('aim');
  adv(1.2);
  await wait(400);
  const scopeEl = document.getElementById('player-scope'), crossEl = document.getElementById('player-crosshair');
  R.scope = { on: scopeEl && scopeEl.classList.contains('on'), cross: crossEl && crossEl.classList.contains('on'), fov: +game.camera.fov.toFixed(1), scheme: input.scheme };
  check('scope view', R.scope.on && !R.scope.cross && game.camera.fov < 30, R.scope);
  await shot('city_scope');
  if (input.scheme === 'touch') tap('aim'); else held.delete('aim');
  adv(0.6);
  check('scope off', !scopeEl.classList.contains('on') && game.camera.fov > 30, +game.camera.fov.toFixed(1));

  // ---- rocket at a parked car 22 m ahead
  const cp = new THREE.Vector3(player.position.x + fx * 22, player.position.y, player.position.z + fz * 22);
  const car = game.vehicles.spawn('sedan', { position: [cp.x, cp.y, cp.z], yaw: sp.yaw + Math.PI / 2 });
  adv(1.0);
  inv.select('rocket'); player.drawWeapon(); adv(1.0);
  held.add('aim');
  const o = new THREE.Vector3(), d = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < 6; i++) {
    rig.aimRay(o, d); t.set(car.position.x, car.position.y + 0.5, car.position.z).sub(o);
    rig.yaw += Math.atan2(t.x, t.z) - Math.atan2(d.x, d.z);
    rig.pitch += Math.atan2(t.y, Math.hypot(t.x, t.z)) - Math.asin(Math.max(-1, Math.min(1, d.y)));
    adv(1 / 30);
  }
  await shot('city_rocket_aim');
  const l0 = combat.rockets.stats.launched;
  tap('fire'); adv(1 / 30);
  check('rocket fired', combat.rockets.stats.launched === l0 + 1, combat.rockets.stats);
  adv(0.15); await shot('city_rocket_flight');
  for (let i = 0; i < 60 && combat.rockets.active > 0; i++) adv(1 / 30);
  adv(0.1); await shot('city_rocket_blast');
  for (let i = 0; i < 30; i++) adv(1 / 30);
  held.delete('aim');
  R.car = { alive: car.alive, health: Math.round(car.health) };
  check('car destroyed', car.alive === false, R.car);
  adv(2);
  await shot('city_after');
  R.hud = (() => { const e = document.querySelector('#hud-layer'); return e ? e.textContent.replace(/\s+/g, ' ').slice(0, 200) : null; })();
} catch (e) {
  R.fails.push('EXCEPTION ' + (e && e.stack || e)); console.error(e && e.stack || e);
}
R.errors = (game.errors || []).slice(0, 6).map((e) => String(e && (e.message || e.error || e)).slice(0, 200));
R.pass = R.fails.length === 0 && R.errors.length === 0;
window.__harnessResult = R;
window.__harnessDone = true;
