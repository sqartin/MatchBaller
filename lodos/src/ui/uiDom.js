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
  fist: S('0 0 64 28', '<path d="M20 9.5c0-2 1.6-3.5 3.6-3.5 1 0 1.9.4 2.5 1 .7-1 1.8-1.6 3.1-1.6 1.4 0 2.6.7 3.3 1.8.6-.5 1.4-.8 2.3-.8 1.6 0 3 1 3.5 2.5.4-.2.9-.3 1.4-.3 2 0 3.5 1.6 3.5 3.6v5.3c0 4.4-3.6 8-8 8h-5.700000000000001c-2.6 0-5-1.200000000000001-6.500000000000002-3.3L18 15.5c-1-1.4-.7-3.3.7-4.300000000000001.4-.3.9-.5 1.3-.6z"/>'),
  pistol: S('0 0 64 28', '<path d="M12 5h36l2 2v5H31.5c-.8 0-1.5.5-1.800000000000001 1.2l-.9 2.3c-.3.9-1.2 1.5-2.2 1.5h-1.5l-1.800000000000001 8.6c-.2.8-.9 1.4-1.8 1.4h-6.2c-1.200000000000001 0-2-1.1-1.800000000000001-2.2L15.6 13H12c-1.1 0-2-.9-2-2V7c0-1.1.9-2 2-2z"/>'),
  smg: S('0 0 64 28', '<path d="M5 8h10V6h30v2h13v3H45v2h-7l1.5 11c.1 1-.6 2-1.7 2h-4.3c-.9 0-1.6-.6-1.800000000000001-1.5L30 14h-6l-1.2 6.4c-.2.9-1 1.6-1.9 1.6h-3.300000000000001c-1.1 0-2-1-1.800000000000001-2.1l.9-5.9H5z"/>'),
  shotgun: S('0 0 64 28', '<path d="M2 9h60v3H40v2h-8l-2.2 2.5c-.4.4-.9.7-1.5.7H20l-9.5 6.5c-.7.5-1.6.5-2.3 0l-4-2.8c-.9-.6-1.100000000000001-1.900000000000001-.4-2.7L9 13H2z"/><rect x="34" y="14" width="14" height="3.4" rx="1.2"/>'),
  rifle: S('0 0 64 28', '<path d="M2 11h7l3-3h28V6h4v2h18v3H46v2h-9l2.3 10.3c.2 1-.5 1.900000000000001-1.5 1.900000000000001h-3.9c-.8 0-1.5-.5-1.7-1.3L30 14h-5l-1 5.2c-.2.9-1 1.6-1.9 1.6h-2.8c-1.100000000000001 0-2-1-1.800000000000001-2.1L18 14h-5l-7 6.3c-.5.5-1.3.6-2 .3L2.900000000000001 20c-.8-.4-1.100000000000001-1.300000000000001-.7-2.1z"/>'),
};

/** Small monochrome glyphs (viewBox 24, stroke = currentColor unless filled). */
const L = (body) => S('0 0 24 24', `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`);
export const ICONS = {
  info: L('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.2v.1"/>'),
  money: L('<path d="M8 4v16M8 4h5a4 4 0 0 1 0 8H8M5 10h9M5 14h9"/>'),
  phone: L('<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.2h2"/>'),
  warn: L('<path d="M12 3.5 22 20H2z"/><path d="M12 10v4.5M12 17.4v.1"/>'),
  mission: L('<path d="M6 21V4M6 4.5c4-2 6 2 12 0v8.5c-6 2-8-2-12 0"/>'),
  wanted: L('<path d="M12 3v3M4.5 7.5l2 2M19.5 7.5l-2 2M9 21l1-9h4l1 9zM7 21h10"/>'),
  car: L('<path d="M3 16v-3l2.2-5.2A2 2 0 0 1 7 6.5h10a2 2 0 0 1 1.8 1.3L21 13v3M3 16h18M6.5 16v2.5M17.5 16v2.5M6 12.5h12"/>'),
  radio: L('<rect x="3" y="9" width="18" height="11" rx="2"/><path d="M7 9 16 4M7.500000000000001 14.5h4"/><circle cx="16" cy="14.5" r="2.2"/>'),
  save: L('<path d="M5 3.5h11l3 3V20.5H5zM8 3.5v5h7v-5M8 20.5v-6h8v6"/>'),
  pin: L('<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  check: L('<path d="m5 12.5 4.5 4.5L19 7.500000000000001"/>'),
  lock: L('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  play: L('<path d="M8 5.5v13l10.5-6.5z"/>'),
  back: L('<path d="M14.5 5 8 12l6.5 7"/>'),
  close: L('<path d="M6 6l12 12M18 6 6 18"/>'),
  hull: L('<path d="M4 13h16l-1.8 5.5H5.8zM7 13V8h6l3 5M10 8V5"/>'),
  plus: L('<path d="M12 6v12M6 12h12"/>'),
  shield: L('<path d="M12 3.5 19 6v6c0 4.2-3 7.2-7 8.5-4-1.3-7-4.3-7-8.5V6z"/>'),
  rotate: L('<rect x="8" y="3" width="8" height="14" rx="1.6" transform="rotate(-90 12 12)"/><path d="M4 7.500000000000001a8 8 0 0 1 6-4M20 16.5a8 8 0 0 1-6 4"/>'),
};
/** Icons accepted by ui.notify({ icon }). */
export const NOTE_ICONS = ['info', 'money', 'phone', 'warn', 'mission', 'wanted', 'car', 'radio', 'save', 'pin', 'check'];

const KEY_HINTS = {
  keyboard: {
    interact: 'F', jump: 'Boşluk', sprint: 'Shift', fire: 'Sol Tık', aim: 'Sağ Tık', reload: 'R', nextWeapon: 'Q', prevWeapon: 'Q',
    horn: 'H', headlights: 'L', radioNext: '.', radioPrev: ',', camera: 'C', lookBack: 'B', pause: 'Esc', map: 'M', skip: 'Enter', handbrake: 'Boşluk',
  },
  gamepad: {
    interact: 'Y', jump: 'A', sprint: 'L3', fire: 'RT', aim: 'LT', reload: 'X', nextWeapon: 'RB', prevWeapon: 'LB',
    horn: 'L3', headlights: 'D↑', radioNext: 'D→', radioPrev: 'D←', camera: 'R3', lookBack: 'R3', pause: 'Start', map: 'Select', skip: 'A', handbrake: 'A',
  },
};

/** Key-cap label for an action on the given scheme ('' on touch: the touch button itself carries the caption). */
export function keyHint(game, action, scheme) {
  if (scheme === 'touch' || !action) return '';
  const input = game.input;
  if (input && !input.isStub && typeof input.hintFor === 'function') {
    try { const v = input.hintFor(action, scheme); if (typeof v === 'string' && v) return v; } catch (e) { /* fall back to the table */ }
  }
  const t = KEY_HINTS[scheme] || KEY_HINTS.keyboard;
  return t[action] || '';
}
