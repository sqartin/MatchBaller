// On-screen touch controls (#touch-layer inside #ui-root, z-index 20). Created and driven by core/input.js;
// shown only while the active input scheme is 'touch'. One full-screen surface receives every pointer and
// hit-tests the controls itself (generous invisible padding, nearest control wins), so move + look + buttons
// work together with any number of fingers.
//
// Layouts: 'foot' (floating move stick, FIRE / JUMP / SPRINT / AIM / weapon / reload / contextual INTERACT),
// 'vehicle' (steering stick or ◀ ▶ paddles per settings.steerMode, gas / brake pedals, handbrake, exit, horn, camera,
// radio, headlights, drive-by FIRE when armed), 'air' (aircraft: free stick = pitch / roll, throttle up / down
// pedals, FREN wheel brakes, ◀ ▶ rudder, exit, camera, radio, lights), 'cutscene' (GEÇ only), 'locked' (gameplay
// disabled: pause only).
// Look (art direction of ui/theme.js): solid dark plates with 1.5 px bone hairlines and one pictogram each (same stroke
// family as ui/uiDom.js ICONS); the shape says the role: large brass circle = primary (FIRE), circle = action,
// 2 px square = utility, tread plate = pedal (gas brass, brake bone), D = steering paddle. Resting opacity is low and
// comes up on touch; a press fills the plate brass. INTERACT is a plate with a brass key block (pictogram picked from
// the prompt text) + the prompt text, sized to the text, left of AIM (landscape) / above the cluster (portrait).
// The move stick is a thin ring with a dotted sprint band at the rim and a knob whose chevron points along the input;
// in a vehicle it becomes a steering-wheel arc with a grip that rides it.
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
  font-family: var(--font-display); color: var(--text); --tu: 60px;
  --tc-plate: rgba(9, 11, 14, 0.66); --tc-line: rgba(236, 229, 216, 0.62); --tc-line-lo: rgba(236, 229, 216, 0.34);
  --tc-brass-lo: rgba(226, 166, 64, 0.24); }
#touch-layer.on { display: block; }
#touch-layer .tc-probe { position: absolute; visibility: hidden; pointer-events: none; width: 0; height: 0;
  padding: var(--safe-t) var(--safe-r) var(--safe-b) var(--safe-l); }
#touch-layer svg { display: block; overflow: visible; }

/* ---- buttons: solid dark plate, 1.5 px bone hairline, one pictogram. Shape = role:
   circle = action (fire is the large brass one), square = utility, tall tread plate = pedal, D = steering paddle */
#touch-layer .tc-b { position: absolute; left: 0; top: 0; display: none; align-items: center; justify-content: center; flex-direction: column;
  pointer-events: none; color: var(--text); opacity: .8; border-radius: 50%;
  background: var(--tc-plate); border: 1.5px solid var(--tc-line); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.32);
  transition: transform .08s ease-out, opacity .14s ease-out, background-color .08s ease-out, border-color .12s ease-out, color .08s ease-out; }
#touch-layer .tc-b.vis { display: flex; }
#touch-layer .tc-b > svg { width: 44%; height: 44%; flex: none; }
#touch-layer .tc-b .tc-l { font-weight: 600; letter-spacing: .14em; line-height: 1; font-size: max(9px, calc(var(--tu) * .17)); margin-top: .5em;
  color: var(--muted); text-transform: uppercase; white-space: nowrap; }
/* primary: fire / gas / throttle -- brass, larger, inner bezel ring */
#touch-layer .tc-b.pri { border-color: var(--accent); color: var(--accent); opacity: .86; }
#touch-layer .tc-b.pri.ring::before { content: ''; position: absolute; inset: 11%; border-radius: 50%; border: 1px solid rgba(226, 166, 64, 0.34); }
#touch-layer .tc-b.pri > svg { width: 40%; height: 40%; }
/* utility: small squares, quieter */
#touch-layer .tc-b.util { border-radius: var(--radius); border-color: var(--tc-line-lo); opacity: .72; }
#touch-layer .tc-b.util > svg { width: 48%; height: 48%; }
#touch-layer .tc-b.lbl > svg { width: 36%; height: 36%; }
#touch-layer .tc-b.util .tc-l { margin-top: .3em; }
/* pedals: tall plates with tread grooves */
#touch-layer .tc-b.pedal { border-radius: 5px; justify-content: flex-start; padding-top: calc(var(--tu) * .16); }
#touch-layer .tc-b.pedal::before { content: ''; position: absolute; left: 16%; right: 16%; top: 38%; bottom: 12%;
  background: repeating-linear-gradient(180deg, currentColor 0 1.5px, transparent 1.5px 7px); opacity: .32; }
#touch-layer .tc-b.pedal > svg { width: calc(var(--tu) * .36); height: calc(var(--tu) * .36); }
#touch-layer .tc-b.pedal.lbl > svg { width: calc(var(--tu) * .3); height: calc(var(--tu) * .3); }
#touch-layer .tc-b.pedal .tc-l { position: absolute; bottom: 9%; margin: 0; color: inherit; opacity: .9; }
#touch-layer .tc-b.pedal.lbl::before { bottom: 30%; }
/* steering paddles (steerMode 'buttons'): D-shapes facing outwards */
#touch-layer .tc-b.padl { border-radius: 50% 4px 4px 50% / 50% 4px 4px 50%; }
#touch-layer .tc-b.padr { border-radius: 4px 50% 50% 4px / 4px 50% 50% 4px; }
#touch-layer .tc-b.padl > svg, #touch-layer .tc-b.padr > svg { width: 34%; height: 34%; }
#touch-layer .tc-b.util.padl > svg, #touch-layer .tc-b.util.padr > svg { width: 46%; height: 46%; }
/* states: hint (an action waiting), toggled (aim / sprint latched), pressed */
#touch-layer .tc-b.hint { border-color: var(--accent); color: var(--accent); opacity: .92; }
#touch-layer .tc-b.hint::after { content: ''; position: absolute; inset: -5px; border-radius: inherit; border: 1.5px solid var(--accent);
  opacity: 0; animation: tc-pulse 1.6s ease-out infinite; }
#touch-layer .tc-b.tog { border-color: var(--accent); color: var(--accent); background: rgba(38, 28, 10, 0.78); opacity: .95; }
#touch-layer .tc-b.tog::before { content: ''; position: absolute; left: 30%; right: 30%; bottom: 13%; height: 2px; background: var(--accent); }
#touch-layer .tc-b.on { transform: scale(.93); opacity: 1; background: var(--accent); border-color: var(--accent); color: var(--accent-ink); box-shadow: none; }
#touch-layer .tc-b.on .tc-l { color: var(--accent-ink); }
#touch-layer .tc-b.on::before { opacity: .4; border-color: var(--accent-ink); }
/* context action plate (interact / GEÇ): brass key block with the pictogram + short text, like the HUD key prompt */
#touch-layer .tc-b.ctx { flex-direction: row; justify-content: flex-start; border-radius: var(--radius); opacity: .94; padding: 0;
  border-color: var(--accent); overflow: hidden; }
#touch-layer .tc-b.ctx .tc-k { flex: none; display: flex; align-items: center; justify-content: center; height: 100%; aspect-ratio: 1;
  background: var(--accent); color: var(--accent-ink); }
#touch-layer .tc-b.ctx .tc-k svg { width: 52%; height: 52%; }
#touch-layer .tc-b.ctx .tc-x { flex: 1 1 auto; min-width: 0; padding: 0 .9em 0 .75em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-weight: 600; font-size: max(13px, calc(var(--tu) * .27)); letter-spacing: .1em; text-transform: uppercase; color: var(--text); line-height: 1.4; }
#touch-layer .tc-b.ctx.on { background: var(--accent); }
#touch-layer .tc-b.ctx.on .tc-x { color: var(--accent-ink); }
#touch-layer #tc-interact.vis { animation: tc-in .2s var(--ease) both; }
/* caption beside the vehicle exit button (prompt text) */
#touch-layer .tc-cap { position: absolute; right: 100%; top: 50%; transform: translate(-8px, -50%); white-space: nowrap; pointer-events: none;
  padding: .42em .7em .4em; border-radius: var(--radius); font-weight: 600; letter-spacing: .12em; text-transform: uppercase; line-height: 1;
  font-size: max(11px, calc(var(--tu) * .21)); color: var(--text); background: rgba(9, 11, 14, 0.82); border-left: 2px solid var(--accent); display: none; }
#touch-layer .tc-cap.vis { display: block; }
@keyframes tc-in { from { transform: translateX(10px); opacity: 0; } to { transform: none; opacity: .94; } }
@keyframes tc-pulse { 0% { transform: scale(.94); opacity: .7; } 100% { transform: scale(1.16); opacity: 0; } }

/* ---- sticks: thin ring + solid knob. Move stick: dotted sprint band at the rim, chevron on the knob points where you go.
   Vehicle: the ring becomes a steering-wheel arc and the knob a grip that rides it. */
#touch-layer .tc-stick { position: absolute; left: 0; top: 0; display: none; pointer-events: none; opacity: .62;
  transition: opacity .16s ease-out; will-change: transform; color: var(--text); }
#touch-layer .tc-stick.vis { display: block; }
#touch-layer .tc-stick.act { opacity: 1; }
#touch-layer .tc-stick > svg { position: absolute; inset: 0; width: 100%; height: 100%; }
#touch-layer .tc-stick .tc-rim { fill: rgba(9, 11, 14, 0.22); stroke: var(--tc-line); stroke-width: 1.5; }
#touch-layer .tc-stick .tc-band { fill: none; stroke: var(--tc-line-lo); stroke-width: 4; stroke-dasharray: 1.2 4.2; transition: stroke .12s ease-out; }
#touch-layer .tc-stick .tc-run { fill: none; stroke: var(--tc-line-lo); stroke-width: 1.5; stroke-linecap: square; stroke-linejoin: miter; transition: stroke .12s ease-out; }
#touch-layer .tc-stick .tc-arc, #touch-layer .tc-stick .tc-tick { display: none; fill: none; stroke: var(--tc-line); stroke-width: 1.5; stroke-linecap: square; }
#touch-layer .tc-stick .tc-tick { stroke: var(--tc-line-lo); }
#touch-layer .tc-stick.edge .tc-band { stroke: var(--accent); }
#touch-layer .tc-stick.edge .tc-run { stroke: var(--accent); }
#touch-layer .tc-stick.h .tc-rim, #touch-layer .tc-stick.h .tc-band, #touch-layer .tc-stick.h .tc-run { display: none; }
#touch-layer .tc-stick.h .tc-arc, #touch-layer .tc-stick.h .tc-tick { display: inline; }
#touch-layer .tc-knob { position: absolute; left: 50%; top: 50%; border-radius: 50%; will-change: transform;
  display: flex; align-items: center; justify-content: center; color: var(--text);
  background: rgba(14, 16, 20, 0.86); border: 1.5px solid var(--text); box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4); }
#touch-layer .tc-knob::after { content: ''; position: absolute; width: 4px; height: 4px; background: currentColor; }
#touch-layer .tc-knob .tc-chev { position: absolute; inset: 0; opacity: 0; transition: opacity .1s ease-out; }
#touch-layer .tc-knob .tc-chev svg { position: absolute; left: 50%; top: -6%; width: 44%; height: 44%; margin-left: -22%; }
#touch-layer .tc-stick.act .tc-knob .tc-chev.go { opacity: 1; }
#touch-layer .tc-stick.act .tc-knob { border-color: var(--accent); color: var(--accent); }
#touch-layer .tc-stick.h .tc-knob { border-radius: var(--radius); }
#touch-layer .tc-stick.h .tc-knob::after { width: 2px; height: 44%; }
#touch-layer .tc-stick.look .tc-band, #touch-layer .tc-stick.look .tc-run { display: none; }
#touch-layer .tc-stick.look .tc-rim { stroke: var(--tc-line-lo); }
#touch-layer .tc-stick .tc-eye { position: absolute; left: 50%; top: 9%; width: 20%; height: 20%; margin-left: -10%; color: var(--tc-line-lo); }
#touch-layer .tc-stick.look .tc-knob::after { border-radius: 50%; width: 6px; height: 6px; }
@media (prefers-reduced-motion: reduce) {
  #touch-layer .tc-b, #touch-layer .tc-stick { transition: none; }
  #touch-layer .tc-b.on { transform: none; }
  #touch-layer #tc-interact.vis, #touch-layer .tc-b.hint::after { animation: none; }
}
`;

// One pictogram language with ui/uiDom.js ICONS: 24 grid, square caps, mitred joins, a single stroke weight.
const svg = (inner, sw = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${inner}</svg>`;
const ICON = {
  fire: svg('<circle cx="12" cy="12" r="6.5"/><path d="M12 1.8v5.4M12 16.8v5.4M1.8 12h5.4M16.8 12h5.4"/><rect x="11" y="11" width="2" height="2" fill="currentColor" stroke="none"/>', 2.1),
  aim: svg('<path d="M3.5 8.5v-5h5M15.5 3.5h5v5M20.5 15.5v5h-5M8.5 20.5h-5v-5"/><circle cx="12" cy="12" r="3"/>'),
  jump: svg('<circle cx="12" cy="3.9" r="1.7" fill="currentColor" stroke="none"/><path d="M6.5 6.8 12 9.6l5.5-2.8M12 9.6v4.6M12 14.2l-3.6 2.2 1.2 3.6M12 14.2l3.6 2.2-1.2 3.6M4 22.5h4M16 22.5h4"/>', 1.9),
  sprint: svg('<circle cx="15.6" cy="4.4" r="1.6" fill="currentColor" stroke="none"/><path d="M7.5 10.5 10.5 8h4l2 3 2.5 1M13.8 8.2 11.5 13.5l3.5 2.6-.8 4.9M11.5 13.5l-1.8 3.6-4.4.4"/>', 1.9),
  weapon: svg('<path d="M3.5 8.5h14l-3-3M20.5 15.5h-14l3 3"/>'),
  reload: svg('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 3.5v4.5H15"/>'),
  enter: svg('<path d="M13.5 3.5h7v17h-7M3.5 12h10M9.5 8l4 4-4 4"/>'),
  exit: svg('<path d="M10.5 3.5h-7v17h7M9.5 12h11M16.5 8l4 4-4 4"/>'),
  talk: svg('<path d="M3.5 4.5h17v11.5h-9.5l-4.5 4v-4h-3z"/><path d="M7.5 10.2h.1M12 10.2h.1M16.5 10.2h.1"/>', 2.2),
  door: svg('<path d="M5.5 20.5v-17h13v17M3 20.5h18M14.5 12.5h.1"/>'),
  hand: svg('<path d="M9.5 13V4.8a1.6 1.6 0 0 1 3.2 0V11l5.2 1.4c1 .3 1.6 1.2 1.5 2.2l-.7 5.9H11l-4.6-5.2a1.5 1.5 0 0 1 2.1-2.1z"/>', 1.9),
  horn: svg('<path d="M3.5 9.5h3.5L12 5.5v13l-5-4H3.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>', 1.9),
  camera: svg('<path d="M3.5 7.5h4l1.5-2.5h6l1.5 2.5h4v12h-17z"/><circle cx="12" cy="13" r="3.3"/>', 1.9),
  radio: svg('<path d="M8.5 17.5v-12l12-2v12"/><circle cx="6" cy="17.5" r="2.5"/><circle cx="18" cy="15.5" r="2.5"/>', 1.9),
  lights: svg('<path d="M11.5 5.5c-4.4 0-7 2.9-7 6.5s2.6 6.5 7 6.5zM15.5 7.5h5M15.5 12h5M15.5 16.5h5"/>', 1.9),
  handbrake: svg('<circle cx="12" cy="12" r="6"/><path d="M10.4 15.3V8.7h2.2a1.8 1.8 0 0 1 0 3.6h-2.2M4.6 5.5a9.6 9.6 0 0 0 0 13M19.4 5.5a9.6 9.6 0 0 1 0 13"/>', 1.8),
  gas: svg('<path d="M5 11.5l7-7 7 7M5 19l7-7 7 7"/>', 2.4),
  brake: svg('<path d="M5 5l7 7 7-7M5 12.5l7 7 7-7"/>', 2.4),
  thrUp: svg('<path d="M12 20V5M5.5 11.5 12 5l6.5 6.5"/>', 2.4),
  thrDown: svg('<path d="M12 4v15M5.5 12.5 12 19l6.5-6.5"/>', 2.4),
  pause: svg('<path d="M9 6v12M15 6v12"/>', 2.6),
  skip: svg('<path d="M4.5 6l6 6-6 6M11.5 6l6 6-6 6M20.5 5.5v13"/>', 2.2),
  left: svg('<path d="M15 4.5 7.5 12l7.5 7.5"/>', 2.6),
  right: svg('<path d="M9 4.5l7.5 7.5L9 19.5"/>', 2.6),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>', 1.8),
  chev: svg('<path d="M4 15l8-8 8 8"/>', 3),
};
/** Pictogram for the contextual action plate, picked from the prompt text (Turkish). */
function ctxIcon(text) {
  const t = String(text || '').toLocaleLowerCase('tr');
  if (/konuş|sor|dinle|selam|anlaş/.test(t)) return 'talk';
  if (/bin|sür|uça|tekne|motor/.test(t)) return 'enter';
  if (/araçtan|(^|\s)in(\s|$)|çık|ayrıl/.test(t)) return 'exit';
  if (/gir|dükkan|mağaza|kapı|içeri/.test(t)) return 'door';
  return 'hand';
}

// id, action, kind (hold | toggle | pedal | steer | axis), classes, icon, label (short tag, only where the pictogram is not enough)
const DEFS = [
  ['fire', 'fire', 'hold', 'pri ring', 'fire', ''],
  ['jump', 'jump', 'hold', '', 'jump', ''],
  ['sprint', 'sprint', 'toggle', '', 'sprint', ''],
  ['aim', 'aim', 'toggle', '', 'aim', ''],
  ['weapon', 'nextWeapon', 'hold', 'util', 'weapon', ''],
  ['reload', 'reload', 'hold', 'util', 'reload', ''],
  ['interact', 'interact', 'hold', 'ctx', 'enter', ''],
  ['gas', '', 'pedal', 'pedal pri', 'gas', ''],
  ['brake', '', 'pedal', 'pedal', 'brake', ''],
  ['handbrake', 'handbrake', 'hold', '', 'handbrake', ''],
  ['vfire', 'fire', 'hold', 'pri', 'fire', ''],
  ['exit', 'interact', 'hold', 'util', 'exit', ''],
  ['horn', 'horn', 'hold', 'util', 'horn', ''],
  ['camera', 'camera', 'hold', 'util', 'camera', ''],
  ['radio', 'radioNext', 'hold', 'util', 'radio', ''],
  ['lights', 'headlights', 'hold', 'util', 'lights', ''],
  ['pause', 'pause', 'hold', 'util', 'pause', ''],
  ['skip', 'skip', 'hold', 'ctx', 'skip', 'GEÇ'],
  ['steerL', '', 'steer', 'padl', 'left', ''],
  ['steerR', '', 'steer', 'padr', 'right', ''],
  // air (kind 'axis': the button writes ts[field])
  ['thrUp', 'thrUp', 'axis', 'pedal pri lbl', 'thrUp', 'GAZ +'],
  ['thrDown', 'thrDown', 'axis', 'pedal lbl', 'thrDown', 'GAZ −'],
  ['abrake', 'abrake', 'axis', 'lbl', 'handbrake', 'FREN'],
  ['rudL', 'rudL', 'axis', 'util padl', 'left', ''],
  ['rudR', 'rudR', 'axis', 'util padr', 'right', ''],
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

  // ---- stick (one SVG: rim + sprint band + run mark for walking, wheel arc + ticks for steering)
  const ARC_R = 1.6;                                   // steering arc radius, in stick radii
  const arcY = (x) => ARC_R * 50 - Math.sqrt(ARC_R * ARC_R * 2500 - x * x);
  let arcTicks = '';
  for (const tx of [-50, -25, 25, 50]) {
    const a = Math.asin(tx / (ARC_R * 50)), y = arcY(tx), l = Math.abs(tx) === 50 ? 9 : 5;
    arcTicks += `M${(tx - Math.sin(a) * l).toFixed(1)} ${(y - Math.cos(a) * l).toFixed(1)}L${(tx + Math.sin(a) * 2).toFixed(1)} ${(y + Math.cos(a) * 2).toFixed(1)}`;
  }
  const NS = 'vector-effect="non-scaling-stroke"';
  const stickSvg = (move) => `<svg viewBox="-50 -50 100 100" aria-hidden="true"><circle class="tc-rim" r="49" ${NS}/>` +
    (move ? `<circle class="tc-band" r="44.5"/><path class="tc-run" ${NS} d="M-5 -31l5-5 5 5M-5 -25l5-5 5 5"/>` +
      `<path class="tc-arc bg" d="M-50 ${arcY(50).toFixed(2)}A${ARC_R * 50} ${ARC_R * 50} 0 0 1 50 ${arcY(50).toFixed(2)}" style="stroke:rgba(9,11,14,.4);stroke-width:10"/>` +
      `<path class="tc-arc" ${NS} d="M-50 ${arcY(50).toFixed(2)}A${ARC_R * 50} ${ARC_R * 50} 0 0 1 50 ${arcY(50).toFixed(2)}"/>` +
      `<path class="tc-tick" ${NS} d="M0 -13V-7${arcTicks}"/>` : '') + '</svg>';
  const stickEl = document.createElement('div');
  stickEl.className = 'tc-stick';
  stickEl.innerHTML = `${stickSvg(true)}<div class="tc-knob"><div class="tc-chev">${ICON.chev}</div></div>`;
  const knobEl = stickEl.lastChild, chevEl = knobEl.firstChild;
  root.appendChild(stickEl);
  const stick = { x: 0, y: 0, homeX: 0, homeY: 0, r: 60, kx: 0, ky: 0, slot: -1, horizontal: false, dirty: true, edge: false, vis: false, fixed: false, go: false };
  // right-hand look stick (settings.touchLook === 'joystick')
  const lookEl = document.createElement('div');
  lookEl.className = 'tc-stick look';
  lookEl.innerHTML = `${stickSvg(false)}<div class="tc-eye">${ICON.eye}</div><div class="tc-knob"></div>`;
  const lookKnob = lookEl.lastChild;
  root.appendChild(lookEl);
  const look = { x: 0, y: 0, r: 50, kx: 0, ky: 0, slot: -1, dirty: true, vis: false };

  // ---- buttons
  const ctls = [], byId = Object.create(null);
  for (const [id, action, kind, cls, icon, label] of DEFS) {
    const el = document.createElement('div');
    el.id = 'tc-' + id;
    el.className = 'tc-b' + (cls ? ' ' + cls : '');
    el.innerHTML = cls.indexOf('ctx') >= 0 ? `<span class="tc-k">${ICON[icon]}</span><span class="tc-x">${label}</span>`
      : ICON[icon] + (label ? `<span class="tc-l">${label}</span>` : '');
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
  mkCap(byId.exit, 'side');
  mkCap(byId.jump, 'side');
  const ctxKey = byId.interact.el.firstChild, ctxTxt = byId.interact.el.lastChild;
  let ctxText = '', ctxIco = 'enter';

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
  const ctxA = { right: 0, cy: 0, h: 44, minX: 0, fs: 14 };       // contextual action plate anchor (foot layout)

  // ---------------------------------------------------------------- layout
  function place(c, x, y, d, pad) {
    c.x = x; c.y = y; c.r = d / 2; c.pad = Math.max(pad, 31 - c.r);   // never less than a 62 px hit target (nearest control wins)
    c.hw = 0; c.hh = 0; c.placed = true;
    const s = c.el.style;
    s.width = s.height = d.toFixed(1) + 'px';
    s.left = (x - d / 2).toFixed(1) + 'px'; s.top = (y - d / 2).toFixed(1) + 'px';
  }

  /** Rectangular control (pedals, action plates): hit-tested as a box (hw / hh). */
  function placeRect(c, x, y, w, h, pad) {
    c.x = x; c.y = y; c.r = Math.min(w, h) / 2; c.hw = w / 2; c.hh = h / 2; c.pad = Math.max(pad, 31 - c.r); c.placed = true;
    const s = c.el.style;
    s.width = w.toFixed(1) + 'px'; s.height = h.toFixed(1) + 'px';
    s.left = (x - w / 2).toFixed(1) + 'px'; s.top = (y - h / 2).toFixed(1) + 'px';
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
      pol(byId.weapon, 4.32, portrait ? 60 : 33, S, padS);
      pol(byId.reload, 4.32, portrait ? 78 : 57, S, padS);
      // contextual action plate: just left of AIM at thumb height (landscape) / right-aligned above the cluster (portrait);
      // its width follows the prompt text (applyVisibility → placeCtx)
      const ch = clampN(u * 0.8, 40, 58), a = byId.aim;
      if (!portrait) {
        ctxA.right = a.x - a.r - Math.max(10, u * 0.22); ctxA.cy = Math.min(a.y, H - sb - m - ch / 2);
      } else {
        let top = 1e9;
        for (const c of [byId.fire, byId.aim, byId.sprint, byId.jump, byId.weapon, byId.reload]) top = Math.min(top, c.y - c.r);
        ctxA.right = W - sr - m; ctxA.cy = top - Math.max(12, u * 0.24) - ch / 2;
      }
      // minX keeps the plate clear of the resting move stick
      ctxA.h = ch; ctxA.minX = portrait ? sl + m : sl + m + u * 1.08 * 2 + u * 0.42 + 10; ctxA.fs = Math.max(13, u * 0.27);
      byId.interact.placed = true; ctxText = '\u0000';      // force a re-fit
    } else if (mode === 'vehicle') {
      placeRect(byId.gas, px - 1.2 * u, py - 0.94 * u, u * 1.04, u * 1.3, padM);
      placeRect(byId.brake, px - 2.95 * u, py - 0.8 * u, u * 1.3, u * 1.0, padM);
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
      placeRect(byId.thrUp, px - 1.2 * u, py - 0.94 * u, u * 1.04, u * 1.3, padM);
      placeRect(byId.thrDown, px - 2.95 * u, py - 0.8 * u, u * 1.3, u * 1.0, padM);
      pol(byId.abrake, 3.05, 50, M, padM);
      pol(byId.camera, 3.05, 76, S, padS);
      if (portrait) {
        place(byId.rudL, px - 4.0 * u, py - 2.0 * u, S, padS);     // rudder paddles side by side above the pedals
        place(byId.rudR, px - 3.1 * u, py - 2.0 * u, S, padS);
        pol(byId.exit, 4.42, 52, S, padS);
        pol(byId.radio, 4.42, 68, S, padS);
      } else {
        // rudder: a pair of paddles on the bottom row, left of the throttle-down pedal
        place(byId.rudR, px - 4.3 * u, py - 0.8 * u, S, padS);
        place(byId.rudL, px - 5.22 * u, py - 0.8 * u, S, padS);
        pol(byId.exit, 4.42, 30, S, padS);
        pol(byId.radio, 4.42, 47, S, padS);
        pol(byId.lights, 4.42, 64, S, padS);
        if (byId.lights.y - S / 2 < st + 84) byId.lights.placed = false;
      }
    } else if (mode === 'cutscene') {
      const c = byId.skip, w = u * 2.3, h = Math.max(48, u * 0.86);
      c.x = W - sr - m - w / 2 - 4; c.y = H - sb - m - h / 2 - 4; c.r = h / 2; c.pad = 12; c.hw = w / 2; c.hh = h / 2; c.placed = true;
      const s = c.el.style;
      s.width = w.toFixed(1) + 'px'; s.height = h.toFixed(1) + 'px'; s.left = (c.x - w / 2).toFixed(1) + 'px'; s.top = (c.y - h / 2).toFixed(1) + 'px';
    }
    if (mode !== 'cutscene') {
      const d = clampN(u * 0.64, 36, 44);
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
      const d = stick.r * 2, k = u * 0.78;
      const kw = stick.horizontal ? k * 0.56 : k, kh = stick.horizontal ? k * 1.0 : k;
      stickEl.style.width = stickEl.style.height = d.toFixed(1) + 'px';
      knobEl.style.width = kw.toFixed(1) + 'px'; knobEl.style.height = kh.toFixed(1) + 'px';
      knobEl.style.margin = (-kh / 2).toFixed(1) + 'px 0 0 ' + (-kw / 2).toFixed(1) + 'px';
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
        if (!c.placed || c.kind === 'steer' || c.id === 'pause' || c.id === 'interact') continue;
        if (c.y + c.r > H - safeB - m - r * 2.4) minX = Math.min(minX, c.x - c.r - c.pad);
      }
      x = Math.min(minX - r - 8, W * 0.66);
      x = Math.max(x, layout.stickZone.w + r + 4);
      y = H - safeB - m - r - u * 0.18;
    } else {
      let minY = H - safeB;
      for (let i = 0; i < ctls.length; i++) {
        const c = ctls[i];
        if (!c.placed || c.kind === 'steer' || c.id === 'pause' || c.id === 'interact') continue;
        if (c.x + c.r > W - safeR - r * 2.6) minY = Math.min(minY, c.y - c.r - c.pad);
      }
      x = W - safeR - m - r - u * 0.1;
      y = Math.max(safeT + 150 + r, minY - r - 10);
    }
    look.r = r; look.x = x; look.y = y; look.vis = true; look.dirty = true; look.kx = look.ky = 0;
    if (mode === 'foot') {     // the action plate moves off the look stick: above it (landscape) / beside it (portrait)
      if (!portrait) { ctxA.right = x + r; ctxA.cy = y - r - 12 - ctxA.h / 2; }
      else { ctxA.right = x - r - 12; ctxA.cy = y; }
    }
    const d = r * 2, k = r * 0.74;
    lookEl.style.width = lookEl.style.height = d.toFixed(1) + 'px';
    lookKnob.style.width = lookKnob.style.height = k.toFixed(1) + 'px';
    lookKnob.style.margin = (-k / 2).toFixed(1) + 'px 0 0 ' + (-k / 2).toFixed(1) + 'px';
  }

  function setting(key, def) {
    const v = game.settings ? game.settings[key] : undefined;
    return v === undefined || v === null ? def : v;
  }

  /** Size the contextual action plate to its text (only when the prompt text or the layout changes). */
  function placeCtx(text) {
    ctxText = text;
    const ico = ctxIcon(text);
    if (ico !== ctxIco) { ctxIco = ico; ctxKey.innerHTML = ICON[ico]; }
    ctxTxt.textContent = text.toLocaleUpperCase('tr');
    // natural width, measured once per prompt change (shrink-to-fit with the width cleared)
    const el = byId.interact.el, h = ctxA.h;
    el.style.width = ''; el.style.left = '0px'; el.style.height = h.toFixed(1) + 'px';
    el.classList.add('vis');
    const nat = el.offsetWidth || (h + ctxA.fs * 1.75 + text.length * ctxA.fs * 0.62);
    const w = Math.max(h * 2.2, Math.min(ctxA.right - ctxA.minX, nat + 2));
    placeRect(byId.interact, ctxA.right - w / 2, ctxA.cy, w, h, 10);
  }

  /** Dynamic visibility on top of the layout (prompt, armed). Also measures the right-hand cluster. */
  function applyVisibility() {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const it = prompts.interact || null;
    if (it && byId.interact.placed && it !== ctxText) placeCtx(it);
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
    byId.exit.cap.textContent = it || '';
    byId.exit.cap.classList.toggle('vis', !!it && byId.exit.vis);
    const jt = prompts.jump || null;                       // e.g. "Tırman" while a swimmer can climb out
    if (byId.jump.cap.textContent !== (jt || '')) byId.jump.cap.textContent = jt || '';
    byId.jump.cap.classList.toggle('vis', !!jt && byId.jump.vis);
    for (let i = 0; i < ctls.length; i++) {
      const c = ctls[i];
      if (c.action && c.id !== 'interact' && c.id !== 'skip') c.el.classList.toggle('hint', !!prompts[c.action]);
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
        if (stick.horizontal) {
          // the grip rides the steering-wheel arc and leans with it
          const ra = ARC_R * stick.r, kx = clampN(stick.kx, -stick.r, stick.r);
          knobEl.style.transform = tr(kx, ra - Math.sqrt(ra * ra - kx * kx)) + ` rotate(${(Math.asin(kx / ra) / DEG).toFixed(1)}deg)`;
        } else {
          knobEl.style.transform = tr(stick.kx, stick.ky);
          const go = stick.kx * stick.kx + stick.ky * stick.ky > stick.r * stick.r * STICK_DEAD * STICK_DEAD;
          if (go !== stick.go) { stick.go = go; chevEl.classList.toggle('go', go); }
          if (go) chevEl.style.transform = `rotate(${(Math.atan2(stick.ky, stick.kx) / DEG + 90).toFixed(0)}deg)`;
        }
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
