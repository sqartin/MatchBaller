// Enlarged in-game map (minimap.js expandMap / minimapFull.js overlay mode) in the full game (bootAll):
// tap / click the radar → overlay open while the game keeps running, the move stick still works under it, a radar drag
// is not a look-drag, waypoint tap on the overlay makes a GPS route, pan breaks follow + recenter resumes it, ✕ closes.
//   node tools/harness.mjs tests/harness/minimap_big.js --mobile --seconds 600 --name minimap_big_land
//   node tools/harness.mjs tests/harness/minimap_big.js --mobile --portrait --seconds 600 --name minimap_big_port
//   node tools/harness.mjs tests/harness/minimap_big.js --seconds 600 --name minimap_big_desk
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, closeMenus } = Q;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mobile = game.input.scheme === 'touch';
const r1 = (v) => Math.round(v * 10) / 10;

game.flow.newGame(); await run(3);
for (let i = 0; i < 20 && (game.missions.active || game.mode !== 'play'); i++) { if (game.missions.active) game.missions.abort(); closeMenus(); if (game.mode === 'cutscene') game.setMode('play'); await run(0.5); }
check('in play', game.mode === 'play', game.mode);
await run(0.5);
const mm = game.ui.hud.minimap;
check('minimap has expandMap', mm && typeof mm.expandMap === 'function');
const radarEl = document.querySelector('.mm-radar-host');
const rr = radarEl.getBoundingClientRect();
R.notes.radar = { w: Math.round(rr.width), h: Math.round(rr.height), vw: innerWidth, vh: innerHeight };
check('radar tap target ≥ 44 px', rr.width >= 44 && rr.height >= 44, R.notes.radar);

async function tapAt(x, y, id = 31) {
  if (mobile) { await window.__touch([{ id, x, y }], 'start'); await sleep(30); await window.__touch([{ id, x, y }], 'end'); }
  else { await window.__mouse('move', x, y); await window.__mouse('down'); await sleep(30); await window.__mouse('up'); }
  await sleep(30);
}
async function dragAt(x0, y0, x1, y1, id = 32) {
  if (mobile) {
    await window.__touch([{ id, x: x0, y: y0 }], 'start'); await sleep(20);
    for (let i = 1; i <= 4; i++) { await window.__touch([{ id, x: x0 + (x1 - x0) * i / 4, y: y0 + (y1 - y0) * i / 4 }], 'move'); await sleep(20); }
    await window.__touch([{ id, x: x1, y: y1 }], 'end');
  } else {
    await window.__mouse('move', x0, y0); await window.__mouse('down'); await sleep(20);
    for (let i = 1; i <= 4; i++) { await window.__mouse('move', x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * i / 4); await sleep(20); }
    await window.__mouse('up');
  }
  await sleep(30);
}
const heading = () => { const e = game.camera.matrixWorld.elements; return Math.atan2(-e[8], -e[10]); };
const rcx = rr.left + rr.width / 2, rcy = rr.top + rr.height / 2;

// ---- a drag that starts on the radar neither toggles nor looks around
if (mobile) {
  const h0 = heading();
  await dragAt(rcx, rcy, rcx + 60, rcy + 10);
  await run(0.3);
  check('radar drag does not toggle', !mm.mapExpanded);
  check('radar drag is not a look-drag', Math.abs(heading() - h0) < 0.02, { d: heading() - h0 });
}

// ---- open by tapping the radar
await tapAt(rcx, rcy);
await sleep(350);
check('radar tap opens the overlay', mm.mapExpanded && mm.bigMap.isOpen, mm.mapExpanded);
check('game not paused', !game.paused && game.mode === 'play');
const t0 = game.time.elapsed;
await run(1);
check('time advances while open', game.time.elapsed - t0 > 0.9, game.time.elapsed - t0);
const surf = mm.bigMap.surface, sr = surf.getBoundingClientRect();
R.notes.overlay = { x: Math.round(sr.left), y: Math.round(sr.top), w: Math.round(sr.width), h: Math.round(sr.height) };
check('overlay covers most of the screen', sr.width * sr.height > innerWidth * innerHeight * 0.4, R.notes.overlay);
const cv = surf.querySelectorAll('canvas');
check('overlay canvases sized', cv[0].width > 100 && cv[1].width > 100, [cv[0].width, cv[1].width]);
await shot('open');

// ---- the movement stick / keys still move the player
const p = game.player, p0 = p.position.clone();
if (mobile) {
  const z = game.input.touch.layout.stickZone;
  const sx = z.x + z.w * 0.45, sy = z.y + z.h * 0.6;
  await window.__touch([{ id: 5, x: sx, y: sy }], 'start'); await sleep(20);
  await window.__touch([{ id: 5, x: sx + 10, y: sy - 70 }], 'move'); await sleep(20);
  await run(1.5);
  R.notes.moveY = game.input.moveY;
  await window.__touch([{ id: 5, x: sx + 10, y: sy - 70 }], 'end'); await sleep(20);
} else {
  await window.__key('KeyW', 'down'); await run(1.5); await window.__key('KeyW', 'up');
}
const moved = Math.hypot(p.position.x - p0.x, p.position.z - p0.z);
R.notes.moved = r1(moved);
check('player moves while the overlay is open', moved > 1.5, moved);
check('overlay still open after moving', mm.mapExpanded);
check('auto-follow on', mm.bigMap.follow === true);

// ---- waypoint: tap on the map (right of centre, away from the stick)
const wx = sr.left + sr.width * 0.72, wy = sr.top + sr.height * 0.4;
// a gameplay tip card (other module) may pop up over this spot: dismiss it first
for (const b of document.querySelectorAll('.lm-tip button')) b.click();
await sleep(300);
{ const el = document.elementFromPoint(wx, wy); check('waypoint tap point reaches the game layers', !!el && !!el.closest('#touch-layer, .mm-big'), el && el.outerHTML.slice(0, 80)); }
await tapAt(wx, wy, 33);
await run(1.2);
check('overlay tap sets a waypoint', !!mm.waypoint, mm.waypoint && mm.waypoint.label);
R.notes.route = r1(mm.routeDistance);
check('waypoint makes a GPS route', mm.routeDistance > 0, mm.routeDistance);
await shot('route');

// ---- pan breaks follow; recenter resumes it
await dragAt(sr.left + sr.width * 0.75, sr.top + sr.height * 0.3, sr.left + sr.width * 0.55, sr.top + sr.height * 0.45, 34);
await run(0.2);
check('pan stops auto-follow', mm.bigMap.follow === false);
const me = surf.querySelector('[data-a="me"]').getBoundingClientRect();
await tapAt(me.left + me.width / 2, me.top + me.height / 2, 35);
await run(0.2);
check('recenter resumes follow', mm.bigMap.follow === true);
// wheel zoom (desktop)
if (!mobile) {
  const k0 = mm.bigMap.zoom;
  surf.dispatchEvent(new WheelEvent('wheel', { deltaY: 240, clientX: wx, clientY: wy, bubbles: true, cancelable: true }));
  check('wheel zooms out', mm.bigMap.zoom < k0, [k0, mm.bigMap.zoom]);
}
// tap on the waypoint clears it? (not required) — the overlay pointer path is shared with the pause map.

// ---- close with ✕
const x = surf.querySelector('[data-a="close"]').getBoundingClientRect();
await tapAt(x.left + x.width / 2, x.top + x.height / 2, 36);
await sleep(400); await run(0.2);
check('✕ closes', !mm.mapExpanded && !mm.bigMap.isOpen, mm.mapExpanded);
check('waypoint survives close', !!mm.waypoint);

// ---- radar tap again opens, second tap closes; N key on desktop
await tapAt(rcx, rcy, 37); await sleep(350); await run(0.2);
const reopen = mm.mapExpanded;
await tapAt(rcx, rcy, 38); await sleep(400); await run(0.2);
check('radar toggles open / closed', reopen && !mm.mapExpanded, [reopen, mm.mapExpanded]);
if (!mobile) {
  await window.__key('KeyN', 'down'); await window.__key('KeyN', 'up'); await sleep(350); await run(0.2);
  const kOpen = mm.mapExpanded;
  await window.__key('KeyN', 'down'); await window.__key('KeyN', 'up'); await sleep(400); await run(0.2);
  check('N toggles', kOpen && !mm.mapExpanded, [kOpen, mm.mapExpanded]);
}
// M still opens the pause map
await window.__key('KeyM', 'down'); await run(0.1); await window.__key('KeyM', 'up'); await run(0.1);
check('M still opens the pause map', !!(game.ui.menus && game.ui.menus.isOpen) || !mobile, game.ui.menus && game.ui.menus.isOpen);
closeMenus(); await run(0.2);

// ---- cost: overlay tick time
mm.expandMap(true); await sleep(350);
let ms = 0;
for (let i = 0; i < 60; i++) { const a = performance.now(); mm.update(1 / 30); ms += performance.now() - a; }
R.notes.updateMsAvg = Math.round((ms / 60) * 100) / 100;
mm.expandMap(false); await sleep(350);
Q.finish();
