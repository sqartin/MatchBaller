// Walk-in shop panel (DOM). Created and driven by gameplay/activities.js — not a registered system.
// Lives in its own #shop-layer (z 27: above HUD / touch / fx, below #menu-layer so the pause menu still covers it).
// Touch: tap a card to select it, tap it again or press the big button to buy. Keyboard: arrows / WASD move, Enter /
// Space / F buy, Backspace closes (Esc opens the pause menu as everywhere). Gamepad: d-pad / stick, A buy, B close.
// Opening sets input context 'menu' (gameplay actions off, touch controls hide) and restores the previous one on close.
//
// API: createShopUI(game) → {
//   open(spec), close(), isOpen, selected (item|null), refresh(), flash(text, ok), update(realDt), dispose() }
//   spec = { kind, title, kicker, accent (css colour), items() → Item[], onBuy(item) → { ok, msg }|bool,
//            onSelect?(item), onClose?() }
//   Item = { id, name, desc, price, priceLabel?, badge?, badgeOn?, action (button label), disabled?, icon?: weapon id | 'burger' |
//            'drink' | 'heart' | 'shield' | 'ammo' | 'shirt', swatch?: [hex,…] }
import { injectCSS } from './theme.js';
import { SHOP_CSS } from './shopStyles.js';
import { h, WEAPON_ICONS, ICONS, sfx, setClass, Txt } from './uiDom.js';

const S = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
const GLYPHS = {
  burger: S('<path d="M4 10a8 5 0 0 1 16 0zM3.5 13h17M4.5 16h15a0 0 0 0 1 0 0 3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3zM8 7.5h.01M12 6.5h.01M15.5 7.8h.01"/>'),
  drink: S('<path d="M7 7h10l-1.2 13H8.2zM7.5 11h9M12 7l2-4.5h3"/>'),
  heart: S('<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10zM12 10.5v5M9.5 13h5"/>'),
  ammo: S('<path d="M6 21V9l2-4 2 4v12zM14 21V9l2-4 2 4v12zM6 12h4M14 12h4"/>'),
  shirt: S('<path d="M9 3.5 4 6l1.5 4.5L8 9.6V21h8V9.6l2.5.9L20 6l-5-2.5a3 3 0 0 1-6 0z"/>'),
  shield: ICONS.shield,
  // leisure venues (gameplay/salon.js)
  scissors: S('<circle cx="6.5" cy="17.5" r="3"/><circle cx="17.5" cy="17.5" r="3"/><path d="M8.7 15.4 18 3.5M15.3 15.4 6 3.5"/>'),
  razor: S('<path d="M4 15.5 15.5 4l4.5 4.5L8.5 20zM15.5 4l-2 6M7 13l4 4"/>'),
  needle: S('<path d="M14 3.5 20.5 10M12 6l6 6-5.5 5.5-6-6zM6.5 11.5 3 21l9.5-3.5"/><path d="M17 2.5v3M21.5 7h-3"/>'),
  laser: S('<path d="M3 12h10M13 8v8l7-4z"/><path d="M5 7.5 7 9M5 16.5 7 15"/>'),
};
const REPEAT_FIRST = 0.38, REPEAT_NEXT = 0.12;
const hex = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');

export function createShopUI(game) {
  let layer = null, root = null, grid = null, msgEl = null, buyBtn = null, walletEl = null, hintsEl = null;
  let spec = null, items = [], cards = [], sel = 0, prevContext = null, msgT = 0, kb = false;
  const walletTxt = { set() {} }, buyTxt = { set() {} };
  const pad = { primed: false, dir: 0, held: 0, a: false, b: false };
  let offMoney = null;

  function ensureLayer() {
    if (layer) return layer;
    injectCSS('lodos-shop', SHOP_CSS);
    const uiRoot = game.uiRoot || document.getElementById('ui-root') || document.body;
    layer = uiRoot.querySelector('#shop-layer');
    if (!layer) { layer = h('div'); layer.id = 'shop-layer'; uiRoot.appendChild(layer); }
    return layer;
  }

  const money = () => { const p = game.player; const m = p && typeof p.money === 'number' ? p.money : 0; return m; };
  const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
  const scheme = () => { const i = game.input; return i && typeof i.scheme === 'string' ? i.scheme : 'keyboard'; };

  function iconFor(it) {
    const box = h('div', 'sh-ico');
    if (Array.isArray(it.swatch)) {
      const sw = h('div', 'sh-sw');
      for (const c of it.swatch) { const i = h('i'); i.style.background = hex(c); sw.appendChild(i); }
      box.appendChild(sw);
    } else if (it.icon && WEAPON_ICONS[it.icon]) box.innerHTML = WEAPON_ICONS[it.icon];
    else if (it.kind === 'weapon' && WEAPON_ICONS.rifle) box.innerHTML = WEAPON_ICONS.rifle;      // new weapon without its own icon yet
    else { box.classList.add('glyph'); box.innerHTML = GLYPHS[it.icon] || GLYPHS.shirt; }
    return box;
  }

  function buildCard(it, i) {
    const b = h('button', 'sh-card');
    b.type = 'button';
    b.appendChild(iconFor(it));
    b.appendChild(h('div', 'sh-name', it.name));
    b.appendChild(h('div', 'sh-desc', it.desc || ''));
    const row = h('div', 'sh-row');
    const price = h('span', 'sh-price'), badge = h('span', 'sh-badge');
    row.appendChild(price); row.appendChild(badge);
    b.appendChild(row);
    b.addEventListener('click', (e) => { e.stopPropagation(); if (sel === i) buy(); else select(i, true); });
    b.addEventListener('pointerdown', () => { kb = false; setClass(root, 'sh-kb', false); });
    return { el: b, price: new Txt(price), priceEl: price, badge: new Txt(badge), badgeEl: badge };
  }

  function open(s) {
    if (!s || typeof s.items !== 'function') return;
    if (spec) close(true);
    spec = s;
    ensureLayer();
    items = s.items() || [];
    root = h('div', 'sh-root');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', s.title || 'Dükkân');
    if (s.accent) root.style.setProperty('--sh-accent', s.accent);
    root.appendChild(h('div', 'sh-scrim'));
    const panel = h('div', 'sh-panel');
    const head = h('div', 'sh-head');
    const titles = h('div', 'sh-titles');
    titles.appendChild(h('div', 'sh-kicker', s.kicker || ''));
    titles.appendChild(h('h2', 'sh-title', s.title || ''));
    walletEl = h('div', 'sh-wallet');
    walletEl.appendChild(h('small', null, 'Cüzdan'));
    const wv = h('span');
    walletEl.appendChild(wv);
    const wt = new Txt(wv); walletTxt.set = (v) => wt.set(v);
    head.appendChild(titles); head.appendChild(walletEl);
    grid = h('div', 'sh-grid');
    grid.setAttribute('role', 'listbox');
    cards = items.map((it, i) => { const c = buildCard(it, i); grid.appendChild(c.el); return c; });
    const foot = h('div', 'sh-foot');
    msgEl = h('div', 'sh-msg');
    msgEl.setAttribute('aria-live', 'polite');
    buyBtn = h('button', 'sh-btn primary');
    buyBtn.type = 'button';
    const bl = h('span'); buyBtn.appendChild(bl);
    const bt = new Txt(bl); buyTxt.set = (v) => bt.set(v);
    buyBtn.addEventListener('click', (e) => { e.stopPropagation(); buy(); });
    const closeBtn = h('button', 'sh-btn');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Çık';
    closeBtn.setAttribute('aria-label', 'Dükkândan çık');
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); sfx(game, 'ui_back'); close(); });
    hintsEl = h('div', 'sh-hints');
    foot.appendChild(msgEl); foot.appendChild(closeBtn); foot.appendChild(buyBtn); foot.appendChild(hintsEl);
    panel.appendChild(head); panel.appendChild(grid); panel.appendChild(foot);
    root.appendChild(panel);
    layer.appendChild(root);
    // input context
    const input = game.input;
    prevContext = input && typeof input.context === 'string' && input.context !== 'menu' ? input.context : null;
    try { if (input && typeof input.setContext === 'function') input.setContext('menu'); } catch (e) { /* optional */ }
    kb = scheme() !== 'touch';
    setClass(root, 'sh-kb', kb);
    pad.primed = false;
    renderHints();
    offMoney = game.events.on('player:money', () => { refresh(); walletEl.classList.remove('sh-tick'); void walletEl.offsetWidth; walletEl.classList.add('sh-tick'); });
    sel = Math.max(0, items.findIndex((it) => it.selected));
    refresh();
    select(sel, false);
    sfx(game, 'ui_confirm', 0.6);
  }

  function renderHints() {
    if (!hintsEl) return;
    const sc = scheme();
    hintsEl.textContent = '';
    if (sc === 'touch') return;
    const pairs = sc === 'gamepad' ? [['D-pad', 'Seç'], ['A', 'Satın al'], ['B', 'Çık']] : [['↑↓←→', 'Seç'], ['Enter', 'Satın al'], ['Geri', 'Çık']];
    for (const [k, t] of pairs) { const s = h('span'); s.appendChild(h('kbd', null, k)); s.appendChild(document.createTextNode(t)); hintsEl.appendChild(s); }
  }

  function close(silent) {
    if (!spec) return;
    const s = spec;
    spec = null;
    if (offMoney) { offMoney(); offMoney = null; }
    const r = root;
    root = null; grid = null; cards = []; items = [];
    if (r) {
      if (document.activeElement && r.contains(document.activeElement)) document.activeElement.blur();
      r.classList.add('sh-out');
      setTimeout(() => r.remove(), 220);
    }
    const input = game.input;
    const ctx = prevContext || (game.player && game.player.inVehicle === true ? 'vehicle' : 'foot');
    prevContext = null;
    const menusOpen = game.ui && game.ui.menus && game.ui.menus.isOpen === true;
    if (!menusOpen) { try { if (input && typeof input.setContext === 'function' && game.mode === 'play') input.setContext(ctx); } catch (e) { /* optional */ } }
    if (typeof s.onClose === 'function') s.onClose(!!silent);
  }

  function select(i, user) {
    if (!cards.length) return;
    i = Math.max(0, Math.min(cards.length - 1, i));
    const changed = i !== sel;
    if (cards[sel]) cards[sel].el.classList.remove('sel');
    sel = i;
    const c = cards[sel];
    c.el.classList.add('sel');
    c.el.setAttribute('aria-selected', 'true');
    if (kb) { try { c.el.focus({ preventScroll: true }); } catch (e) { /* old browsers */ } }
    if (typeof c.el.scrollIntoView === 'function') c.el.scrollIntoView({ block: 'nearest' });
    if (changed && user) sfx(game, 'ui_hover', 0.6);
    syncBuy();
    if (spec && typeof spec.onSelect === 'function') spec.onSelect(items[sel]);
  }

  function syncBuy() {
    const it = items[sel];
    if (!it || !buyBtn) return;
    const poor = !it.disabled && it.price > 0 && money() < it.price;
    buyTxt.set(it.disabled ? (it.action || '—') : it.price > 0 ? `${it.action || 'Satın al'} · ${lira(it.price)}` : (it.action || 'Seç'));
    buyBtn.disabled = !!it.disabled;
    setClass(buyBtn, 'poor', poor);
  }

  function refresh() {
    if (!spec) return;
    const fresh = spec.items() || [];
    const m = money();
    walletTxt.set(lira(m));
    for (let i = 0; i < cards.length && i < fresh.length; i++) {
      const it = fresh[i], c = cards[i];
      items[i] = it;
      c.price.set(typeof it.priceLabel === 'string' ? it.priceLabel : it.price > 0 ? lira(it.price) : 'Ücretsiz');
      setClass(c.priceEl, 'poor', it.price > m && !it.disabled);
      c.badge.set(it.badge || '');
      setClass(c.badgeEl, 'on', !!it.badgeOn);
      setClass(c.el, 'dim', !!it.disabled);
    }
    syncBuy();
  }

  function flash(text, ok) {
    if (!msgEl) return;
    msgEl.textContent = text || '';
    msgEl.className = ok === true ? 'sh-msg ok' : 'sh-msg';
    if (ok === false) { void msgEl.offsetWidth; msgEl.className = 'sh-msg bad'; }
    msgT = 3.5;
  }

  function buy() {
    if (!spec) return;
    const it = items[sel];
    if (!it) return;
    if (it.disabled) { sfx(game, 'ui_back'); flash(it.why || it.action || 'Şu an olmaz.', false); return; }
    let res = null;
    try { res = spec.onBuy(it); } catch (e) { res = { ok: false, msg: 'Kasada bir sorun çıktı.' }; if (game._report) game._report('activities', 'shop', e); }
    if (!spec) return;                       // the purchase closed the shop (e.g. eating)
    const ok = res === true || (res && res.ok === true);
    const msg = res && typeof res === 'object' ? res.msg : null;
    if (msg) flash(msg, ok);
    refresh();
  }

  // ------------------------------------------------------------------ keyboard / gamepad
  function cols() {
    if (cards.length < 2) return 1;
    const top = cards[0].el.offsetTop;
    let n = 0;
    for (const c of cards) { if (c.el.offsetTop !== top) break; n++; }
    return Math.max(1, n);
  }
  function step(dx, dy) {
    kb = true; if (root) setClass(root, 'sh-kb', true);
    const n = cols();
    let i = sel + dx + dy * n;
    if (i < 0) i = dy ? sel : cards.length - 1;
    if (i >= cards.length) i = dy ? cards.length - 1 : 0;
    select(i, true);
  }
  const blocked = () => !spec || (game.ui && game.ui.menus && game.ui.menus.isOpen === true) || game.paused;
  function onKey(e) {
    if (blocked() || e.altKey || e.ctrlKey || e.metaKey) return;
    let used = true;
    switch (e.code) {
      case 'ArrowDown': case 'KeyS': step(0, 1); break;
      case 'ArrowUp': case 'KeyW': step(0, -1); break;
      case 'ArrowLeft': case 'KeyA': step(-1, 0); break;
      case 'ArrowRight': case 'KeyD': step(1, 0); break;
      case 'Enter': case 'NumpadEnter': case 'Space': case 'KeyF': case 'KeyE': if (!e.repeat) buy(); break;
      case 'Backspace': if (!e.repeat) { sfx(game, 'ui_back'); close(); } break;
      default: used = false;
    }
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }
  window.addEventListener('keydown', onKey, true);

  function pollPad(realDt) {
    let gp = null;
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : null;
      if (pads) for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) { gp = pads[i]; break; }
    } catch (e) { gp = null; }
    if (!gp) { pad.primed = false; return; }
    const b = gp.buttons, ax = gp.axes;
    const down = (i) => !!(b[i] && b[i].pressed);
    const ay = +ax[1] || 0, axx = +ax[0] || 0;
    const y = down(13) ? 1 : down(12) ? -1 : Math.abs(ay) > 0.55 ? Math.sign(ay) : 0;
    const x = down(15) ? 1 : down(14) ? -1 : Math.abs(axx) > 0.6 ? Math.sign(axx) : 0;
    const dir = y !== 0 ? y * 2 : x;
    const a = down(0), bb = down(1);
    if (!pad.primed) { pad.primed = true; pad.dir = dir; pad.held = -REPEAT_FIRST; pad.a = a; pad.b = bb; return; }
    const go = (d) => { if (d === 2 || d === -2) step(0, d / 2); else if (d) step(d, 0); };
    if (dir !== pad.dir) { pad.dir = dir; pad.held = 0; go(dir); }
    else if (dir) { pad.held += realDt; if (pad.held >= REPEAT_FIRST) { pad.held -= REPEAT_NEXT; go(dir); } }
    if (a && !pad.a) buy();
    if (bb && !pad.b) { sfx(game, 'ui_back'); close(); }
    pad.a = a; pad.b = bb;
  }

  function update(realDt) {
    if (!spec) return;
    if (msgT > 0) { msgT -= realDt; if (msgT <= 0 && msgEl) { msgEl.textContent = ''; msgEl.className = 'sh-msg'; } }
    if (blocked()) { pad.primed = false; return; }
    // the pause menu restores 'foot' when it closes: take the menu context back while the shop is open
    const input = game.input;
    if (input && input.context !== 'menu' && typeof input.setContext === 'function') { try { input.setContext('menu'); } catch (e) { /* optional */ } }
    pollPad(realDt);
  }

  return {
    open, close, refresh, flash, update,
    get isOpen() { return !!spec; },
    get kind() { return spec ? spec.kind : null; },
    get selected() { return spec ? items[sel] || null : null; },
    get index() { return sel; },
    select(i) { select(i, true); },
    buy,
    get root() { return root; },
    dispose() {
      close(true);
      window.removeEventListener('keydown', onKey, true);
      if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
      layer = null;
    },
  };
}
