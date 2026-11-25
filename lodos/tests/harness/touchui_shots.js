// Touch-control art pass: screenshots of the on-screen controls over the full game in every context
// (foot, aiming, foot + prompt + look stick, vehicle, vehicle arrows, aircraft, swimming, shop open, cutscene) plus a
// geometry audit (every visible control inside the safe area, no control overlapping a HUD block).
//   node tools/harness.mjs tests/harness/touchui_shots.js --mobile [--portrait] [--width 667 --height 375] --seconds 400 --name <out>
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, run, check, closeMenus } = Q;
const { player, world, input } = game;
const T = () => input.touch;
const pressed = [];
const tapTouch = async (id, x, y, holdIt) => {
  await window.__touch([{ id, x, y }], 'start'); await new Promise((r) => setTimeout(r, 10));
  if (holdIt) { pressed.push(id); return; }
  await window.__touch([{ id, x, y }], 'end'); await new Promise((r) => setTimeout(r, 10));
};
const shot = async (label) => { for (let i = 0; i < 3; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 40)); } await window.__shot(label); };
const rectOf = (el) => { const r = el && el.getBoundingClientRect(); return r && r.width > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0' ? r : null; };
/** Touch controls vs. HUD blocks (top-left map, top-right status, DEV button). */
function audit(label) {
  const t = T(); if (!t || !t.visible) return;
  const ids = ['fire', 'jump', 'sprint', 'aim', 'weapon', 'reload', 'interact', 'gas', 'brake', 'handbrake', 'vfire', 'exit', 'horn', 'camera', 'radio', 'lights', 'pause', 'skip', 'steerL', 'steerR', 'thrUp', 'thrDown', 'abrake', 'rudL', 'rudR', 'look'];
  const huds = [['map', document.querySelector('.lh-tl .lh-map')], ['tr', document.querySelector('.lh-tr')], ['dev', document.getElementById('dev-btn')], ['flight', document.getElementById('flight-hud')]]
    .map(([n, e]) => [n, rectOf(e)]).filter((x) => x[1]);
  const bad = [];
  const L = t.layout;
  for (const id of ids) {
    const r = t.rect(id); if (!r || !r.visible) continue;
    if (r.x < L.safe.l - 0.5 || r.y < L.safe.t - 0.5 || r.x + r.w > L.width - L.safe.r + 0.5 || r.y + r.h > L.height - L.safe.b + 0.5) bad.push(id + ' off-screen');
    for (const [n, h] of huds) {
      if (n === 'dev' && id === 'pause') continue;
      const ox = Math.min(r.x + r.w, h.right) - Math.max(r.x, h.left), oy = Math.min(r.y + r.h, h.bottom) - Math.max(r.y, h.top);
      if (ox > 2 && oy > 2) bad.push(`${id} overlaps ${n}`);
    }
  }
  check('hud audit ' + label, bad.length === 0, bad);
  (R.notes.audit = R.notes.audit || {})[label] = bad.length;
}

try {
  game.flow.startup({}); await run(0.5); game.flow.newGame(); await run(2.5); if (game.flow.finish) game.flow.finish();
  for (let i = 0; i < 20 && (game.missions.active || game.mode !== 'play'); i++) { if (game.missions.active) game.missions.abort(); closeMenus(); if (game.mode === 'cutscene') game.setMode('play'); await run(0.5); }
  closeMenus();
  game.sky.setTime && game.sky.setTime(17.5);
  R.notes.scheme = input.scheme;
  check('touch scheme', input.scheme === 'touch', input.scheme);
  // 1. foot, unarmed, idle
  await run(0.5);
  audit('foot'); await shot('1_foot');
  // 2. armed + aiming + interact prompt
  try { player.inventory.give('pistol', 60); player.inventory.select('pistol'); } catch (e) { /* optional */ }
  await run(0.4);
  input.setPrompt('interact', 'Konuş');
  { const a = T().rect('aim'); await tapTouch(7, a.cx, a.cy); }
  { const f = T().rect('fire'); await tapTouch(8, f.cx, f.cy, true); }
  { const L = T().layout; await window.__touch([{ id: 8, x: T().rect('fire').cx, y: T().rect('fire').cy }, { id: 9, x: L.stick.x + 20, y: L.stick.y - 10 }], 'start'); await new Promise((r) => setTimeout(r, 10)); await window.__touch([{ id: 8, x: T().rect('fire').cx, y: T().rect('fire').cy }, { id: 9, x: L.stick.x + 20 + L.stick.r * 0.95, y: L.stick.y - 30 }], 'move'); }
  await run(0.1);
  audit('aim'); await shot('2_aim_fire_prompt');
  await window.__touch([{ id: 8, x: 0, y: 0 }, { id: 9, x: 0, y: 0 }], 'end'); await new Promise((r) => setTimeout(r, 10));
  { const a = T().rect('aim'); await tapTouch(7, a.cx, a.cy); }
  input.setPrompt('interact', null);
  // 3. look stick setting
  game.setSetting('touchLook', 'joystick'); input.setPrompt('interact', 'Araca bin'); await run(0.3);
  audit('lookstick'); await shot('3_foot_lookstick_prompt');
  game.setSetting('touchLook', 'drag'); input.setPrompt('interact', null);
  // 4. vehicle
  const p = player.position;
  const car = game.vehicles.spawn('sedan', { position: [p.x + 3, p.y + 0.5, p.z + 3] });
  player.enterVehicle(car, { instant: true }); await run(1);
  { const g = T().rect('gas'); await tapTouch(11, g.cx, g.cy, true); }
  await run(0.1);
  audit('vehicle'); await shot('4_vehicle');
  await window.__touch([{ id: 11, x: 0, y: 0 }], 'end');
  game.setSetting('steerMode', 'buttons'); input.setPrompt('interact', 'İn'); await run(0.3);
  audit('vehicle_buttons'); await shot('5_vehicle_buttons');
  game.setSetting('steerMode', 'joystick'); input.setPrompt('interact', null);
  player.exitVehicle && player.exitVehicle({ instant: true }); await run(0.5);
  // 6. aircraft
  const air = game.aircraft;
  if (air && !air.isStub) {
    const fp = world.poi('ferry_pier');
    const pl = air.spawn('marti', { position: [fp.x, 160, fp.z], yaw: 0, airborne: true, speed: 45, throttle: 0.6 });
    player.enterVehicle(pl, { instant: true }); await run(0.6);
    R.notes.airCtx = input.context;
    audit('air'); await shot('6_aircraft');
    player.exitVehicle && player.exitVehicle({ instant: true }); await run(0.3);
    air.despawn && air.despawn(pl);
  }
  // 7. swimming
  { let wx = -40, wz = -150;
    for (let i = 0; i < 30 && !world.isWater(wx, wz); i++) wz -= 20;
    player.teleport(wx, 0, wz, Math.PI); await run(2.5);
    R.notes.swimming = player.swimming; R.notes.swimCtx = input.context;
    audit('swim'); await shot('7_swimming'); }
  // 8. shop open
  { const act = game.activities;     const z = act && act.zones && act.zones.find((q) => q.id === 'gun_shop'); try { game.devmenu.cheats.clearWanted(); game.devmenu.cheats.setPoliceOff(true); } catch (e) { /* optional */ }
    if (z) { player.teleport(z.x, 0, z.z, z.yaw); await run(1); }
    if (act && act.shop && act.shop.openAt) { if (!act.shop.open) act.shop.openAt('gun_shop'); await run(0.8); R.notes.shop = act.shop && act.shop.open; await shot('8_shop'); if (act.shop && act.shop.close) act.shop.close(); await run(0.3); } }
  // 9. cutscene
  game.setMode('cutscene'); input.setPrompt('skip', 'Geç'); await run(0.3);
  audit('cutscene'); await shot('9_cutscene');
  input.setPrompt('skip', null); game.setMode('play'); await run(0.3);
  // 10. cheats on: DEV + HİLE AÇIK tag, disabled (locked) layout
  try { const dev = game.devmenu; if (dev && dev.cheats) dev.cheats.setGod(true); } catch (e) { /* optional */ }
  await run(0.3); await shot('10_cheat_tag');
  input.setEnabled(false); await run(0.2); await shot('11_locked'); input.setEnabled(true);
  R.notes.layout = JSON.parse(JSON.stringify(T().layout));
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
