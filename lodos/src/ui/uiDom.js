// UI helpers shared by hud / menus / dialogue / overlays: DOM builders, stub-safe value readers,
// inline SVG icon set, key-hint table. No game state lives here.
// API: h(tag, cls?, text?), frag(html), num(v, def), str(v, def), sfx(game, name), setClass(el, cls, on),
//      Txt (change-detected text node), ICONS, WEAPON_ICONS, NOTE_ICONS, keyHint(game, action, scheme).

/** Create an element. */
export function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}

/** Build the first element of a static (trusted, code-authored) HTML string. */
export function frag(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/** Finite number or default. Stubs return functions / undefined for everything, so every read goes through here. */
export const num = (v, def = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : def);
export const str = (v, def = '') => (typeof v === 'string' ? v : def);

/** One-shot UI sound, safe with a stub / locked audio. */
export function sfx(game, name, volume) {
  try { const a = game.audio; if (a && typeof a.play === 'function') a.play(name, volume === undefined ? undefined : { volume }); } catch (e) { /* audio is optional */ }
}

export function setClass(el, cls, on) {
  if (on) el.classList.add(cls); else el.classList.remove(cls);
}

/** Text node wrapper that touches the DOM only when the value changes. */
export class Txt {
  constructor(el) { this.el = el; this.v = null; }
  set(v) { if (v !== this.v) { this.v = v; this.el.textContent = v; } }
}

const S = (vb, body) => `<svg viewBox="${vb}" aria-hidden="true" focusable="false">${body}</svg>`;

/** Weapon silhouettes (viewBox 64×28, fill = currentColor). */
export const WEAPON_ICONS = {
  fist: S('0 0 64 28', '<path d="M20 9.5c0-2 1.6-3.5 3.6-3.5 1 0 1.9.4 2.5 1 .7-1 1.8-1.6 3.1-1.6 1.4 0 2.6.7 3.3 1.8.6-.5 1.4-.8 2.3-.8 1.6 0 3 1 3.5 2.5.4-.2.9-.3 1.4-.3 2 0 3.5 1.6 3.5 3.6v5.3c0 4.4-3.6 8-8 8h-5.7c-2.6 0-5-1.2-6.5-3.3L18 15.5c-1-1.4-.7-3.3.7-4.3.4-.3.9-.5 1.3-.6z"/>'),
  pistol: S('0 0 64 28', '<path d="M12 5h36l2 2v5H31.5c-.8 0-1.5.5-1.8 1.2l-.9 2.3c-.3.9-1.2 1.5-2.2 1.5h-1.5l-1.8 8.6c-.2.8-.9 1.4-1.8 1.4h-6.2c-1.2 0-2-1.1-1.8-2.2L15.6 13H12c-1.1 0-2-.9-2-2V7c0-1.1.9-2 2-2z"/>'),
  smg: S('0 0 64 28', '<path d="M5 8h10V6h30v2h13v3H45v2h-7l1.5 11c.1 1-.6 2-1.7 2h-4.3c-.9 0-1.6-.6-1.8-1.5L30 14h-6l-1.2 6.4c-.2.9-1 1.6-1.9 1.6h-3.3c-1.1 0-2-1-1.8-2.1l.9-5.9H5z"/>'),
  shotgun: S('0 0 64 28', '<path d="M2 9h60v3H40v2h-8l-2.2 2.5c-.4.4-.9.7-1.5.7H20l-9.5 6.5c-.7.5-1.6.5-2.3 0l-4-2.8c-.9-.6-1.1-1.9-.4-2.7L9 13H2z"/><rect x="34" y="14" width="14" height="3.4" rx="1.2"/>'),
  rifle: S('0 0 64 28', '<path d="M2 11h7l3-3h28V6h4v2h18v3H46v2h-9l2.3 10.3c.2 1-.5 1.9-1.5 1.9h-3.9c-.8 0-1.5-.5-1.7-1.3L30 14h-5l-1 5.2c-.2.9-1 1.6-1.9 1.6h-2.8c-1.1 0-2-1-1.8-2.1L18 14h-5l-7 6.3c-.5.5-1.3.6-2 .3L2.9 20c-.8-.4-1.1-1.3-.7-2.1z"/>'),
  sniper: S('0 0 64 28', '<path d="M1 12h8l2-2h22V8h3v2h27v2.5H41v1.5h-6l1.6 6.8c.2.9-.5 1.7-1.4 1.7h-3c-.7 0-1.3-.5-1.4-1.2L30 15h-6l-.8 3.4c-.2.8-.9 1.3-1.7 1.3H19c-1 0-1.7-.9-1.5-1.8l.7-2.9H12l-7.5 5.2c-.6.4-1.4.3-1.9-.2L1 18.3z"/><rect x="16" y="4" width="16" height="3.4" rx="1.4"/>'),
  rocket: S('0 0 64 28', '<path d="M4 9h40l3-2.5h7c4 0 8 3 9 6.5-1 3.5-5 6.5-9 6.5h-7L44 17H4l-2-2v-4z"/><rect x="18" y="17" width="4" height="8" rx="1"/><rect x="30" y="17" width="4" height="6" rx="1"/><rect x="24" y="4" width="8" height="5" rx="1"/>'),
};

/** Small monochrome glyphs (viewBox 24, stroke = currentColor unless filled). */
// One icon language: 24 grid, 1.8 stroke, square caps, mitred joins (technical, like the chamfered wordmark).
const L = (body) => S('0 0 24 24', `<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter">${body}</g>`);
/** Five-point star (filled with currentColor) for the wanted level. */
export const STAR_SVG = S('0 0 24 24', '<path d="M12 2.4 14.9 8.6l6.7.8-5 4.6 1.4 6.7L12 17.3l-6 3.4 1.4-6.7-5-4.6 6.7-.8z"/>');
export const ICONS = {
  info: L('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.2v.1"/>'),
  money: L('<path d="M9.5 3.5V20c4.6 0 8-3.2 8-8M5.5 11.4l8.5-3.3M5.5 15.4l8.5-3.3"/>'),
  phone: L('<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.2h2"/>'),
  warn: L('<path d="M12 3.5 22 20H2z"/><path d="M12 10v4.5M12 17.4v.1"/>'),
  mission: L('<path d="M6 21V4M6 4.5c4-2 6 2 12 0v8.5c-6 2-8-2-12 0"/>'),
  wanted: L('<path d="M12 3v3M4.5 7.5l2 2M19.5 7.5l-2 2M9 21l1-9h4l1 9zM7 21h10"/>'),
  car: L('<path d="M3 16v-3l2.2-5.2A2 2 0 0 1 7 6.5h10a2 2 0 0 1 1.8 1.3L21 13v3M3 16h18M6.5 16v2.5M17.5 16v2.5M6 12.5h12"/>'),
  radio: L('<rect x="3" y="9" width="18" height="11" rx="2"/><path d="M7 9 16 4M7.5 14.5h4"/><circle cx="16" cy="14.5" r="2.2"/>'),
  save: L('<path d="M5 3.5h11l3 3V20.5H5zM8 3.5v5h7v-5M8 20.5v-6h8v6"/>'),
  pin: L('<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  check: L('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  lock: L('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  play: L('<path d="M8 5.5v13l10.5-6.5z"/>'),
  back: L('<path d="M14.5 5 8 12l6.5 7"/>'),
  close: L('<path d="M6 6l12 12M18 6 6 18"/>'),
  hull: L('<path d="M4 13h16l-1.8 5.5H5.8zM7 13V8h6l3 5M10 8V5"/>'),
  plus: L('<path d="M12 6v12M6 12h12"/>'),
  shield: L('<path d="M12 3.5 19 6v6c0 4.2-3 7.2-7 8.5-4-1.3-7-4.3-7-8.5V6z"/>'),
  star: L('<path d="M12 3.2 14.6 8.8l6.1.7-4.5 4.2 1.2 6.1L12 16.7l-5.4 3.1 1.2-6.1-4.5-4.2 6.1-.7z"/>'),
  display: L('<path d="M3 5h18v11H3zM8.5 20h7M12 16v4"/>'),
  sound: L('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  pad: L('<path d="M7 7.5h10a4.5 4.5 0 0 1 4.4 5.4l-1 4.6a2.2 2.2 0 0 1-3.9.9L14.8 16H9.2l-1.7 2.4a2.2 2.2 0 0 1-3.9-.9l-1-4.6A4.5 4.5 0 0 1 7 7.5zM7.5 10.5v3M6 12h3M15.5 11h.1M17.5 13h.1"/>'),
  flag: L('<path d="M5.5 21V3.5M5.5 4h12l-2.5 4 2.5 4h-12"/>'),
  map: L('<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20"/>'),
  list: L('<path d="M9 6.5h11M9 12h11M9 17.5h11M4 6.5h1M4 12h1M4 17.5h1"/>'),
  gear: L('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M5.5 18.5l2.1-2.1M16.4 7.6l2.1-2.1"/>'),
  code: L('<path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15"/>'),
  exit: L('<path d="M10 4H4v16h6M9 12h11M16 8l4 4-4 4"/>'),
  rotate: L('<rect x="8" y="3" width="8" height="14" rx="1.6" transform="rotate(-90 12 12)"/><path d="M4 7.5a8 8 0 0 1 6-4M20 16.5a8 8 0 0 1-6 4"/>'),
};
/** Icons accepted by ui.notify({ icon }). */
export const NOTE_ICONS = ['info', 'money', 'phone', 'warn', 'mission', 'wanted', 'car', 'radio', 'save', 'pin', 'check'];

const KEY_HINTS = {
  keyboard: {
    interact: 'F', jump: 'Boşluk', sprint: 'Shift', fire: 'Sol Tık', aim: 'Sağ Tık', reload: 'R', nextWeapon: 'Q', prevWeapon: 'Q',
    horn: 'H', headlights: 'L', radioNext: '.', radioPrev: ',', camera: 'C', lookBack: 'B', pause: 'Esc', map: 'M', skip: 'Enter', handbrake: 'Boşluk',
  },
  gamepad: {
    interact: 'Y', jump: 'A', sprint: 'LB', fire: 'RT', aim: 'LT', reload: 'X', nextWeapon: 'D→', prevWeapon: 'D←',
    horn: 'L3', headlights: 'D↓', radioNext: 'D→', radioPrev: 'D←', camera: 'D↑', lookBack: 'R3', pause: 'Start', map: 'Select', skip: 'A', handbrake: 'A',
  },
};

/** Key-cap label for an action on the given scheme ('' on touch: the touch button itself carries the caption). */
export function keyHint(game, action, scheme) {
  if (scheme === 'touch' || !action) return '';
  const input = game.input;
  if (input && !input.isStub && typeof input.keyLabel === 'function' && input.scheme === scheme) {
    try { const v = input.keyLabel(action); if (typeof v === 'string' && v) return v; } catch (e) { /* fall back to the table */ }
  }
  const t = KEY_HINTS[scheme] || KEY_HINTS.keyboard;
  return t[action] || '';
}
