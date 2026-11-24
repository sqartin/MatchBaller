// Full-game police screenshots (bootAll): ambient patrol, swat squad, roadblock, helicopter (day + night searchlight), tank.
//   node tools/harness.mjs tests/harness/police_shots.js --seconds 900 --quality medium
import * as THREE from 'three';
import { boot } from '../../src/debug/bootAll.js';

const game = await boot({ start: false });
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } return ok; };
const r2 = (v) => Math.round(v * 100) / 100;
const { player, wanted, police, flow, missions, sky, cameraRig, events } = game;
const adv = (s) => game.advance(s);
const shot = async (name) => { for (let i = 0; i < 3; i++) game.tick(1 / 60, true); await window.__shot(name); };
const tmp = new THREE.Vector3();
const frame = (pos, look) => { cameraRig.cinematic({ position: pos, lookAt: look, blend: 0 }); adv(0.05); };
const boot0 = document.getElementById('boot-screen'); if (boot0) boot0.style.display = 'none';
try {
  flow.startup({}); adv(1);
  flow.newGame(); adv(5);
  if (missions && !missions.isStub && missions.abort) missions.abort();
  adv(1);
  if (game.ui && game.ui.menus && game.ui.menus.hide) game.ui.menus.hide();
  game.setMode('play');
  sky.setTime(10.5); if (sky.setTimePaused) sky.setTimePaused(true);
  player.character.invulnerable = true;
  const realArrest = player.arrest; player.arrest = () => {};
  R.n.boot = { errors: game.errors.length, mode: game.mode, swat: police.swatPreset };
  const P = player.position;
  { const r = game.world.nav.nearestRoad(0, 0); player.teleport(r.x, undefined, r.z, r.yaw); adv(1.5); }

  // 1. ambient foot patrol (forced, then walked up to)
  police.force('patrol'); adv(3);
  let pat = police.units.find((u) => u.mode === 'ambient' && !u.vehicle && u.officers.length);
  if (pat) {
    adv(4);
    const c = pat.officers[0].character.position;
    frame(tmp.set(c.x + 6, c.y + 2.2, c.z + 7), c.clone().setY(c.y + 1));
    await shot('1_patrol');
  } else check('patrol spawned', false, police.units.length);
  // ambient car
  police.force('car');
  police.clear(); adv(0.5);

  // 2. special-forces squad on foot (forced swat patrol at level 0 + a swat van at level 3)
  police.force('patrolSwat'); adv(4);
  pat = police.units.find((u) => u.mode === 'ambient' && !u.vehicle && u.swat);
  if (pat) {
    const c = pat.officers[0].character.position;
    frame(tmp.set(c.x - 5, c.y + 1.8, c.z + 6), c.clone().setY(c.y + 1));
    await shot('2_swat_squad');
  } else check('swat patrol spawned', false, police.units.length);
  police.clear(); adv(0.3);
  wanted.setLevel(3); wanted.lock(true);
  for (let k = 0; k < 5 && !police.force('swat'); k++) adv(0.5);
  let van = null;
  for (let i = 0; i < 80; i++) {
    adv(0.5); wanted.reportSighting();
    van = police.units.find((u) => u.vehicle && u.vehicle.type === 'swat');
    if (van && (van.mode === 'onfoot' || Math.hypot(van.position.x - P.x, van.position.z - P.z) < 25)) break;
  }
  if (van && van.vehicle) {
    adv(1.5);
    const v = van.vehicle.position;
    frame(tmp.set(v.x + 7, v.y + 3, v.z + 7), v.clone().setY(v.y + 1));
    await shot('2b_swat_van');
    R.n.swatVan = { mode: van.mode, officers: van.officers.length, dist: r2(Math.hypot(v.x - P.x, v.z - P.z)) };
  } else check('swat van arrived', false, police.units.map((u) => u.kind + ':' + (u.vehicle && u.vehicle.type)));

  // 3. roadblock
  police.clear(); adv(0.3);
  let blockAt = null; const offB = events.on('police:roadblock', (e) => { blockAt = { x: e.x, z: e.z }; });
  for (let k = 0; k < 6 && !blockAt; k++) { police.force('roadblock'); adv(0.5); }
  offB();
  if (blockAt) {
    adv(1.5);
    const b = police.units.find((u) => u.mode === 'block');
    const y = (game.world.heightAt && game.world.heightAt(blockAt.x, blockAt.z)) || 0;
    const fwd = b && b.vehicle ? b.vehicle.position : new THREE.Vector3(blockAt.x, y, blockAt.z);
    const dx = P.x - blockAt.x, dz = P.z - blockAt.z, l = Math.hypot(dx, dz) || 1;
    frame(tmp.set(blockAt.x + dx / l * 16, y + 4, blockAt.z + dz / l * 16), new THREE.Vector3(fwd.x, y + 1, fwd.z));
    await shot('3_roadblock');
  } else check('roadblock spawned', false, null);

  // 4. helicopter (day)
  police.clear(); wanted.setLevel(5); adv(0.3);
  police.force('heli');
  for (let i = 0; i < 50; i++) { adv(0.5); wanted.reportSighting(); }
  let hu = police.heli;
  if (hu) {
    const h = hu.heli.position;
    const hx = h.x - P.x, hz = h.z - P.z, hl = Math.hypot(hx, hz) || 1;
    frame(tmp.set(h.x + hx / hl * 16 - hz / hl * 10, h.y + 5, h.z + hz / hl * 16 + hx / hl * 10), new THREE.Vector3((h.x + P.x) / 2, (h.y + P.y) / 2, (h.z + P.z) / 2));
    await shot('4_heli_day');
    R.n.heliDay = { alt: r2(h.y - P.y), dist: r2(Math.hypot(h.x - P.x, h.z - P.z)), shots: hu.heli.stats.shots };
    // night
    sky.setTime(23.3); adv(2);
    const h2 = hu.heli.position;
    frame(tmp.set(P.x + (P.x - h2.x) * 0.6, P.y + 14, P.z + (P.z - h2.z) * 0.6), new THREE.Vector3((h2.x + P.x) / 2, (h2.y + P.y) / 2 - 4, (h2.z + P.z) / 2));
    await shot('5_heli_night');
    R.n.heliNight = { night: r2(sky.nightFactor) };
    sky.setTime(10.5); adv(1);
  } else check('heli spawned', false, null);

  // 6. tank
  police.force('tank');
  let tk = null;
  for (let i = 0; i < 160; i++) {
    adv(0.25); wanted.reportSighting();
    tk = police.tank;
    if (tk && tk.vehicle && tk.rig && tk.rig.stats.shots > 0 && Math.hypot(tk.vehicle.position.x - P.x, tk.vehicle.position.z - P.z) < 90) break;
  }
  if (tk && tk.vehicle) {
    const v = tk.vehicle.position;
    const dx = P.x - v.x, dz = P.z - v.z, l = Math.hypot(dx, dz) || 1;
    frame(tmp.set(v.x - dz / l * 10 + dx / l * 4, v.y + 3.5, v.z + dx / l * 10 + dz / l * 4), v.clone().setY(v.y + 1.2));
    await shot('6_tank');
    R.n.tank = { shots: tk.rig.stats.shots, dist: r2(l), health: r2(tk.vehicle.health) };
  } else check('tank spawned', false, null);
  cameraRig.endCinematic(0);
  wanted.lock(false); wanted.clear(); player.arrest = realArrest;
  adv(2);
  R.n.end = { errors: game.errors.length, units: police.units.length };
} catch (e) { R.fails.push(String(e && e.stack || e)); }
R.errors = game.errors.slice(0, 6).map((e) => (e.system + '.' + e.hook + ': ' + e.message).slice(0, 300));
window.__harnessResult = R; window.__harnessDone = true;
