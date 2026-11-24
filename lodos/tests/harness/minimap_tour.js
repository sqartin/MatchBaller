// Minimap harness: real ui + input + world DATA (no meshes), fake moving player. Radar contact sheet at several
// positions / headings with every blip type and a GPS route, the full map through the pause menu (zoom, pan, waypoint),
// stub-world guard, update cost.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createInput } from '../../src/core/input.js';
import { createUI } from '../../src/ui/ui.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createMinimap } from '../../src/ui/minimap.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = createWorldData();
const game = await bootWith({ world: () => ({ ...data, init() {} }), input: createInput, ui: createUI }, { camera: { position: [0, 30, 0], lookAt: [0, 0, 10] }, start: false, mode: 'play' });
const result = { errors: [] };
const ui = game.ui;
if (game.isTouch) game.events.emit('input:scheme', { scheme: 'touch' });

const player = {
  kind: 'player', health: 82, armor: 40, money: 12500, inVehicle: false, vehicle: null, yaw: 0, alive: true,
  position: new THREE.Vector3(), velocity: new THREE.Vector3(), character: { maxHealth: 100 },
  inventory: { current: 'pistol', ammo: () => ({ mag: 12, reserve: 48 }) },
};
game.player = player;
game.wanted = { level: 0, state: 'none' };
game.sky = { timeOfDay: 17.7 };
game.police = { units: [] };
game.scene.background = new THREE.Color(0x9fb8c8);

function place(x, z, yaw, camYaw, speed) {
  player.position.set(x, 0, z); player.yaw = yaw;
  player.velocity.set(Math.sin(yaw) * speed, 0, Math.cos(yaw) * speed);
  const c = game.camera;
  c.position.set(x - Math.sin(camYaw) * 8, 4, z - Math.cos(camYaw) * 8);
  c.lookAt(x, 1.5, z); c.updateMatrixWorld(true);
}
const mm = ui.hud.minimap;
const settle = (n = 90) => { for (let i = 0; i < n; i++) mm.update(1 / 30); };

// contact sheet of radar states (device pixels, ×2 on desktop for inspection)
const sheet = document.createElement('canvas');
const radar = document.querySelector('.mm-radar');
game.advance(0.2, { render: true });
await sleep(100);
settle(2);
const RW = radar.width, RH = radar.height, MAG = Math.max(1, Math.floor(250 / RW));
const COLS = 3;
sheet.width = COLS * (RW * MAG + 8) + 8; sheet.height = 2 * (RH * MAG + 8) + 8;
sheet.style.cssText = `position:fixed;right:6px;bottom:6px;z-index:99;width:${sheet.width / (MAG > 1 ? 1 : devicePixelRatio)}px;background:#9fb8c8;image-rendering:pixelated`;
document.body.appendChild(sheet);
const sctx = sheet.getContext('2d'); sctx.imageSmoothingEnabled = false;
let cell = 0;
function snap() {
  const x = 8 + (cell % COLS) * (RW * MAG + 8), y = 8 + Math.floor(cell / COLS) * (RH * MAG + 8);
  sctx.fillStyle = '#0b1d2c'; sctx.fillRect(x, y, RW * MAG, RH * MAG);
  sctx.drawImage(radar, x, y, RW * MAG, RH * MAG); cell++;
}
result.radar = { w: RW, h: RH, dpr: devicePixelRatio, css: radar.clientWidth };

const P = (n) => data.poi(n);
// 1: downtown on foot, every blip type nearby
place(-60, 120, 0.4, 0.4, 0);
const near = [['objective', 40, 60], ['enemy', -45, 30], ['friend', 30, -20], ['vehicle', -20, -30], ['mission', 60, 10], ['shop', -60, 70], ['police', 10, 75], ['pickup', 20, 30], ['safehouse', -30, 55]];
for (const [type, dx, dz] of near) ui.blips.add({ target: { x: -60 + dx, z: 120 + dz }, type, label: type, tag: 'near' });
settle(); snap();
// 2: same spot, camera turned east, wanted level + police units
place(-60, 120, 1.2, Math.PI / 2, 0);
game.wanted.level = 3;
game.police.units = [{ position: new THREE.Vector3(-20, 0, 150), alive: true }, { vehicle: { position: new THREE.Vector3(-110, 0, 90) } }];
settle(); snap();
game.wanted.level = 0; game.police.units = []; ui.blips.clear('near');
// 3: GPS route from the ferry pier to the garage, off-radar blips clamped
place(P('ferry_pier').x + 60, P('ferry_pier').z - 10, Math.PI / 2, Math.PI / 2, 0);
const obj = ui.blips.add({ target: P('garage'), type: 'objective', label: 'Rıza Usta', route: true, tag: 'm' });
ui.blips.add({ target: { position: new THREE.Vector3(-585, 0, 685) }, type: 'friend', label: 'Selin', tag: 'm' });
ui.blips.add({ target: P('baron_villa'), type: 'enemy', label: 'Baron', tag: 'm' });
ui.blips.add({ target: P('hospital'), type: 'mission', label: 'Görev', tag: 'm' });
settle(); snap();
result.routeFerryToGarage = Math.round(mm.routeDistance);
// 4: expressway at speed heading north (wide zoom)
place(250, 300, Math.PI, Math.PI, 44);
settle(120); snap();
result.rangeFast = Math.round(mm.range); result.routeExpressway = Math.round(mm.routeDistance);
// 5: old town, heading south-west, slow
place(-300, 360, -2.2, -2.4, 6);
settle(160); snap();
result.rangeSlow = Math.round(mm.range);
// 6: map edge / harbour looking west out to sea
place(-700, -500, -Math.PI / 2, -Math.PI / 2, 0);
settle(); snap();
// straying forces a new route; driving along it shortens the distance
place(250, 300, Math.PI, Math.PI, 30); settle(70);
const d0 = mm.routeDistance;
place(250, 200, Math.PI, Math.PI, 30); settle(10);
result.routeProgress = [Math.round(d0), Math.round(mm.routeDistance)];
place(-60, 120, 0.4, 0.4, 0);
ui.blips.add({ target: { x: -20, z: 160 }, type: 'pickup', label: 'Paket', tag: 'm' });
ui.hud.setObjective('Rıza Usta\'nın garajına git');
game.advance(0.3, { render: true }); settle(30);
game.advance(0.05, { render: true });
await sleep(300);
await window.__shot('radar_sheet');
sheet.remove();

// ---- update cost
{
  const N = 3000;
  let moved = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) { moved += 0.5; player.position.x = -60 + Math.sin(moved * 0.01) * 200; mm.update(1 / 60); }
  result.updateMsAvg = +((performance.now() - t0) / N).toFixed(4);
  let worst = 0;
  for (let i = 0; i < 600; i++) { const a = performance.now(); player.position.z += 0.4; mm.update(1 / 60); worst = Math.max(worst, performance.now() - a); }
  result.updateMsWorst = +worst.toFixed(3);
}
place(-60, 120, 0.4, 0.4, 0);

// ---- full map via the pause menu
ui.menus.showMap();
game.advance(0.1, { render: true });
await sleep(700);
const full = document.querySelector('.mm-full');
result.fullOpen = !!full && mm.fullMapOpen;
if (full) {
  const r = full.getBoundingClientRect();
  result.fullSize = [Math.round(r.width), Math.round(r.height)];
  await window.__shot('full_open');
  // tap → waypoint
  const tx = r.left + r.width * 0.62, ty = r.top + r.height * 0.4;
  const tapAt = async (x, y) => {
    if (game.isTouch) { await window.__touch([{ id: 1, x, y }], 'start'); await window.__touch([{ id: 1, x, y }], 'end'); }
    else { await window.__mouse('move', x, y); await window.__mouse('down', x, y); await window.__mouse('up', x, y); }
  };
  await tapAt(tx, ty);
  await sleep(350);
  result.waypointSet = !!mm.waypoint && ui.blips.list.filter((b) => b.tag === 'waypoint').length === 1;
  result.waypointRoute = Math.round(mm.routeDistance);
  await window.__shot('full_waypoint');
  // zoom in with the button twice, then drag-pan
  full.querySelector('[data-a="in"]').click(); full.querySelector('[data-a="in"]').click();
  await sleep(300);
  const sx = r.left + r.width * 0.5, sy = r.top + r.height * 0.5;
  if (game.isTouch) {
    await window.__touch([{ id: 1, x: sx, y: sy }], 'start');
    for (let i = 1; i <= 5; i++) await window.__touch([{ id: 1, x: sx - i * 14, y: sy - i * 9 }], 'move');
    await window.__touch([{ id: 1, x: sx - 70, y: sy - 45 }], 'end');
  } else {
    await window.__mouse('move', sx, sy); await window.__mouse('down', sx, sy);
    for (let i = 1; i <= 5; i++) await window.__mouse('move', sx - i * 14, sy - i * 9);
    await window.__mouse('up', sx - 70, sy - 45);
  }
  await sleep(350);
  result.waypointAfterDrag = !!mm.waypoint;
  await window.__shot('full_zoomed');
  full.querySelector('[data-a="in"]').click(); full.querySelector('[data-a="in"]').click(); full.querySelector('[data-a="me"]').click();
  if (!game.isTouch) full.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: sx, clientY: sy, bubbles: true, cancelable: true }));
  else {
    await window.__touch([{ id: 1, x: sx - 30, y: sy }, { id: 2, x: sx + 30, y: sy }], 'start');
    for (let i = 1; i <= 4; i++) await window.__touch([{ id: 1, x: sx - 30 - i * 8, y: sy }, { id: 2, x: sx + 30 + i * 8, y: sy }], 'move');
    await window.__touch([{ id: 1, x: sx - 62, y: sy }, { id: 2, x: sx + 62, y: sy }], 'end');
  }
  await sleep(350);
  result.waypointAfterPinch = !!mm.waypoint;
  await window.__shot('full_close_up');
  full.querySelector('[data-a="legend"]').click();
  for (let i = 0; i < 8; i++) full.querySelector('[data-a="out"]').click();
  await sleep(350);
  await window.__shot('full_fit_legend');
  // tap the waypoint again → cleared
  full.querySelector('[data-a="legend"]').click();
  await sleep(200);
  ui.blips.clear('waypoint'); mm.setWaypoint(200, 100);
  await sleep(300);
}
ui.menus.hide();
game.advance(0.1, { render: true });
await sleep(300);
result.fullClosed = !document.querySelector('.mm-full') && !mm.fullMapOpen;
result.waypointKept = !!mm.waypoint;
// arrival clears the waypoint
place(202, 104, 0, 0, 0); settle(10);
result.waypointClearedOnArrival = !mm.waypoint;

// ---- guards: stub world, missing player, zero-size container, dispose
{
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:0;top:0;width:120px;height:120px';
  document.body.appendChild(box);
  const g2 = { ...game, world: { isStub: true }, player: null, ui: { blips: { list: [{ target: null, type: 'x' }, { target: { x: NaN, z: 1 }, type: 'enemy', route: true }] } }, events: game.events, camera: game.camera, uiRoot: game.uiRoot };
  try {
    const m2 = createMinimap(g2, box);
    for (let i = 0; i < 20; i++) m2.update(1 / 30);
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:120px'; document.body.appendChild(host);
    m2.openFullMap(host); await sleep(120); m2.closeFullMap(); m2.resize(); m2.setVisible(false); m2.update(0); m2.dispose(); host.remove();
    result.stubGuard = 'ok';
  } catch (e) { result.stubGuard = String(e && e.stack || e); }
  box.remove();
}
result.errors = game.errors.map((e) => String(e && (e.message || e.error || e)));
window.__harnessResult = result;
window.__harnessDone = true;
