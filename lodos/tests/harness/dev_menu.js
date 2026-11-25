// Developer menu (ui/devmenu.js) in the full game (bootAll): opens from the DEV button (touch / mouse), F1 and backquote,
// sets the 'menu' input context and restores it, and every cheat changes the game state it promises.
//   node tools/harness.mjs tests/harness/dev_menu.js --mobile --seconds 900      (touch)
//   node tools/harness.mjs tests/harness/dev_menu.js --seconds 900 --name dev_menu_desktop
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, drive, release, hold, tap } = Q;
const { player, input, world } = game;
const dev = game.devmenu;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frames = (n) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };
const mobile = input.scheme === 'touch';
const near = (a, b, e) => Math.abs(a - b) <= e;
const r2 = (v) => Math.round(v * 100) / 100;

check('devmenu is real', dev && !dev.isStub && typeof dev.open === 'function');
game.flow.newGame(); await run(3);
for (let i = 0; i < 20 && (game.missions.active || game.mode !== 'play'); i++) { if (game.missions.active) game.missions.abort(); Q.closeMenus(); if (game.mode === 'cutscene') game.setMode('play'); await run(0.5); }
check('in play', game.mode === 'play', game.mode);
frames(2);

const btn = dev.button;
const vis = (el) => !!el && getComputedStyle(el).display !== 'none';
check('DEV button visible in play', vis(btn), btn && btn.className);
const panel = () => document.getElementById('dev-menu');
const $ = (sel) => panel().querySelector(sel);
const click = (sel) => { const el = $(sel); if (!el) { check('element ' + sel, false); return false; } el.click(); frames(1); return true; };

// ---- open from the DEV button (real touch / mouse)
const b = btn.getBoundingClientRect();
if (mobile) {
  await window.__touch([{ id: 1, x: b.left + b.width / 2, y: b.top + b.height / 2 }], 'start'); await sleep(20);
  await window.__touch([{ id: 1, x: b.left + b.width / 2, y: b.top + b.height / 2 }], 'end'); await sleep(20);
} else {
  await window.__mouse('move', b.left + b.width / 2, b.top + b.height / 2); await window.__mouse('down'); await sleep(20); await window.__mouse('up'); await sleep(20);
}
frames(2);
check('DEV button opens the panel', dev.isOpen && vis(panel()), dev.isOpen);
check('menu context while open, touch layer hidden', input.context === 'menu' && !input.touch.visible, input.context);
check('DEV button hidden while open', !vis(btn));
await shot('open');
click('.dv-x');
check('✕ closes, foot context restored', !dev.isOpen && input.context === 'foot' && vis(btn), input.context);

// ---- keys
await window.__key('F1', 'down'); await window.__key('F1', 'up'); frames(2);
check('F1 opens', dev.isOpen && input.context === 'menu');
await window.__key('Escape', 'down'); await window.__key('Escape', 'up'); frames(3);
check('Esc closes without pausing', !dev.isOpen && !game.paused && !(game.ui.menus && game.ui.menus.isOpen) && input.context === 'foot', { paused: game.paused, ctx: input.context });
await window.__key('Backquote', 'down'); await window.__key('Backquote', 'up'); frames(2);
const bq = dev.isOpen;
await window.__key('Backquote', 'down'); await window.__key('Backquote', 'up'); frames(2);
check('backquote toggles', bq && !dev.isOpen);
if (input.pointerLocked) input.exitPointerLock();

dev.open(); frames(1);
const C = {};
// ---- Silahlar
const inv = player.inventory, W = game.combat.WEAPONS;
const firearms = Object.keys(W).filter((id) => !W[id].melee);
click('[data-a="weapons"]');
C.weapons = firearms.every((id) => inv.has(id));
check('Tüm silahlar', C.weapons, inv.list());
for (const id of firearms) { const s = inv.ammo(id); s.mag = 0; s.reserve = 0; }
click('[data-a="ammo"]');
C.ammo = firearms.every((id) => inv.ammo(id).mag === W[id].mag && inv.ammo(id).reserve > 0);
check('Tam mermi', C.ammo, firearms.map((id) => [id, inv.ammo(id).mag, inv.ammo(id).reserve]));
click('[data-t="infiniteAmmo"]');
inv.select('rifle'); inv.ammo('rifle').mag = 1; await run(0.2);
C.infAmmo = inv.infiniteReserve === true && inv.ammo('rifle').mag === W.rifle.mag;
check('Sınırsız mermi', C.infAmmo, [inv.infiniteReserve, inv.ammo('rifle').mag]);

// ---- Oyuncu
click('[data-t="god"]'); await run(0.1);
player.takeDamage(5000, { type: 'bullet' }); await run(0.2);
C.god = player.alive && player.health === player.maxHealth;
check('Ölümsüzlük', C.god, [player.alive, player.health]);
click('[data-t="god"]'); await run(0.1);
check('god off again', player.character.invulnerable === false);
player.character.health = 20; player.character.armor = 0;
click('[data-a="heal"]');
C.heal = player.health === player.maxHealth && player.armor === 100;
check('Can / zırh doldur', C.heal, [player.health, player.armor]);
const m0 = player.money;
click('[data-a="money"][data-v="10000"]'); click('[data-a="money"][data-v="1000000"]');
C.money = player.money - m0 === 1010000;
check('Para +10.000 / +1.000.000', C.money, player.money - m0);

// movement tests need the menu closed (menu context = no gameplay input)
dev.close(); frames(1);
async function sprintSpeed() {
  const p0 = player.position.clone(); drive({ moveY: 1 }); hold('sprint', true);
  await run(1.0); const a = player.position.clone(); await run(1.0);
  const v = Math.hypot(player.position.x - a.x, player.position.z - a.z);
  release(); await run(0.8);
  return v;
}
// open ground: the pier start is fine, turn the character to face along its current yaw
const base = await sprintSpeed();
dev.cheats.setSuperSpeed(true); await run(0.1);
const fast = await sprintSpeed();
C.superSpeed = fast > base * 1.4;
check('Süper hız', C.superSpeed, [r2(base), r2(fast)]);
dev.cheats.setSuperSpeed(false);
async function jumpHeight() {
  await run(0.5);
  const y0 = player.position.y; let top = y0;
  tap('jump');
  for (let i = 0; i < 30; i++) { await run(0.1); top = Math.max(top, player.position.y); }
  return top - y0;
}
const j0 = await jumpHeight();
dev.cheats.setSuperJump(true);
const h0 = player.health;
const j1 = await jumpHeight();
C.superJump = j1 > j0 * 2.5 && player.health === h0;
check('Süper zıplama (no fall damage)', C.superJump, [r2(j0), r2(j1), player.health, h0]);
dev.cheats.setSuperJump(false); await run(0.1);
check('super jump off: methods restored', !Object.prototype.hasOwnProperty.call(player.character, 'jump') && !Object.prototype.hasOwnProperty.call(player.character, 'move'));

// ---- Polis
dev.open(); frames(1);
click('[data-a="wanted"][data-v="3"]');
const w3 = game.wanted.level;
click('[data-a="wanted"][data-v="0"]');
C.wanted = w3 === 3 && game.wanted.level === 0;
check('Yıldız 3 / sil', C.wanted, [w3, game.wanted.level]);
click('[data-t="policeOff"]'); await run(1.2);
game.wanted.add(400, 'test');
C.policeOff = game.police.enabled === false && game.wanted.suppressed === true && game.wanted.level === 0;
check('Polisi kapat', C.policeOff, [game.police.enabled, game.wanted.suppressed, game.wanted.level]);
click('[data-t="policeOff"]'); await run(1.2);
check('police back on', game.police.enabled === true && game.wanted.suppressed === false);

// ---- Araç
const types = [...panel().querySelectorAll('[data-a="veh"]')].map((e) => e.dataset.v);
const spawned = {};
for (const t of types) {
  const n0 = game.vehicles.list.length;
  click(`[data-a="veh"][data-v="${t}"]`);
  const v = game.vehicles.list[game.vehicles.list.length - 1];
  const ok = game.vehicles.list.length === n0 + 1 && v.type === t && Math.hypot(v.position.x - player.position.x, v.position.z - player.position.z) < 16;
  spawned[t] = ok;
  if (t === 'tank') { await run(0.3); await shot('spawn_tank'); }
  if (t !== 'sedan') game.vehicles.despawn(v);
  else spawned.car = v;
}
const car = spawned.car; delete spawned.car;
C.vehicles = Object.values(spawned).every(Boolean) && ['police_suv', 'swat', 'tank'].every((t) => spawned[t]);
check('Araç çağır: every type, in front', C.vehicles, spawned);
dev.close(); frames(1);
player.enterVehicle(car, { instant: true }); await run(1);
car.takeDamage(400, { type: 'bullet' });
dev.open(); frames(1);
const hBefore = car.health;
click('[data-a="repair"]');
C.repair = hBefore < car.maxHealth && car.health === car.maxHealth;
check('Aracı onar', C.repair, [hBefore, car.health]);
click('[data-t="vehicleInvincible"]'); await run(0.1);
car.takeDamage(5000, { type: 'explosion' }); await run(0.3);
C.vehInv = car.alive && car.health === car.maxHealth;
check('Yenilmez araç', C.vehInv, [car.alive, car.health]);
click('[data-t="vehicleInvincible"]'); await run(0.1);
check('vehicle override removed', !Object.prototype.hasOwnProperty.call(car, 'takeDamage'));
dev.close(); frames(1);
check('closing in a vehicle restores the vehicle context', input.context === 'vehicle', input.context);
player.exitVehicle({ instant: true }); await run(1);
dev.open(); frames(1);

// ---- Dünya
click('[data-a="time"][data-v="6"]');
const t6 = game.sky.timeOfDay;
click('[data-t="timeFrozen"]');
await run(5);
C.time = near(t6, 6, 0.05) && near(game.sky.timeOfDay, 6, 0.02) && game.sky.timePaused === true;
check('Saat 06:00 + zamanı dondur', C.time, [t6, game.sky.timeOfDay, game.sky.timePaused]);
const tr = $('[data-r="time"]'); tr.value = '21'; tr.dispatchEvent(new Event('input', { bubbles: true }));
check('saat kaydırıcı', near(game.sky.timeOfDay, 21, 0.05), game.sky.timeOfDay);
click('[data-t="timeFrozen"]');
click('[data-seg="weather"][data-v="rain"]'); await run(0.5);
C.weather = game.sky.weather === 'rain';
check('Hava: yağmur', C.weather, game.sky.weather);
click('[data-seg="weather"][data-v="fog"]'); await run(0.2);
check('Hava: sis', game.sky.weather === 'fog', game.sky.weather);
const setR = (k, v) => { const el = $(`[data-r="${k}"]`); el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); };
setR('traffic', 0.25); setR('peds', 0.5);
C.density = near(game.traffic.density, 0.25, 0.01) && near(game.peds.density, 0.5, 0.01);
check('Trafik / yaya yoğunluğu', C.density, [game.traffic.density, game.peds.density]);
setR('traffic', 1); setR('peds', 1);
dev.close(); frames(1); dev.open(); frames(1);
click('[data-go="dunya"]');
await shot('world_section');

// ---- Işınlan
const pois = [...panel().querySelectorAll('[data-a="poi"]')];
check('POI list = world.pois', pois.length === world.pois.length && pois.length > 5, [pois.length, world.pois.length]);
const q = $('[data-q="poi"]'); q.value = 'hastane'; q.dispatchEvent(new Event('input', { bubbles: true }));
const shown = pois.filter((e) => e.style.display !== 'none').length;
check('POI search filters', shown > 0 && shown < pois.length, shown);
q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true }));
const target = world.pois[Math.floor(world.pois.length / 2)];
click(`[data-a="poi"][data-v="${target.name}"]`); await run(0.5);
C.poi = !dev.isOpen && Math.hypot(player.position.x - target.x, player.position.z - target.z) < 3;
check('Işınlan: POI', C.poi, [target.name, Math.round(player.position.x), Math.round(player.position.z), target.x, target.z]);
const wp = world.pois[1];
game.ui.hud.minimap.setWaypoint(wp.x + 3, wp.z + 3);
dev.open(); frames(1);
click('[data-a="waypoint"]'); await run(0.5);
C.waypoint = Math.hypot(player.position.x - wp.x - 3, player.position.z - wp.z - 3) < 3;
check('Işınlan: harita hedefi', C.waypoint, [Math.round(player.position.x), Math.round(player.position.z), wp.x + 3, wp.z + 3]);
await shot('after_teleport');

// ---- Performans
dev.open(); frames(1);
click('[data-s="showFps"]');
C.fps = game.settings.showFps === true;
click('[data-seg="quality"][data-v="low"]');
C.quality = game.quality.name === 'low';
click('[data-c="culling"]');
C.culling = game.culling.enabled === false;
click('[data-c="culling"]');
game.render(1 / 60); frames(40);
C.readout = /\d/.test($('[data-st="calls"]').textContent) && /\d/.test($('[data-st="tris"]').textContent);
check('Performans: FPS / kalite / culling / sayaçlar', C.fps && C.quality && C.culling && game.culling.enabled === true && C.readout, [C.fps, C.quality, C.culling, $('[data-st="calls"]').textContent, $('[data-st="tris"]').textContent]);
click('[data-s="showFps"]');

// ---- Kontroller
click('[data-seg="touchLook"][data-v="joystick"]');
click('[data-seg="touchStick"][data-v="fixed"]');
C.controls = game.settings.touchLook === 'joystick' && game.settings.touchStick === 'fixed';
click('[data-seg="touchLook"][data-v="drag"]'); click('[data-seg="touchStick"][data-v="floating"]');
check('Kontroller: bakış / çubuk ayarı', C.controls);

// ---- HİLE AÇIK + persistence
click('[data-t="god"]');
dev.close(); frames(2);
check('HİLE AÇIK tag while a cheat is on', vis(dev.tag) && dev.tag.textContent === 'HİLE AÇIK');
const saved = game.save.get('dev', null);
check('toggles persisted under save "dev"', saved && saved.god === true && saved.infiniteAmmo === true, saved);
await shot('cheat_tag');

// ---- Görevler
dev.open(); frames(1);
click('[data-a="unlock"]');
const ml = game.missions.list;
C.unlock = ml.slice(0, -1).every((m) => m.done || m.unlocked);
check('Tüm görevleri aç', C.unlock, ml.map((m) => [m.id, m.unlocked, m.done]));
const first = ml[0].id;
click(`[data-a="mission"][data-v="${first}"]`); await run(1);
C.start = game.missions.active && game.missions.current && game.missions.current.id === first && !dev.isOpen;
check('Görev başlat', C.start, game.missions.current);
dev.open(); frames(1);
const pend0 = JSON.stringify(game.missions.debug.state());
click('[data-a="skipstep"]'); await run(0.5);
check('Görevi geç (adım)', JSON.stringify(game.missions.debug.state()) !== pend0 || !game.missions.active, [pend0, game.missions.debug.state()]);
let passed = false; const offP = game.events.on('mission:passed', (e) => { if (e && e.id === first) passed = true; });
dev.open(); frames(1);
click('[data-a="finish"]');
await run(240, () => passed || !game.missions.active);
offP();
C.finish = passed;
check('Görevi bitir', C.finish, game.missions.debug.state());
check('autopilot off after finishing', game.missions.debug.pilot ? game.missions.debug.pilot.on === false : true);
await run(3); Q.closeMenus();
if (game.missions.active) game.missions.abort();

// tidy: cheats off
for (const k of Object.keys(dev.toggles)) if (dev.toggles[k]) ({ infiniteAmmo: dev.cheats.setInfiniteAmmo, god: dev.cheats.setGod, superSpeed: dev.cheats.setSuperSpeed, superJump: dev.cheats.setSuperJump, policeOff: dev.cheats.setPoliceOff, vehicleInvincible: dev.cheats.setVehicleInvincible, timeFrozen: dev.cheats.setTimeFrozen })[k](false);
frames(2);
check('tag hidden when no cheat is on', !vis(dev.tag));
R.notes.cheats = C;
R.notes.scheme = input.scheme;
Q.finish();
