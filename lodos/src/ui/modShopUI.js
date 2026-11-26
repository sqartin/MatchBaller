// DOM for gameplay/modShop.js + property.js (not a registered system).
//   createModShopUI(game) → { open(spec), close(silent?), isOpen, refresh(), flash(text, ok), update(realDt), dispose() }
//     Garage menu ("Kaporta Ustası", San Andreas TransFender style): bottom sheet with a category carousel (pills) and an
//     option carousel (cards: swatch / name / price / Takılı badge), live preview through spec.onSelect, buy button.
//     Touch: tap a pill / card (tap the selected card again = buy). Keyboard: ←→ option, ↑↓ / Q E category, Enter buy,
//     Backspace close (Esc still opens the pause menu). Android back closes it. Sets input context 'menu' while open.
//     spec = { title, kicker, cats: [{ id, name }], options(catId) → Opt[], onSelect(catId, opt), onBuy(catId, opt) →
//              { ok, msg }, onClose(silent) }   Opt = { id, name, price, desc?, color? (hex swatch), equipped?, owned? }
//   createConfirm(game) → { ask({ kicker, title, lines: [string], price?, ok, cancel }) → Promise<bool>, isOpen, close() }
//     modal card (property purchase, sleep); Enter / Space = yes, Backspace = no; context 'menu' while open.
//   createModHud(game) → { setButtons({ nitro: count|null, nitroOn, hydro: bool }, { onNitro, onHydro }), dispose() }
//     round HUD buttons NİTRO (+ charge count) and ZIPLA (hydraulics) on the left edge above the stick; keyboard N / G.
//     Touch reaches them through game.input.touch.addZone (the touch layer sits above the HUD).
import { injectCSS } from './theme.js';
import { h, sfx } from './uiDom.js';

const CSS = `
#mod-layer { position: absolute; inset: 0; z-index: 27; pointer-events: none; }
.ms-root { position: absolute; left: 0; right: 0; bottom: 0; pointer-events: auto; touch-action: none;
  padding: 0 calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad));
  animation: ms-in .26s var(--ease) both; font-family: var(--font-body); }
.ms-root.ms-out { animation: ms-out .18s ease both; pointer-events: none; }
.ms-scrim { position: absolute; inset: -40% 0 0 0; background: linear-gradient(0deg, rgba(7,8,11,.9) 0%, rgba(7,8,11,.72) 55%, rgba(7,8,11,0) 100%); pointer-events: none; }
.ms-panel { position: relative; display: flex; flex-direction: column; gap: clamp(4px, 1vmin, 8px); }
.ms-head { display: flex; align-items: flex-end; gap: 12px; }
.ms-titles { flex: 1 1 auto; min-width: 0; }
.ms-kicker { font-family: var(--font-display); font-weight: 600; font-size: .8em; letter-spacing: .28em; text-transform: uppercase; color: var(--accent); }
.ms-title { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(22px, 5.4vmin, 38px); line-height: .95; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ms-wallet { flex: none; text-align: right; font-family: var(--font-display); font-weight: 700; font-size: clamp(18px, 4.2vmin, 28px); color: var(--money); font-variant-numeric: tabular-nums; line-height: 1; }
.ms-wallet small { display: block; font-family: var(--font-body); font-weight: 500; font-size: .45em; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); margin-bottom: .3em; }
.ms-cats, .ms-opts { display: flex; gap: clamp(4px, 1vmin, 8px); overflow-x: auto; overscroll-behavior: contain; touch-action: pan-x; scrollbar-width: none; scroll-behavior: smooth; padding: 2px 1px; }
.ms-cats::-webkit-scrollbar, .ms-opts::-webkit-scrollbar { display: none; }
.ms-pill { flex: none; appearance: none; min-height: 36px; padding: .3em .9em .35em; border-radius: var(--radius); cursor: pointer; outline: none;
  font-family: var(--font-display); font-weight: 700; font-size: 1em; letter-spacing: .1em; text-transform: uppercase; color: var(--muted);
  background: rgba(236,229,216,.05); border: 1px solid var(--line); }
.ms-pill.sel { color: var(--accent-ink); background: var(--accent); border-color: transparent; }
.ms-card { flex: none; width: clamp(104px, 17vmin, 140px); appearance: none; text-align: left; cursor: pointer; outline: none; color: var(--text); font: inherit; min-height: 44px;
  display: flex; flex-direction: column; gap: 3px; padding: 7px 8px; border-radius: var(--radius); background: var(--panel); border: 1px solid var(--line); transition: border-color .12s, background .12s, transform .1s; }
.ms-card:active { transform: scale(.98); }
.ms-card.sel { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: rgba(226,166,64,.12); }
.ms-sw { height: 14px; border-radius: var(--radius); border: 1px solid rgba(255,255,255,.2); }
.ms-name { font-family: var(--font-display); font-weight: 700; font-size: 1.05em; letter-spacing: .04em; line-height: 1.05; text-transform: uppercase; }
.ms-desc { color: var(--muted); font-size: .76em; line-height: 1.15; min-height: 1.1em; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.ms-row { display: flex; justify-content: space-between; align-items: center; gap: 4px; margin-top: auto; }
.ms-price { font-family: var(--font-display); font-weight: 700; color: var(--money); font-variant-numeric: tabular-nums; }
.ms-price.poor { color: var(--coral); }
.ms-badge { font-family: var(--font-display); font-weight: 700; font-size: .72em; letter-spacing: .12em; text-transform: uppercase; padding: 0 5px; border-radius: var(--radius); background: var(--accent); color: var(--accent-ink); }
.ms-badge:empty { display: none; }
.ms-foot { display: flex; align-items: center; gap: 8px; }
.ms-msg { flex: 1 1 0; min-width: 0; color: var(--muted); font-size: .9em; line-height: 1.2; min-height: 1.2em; }
.ms-msg.ok { color: var(--money); } .ms-msg.bad { color: var(--coral); }
.ms-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: .4em; min-height: 44px; min-width: 64px; padding: .3em 1em .35em; cursor: pointer; outline: none; white-space: nowrap;
  font-family: var(--font-display); font-weight: 700; font-size: 1.1em; letter-spacing: .1em; text-transform: uppercase; color: var(--text);
  background: rgba(236,229,216,.06); border: 1px solid rgba(236,229,216,.3); border-radius: var(--radius); }
.ms-btn.primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
.ms-btn[disabled] { opacity: .45; cursor: default; }
.ms-btn:active { transform: scale(.97); }
.ms-keys { color: var(--muted); font-size: .74em; letter-spacing: .05em; }
.ms-keys kbd { font-family: var(--font-display); font-weight: 700; color: var(--text); border: 1px solid var(--line); border-radius: var(--radius); padding: 0 .3em; margin: 0 .25em 0 .7em; }
@keyframes ms-in { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
@keyframes ms-out { to { opacity: 0; transform: translateY(18px); } }
/* confirm card */
.mc-wrap { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: auto; background: rgba(7,8,11,.45); animation: ms-fade .2s ease both; touch-action: none; }
.mc-card { width: min(92vw, 420px); background: var(--panel); border: 1px solid var(--line); border-top: 2px solid var(--accent); border-radius: var(--radius); box-shadow: var(--shadow);
  padding: clamp(12px, 2.6vmin, 20px); display: flex; flex-direction: column; gap: 8px; }
.mc-kicker { font-family: var(--font-display); font-weight: 600; font-size: .8em; letter-spacing: .28em; text-transform: uppercase; color: var(--accent); }
.mc-title { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(22px, 5vmin, 34px); line-height: 1; letter-spacing: .04em; text-transform: uppercase; }
.mc-line { color: var(--muted); font-size: .95em; line-height: 1.3; }
.mc-price { font-family: var(--font-display); font-weight: 700; font-size: clamp(22px, 5vmin, 32px); color: var(--money); font-variant-numeric: tabular-nums; }
.mc-price.poor { color: var(--coral); }
.mc-btns { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
@keyframes ms-fade { from { opacity: 0; } to { opacity: 1; } }
/* HUD buttons */
#hud-layer .mh-btn { position: absolute; left: calc(var(--safe-l) + var(--pad)); width: 3.9em; height: 3.9em; border-radius: 50%; display: none; flex-direction: column; align-items: center; justify-content: center;
  background: rgba(9,11,14,.66); border: 1.5px solid rgba(236,229,216,.62); color: var(--text); font-family: var(--font-display); font-weight: 700; font-size: 13px; letter-spacing: .1em; pointer-events: auto; }
#hud-layer .mh-btn.on { display: flex; }
#hud-layer .mh-btn b { font-size: 1.5em; line-height: 1; color: var(--accent); }
#hud-layer .mh-btn span { font-size: .7em; }
#hud-layer .mh-btn.hot { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
#hud-layer .mh-btn.hot b { color: var(--accent-ink); }
#hud-layer .mh-n { top: 46%; }
#hud-layer .mh-h { top: calc(46% + 4.5em); }
#ui-root:not(.is-touch) #hud-layer .mh-btn { left: auto; right: calc(var(--safe-r) + var(--pad)); top: auto; }
#ui-root:not(.is-touch) #hud-layer .mh-n { bottom: 9.5em; }
#ui-root:not(.is-touch) #hud-layer .mh-h { bottom: 14.2em; }
`;
const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
const hex = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');

function layerOf(game) {
  injectCSS('lodos-modshop', CSS);
  const root = game.uiRoot || document.getElementById('ui-root') || document.body;
  let l = root.querySelector('#mod-layer');
  if (!l) { l = h('div'); l.id = 'mod-layer'; root.appendChild(l); }
  return l;
}
function menuContext(game, on, prev) {
  const input = game.input;
  try {
    if (on) { const p = input && typeof input.context === 'string' && input.context !== 'menu' ? input.context : null; if (input && input.setContext) input.setContext('menu'); return p; }
    const menusOpen = game.ui && game.ui.menus && game.ui.menus.isOpen === true;
    const ctx = prev || (game.player && game.player.inVehicle === true ? 'vehicle' : 'foot');
    if (!menusOpen && input && input.setContext && game.mode === 'play') input.setContext(ctx);
  } catch (e) { /* optional */ }
  return null;
}
const money = (game) => { const p = game.player; return p && typeof p.money === 'number' ? p.money : 0; };

export function createModShopUI(game) {
  let root = null, spec = null, cats = [], ci = 0, opts = [], oi = 0, prev = null, msgT = 0;
  let catsEl = null, optsEl = null, walletEl = null, msgEl = null, buyBtn = null, offMoney = null, offBack = null;

  function open(s) {
    if (spec) close(true);
    spec = s; cats = s.cats || []; ci = 0; oi = 0;
    const layer = layerOf(game);
    root = h('div', 'ms-root');
    root.appendChild(h('div', 'ms-scrim'));
    const panel = h('div', 'ms-panel');
    const head = h('div', 'ms-head'), titles = h('div', 'ms-titles');
    titles.append(h('div', 'ms-kicker', s.kicker || ''), h('h2', 'ms-title', s.title || 'Kaporta Ustası'));
    walletEl = h('div', 'ms-wallet');
    head.append(titles, walletEl);
    catsEl = h('div', 'ms-cats'); optsEl = h('div', 'ms-opts');
    const foot = h('div', 'ms-foot');
    msgEl = h('div', 'ms-msg');
    const closeBtn = h('button', 'ms-btn', 'Çık'); closeBtn.type = 'button';
    buyBtn = h('button', 'ms-btn primary', 'Satın al'); buyBtn.type = 'button';
    const keys = h('div', 'ms-keys');
    if (!(game.input && game.input.scheme === 'touch')) keys.innerHTML = '<kbd>←→</kbd>Seç<kbd>↑↓</kbd>Bölüm<kbd>Enter</kbd>Al<kbd>Geri</kbd>Çık';
    foot.append(msgEl, keys, closeBtn, buyBtn);
    panel.append(head, catsEl, optsEl, foot);
    root.appendChild(panel);
    layer.appendChild(root);
    catsEl.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { setCat(+b.dataset.c); sfx(game, 'ui_click', 0.5); } });
    optsEl.addEventListener('click', (e) => { const b = e.target.closest('[data-o]'); if (!b) return; const i = +b.dataset.o; if (i === oi) buy(); else { setOpt(i, true); sfx(game, 'ui_click', 0.5); } });
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); sfx(game, 'ui_back'); close(); });
    buyBtn.addEventListener('click', (e) => { e.stopPropagation(); buy(); });
    prev = menuContext(game, true);
    offMoney = game.events.on('player:money', () => renderWallet());
    offBack = game.events.on('app:back', () => { if (spec) close(); });
    renderCats();
    setCat(0);
    sfx(game, 'ui_confirm', 0.6);
  }
  function renderWallet() { if (walletEl) walletEl.innerHTML = `<small>Cüzdan</small>${lira(money(game))}`; }
  function renderCats() {
    catsEl.textContent = '';
    cats.forEach((c, i) => { const b = h('button', 'ms-pill' + (i === ci ? ' sel' : ''), c.name); b.type = 'button'; b.dataset.c = String(i); catsEl.appendChild(b); });
  }
  function setCat(i) {
    if (!spec || !cats.length) return;
    ci = (i + cats.length) % cats.length;
    [...catsEl.children].forEach((b, k) => b.classList.toggle('sel', k === ci));
    const pill = catsEl.children[ci]; if (pill && pill.scrollIntoView) pill.scrollIntoView({ block: 'nearest', inline: 'center' });
    opts = spec.options(cats[ci].id) || [];
    oi = Math.max(0, opts.findIndex((o) => o.equipped));
    renderOpts();
    setOpt(oi, true);
  }
  function renderOpts() {
    optsEl.textContent = '';
    const m = money(game);
    opts.forEach((o, i) => {
      const b = h('button', 'ms-card'); b.type = 'button'; b.dataset.o = String(i);
      if (typeof o.color === 'number') { const sw = h('div', 'ms-sw'); sw.style.background = hex(o.color); b.appendChild(sw); }
      b.appendChild(h('div', 'ms-name', o.name));
      b.appendChild(h('div', 'ms-desc', o.desc || ''));
      const row = h('div', 'ms-row');
      row.appendChild(h('span', 'ms-price' + (!o.equipped && o.price > m ? ' poor' : ''), o.equipped ? '' : o.price > 0 ? lira(o.price) : 'Ücretsiz'));
      row.appendChild(h('span', 'ms-badge', o.equipped ? 'Takılı' : ''));
      b.appendChild(row);
      optsEl.appendChild(b);
    });
    renderWallet();
  }
  function setOpt(i, user) {
    if (!opts.length) { buyBtn.disabled = true; return; }
    oi = Math.max(0, Math.min(opts.length - 1, i));
    [...optsEl.children].forEach((b, k) => b.classList.toggle('sel', k === oi));
    const card = optsEl.children[oi]; if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', inline: 'center' });
    const o = opts[oi];
    buyBtn.disabled = !!o.equipped;
    buyBtn.textContent = o.equipped ? 'Takılı' : o.price > 0 ? `Al · ${lira(o.price)}` : 'Tak';
    if (user && spec && spec.onSelect) { try { spec.onSelect(cats[ci].id, o); } catch (err) { if (game._report) game._report('modShop', 'select', err); } }
  }
  function buy() {
    if (!spec || !opts.length) return;
    const o = opts[oi];
    if (o.equipped) return;
    let r = null;
    try { r = spec.onBuy(cats[ci].id, o); } catch (err) { if (game._report) game._report('modShop', 'buy', err); }
    const ok = r === true || (r && r.ok);
    flash((r && r.msg) || (ok ? 'Takıldı.' : 'Olmadı.'), ok);
    sfx(game, ok ? 'money' : 'ui_back');
    if (ok) { const keep = oi; opts = spec.options(cats[ci].id) || []; renderOpts(); setOpt(keep, false); }
  }
  function flash(text, ok) { if (!msgEl) return; msgEl.textContent = text || ''; msgEl.className = 'ms-msg ' + (ok ? 'ok' : 'bad'); msgT = 3; }
  function close(silent) {
    if (!spec) return;
    const s = spec; spec = null;
    if (offMoney) { offMoney(); offMoney = null; }
    if (offBack) { offBack(); offBack = null; }
    const r = root; root = null;
    if (r) { r.classList.add('ms-out'); setTimeout(() => r.remove(), 200); }
    menuContext(game, false, prev); prev = null;
    if (s.onClose) { try { s.onClose(!!silent); } catch (err) { if (game._report) game._report('modShop', 'close', err); } }
  }
  function onKey(e) {
    if (!spec || e.repeat && !/Arrow/.test(e.code)) return;
    const c = e.code;
    let used = true;
    if (c === 'ArrowRight' || c === 'KeyD') setOpt(oi + 1, true);
    else if (c === 'ArrowLeft' || c === 'KeyA') setOpt(oi - 1, true);
    else if (c === 'ArrowDown' || c === 'KeyE' || c === 'KeyS') setCat(ci + 1);
    else if (c === 'ArrowUp' || c === 'KeyQ' || c === 'KeyW') setCat(ci - 1);
    else if (c === 'Enter' || c === 'Space' || c === 'KeyF') buy();
    else if (c === 'Backspace') close();
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }
  window.addEventListener('keydown', onKey, true);
  return {
    open, close, flash,
    get isOpen() { return !!spec; },
    get category() { return cats[ci] ? cats[ci].id : null; },
    get option() { return opts[oi] || null; },
    selectCategory(id) { const i = cats.findIndex((c) => c.id === id); if (i >= 0) setCat(i); return i >= 0; },
    selectOption(id) { const i = opts.findIndex((o) => o.id === id); if (i >= 0) setOpt(i, true); return i >= 0; },
    buy,
    refresh() { if (spec) { opts = spec.options(cats[ci].id) || []; renderOpts(); setOpt(oi, false); } },
    update(dt) { if (msgT > 0 && (msgT -= dt) <= 0 && msgEl) { msgEl.textContent = ''; msgEl.className = 'ms-msg'; } },
    dispose() { close(true); window.removeEventListener('keydown', onKey, true); },
  };
}

export function createConfirm(game) {
  let wrap = null, done = null, prev = null, offBack = null;
  function finish(v) {
    if (!done) return;
    const d = done; done = null;
    if (offBack) { offBack(); offBack = null; }
    if (wrap) { wrap.remove(); wrap = null; }
    menuContext(game, false, prev); prev = null;
    sfx(game, v ? 'ui_confirm' : 'ui_back');
    d(v);
  }
  function ask(o) {
    if (done) finish(false);
    const layer = layerOf(game);
    wrap = h('div', 'mc-wrap');
    const card = h('div', 'mc-card');
    card.append(h('div', 'mc-kicker', o.kicker || ''), h('h2', 'mc-title', o.title || ''));
    for (const l of o.lines || []) card.appendChild(h('div', 'mc-line', l));
    if (typeof o.price === 'number') card.appendChild(h('div', 'mc-price' + (o.price > money(game) ? ' poor' : ''), lira(o.price)));
    const btns = h('div', 'mc-btns');
    const no = h('button', 'ms-btn', o.cancel || 'Vazgeç'); no.type = 'button';
    const yes = h('button', 'ms-btn primary', o.ok || 'Evet'); yes.type = 'button';
    btns.append(no, yes); card.appendChild(btns); wrap.appendChild(card); layer.appendChild(wrap);
    no.addEventListener('click', (e) => { e.stopPropagation(); finish(false); });
    yes.addEventListener('click', (e) => { e.stopPropagation(); finish(true); });
    wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) finish(false); });
    prev = menuContext(game, true);
    offBack = game.events.on('app:back', () => finish(false));
    sfx(game, 'ui_hover', 0.6);
    return new Promise((r) => { done = r; });
  }
  function onKey(e) {
    if (!done || e.repeat) return;
    if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyF') { e.preventDefault(); e.stopPropagation(); finish(true); }
    else if (e.code === 'Backspace' || e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  }
  window.addEventListener('keydown', onKey, true);
  return {
    ask, get isOpen() { return !!done; },
    answer(v) { finish(!!v); },
    close() { finish(false); },
    dispose() { finish(false); window.removeEventListener('keydown', onKey, true); },
  };
}

export function createModHud(game) {
  const layer = typeof document !== 'undefined' ? (document.getElementById('hud-layer') || game.uiRoot) : null;
  if (!layer) return null;
  injectCSS('lodos-modshop', CSS);
  const mk = (cls, html) => { const e = h('div', 'mh-btn ' + cls); e.innerHTML = html; layer.appendChild(e); return e; };
  const nBtn = mk('mh-n', '<b>0</b><span>NİTRO</span>'), nCount = nBtn.querySelector('b');
  const hBtn = mk('mh-h', '<b>⇅</b><span>ZIPLA</span>');
  let cb = { onNitro: null, onHydro: null }, nShown = false, hShown = false, lastN = -1, hot = false;
  const press = (which) => { if (game.mode !== 'play' || game.paused) return; const f = which === 'n' ? cb.onNitro : cb.onHydro; if (f) { try { f(); } catch (err) { if (game._report) game._report('modShop', 'hud', err); } } };
  nBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); press('n'); });
  hBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); press('h'); });
  function onKey(e) {
    if (e.repeat || (game.input && game.input.context === 'menu')) return;
    if (e.code === 'KeyN' && nShown) press('n');
    else if (e.code === 'KeyG' && hShown) press('h');
  }
  window.addEventListener('keydown', onKey, true);
  // touch: the touch layer sits above the HUD → a 'high' zone over the two buttons
  const rects = [null, null];
  const inside = (r, x, y) => !!r && x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8;
  const zone = {
    high: true,
    hit(x, y) { return (nShown && inside(rects[0], x, y)) || (hShown && inside(rects[1], x, y)); },
    down(id, x, y) { if (nShown && inside(rects[0], x, y)) press('n'); else if (hShown && inside(rects[1], x, y)) press('h'); },
    move() {}, up() {},
  };
  let zoneOff = null, rectT = 0;
  function hook() {
    if (zoneOff) return;
    const t = game.input && !game.input.isStub ? game.input.touch : null;
    if (t && typeof t.addZone === 'function') zoneOff = t.addZone(zone);
  }
  return {
    setButtons(s, callbacks) {
      if (callbacks) cb = callbacks;
      const n = s && typeof s.nitro === 'number' ? s.nitro : null;
      const showN = n !== null, showH = !!(s && s.hydro);
      if (showN !== nShown) { nShown = showN; nBtn.classList.toggle('on', showN); }
      if (showH !== hShown) { hShown = showH; hBtn.classList.toggle('on', showH); }
      if (showN && n !== lastN) { lastN = n; nCount.textContent = String(n); }
      const isHot = !!(s && s.nitroOn);
      if (isHot !== hot) { hot = isHot; nBtn.classList.toggle('hot', hot); }
      if (showN || showH) {
        hook();
        if ((rectT -= 1) <= 0) { rectT = 20; rects[0] = nBtn.getBoundingClientRect(); rects[1] = hBtn.getBoundingClientRect(); }
      }
    },
    get visible() { return { nitro: nShown, hydro: hShown }; },
    dispose() { window.removeEventListener('keydown', onKey, true); if (zoneOff) zoneOff(); nBtn.remove(); hBtn.remove(); },
  };
}
