// On-screen touch controls (#touch-layer inside #ui-root, z-index 20). Created and driven by core/input.js;
// shown only while the active input scheme is 'touch'. One full-screen surface receives every pointer and
// hit-tests the controls itself (generous invisible padding, nearest control wins), so move + look + buttons
// work together with any number of fingers.
//
// Layouts: 'foot' (floating move stick, FIRE / JUMP / SPRINT / AIM / weapon / reload / contextual INTERACT),
// 'vehicle' (steering stick or ◀ ▶ arrows per settings.steerMode, GAZ / FREN pedals, handbrake, exit, horn, camera,
// radio, headlights, drive-by FIRE when armed), 'air' (aircraft: free stick = pitch / roll, GAZ + / GAZ − throttle
// buttons, FREN wheel brakes, ◀ ▶ rudder, exit, camera, radio, lights), 'cutscene' (GEÇ only), 'locked' (gameplay
// disabled: pause only).
//
// API (exposed as game.input.touch):
//   root                          the layer element
//   visible: bool                 layer is currently shown
//   setVisible(bool)              master switch (e.g. photo mode); the layer still hides itself for other schemes / menus / pause
//   layout                        live info object, updated in place on every re-layout:
//                                 { width, height, portrait, unit, mode, safe {t,r,b,l}, stick {x,y,r}, stickZone {x,y,w,h},
//                                   cluster {x,y,w,h} (bounding box of the right-hand buttons), pause {x,y,w,h} }   (CSS px, layer space)
//   rect(id) → { x, y, w, h, cx, cy, visible } | null     ids: fire jump sprint aim weapon reload interact gas brake handbrake
//                                 vfire exit horn camera radio lights pause skip steerL steerR stick look (right look stick)
//                                 thrUp thrDown abrake rudL rudR (air)
// Air output (ts): stickHeld, thrUp, thrDown, rudL, rudR, abrake (booleans) + moveX / moveY from the stick.
// Settings read here (defaults when absent from game.settings):
//   touchStick  'floating' (default: the stick appears under the thumb anywhere in the left zone and trails a drifting
//               thumb) | 'fixed' (the base stays at its home position; the knob follows the thumb)
//   touchLook   'drag' (default: drag anywhere on the right half) | 'joystick' (adds a right-hand look stick next to the
//               button cluster; drag-look keeps working everywhere else)
//   steerMode   'joystick' | 'buttons' (vehicle)
// Look output: ts.lookDX / lookDY (px dragged since the last frame) and ts.lookJX / lookJY (look stick, −1..1 after
// dead zone + curve; +X right, +Y DOWN on screen). core/input.js turns both into lookX / lookY.
// Haptics: every control press (8 ms), stick engage (6 ms), reaching the run edge of the stick (14 ms).
//   setArmed(bool|null)           force the "player is armed" state (reload / drive-by FIRE buttons); null = follow game.player.inventory
//   refresh()                     re-layout now (after changing safe-area variables, fonts, …)
//   sync(), update(dt), setPrompt(action, text), releaseAll(), adopt(pointerEvent), dispose()      used by core/input.js
//   addZone(zone) → remove()      let another HUD element under this layer receive touches (ui/minimap.js: radar tap,
//                                 enlarged map pan / pinch / buttons). zone = { high: bool, hit(clientX, clientY) → bool,
//                                 down(id, cx, cy), move(id, cx, cy), up(id, cx, cy, cancelled) }. Only in foot / vehicle /
//                                 air layouts. 'high' zones are tested before the on-screen controls; the others after the
//                                 controls and the move-stick zone (so the stick always keeps working) and before drag-look.
//                                 A pointer owned by a zone never counts as look input.
import { injectTheme, injectCSS } from './theme.js';

const CSS = `
#touch-layer { position: absolute; inset: 0; z-index: 20; display: none; overflow: hidden; pointer-events: auto;
  touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; contain: strict;
  font-family: var(--font-display); color: var(--text); --tu: 60px; }
#touch-layer.on { display: block; }
#touch-layer .tc-probe { position: absolute; visibility: hidden; pointer-events: none; width: 0; height: 0;
  padding: var(--safe-t) var(--safe-r) var(--safe-b) var(--safe-l); }
#touch-layer .tc-b { position: absolute; left: 0; top: 0; display: none; align-items: center; justify-content: center; flex-direction: column;
  border-radius: 50%; pointer-events: none; color: var(--text);
  background: radial-gradient(circle at 50% 30%, rgba(30, 62, 84, 0.46), rgba(7, 19, 31, 0.50) 72%);
  border: 1.5px solid rgba(150, 215, 230, 0.36);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.10);
  transition: transform .09s ease-out, border-color .12s ease-out, box-shadow .12s ease-out, color .12s ease-out; }
#touch-layer .tc-b.vis { display: flex; }
#touch-layer .tc-b svg { width: 46%; height: 46%; overflow: visible; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.55)); }
#touch-layer .tc-b.s svg { width: 52%; height: 52%; }
#touch-layer .tc-b .tc-l { font-style: italic; font-weight: 700; letter-spacing: .06em; line-height: 1; font-size: calc(var(--tu) * .3);
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.6); margin-top: .12em; }
#touch-layer .tc-b.lbl svg { width: 34%; height: 34%; }
/* tones */
#touch-layer .tc-b.sun { border-color: rgba(255, 178, 62, 0.72); color: var(--sun);
  background: radial-gradient(circle at 50% 30%, rgba(96, 62, 18, 0.44), rgba(20, 17, 16, 0.52) 74%); }
#touch-layer .tc-b.coral { border-color: rgba(255, 90, 95, 0.62); color: #ffb3b5;
  background: radial-gradient(circle at 50% 30%, rgba(92, 28, 34, 0.42), rgba(20, 13, 18, 0.52) 74%); }
#touch-layer .tc-b.sea { border-color: var(--sea); color: var(--sea); }
/* states */
#touch-layer .tc-b.tog { border-color: var(--sea); color: var(--ink, #0b0d10);
  background: radial-gradient(circle at 50% 30%, rgba(120, 240, 228, 0.92), rgba(214, 178, 110, 0.80) 74%);
  box-shadow: 0 0 0 3px rgba(214, 178, 110, 0.20), 0 2px 10px rgba(0, 0, 0, 0.30); }
#touch-layer .tc-b.tog svg { filter: none; }
#touch-layer .tc-b.hint { border-color: var(--sea); box-shadow: 0 0 0 3px rgba(214, 178, 110, 0.22), 0 2px 10px rgba(0, 0, 0, 0.30); }
#touch-layer .tc-b.on { transform: scale(.93); border-color: #bff6ef; color: #ffffff;
  background: radial-gradient(circle at 50% 30%, rgba(78, 226, 212, 0.62), rgba(20, 120, 126, 0.58) 74%);
  box-shadow: 0 0 0 4px rgba(214, 178, 110, 0.22), 0 2px 12px rgba(0, 0, 0, 0.34); }
#touch-layer .tc-b.sun.on { border-color: #ffe2ae; color: #fff6e6;
  background: radial-gradient(circle at 50% 30%, rgba(255, 196, 104, 0.74), rgba(196, 118, 22, 0.62) 74%);
  box-shadow: 0 0 0 4px rgba(255, 178, 62, 0.24), 0 2px 12px rgba(0, 0, 0, 0.34); }
#touch-layer .tc-b.coral.on { border-color: #ffd0d1; color: #ffffff;
  background: radial-gradient(circle at 50% 30%, rgba(255, 128, 132, 0.72), rgba(184, 48, 56, 0.62) 74%);
  box-shadow: 0 0 0 4px rgba(255, 90, 95, 0.24), 0 2px 12px rgba(0, 0, 0, 0.34); }
/* pill (GEÇ) */
#touch-layer .tc-b.pill { border-radius: 999px; flex-direction: row; gap: .35em; }
#touch-layer .tc-b.pill svg { width: auto; height: 44%; aspect-ratio: 1; }
#touch-layer .tc-b.pill .tc-l { margin: 0; font-size: calc(var(--tu) * .36); letter-spacing: .14em; }
/* contextual interact */
#touch-layer .tc-cap { position: absolute; white-space: nowrap; pointer-events: none; padding: .32em .8em .3em; border-radius: 999px;
  font-style: italic; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; line-height: 1; font-size: calc(var(--tu) * .25);
  color: var(--ink, #0b0d10); background: var(--sea); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35); display: none; }
#touch-layer .tc-cap.vis { display: block; }
#touch-layer .tc-cap.top { left: 50%; bottom: 100%; transform: translate(-50%, -28%); }
#touch-layer .tc-cap.side { right: 100%; top: 50%; transform: translate(-18%, -50%); }
#touch-layer #tc-interact.vis { animation: tc-pop .18s ease-out; }
#touch-layer #tc-interact::after, #touch-layer #tc-exit.hint::after { content: ''; position: absolute; inset: -5px; border-radius: 50%;
  border: 2px solid var(--sea); opacity: 0; animation: tc-pulse 1.5s ease-out infinite; }
@keyframes tc-pop { from { transform: scale(.7); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@keyframes tc-pulse { 0% { transform: scale(.92); opacity: .75; } 100% { transform: scale(1.22); opacity: 0; } }
/* stick */
#touch-layer .tc-stick { position: absolute; left: 0; top: 0; display: none; border-radius: 50%; pointer-events: none; opacity: .6;
  border: 1.5px solid rgba(150, 215, 230, 0.34);
  background: radial-gradient(circle, rgba(7, 19, 31, 0.10) 0%, rgba(7, 19, 31, 0.34) 68%, rgba(7, 19, 31, 0.46) 100%);
  transition: opacity .16s ease-out, border-color .12s ease-out, box-shadow .12s ease-out; will-change: transform; }
#touch-layer .tc-stick.vis { display: block; }
#touch-layer .tc-stick.act { opacity: 1; }
#touch-layer .tc-stick.edge { border-color: var(--sea); box-shadow: 0 0 0 4px rgba(214, 178, 110, 0.22), inset 0 0 18px rgba(214, 178, 110, 0.26); }
#touch-layer .tc-stick .tc-ax { position: absolute; inset: 0; display: none; align-items: center; justify-content: space-between; padding: 0 9%; color: rgba(234, 246, 247, 0.72); }
#touch-layer .tc-stick .tc-ax svg { width: 20%; height: 20%; }
#touch-layer .tc-stick.h .tc-ax { display: flex; }
#touch-layer .tc-dz { position: absolute; left: 50%; top: 50%; border-radius: 50%; pointer-events: none;
  border: 1px dashed rgba(190, 240, 240, 0.30); }
#touch-layer .tc-stick.look { opacity: .58; }
#touch-layer .tc-stick.look .tc-knob { background: radial-gradient(circle at 50% 30%, rgba(255, 214, 150, 0.46), rgba(255, 178, 62, 0.26) 74%);
  border-color: rgba(255, 220, 170, 0.70); }
#touch-layer .tc-stick.look.act { opacity: 1; border-color: rgba(255, 178, 62, 0.62); }
#touch-layer .tc-stick .tc-eye { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: rgba(255, 226, 180, 0.55); }
#touch-layer .tc-stick .tc-eye svg { width: 30%; height: 30%; }
#touch-layer .tc-knob { position: absolute; left: 50%; top: 50%; border-radius: 50%; will-change: transform;
  background: radial-gradient(circle at 50% 30%, rgba(150, 215, 230, 0.50), rgba(214, 178, 110, 0.30) 74%);
  border: 1.5px solid rgba(190, 240, 240, 0.70); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35); }
@media (prefers-reduced-motion: reduce) {
  #touch-layer .tc-b, #touch-layer .tc-stick { transition: none; }
  #touch-layer .tc-b.on { transform: none; }
  #touch-layer #tc-interact.vis, #touch-layer #tc-interact::after, #touch-layer #tc-exit.hint::after { animation: none; }
}
`;

const svg = (inner, sw = 1.9) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICON = {
  fire: svg('<circle cx="12" cy="12" r="6.4"/><path d="M12 2.2v5.2M12 16.6v5.2M2.2 12h5.2M16.6 12h5.2"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>'),
  aim: svg('<path d="M3.5 8.5V5.2a1.7 1.7 0 0 1 1.7-1.7h3.3M15.500 3.5h3.3a1.7 1.7 0 0 1 1.7 1.7v3.3M20.5 15.500v3.3a1.7 1.7 0 0 1-1.7 1.7h-3.3M8.5 20.5H5.2a1.7 1.7 0 0 1-1.7-1.7v-3.3"/><circle cx="12" cy="12" r="2.4"/>'),
  jump: svg('<path d="M5 12.500l7-7 7 7M5 19l7-7 7 7"/>', 2.2),
  sprint: svg('<circle cx="15.300" cy="4.300" r="1.900" fill="currentColor" stroke="none"/><path d="M8.200 10.200l2.600-2.100 3.200.3 1.800 3 2.900.9M14 8.400l-2.300 5.200 3.300 2.500-.6 4.700M11.700 13.600l-1.900 3.500-4.300.5"/>', 2),
  weapon: svg('<path d="M2.800 7h16.400l1.800 1.500v2.700h-9l-1.300 2.900H8.200l-1.500 5.700H3l1.600-8.600H2.800z"/><path d="M11.800 11.200v1.600"/>', 1.7),
  reload: svg('<path d="M19.600 12a7.600 7.600 0 1 1-2.300-5.400"/><path d="M19.800 3.700v3.900h-3.900"/>', 2.1),
  enter: svg('<path d="M14 4h3.500A1.500 1.500 0 0 1 19 5.500v13a1.500 1.500 0 0 1-1.500 1.500H14"/><path d="M4.500 12h9.500M10.300 8.200L14 12l-3.700 3.800"/>', 2.1),
  exit: svg('<path d="M10 4H6.500A1.500 1.500 0 0 0 5 5.500v13A1.500 1.500 0 0 0 6.500 20H10"/><path d="M10 12h9.500M15.800 8.200l3.700 3.800-3.700 3.800"/>', 2),
  horn: svg('<path d="M3.500 9.800v4.400h3.200l5.300 4V5.800l-5.300 4z"/><path d="M15.600 9.300a3.800 3.800 0 0 1 0 5.400M18.300 6.800a7.400 7.400 0 0 1 0 10.400"/>', 1.9),
  camera: svg('<path d="M3.500 8.700A1.700 1.700 0 0 1 5.200 7h2.100l1.500-2.200h6.400L16.700 7h2.100a1.700 1.700 0 0 1 1.700 1.700v8.600a1.700 1.700 0 0 1-1.700 1.700H5.200a1.700 1.700 0 0 1-1.700-1.700z"/><circle cx="12" cy="12.900" r="3.300"/>', 1.8),
  radio: svg('<path d="M9 17.500V6.200L19 4v11.500"/><circle cx="6.500" cy="17.500" r="2.500"/><circle cx="16.500" cy="15.500" r="2.500"/>', 1.9),
  lights: svg('<path d="M11 5.800c-3.800 0-6.700 2.700-6.700 6.200s2.900 6.200 6.700 6.200c.9 0 1.500-.600 1.500-1.500V7.300c0-.900-.600-1.500-1.500-1.500z"/><path d="M15.500 7.800h5M15.500 12h5M15.500 16.200h5"/>', 1.9),
  handbrake: svg('<circle cx="12" cy="12" r="5.600"/><path d="M12 9v3.500"/><circle cx="12" cy="15" r=".7" fill="currentColor" stroke="none"/><path d="M5.300 5.300a9.600 9.600 0 0 0 0 13.400M18.700 5.300a9.600 9.600 0 0 1 0 13.400"/>', 1.9),
  gas: svg('<path d="M5 15l7-7 7 7"/>', 2.6),
  brake: svg('<path d="M5 9l7 7 7-7"/>', 2.6),
  pause: svg('<path d="M9 6.500v11M15 6.500v11"/>', 2.8),
  skip: svg('<path d="M5.500 6l6 6-6 6M12.500 6l6 6-6 6"/>', 2.4),
  left: svg('<path d="M14.800 5L7.800 12l7 7"/>', 2.8),
  eye: svg('<path d="M2.500 12s3.500-6.500 9.500-6.500S21.500 12 21.500 12s-3.500 6.500-9.500 6.500S2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>', 1.8),
  right: svg('<path d="M9.200 5l7 7-7 7"/>', 2.8),
};

// id, action, kind (hold | toggle | pedal | steer), classes, icon, label
const DEFS = [
  ['fire', 'fire', 'hold', 'sun', 'fire', ''],
  ['jump', 'jump', 'hold', '', 'jump', ''],
  ['sprint', 'sprint', 'toggle', '', 'sprint', ''],
  ['aim', 'aim', 'toggle', '', 'aim', ''],
  ['weapon', 'nextWeapon', 'hold', 's', 'weapon', ''],
  ['reload', 'reload', 'hold', 's', 'reload', ''],
  ['interact', 'interact', 'hold', 'sea', 'enter', ''],
  ['gas', '', 'pedal', 'sun lbl', 'gas', 'GAZ'],
  ['brake', '', 'pedal', 'coral lbl', 'brake', 'FREN'],
  ['handbrake', 'handbrake', 'hold', '', 'handbrake', ''],
  ['vfire', 'fire', 'hold', 'sun', 'fire', ''],
  ['exit', 'interact', 'hold', 's', 'exit', ''],
  ['horn', 'horn', 'hold', 's', 'horn', ''],
  ['camera', 'camera', 'hold', 's', 'camera', ''],
  ['radio', 'radioNext', 'hold', 's', 'radio', ''],
  ['lights', 'headlights', 'hold', 's', 'lights', ''],
  ['pause', 'pause', 'hold', 's', 'pause', ''],
  ['skip', 'skip', 'hold', 'sun pill', 'skip', 'GEÇ'],
  ['steerL', '', 'steer', '', 'left', ''],
  ['steerR', '', 'steer', '', 'right', ''],
  // air (kind 'axis': the button writes ts[field])
  ['thrUp', 'thrUp', 'axis', 'sun lbl', 'gas', 'GAZ +'],
  ['thrDown', 'thrDown', 'axis', 'coral lbl', 'brake', 'GAZ −'],
  ['abrake', 'abrake', 'axis', 's lbl', 'handbrake', 'FREN'],
  ['rudL', 'rudL', 'axis', 's', 'left', ''],
  ['rudR', 'rudR', 'axis', 's', 'right', ''],
];

const ROLE_NONE = 0, ROLE_BTN = 1, ROLE_STICK = 2, ROLE_LOOK = 3, ROLE_PAD = 4, ROLE_LSTICK = 5, ROLE_ZONE = 6;
const MAX_POINTERS = 10;
const STICK_DEAD = 0.12, STICK_EXPO = 1.5, STEER_EXPO = 1.35;
const LOOK_DEAD = 0.1, LOOK_EXPO = 1.6;
const SPRINT_ON = 0.93, SPRINT_OFF = 0.8;
const STICK_FOLLOW = 1.2;          // the base trails the thumb beyond this many radii
const FIRE_LOOK_SLOP = 6;          // px before a held FIRE button starts steering the camera
const DEG = Math.PI / 180;
const clampN = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createTouchControls(game, bridge) {
  const ts = bridge.state;
  injectTheme();
  injectCSS('lodos-touch', CSS);

  const root = document.createElement('div');
  root.id = 'touch-layer';
  root.lang = 'tr';
  root.setAttribute('aria-hidden', 'true');
  const probe = document.createElement('div');
  probe.className = 'tc-probe';
  root.appendChild(probe);

  // ---- stick
  const stickEl = document.createElement('div');
  stickEl.className = 'tc-stick';
  stickEl.innerHTML = `<div class="tc-ax">${ICON.left}${ICON.right}</div><div class="tc-dz"></div><div class="tc-knob"></div>`;
  const knobEl = stickEl.lastChild, dzEl = stickEl.children[1];
  root.appendChild(stickEl);
  const stick = { x: 0, y: 0, homeX: 0, homeY: 0, r: 60, kx: 0, ky: 0, slot: -1, horizontal: false, dirty: true, edge: false, vis: false, fixed: false };
  // right-hand look stick (settings.touchLook === 'joystick')
  const lookEl = document.createElement('div');
  lookEl.className = 'tc-stick look';
  lookEl.innerHTML = `<div class="tc-eye">${ICON.eye}</div><div class="tc-dz"></div><div class="tc-knob"></div>`;
  const lookKnob = lookEl.lastChild, lookDz = lookEl.children[1];
  root.appendChild(lookEl);
  const look = { x: 0, y: 0, r: 50, kx: 0, ky: 0, slot: -1, dirty: true, vis: false };

  // ---- buttons
  const ctls = [], byId = Object.create(null);
  for (const [id, action, kind, cls, icon, label] of DEFS) {
    const el = document.createElement('div');
    el.id = 'tc-' + id;
    el.className = 'tc-b' + (cls ? ' ' + cls : '');
    el.innerHTML = ICON[icon] + (label ? `<span class="tc-l">${label}</span>` : '');
    root.appendChild(el);
    const c = {
      id, action, kind, el, x: 0, y: 0, r: 30, pad: 10, hw: 0, hh: 0, placed: false, vis: false, pressN: 0, toggled: false,
      look: action === 'fire', group: kind === 'pedal' ? 1 : kind === 'axis' && (id === 'thrUp' || id === 'thrDown') ? 2 : 0, cap: null,
      field: kind === 'axis' ? action : null,
    };
    if (kind === 'axis') c.action = '';
    ctls.push(c); byId[id] = c;
  }
  const mkCap = (c, cls) => { const e = document.createElement('span'); e.className = 'tc-cap ' + cls; c.el.appendChild(e); c.cap = e; };
  mkCap(byId.interact, 'top');
  mkCap(byId.exit, 'side');

  const slots = [];
  for (let i = 0; i < MAX_POINTERS; i++) slots.push({ id: -1, role: ROLE_NONE, ctl: null, zone: null, x: 0, y: 0, sx: 0, sy: 0, looking: false });
  const zones = [];
  function zoneAt(high, cx, cy) {
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!!z.high !== high) continue;
      let ok = false;
      try { ok = !!z.hit(cx, cy); } catch (err) { ok = false; }
      if (ok) return z;
    }
    return null;
  }
  function zoneCall(z, fn, id, cx, cy, cancel) {
    if (!z || typeof z[fn] !== 'function') return;
    try { z[fn](id, cx, cy, cancel); } catch (err) { console.error('[touch] zone handler failed', err); }
  }

  const layout = {
    width: 0, height: 0, portrait: false, unit: 60, mode: 'off',
    safe: { t: 0, r: 0, b: 0, l: 0 },
    stick: { x: 0, y: 0, r: 0 },
    stickZone: { x: 0, y: 0, w: 0, h: 0 },
    cluster: { x: 0, y: 0, w: 0, h: 0 },
    pause: { x: 0, y: 0, w: 0, h: 0 },
  };
  const prompts = Object.create(null);
  let mode = 'off', modeKey = '', userVisible = true, attached = false;
  let ox = 0, oy = 0, W = 0, H = 0, safeT = 0, safeR = 0, safeB = 0, safeL = 0, padMid = 0;
  let armed = null, armedOverride = null, armedTimer = 0;
  let sprintToggle = false, sprintEdge = false;

  // ---------------------------------------------------------------- layout
  function place(c, x, y, d, pad) {
    c.x = x; c.y = y; c.r = d / 2; c.pad = Math.max(pad, 31 - c.r);   // never less than a 62 px hit target (nearest control wins)
    c.hw = 0; c.hh = 0; c.placed = true;
    const s = c.el.style;
    s.width = s.height = d.toFixed(1) + 'px';
    s.left = (x - d / 2).toFixed(1) + 'px'; s.top = (y - d / 2).toFixed(1) + 'px';
  }

  /** Read the layer box and the safe-area insets. Returns true when anything changed since the last layout. */
  function measure() {
    const rc = root.getBoundingClientRect();
    const cs = getComputedStyle(probe);
    const t = parseFloat(cs.paddingTop) || 0, r = parseFloat(cs.paddingRight) || 0, b = parseFloat(cs.paddingBottom) || 0, l = parseFloat(cs.paddingLeft) || 0;
    const same = rc.left === ox && rc.top === oy && rc.width === W && rc.height === H && t === safeT && r === safeR && b === safeB && l === safeL;
    ox = rc.left; oy = rc.top; W = rc.width; H = rc.height; safeT = t; safeR = r; safeB = b; safeL = l;
    return !same;
  }

  function doLayout() {
    for (let i = 0; i < ctls.length; i++) ctls[i].placed = false;
    stick.vis = false;
    layout.mode = mode;
    if (mode === 'off') return;
    measure();
    if (!(W > 0 && H > 0)) return;
    const st = safeT, sr = safeR, sb = safeB, sl = safeL;
    const portrait = H > W;
    const vmin = Math.min(W, H);
    let u = clampN(vmin * 0.15, 52, 92);
    if (portrait) u = Math.min(u, (W - sl - sr) * 0.62 / 4.8);
    else u = Math.min(u, (H - st - sb - 64) / 4.7);
    u = clampN(u, 44, 92);
    root.style.setProperty('--tu', u.toFixed(1) + 'px');
    const m = Math.max(10, u * 0.2);
    const L = u * 1.36, M = u, S = clampN(u * 0.74, 40, 62);
    const px = W - sr - m * 0.4, py = H - sb - m * 0.4;       // thumb pivot: bottom-right corner
    const pol = (c, radius, deg, d, pad) => place(c, px - Math.cos(deg * DEG) * radius * u, py - Math.sin(deg * DEG) * radius * u, d, pad);
    const padM = u * 0.16, padS = u * 0.2;

    // portrait: the outer ring swings upwards so it clears the left-hand stick on a narrow screen
    if (mode === 'foot') {
      pol(byId.fire, 1.6, 40, L, padM);
      pol(byId.aim, 3.05, 16, M, padM);
      pol(byId.sprint, 3.05, 44, M, padM);
      pol(byId.jump, 3.05, 72, M, padM);
      pol(byId.interact, 4.38, portrait ? 40 : 9, M, padM);
      pol(byId.weapon, 4.32, portrait ? 60 : 33, S, padS);
      pol(byId.reload, 4.32, portrait ? 78 : 57, S, padS);
    } else if (mode === 'vehicle') {
      pol(byId.gas, 1.6, 40, L, padM);
      place(byId.brake, px - 3.0 * u, py - 0.86 * u, u * 1.16, padM);
      pol(byId.handbrake, 3.05, 47, M, padM);
      pol(byId.vfire, 3.05, 74, M, padM);
      if (portrait) {
        pol(byId.camera, 4.42, 36, S, padS);
        pol(byId.radio, 4.42, 52, S, padS);
        pol(byId.exit, 4.42, 68, S, padS);
        pol(byId.lights, 4.42, 84, S, padS);
        pol(byId.horn, 5.72, 56, S, padS);
      } else {
        pol(byId.horn, 4.42, 13, S, padS);
        pol(byId.camera, 4.42, 30, S, padS);
        pol(byId.radio, 4.42, 47, S, padS);
        pol(byId.exit, 4.42, 64, S, padS);
        pol(byId.lights, 4.42, 80.5, S, padS);
        if (byId.lights.y - S / 2 < st + 84) byId.lights.placed = false;   // no room under the HUD corner on very low screens
      }
    } else if (mode === 'air') {
      pol(byId.thrUp, 1.6, 40, L, padM);
      place(byId.thrDown, px - 3.0 * u, py - 0.86 * u, u * 1.16, padM);
      pol(byId.abrake, 3.05, 50, M, padM);
      pol(byId.camera, 3.05, 76, S, padS);
      if (portrait) {
        pol(byId.rudL, 4.42, 36, S, padS);
        pol(byId.rudR, 4.42, 52, S, padS);
        pol(byId.exit, 4.42, 68, S, padS);
        pol(byId.radio, 4.42, 84, S, padS);
      } else {
        pol(byId.rudL, 4.42, 13, S, padS);
        pol(byId.rudR, 4.42, 30, S, padS);
        pol(byId.exit, 4.42, 47, S, padS);
        pol(byId.radio, 4.42, 64, S, padS);
        pol(byId.lights, 4.42, 80.5, S, padS);
        if (byId.lights.y - S / 2 < st + 84) byId.lights.placed = false;
      }
    } else if (mode === 'cutscene') {
      const c = byId.skip, w = u * 2.3, h = Math.max(48, u * 0.86);
      c.x = W - sr - m - w / 2 - 4; c.y = H - sb - m - h / 2 - 4; c.r = h / 2; c.pad = 12; c.hw = w / 2; c.hh = h / 2; c.placed = true;
      const s = c.el.style;
      s.width = w.toFixed(1) + 'px'; s.height = h.toFixed(1) + 'px'; s.left = (c.x - w / 2).toFixed(1) + 'px'; s.top = (c.y - h / 2).toFixed(1) + 'px';
    }
    if (mode !== 'cutscene') {
      const d = clampN(u * 0.66, 36, 46);
      place(byId.pause, W - sr - 8 - d / 2, st + 8 + d / 2, d, 8);
      layout.pause.x = byId.pause.x - 30; layout.pause.y = byId.pause.y - 30; layout.pause.w = 60; layout.pause.h = 60;
    }

    // left hand: floating stick (or steering arrows)
    const zone = layout.stickZone;
    zone.x = 0; zone.y = H * 0.26; zone.w = sl + (W - sl - sr) * (portrait ? 0.42 : 0.4); zone.h = H - zone.y;
    const useStick = mode === 'foot' || mode === 'air' || (mode === 'vehicle' && game.settings.steerMode !== 'buttons');
    stick.horizontal = mode === 'vehicle';
    stick.fixed = setting('touchStick', 'floating') === 'fixed';
    stick.r = u * 1.08;
    stick.homeX = sl + m + stick.r + u * 0.42; stick.homeY = H - sb - m - stick.r - u * 0.3;
    if (useStick) {
      stick.vis = true;
      stick.x = stick.homeX; stick.y = stick.homeY; stick.kx = 0; stick.ky = 0; stick.dirty = true;
      const d = stick.r * 2, k = u * 0.9;
      stickEl.style.width = stickEl.style.height = d.toFixed(1) + 'px';
      knobEl.style.width = knobEl.style.height = k.toFixed(1) + 'px';
      knobEl.style.margin = (-k / 2).toFixed(1) + 'px 0 0 ' + (-k / 2).toFixed(1) + 'px';
      sizeDz(dzEl, d * STICK_DEAD + k * 0.5);
    } else if (mode === 'vehicle') {
      // two large arrows; on a narrow screen they shrink just enough to stay clear of the brake pedal
      const room = byId.brake.x - byId.brake.r - 10 - (sl + m + u * 0.36);
      const d = clampN(Math.min(u * 1.4, room / 2), 40, 130), cy = H - sb - m - d / 2 - u * 0.24, cx = sl + m + d / 2 + u * 0.16;
      place(byId.steerL, cx, cy, d, padM);
      place(byId.steerR, cx + d + u * 0.2, cy, d, padM);
      padMid = cx + (d + u * 0.2) / 2;
    }
    layoutLook(portrait, u, m);
    layout.width = W; layout.height = H; layout.portrait = portrait; layout.unit = u;
    layout.safe.t = st; layout.safe.r = sr; layout.safe.b = sb; layout.safe.l = sl;
    layout.stick.x = stick.homeX; layout.stick.y = stick.homeY; layout.stick.r = stick.r;
    applyVisibility();
  }

  function sizeDz(el, d) {
    el.style.width = el.style.height = d.toFixed(1) + 'px';
    el.style.margin = (-d / 2).toFixed(1) + 'px 0 0 ' + (-d / 2).toFixed(1) + 'px';
  }

  /** Right-hand look stick: in the free space left of the button cluster (landscape) or above it (portrait). */
  function layoutLook(portrait, u, m) {
    look.vis = false;
    if ((mode !== 'foot' && mode !== 'vehicle' && mode !== 'air') || setting('touchLook', 'drag') !== 'joystick') return;
    const r = clampN(u * 0.92, 40, 70);
    let x, y;
    if (!portrait) {
      // left edge of the controls that sit in the bottom band, minus a gap; never into the move-stick zone
      let minX = W - safeR;
      for (let i = 0; i < ctls.length; i++) {
        const c = ctls[i];
        if (!c.placed || c.kind === 'steer' || c.id === 'pause') continue;
        if (c.y + c.r > H - safeB - m - r * 2.4) minX = Math.min(minX, c.x - c.r - c.pad);
      }
      x = Math.min(minX - r - 8, W * 0.66);
      x = Math.max(x, layout.stickZone.w + r + 4);
      y = H - safeB - m - r - u * 0.18;
    } else {
      let minY = H - safeB;
      for (let i = 0; i < ctls.length; i++) {
        const c = ctls[i];
        if (!c.placed || c.kind === 'steer' || c.id === 'pause') continue;
        if (c.x + c.r > W - safeR - r * 2.6) minY = Math.min(minY, c.y - c.r - c.pad);
      }
      x = W - safeR - m - r - u * 0.1;
      y = Math.max(safeT + 150 + r, minY - r - 10);
    }
    look.r = r; look.x = x; look.y = y; look.vis = true; look.dirty = true; look.kx = look.ky = 0;
    const d = r * 2, k = r * 0.86;
    lookEl.style.width = lookEl.style.height = d.toFixed(1) + 'px';
    lookKnob.style.width = lookKnob.style.height = k.toFixed(1) + 'px';
    lookKnob.style.margin = (-k / 2).toFixed(1) + 'px 0 0 ' + (-k / 2).toFixed(1) + 'px';
    sizeDz(lookDz, d * LOOK_DEAD + k * 0.5);
  }

  function setting(key, def) {
    const v = game.settings ? game.settings[key] : undefined;
    return v === undefined || v === null ? def : v;
  }

  /** Dynamic visibility on top of the layout (prompt, armed). Also measures the right-hand cluster. */
  function applyVisibility() {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < ctls.length; i++) {
      const c = ctls[i];
      let v = c.placed;
      if (v && c.id === 'interact') v = !!prompts.interact;
      else if (v && (c.id === 'reload' || c.id === 'vfire')) v = armed === true;
      if (v !== c.vis) {
        c.vis = v;
        c.el.classList.toggle('vis', v);
        if (!v && c.pressN > 0) dropControl(c);
      }
      if (v && c.kind !== 'steer' && c.id !== 'pause') {
        const hw = c.hw || c.r, hh = c.hh || c.r;
        if (c.x - hw < x0) x0 = c.x - hw; if (c.y - hh < y0) y0 = c.y - hh;
        if (c.x + hw > x1) x1 = c.x + hw; if (c.y + hh > y1) y1 = c.y + hh;
      }
    }
    const cl = layout.cluster;
    if (x1 > x0) { cl.x = x0; cl.y = y0; cl.w = x1 - x0; cl.h = y1 - y0; } else { cl.x = cl.y = cl.w = cl.h = 0; }
    stickEl.classList.toggle('vis', stick.vis);
    lookEl.classList.toggle('vis', look.vis);
    stickEl.classList.toggle('h', stick.horizontal);
    const it = prompts.interact || null;
    byId.interact.cap.textContent = it || '';
    byId.interact.cap.classList.toggle('vis', !!it);
    byId.exit.cap.textContent = it || '';
    byId.exit.cap.classList.toggle('vis', !!it && byId.exit.vis);
    for (let i = 0; i < ctls.length; i++) {
      const c = ctls[i];
      if (c.action && c.id !== 'interact') c.el.classList.toggle('hint', !!prompts[c.action]);
    }
  }

  // ---------------------------------------------------------------- pointers
  function hit(x, y, group) {
    let best = null, bs = 1e9;
    for (let i = 0; i < ctls.length; i++) {
      const c = ctls[i];
      if (!c.vis || c.kind === 'steer' || (group && c.group !== group)) continue;
      let s;
      if (c.hw > 0) {
        const dx = Math.abs(x - c.x) - c.hw, dy = Math.abs(y - c.y) - c.hh;
        s = Math.max(dx, dy);
      } else s = Math.hypot(x - c.x, y - c.y) - c.r;
      if (s <= c.pad && s < bs) { bs = s; best = c; }
    }
    return best;
  }

  const syncSprint = () => bridge.set('sprint', sprintToggle || sprintEdge);

  function pressControl(s, c) {
    s.role = ROLE_BTN; s.ctl = c;
    if (c.pressN++ > 0) return;
    c.el.classList.add('on');
    bridge.vibrate(8);
    if (c.kind === 'toggle') {
      c.toggled = !c.toggled;
      c.el.classList.toggle('tog', c.toggled);
      if (c.id === 'sprint') { sprintToggle = c.toggled; syncSprint(); } else bridge.set(c.action, c.toggled);
    } else if (c.kind === 'pedal') {
      if (c.id === 'gas') ts.gas = true; else ts.brake = true;
    } else if (c.kind === 'axis') ts[c.field] = true;
    else bridge.set(c.action, true);
  }

  function releaseControl(c) {
    if (c.pressN <= 0) return;
    if (--c.pressN > 0) return;
    c.el.classList.remove('on');
    if (c.kind === 'pedal') { if (c.id === 'gas') ts.gas = false; else ts.brake = false; }
    else if (c.kind === 'axis') ts[c.field] = false;
    else if (c.kind === 'hold') bridge.set(c.action, false);
  }

  /** Force a control up (it was hidden or the layout changed) and detach the fingers on it. */
  function dropControl(c) {
    for (let i = 0; i < slots.length; i++) if (slots[i].ctl === c) { slots[i].ctl = null; slots[i].role = ROLE_NONE; }
    c.pressN = 1; releaseControl(c);
  }

  function clearToggle(c) {
    if (!c.toggled) return;
    c.toggled = false; c.el.classList.remove('tog');
    if (c.id === 'sprint') { sprintToggle = false; syncSprint(); } else bridge.set(c.action, false);
  }

  function setPad(x) {
    const right = x >= padMid;
    ts.steer = right ? 1 : -1; ts.steerHeld = true; ts.steerAnalog = false;
    byId.steerL.el.classList.toggle('on', !right);
    byId.steerR.el.classList.toggle('on', right);
  }

  function stickMove(x, y) {
    const R = stick.r;
    let dx = x - stick.x, dy = stick.horizontal ? 0 : y - stick.y;
    let d = Math.hypot(dx, dy);
    if (!stick.fixed && d > R * STICK_FOLLOW) {
      // the base trails the thumb so a drifting hand never loses the stick
      const k = (d - R * STICK_FOLLOW) / d;
      stick.x = clampN(stick.x + dx * k, R * 0.6, W - R * 0.6);
      if (!stick.horizontal) stick.y = clampN(stick.y + dy * k, R * 0.6, H - R * 0.6);
      dx = x - stick.x; dy = stick.horizontal ? 0 : y - stick.y; d = Math.hypot(dx, dy);
    }
    const m = Math.min(1, d / R);
    const inv = d > 1e-4 ? 1 / d : 0;
    stick.kx = dx * inv * m * R; stick.ky = dy * inv * m * R; stick.dirty = true;
    const t = m <= STICK_DEAD ? 0 : (m - STICK_DEAD) / (1 - STICK_DEAD);
    if (stick.horizontal) {
      ts.steer = Math.sign(dx) * Math.pow(t, STEER_EXPO); ts.steerHeld = true; ts.steerAnalog = true;
    } else {
      const out = Math.pow(t, STICK_EXPO);
      ts.moveX = dx * inv * out; ts.moveY = -dy * inv * out;
      ts.stickHeld = t > 0;
      if (mode === 'air') return;              // no sprint edge in the air
      const edge = m >= SPRINT_ON || (sprintEdge && m >= SPRINT_OFF);
      if (edge !== sprintEdge) { sprintEdge = edge; stick.edge = edge; stickEl.classList.toggle('edge', edge); syncSprint(); if (edge) bridge.vibrate(14); }
    }
  }

  function lookMove(x, y) {
    const R = look.r;
    const dx = x - look.x, dy = y - look.y;
    const d = Math.hypot(dx, dy);
    const m = Math.min(1, d / R), inv = d > 1e-4 ? 1 / d : 0;
    look.kx = dx * inv * m * R; look.ky = dy * inv * m * R; look.dirty = true;
    const t = m <= LOOK_DEAD ? 0 : (m - LOOK_DEAD) / (1 - LOOK_DEAD);
    const out = Math.pow(t, LOOK_EXPO);
    ts.lookJX = dx * inv * out; ts.lookJY = dy * inv * out;
  }

  function lookRelease() {
    look.slot = -1; look.kx = 0; look.ky = 0; look.dirty = true;
    lookEl.classList.remove('act');
    ts.lookJX = 0; ts.lookJY = 0;
  }

  function stickRelease() {
    stick.slot = -1;
    stick.x = stick.homeX; stick.y = stick.homeY; stick.kx = 0; stick.ky = 0; stick.dirty = true;
    stickEl.classList.remove('act', 'edge');
    ts.moveX = 0; ts.moveY = 0; ts.stickHeld = false;
    if (stick.horizontal) { ts.steer = 0; ts.steerHeld = false; }
    sprintEdge = false; stick.edge = false;
    clearToggle(byId.sprint);       // sprint lock lasts until the player stops
    syncSprint();
  }

  function freeSlot(s) {
    if (s.role === ROLE_BTN && s.ctl) releaseControl(s.ctl);
    else if (s.role === ROLE_STICK) stickRelease();
    else if (s.role === ROLE_LSTICK) lookRelease();
    else if (s.role === ROLE_ZONE) zoneCall(s.zone, 'up', s.id, s.x + ox, s.y + oy, true);
    else if (s.role === ROLE_PAD) {
      ts.steer = 0; ts.steerHeld = false;
      byId.steerL.el.classList.remove('on'); byId.steerR.el.classList.remove('on');
    }
    s.id = -1; s.role = ROLE_NONE; s.ctl = null; s.zone = null; s.looking = false;
  }

  function findSlot(id) {
    for (let i = 0; i < slots.length; i++) if (slots[i].id === id) return slots[i];
    return null;
  }

  function onDown(e) {
    if (e.pointerType === 'mouse') return;
    if (e.cancelable) e.preventDefault();
    let s = findSlot(e.pointerId);
    if (s) freeSlot(s);
    else s = findSlot(-1);
    if (!s) return;
    const x = e.clientX - ox, y = e.clientY - oy;
    s.id = e.pointerId; s.x = s.sx = x; s.y = s.sy = y; s.looking = false; s.role = ROLE_NONE; s.ctl = null; s.zone = null;
    const playing = mode === 'foot' || mode === 'vehicle' || mode === 'air';
    if (playing && zones.length) {
      const zh = zoneAt(true, e.clientX, e.clientY);
      if (zh) { s.role = ROLE_ZONE; s.zone = zh; zoneCall(zh, 'down', e.pointerId, e.clientX, e.clientY); return; }
    }
    const c = hit(x, y, 0);
    if (c) { pressControl(s, c); return; }
    if (mode !== 'foot' && mode !== 'vehicle' && mode !== 'air') return;
    if (look.vis && look.slot < 0 && Math.hypot(x - look.x, y - look.y) < look.r * 1.25) {
      s.role = ROLE_LSTICK; look.slot = slots.indexOf(s);
      lookEl.classList.add('act');
      bridge.vibrate(6);
      lookMove(x, y);
      return;
    }
    const z = layout.stickZone;
    const inZone = x < z.x + z.w && y > z.y;
    if (inZone && stick.vis && stick.slot < 0) {
      s.role = ROLE_STICK; stick.slot = slots.indexOf(s);
      if (stick.fixed) { stick.x = stick.homeX; stick.y = stick.homeY; }
      else {
        stick.x = clampN(x, stick.r * 0.6, W - stick.r * 0.6);
        stick.y = stick.horizontal ? stick.homeY : clampN(y, stick.r * 0.6, H - stick.r * 0.6);
      }
      stickEl.classList.add('act');
      bridge.vibrate(6);
      stickMove(x, y);
    } else if (inZone && !stick.vis && mode === 'vehicle' && byId.steerL.vis) {
      s.role = ROLE_PAD; setPad(x);
    } else {
      const zl = zones.length ? zoneAt(false, e.clientX, e.clientY) : null;
      if (zl) { s.role = ROLE_ZONE; s.zone = zl; zoneCall(zl, 'down', e.pointerId, e.clientX, e.clientY); }
      else s.role = ROLE_LOOK;
    }
  }

  function onMove(e) {
    const s = findSlot(e.pointerId);
    if (!s) return;
    const x = e.clientX - ox, y = e.clientY - oy;
    const dx = x - s.x, dy = y - s.y;
    s.x = x; s.y = y;
    if (s.role === ROLE_LOOK) { ts.lookDX += dx; ts.lookDY += dy; }
    else if (s.role === ROLE_STICK) stickMove(x, y);
    else if (s.role === ROLE_LSTICK) lookMove(x, y);
    else if (s.role === ROLE_ZONE) zoneCall(s.zone, 'move', s.id, e.clientX, e.clientY);
    else if (s.role === ROLE_PAD) setPad(x);
    else if (s.role === ROLE_BTN && s.ctl) {
      const c = s.ctl;
      if (c.look) {
        if (s.looking) { ts.lookDX += dx; ts.lookDY += dy; }
        else if (Math.hypot(x - s.sx, y - s.sy) > FIRE_LOOK_SLOP) s.looking = true;
      } else if (c.group) {
        const n = hit(x, y, c.group);          // slide the thumb between the pedals
        if (n && n !== c) { releaseControl(c); pressControl(s, n); }
      }
    }
  }

  function onUp(e) {
    const s = findSlot(e.pointerId);
    if (!s) return;
    if (s.role === ROLE_ZONE) {
      const z = s.zone;
      s.role = ROLE_NONE; s.zone = null;
      zoneCall(z, 'up', e.pointerId, e.clientX, e.clientY, e.type !== 'pointerup');
    }
    freeSlot(s);
  }

  const block = (e) => { if (e.cancelable) e.preventDefault(); };

  function releaseAll() {
    for (let i = 0; i < slots.length; i++) if (slots[i].id !== -1 || slots[i].role !== ROLE_NONE) freeSlot(slots[i]);
    for (let i = 0; i < ctls.length; i++) {
      const c = ctls[i];
      if (c.pressN > 0) { c.pressN = 1; releaseControl(c); }
      clearToggle(c);
    }
    if (stick.slot >= 0 || stick.kx !== 0 || stick.ky !== 0) stickRelease();
    if (look.slot >= 0 || look.kx !== 0 || look.ky !== 0) lookRelease();
    ts.moveX = ts.moveY = ts.steer = ts.lookDX = ts.lookDY = ts.lookJX = ts.lookJY = 0;
    ts.steerHeld = false; ts.gas = false; ts.brake = false;
    ts.stickHeld = false; ts.thrUp = false; ts.thrDown = false; ts.rudL = false; ts.rudR = false; ts.abrake = false;
    sprintToggle = false; sprintEdge = false;
  }

  // ---------------------------------------------------------------- state sync
  function sync() {
    const inp = game.input;
    const scheme = inp && !inp.isStub ? inp.scheme : 'touch';
    const ctx = inp && !inp.isStub ? inp.context : 'foot';
    const enabled = inp && !inp.isStub ? inp.enabled !== false : true;
    const show = userVisible && scheme === 'touch' && ctx !== 'menu' && !game.paused;
    const next = !show ? 'off' : ctx === 'cutscene' ? 'cutscene' : !enabled ? 'locked' : ctx;
    const key = next + '|' + (game.settings.steerMode === 'buttons' ? 'b' : 'j') + '|' + setting('touchStick', 'floating') + '|' + setting('touchLook', 'drag');
    if (key === modeKey) return;
    modeKey = key;
    releaseAll();
    mode = next;
    if (!attached) { game.uiRoot.appendChild(root); attached = true; }
    root.classList.toggle('on', mode !== 'off');
    api.visible = mode !== 'off';
    doLayout();
  }

  /** Re-layout if the layer box or the safe-area insets changed ('resize' also fires for render-scale changes: those are ignored). */
  function refresh() {
    if (mode === 'off' || !measure()) return;
    releaseAll();
    doLayout();
  }

  function pollArmed() {
    let a = armedOverride;
    if (a === null) {
      const p = game.player;
      const inv = p && !p.isStub ? p.inventory : null;
      a = inv && typeof inv.current === 'string' ? inv.current !== 'fist' : null;
    }
    if (a !== armed) { armed = a; if (mode !== 'off') applyVisibility(); }
  }

  const tr = (x, y) => `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;

  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onUp);
  root.addEventListener('lostpointercapture', onUp);
  root.addEventListener('contextmenu', block);
  root.addEventListener('touchstart', block, { passive: false });     // iOS: no double-tap / pinch zoom, no emulated mouse
  root.addEventListener('touchmove', block, { passive: false });
  root.addEventListener('gesturestart', block);
  root.addEventListener('dblclick', block);

  const api = {
    root,
    visible: false,
    layout,
    setVisible(v) { userVisible = !!v; sync(); },
    setArmed(v) { armedOverride = v === null || v === undefined ? null : !!v; pollArmed(); },
    refresh,
    sync,
    releaseAll,

    addZone(zone) {
      if (!zone || typeof zone.hit !== 'function') return () => {};
      zones.push(zone);
      return () => {
        for (let i = 0; i < slots.length; i++) if (slots[i].role === ROLE_ZONE && slots[i].zone === zone) freeSlot(slots[i]);
        const i = zones.indexOf(zone);
        if (i >= 0) zones.splice(i, 1);
      };
    },

    rect(id) {
      if (id === 'stick') return { x: stick.x - stick.r, y: stick.y - stick.r, w: stick.r * 2, h: stick.r * 2, cx: stick.x, cy: stick.y, visible: stick.vis && mode !== 'off' };
      if (id === 'look') return { x: look.x - look.r, y: look.y - look.r, w: look.r * 2, h: look.r * 2, cx: look.x, cy: look.y, visible: look.vis && mode !== 'off' };
      const c = byId[id];
      if (!c) return null;
      const hw = c.hw || c.r, hh = c.hh || c.r;
      return { x: c.x - hw, y: c.y - hh, w: hw * 2, h: hh * 2, cx: c.x, cy: c.y, visible: c.vis && mode !== 'off' };
    },

    /** Take over a pointer that went down on the canvas while the layer was still hidden (scheme switch). */
    adopt(e) {
      if (mode === 'off' || !e || e.pointerType === 'mouse') return;
      try { root.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
      onDown(e);
    },

    setPrompt(action, text) {
      prompts[action] = text || null;
      if (mode !== 'off') applyVisibility();
    },

    update(dt) {
      if (mode === 'off') return;
      armedTimer -= dt;
      if (armedTimer <= 0) { armedTimer = 0.3; pollArmed(); }
      if (stick.dirty && stick.vis) {
        stick.dirty = false;
        stickEl.style.transform = tr(stick.x - stick.r, stick.y - stick.r);
        knobEl.style.transform = tr(stick.kx, stick.ky);
      }
      if (look.dirty && look.vis) {
        look.dirty = false;
        lookEl.style.transform = tr(look.x - look.r, look.y - look.r);
        lookKnob.style.transform = tr(look.kx, look.ky);
      }
    },

    dispose() {
      releaseAll();
      root.remove();
      attached = false; mode = 'off'; modeKey = '';
      const stEl = document.getElementById('lodos-touch');
      if (stEl) stEl.remove();
    },
  };
  return api;
}
