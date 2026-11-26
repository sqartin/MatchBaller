// Dating panels (DOM) for gameplay/dating.js: phone call card, meal / drink choice card, the dance rhythm minigame.
// Layer #date-layer (z 28). Choice + dance set input context 'menu' while open; the call card does not (you can keep
// driving and tap it).
//   createDatingUI(game) → {
//     call({ who, text, onAnswer(bool) }) / hangUp(), callOpen,
//     choose({ title, sub, hint, options: [{ id, name, desc, price }], onPick(option|null) }) → bool, chooseOpen,
//     dance({ who, seconds?, onDone(score 0..1) }) → bool, danceOpen, danceSim(accuracy 0..1) (finish now — tests),
//     pick(id) (choose an option programmatically), close(), update(realDt), dispose() }
import { injectCSS } from './theme.js';
import { h, sfx } from './uiDom.js';

const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
const CSS = `
#date-layer { position: absolute; inset: 0; z-index: 28; pointer-events: none; font-family: var(--font-body); color: var(--text); }
.dt-call { position: absolute; top: calc(var(--safe-t) + 10px); left: 50%; transform: translateX(-50%); width: min(92vw, 420px); pointer-events: auto;
  display: flex; align-items: center; gap: 10px; padding: 10px 12px; background: var(--panel); border: 1px solid var(--line); border-left: 3px solid #d6457a; border-radius: var(--radius);
  box-shadow: var(--shadow); animation: dt-drop .3s var(--ease) both; }
.dt-call .ring { width: 38px; height: 38px; flex: none; border-radius: 50%; background: #d6457a; display: grid; place-items: center; animation: dt-ring 1s ease-in-out infinite; }
.dt-call .ring svg { width: 22px; height: 22px; fill: #fff; }
.dt-call .who { font-family: var(--font-display); font-weight: 700; font-size: 18px; letter-spacing: .06em; text-transform: uppercase; }
.dt-call .txt { font-size: 13px; color: var(--muted); line-height: 1.25; }
.dt-call .col { flex: 1 1 auto; min-width: 0; }
.dt-call .bs { flex: none; display: flex; flex-direction: column; gap: 4px; } .dt-call .bs .dt-b { min-height: 38px; min-width: 92px; }
.dt-b { appearance: none; min-height: 44px; min-width: 44px; padding: 0 12px; font: 700 15px var(--font-display); letter-spacing: .08em; text-transform: uppercase; cursor: pointer;
  color: var(--text); background: rgba(236, 229, 216, 0.07); border: 1px solid rgba(236, 229, 216, 0.3); border-radius: var(--radius); }
.dt-b.ok { background: #2f9e58; border-color: transparent; } .dt-b.no { background: rgba(224, 70, 75, 0.25); }
.dt-b:active { transform: scale(.96); }
.dt-panel { position: absolute; right: calc(var(--safe-r) + 12px); top: 50%; transform: translateY(-50%); width: min(92vw, 430px); max-height: 92%; overflow-y: auto; pointer-events: auto;
  background: var(--panel); border: 1px solid var(--line); border-top: 2px solid #d6457a; border-radius: var(--radius); box-shadow: var(--shadow); padding: 10px 12px 12px; animation: dt-in .25s var(--ease) both; }
.dt-kick { font-family: var(--font-display); font-weight: 600; font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: #e86a8a; }
.dt-title { font-family: var(--font-display); font-weight: 700; font-size: clamp(22px, 5vmin, 30px); letter-spacing: .05em; text-transform: uppercase; line-height: 1; margin: 2px 0 6px; }
.dt-hint { font-size: 13px; color: var(--muted); margin-bottom: 8px; line-height: 1.3; }
.dt-opt { display: flex; width: 100%; align-items: center; gap: 8px; text-align: left; margin-bottom: 6px; min-height: 52px; padding: 6px 10px; }
.dt-opt .n { flex: 1 1 auto; } .dt-opt .n b { display: block; font-size: 16px; } .dt-opt .n i { display: block; font-style: normal; font-family: var(--font-body); font-weight: 500; font-size: 12px; color: var(--muted); letter-spacing: 0; text-transform: none; }
.dt-opt .p { color: var(--money); font-size: 16px; }
.dt-dance { position: absolute; inset: 0; pointer-events: auto; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 8px;
  padding: calc(var(--safe-t) + 10px) calc(var(--safe-r) + 12px) calc(var(--safe-b) + 12px) calc(var(--safe-l) + 12px); background: linear-gradient(0deg, rgba(10, 4, 20, 0.8), rgba(10, 4, 20, 0) 70%); touch-action: none; }
.dt-dance canvas { width: min(92vw, 420px); height: min(52vh, 260px); }
.dt-pads { display: flex; gap: 10px; width: min(92vw, 420px); }
.dt-pad { flex: 1 1 0; min-height: 64px; font-size: 26px; border-width: 2px; }
.dt-score { font-family: var(--font-display); font-weight: 700; font-size: 20px; letter-spacing: .08em; text-transform: uppercase; text-shadow: 0 2px 6px #000; }
@keyframes dt-drop { from { opacity: 0; transform: translate(-50%, -16px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes dt-in { from { opacity: 0; transform: translate(16px, -50%); } to { opacity: 1; transform: translate(0, -50%); } }
@keyframes dt-ring { 0%, 100% { transform: rotate(0); } 20% { transform: rotate(-14deg); } 40% { transform: rotate(14deg); } 60% { transform: rotate(-8deg); } }
@media (orientation: portrait) { .dt-panel { right: 4vw; top: auto; bottom: calc(var(--safe-b) + 12px); transform: none; animation: none; } }
`;
const PHONE = '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>';
const LANES = [{ key: 'ArrowLeft', alt: 'KeyA', glyph: '◀', color: '#ff3fa4' }, { key: 'ArrowDown', alt: 'KeyS', glyph: '▼', color: '#29d3ff' }, { key: 'ArrowUp', alt: 'KeyW', glyph: '▲', color: '#7cff6a' }, { key: 'ArrowRight', alt: 'KeyD', glyph: '▶', color: '#ffd23f' }];

export function createDatingUI(game) {
  let layer = null, callEl = null, callCb = null, panel = null, pickCb = null, opts = [], prevContext = null;
  let dance = null;
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('dating', 'ui', err); return undefined; } };
  const ensure = () => {
    if (layer) return layer;
    injectCSS('lodos-dating', CSS);
    const ui = game.uiRoot || document.getElementById('ui-root') || document.body;
    layer = ui.querySelector('#date-layer');
    if (!layer) { layer = h('div'); layer.id = 'date-layer'; ui.appendChild(layer); }
    return layer;
  };
  const btn = (text, cls, fn) => { const b = h('button', 'dt-b' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('pointerdown', (e) => e.stopPropagation()); b.addEventListener('click', (e) => { e.preventDefault(); safe(() => fn(b)); }); return b; };
  const menuCtx = (on) => {
    const input = game.input;
    if (on) { prevContext = input && typeof input.context === 'string' && input.context !== 'menu' ? input.context : prevContext; safe(() => input.setContext('menu')); }
    else { const c = prevContext || (game.player && game.player.inVehicle ? 'vehicle' : 'foot'); prevContext = null; if (game.mode === 'play' && !(game.ui && game.ui.menus && game.ui.menus.isOpen)) safe(() => input.setContext(c)); }
  };

  // ---------------------------------------------------------------- phone call
  function call(o) {
    ensure();
    hangUp(true);
    callCb = o.onAnswer || null;
    callEl = h('div', 'dt-call');
    const ring = h('div', 'ring'); ring.innerHTML = PHONE;
    const col = h('div', 'col'); col.append(h('div', 'who', `${o.who} arıyor`), h('div', 'txt', o.text || ''));
    const bs = h('div', 'bs'); bs.append(btn('Kabul', 'ok', () => answer(true)), btn('Reddet', 'no', () => answer(false)));
    callEl.append(ring, col, bs);
    layer.appendChild(callEl);
    sfx(game, 'phone_ring');
    return true;
  }
  function answer(yes) { const cb = callCb; hangUp(true); sfx(game, yes ? 'ui_confirm' : 'ui_back'); if (cb) safe(() => cb(!!yes)); }
  function hangUp() { if (callEl) { callEl.remove(); callEl = null; } callCb = null; }

  // ---------------------------------------------------------------- choice
  function choose(o) {
    ensure();
    closePanel(true);
    pickCb = o.onPick || null; opts = o.options || [];
    panel = h('div', 'dt-panel');
    panel.append(h('div', 'dt-kick', o.sub || 'Randevu'), h('div', 'dt-title', o.title || 'Seçim'));
    if (o.hint) panel.appendChild(h('div', 'dt-hint', o.hint));
    for (const op of opts) {
      const b = btn('', 'dt-opt', () => pick(op.id));
      const n = h('span', 'n'); n.append(h('b', null, op.name), h('i', null, op.desc || ''));
      b.append(n, h('span', 'p', op.price ? lira(op.price) : ''));
      panel.appendChild(b);
    }
    if (o.cancel !== false) panel.appendChild(btn('Vazgeç', '', () => pick(null)));
    layer.appendChild(panel);
    menuCtx(true);
    return true;
  }
  function pick(id) {
    if (!panel) return false;
    const op = id == null ? null : opts.find((x) => x.id === id) || null;
    const cb = pickCb;
    closePanel(true);
    sfx(game, op ? 'ui_confirm' : 'ui_back');
    if (cb) safe(() => cb(op));
    return true;
  }
  function closePanel() { if (panel) { panel.remove(); panel = null; menuCtx(false); } pickCb = null; opts = []; }

  // ---------------------------------------------------------------- dance (4-lane rhythm)
  function startDance(o) {
    ensure();
    endDance(true);
    const secs = o.seconds || 22, bpm = 112, beat = 60 / bpm;
    const notes = [];
    let seed = 99, t = 2.0;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    while (t < secs - 1) { notes.push({ t, lane: Math.floor(rnd() * 4), hit: 0 }); t += beat * (rnd() < 0.3 ? 0.5 : rnd() < 0.8 ? 1 : 2); }
    const el = h('div', 'dt-dance');
    const score = h('div', 'dt-score', `${o.who || ''} ile dans · ritme uy!`);
    const cv = h('canvas'); cv.width = 420; cv.height = 260;
    const pads = h('div', 'dt-pads');
    const padEls = LANES.map((L, i) => { const b = btn(L.glyph, 'dt-pad', () => hitLane(i)); b.style.borderColor = L.color; b.style.color = L.color; pads.appendChild(b); return b; });
    el.append(score, cv, pads);
    layer.appendChild(el);
    dance = { el, cv, ctx: cv.getContext('2d'), notes, t: 0, secs, score, padEls, hits: 0, perfect: 0, miss: 0, combo: 0, flash: [0, 0, 0, 0], onDone: o.onDone, who: o.who };
    menuCtx(true);
    sfx(game, 'countdown_go');
    return true;
  }
  const WINDOW = 0.16, PERFECT = 0.07;
  function hitLane(i) {
    const d = dance;
    if (!d) return;
    d.flash[i] = 0.15;
    let best = null, bd = 1e9;
    for (const n of d.notes) { if (n.hit || n.lane !== i) continue; const dd = Math.abs(n.t - d.t); if (dd < bd) { bd = dd; best = n; } }
    if (best && bd <= WINDOW) { best.hit = bd <= PERFECT ? 2 : 1; d.hits++; if (best.hit === 2) d.perfect++; d.combo++; sfx(game, 'ui_click'); }
    else { d.combo = 0; d.miss++; }
  }
  function accuracy(d) {
    const total = d.notes.length || 1;
    let s = 0; for (const n of d.notes) s += n.hit === 2 ? 1 : n.hit === 1 ? 0.65 : 0;
    return Math.max(0, Math.min(1, s / total - d.miss * 0.01));
  }
  function endDance(silent, forced) {
    const d = dance;
    if (!d) return;
    dance = null;
    d.el.remove();
    menuCtx(false);
    const acc = forced !== undefined ? forced : accuracy(d);
    if (!silent && d.onDone) safe(() => d.onDone(acc));
  }
  function drawDance(d) {
    const c = d.ctx, W = d.cv.width, H = d.cv.height, lw = W / 4, hitY = H - 36, speed = 150;
    c.clearRect(0, 0, W, H);
    for (let i = 0; i < 4; i++) {
      c.fillStyle = 'rgba(255,255,255,0.05)'; c.fillRect(i * lw + 4, 0, lw - 8, H);
      c.strokeStyle = LANES[i].color; c.lineWidth = 3; c.globalAlpha = 0.5 + d.flash[i] * 3;
      c.strokeRect(i * lw + 10, hitY - 16, lw - 20, 32); c.globalAlpha = 1;
    }
    for (const n of d.notes) {
      const y = hitY - (n.t - d.t) * speed;
      if (y < -20 || y > H + 20) continue;
      if (n.hit) continue;
      c.fillStyle = LANES[n.lane].color;
      c.beginPath(); c.roundRect(n.lane * lw + 14, y - 12, lw - 28, 24, 8); c.fill();
      c.fillStyle = '#0b0710'; c.font = '700 16px sans-serif'; c.textAlign = 'center'; c.fillText(LANES[n.lane].glyph, n.lane * lw + lw / 2, y + 6);
    }
  }
  const onKey = (e) => {
    if (dance) { const i = LANES.findIndex((L) => L.key === e.code || L.alt === e.code); if (i >= 0) { e.preventDefault(); hitLane(i); } return; }
    if (panel && /^Digit[1-9]$/.test(e.code)) { const op = opts[+e.code.slice(5) - 1]; if (op) { e.preventDefault(); pick(op.id); } }
    if (panel && e.code === 'Backspace') { e.preventDefault(); pick(null); }
  };
  window.addEventListener('keydown', onKey, true);

  return {
    call, hangUp, answer, choose, pick, dance: startDance,
    get callOpen() { return !!callEl; },
    get chooseOpen() { return !!panel; },
    get danceOpen() { return !!dance; },
    danceSim(acc) { if (dance) endDance(false, Math.max(0, Math.min(1, acc))); },
    close() { hangUp(); closePanel(true); endDance(true); },
    update(realDt) {
      const d = dance;
      if (!d) return;
      d.t += Math.min(0.1, realDt);
      for (let i = 0; i < 4; i++) d.flash[i] = Math.max(0, d.flash[i] - realDt);
      for (const n of d.notes) if (!n.hit && n.t < d.t - WINDOW && !n.gone) { n.gone = true; d.combo = 0; }
      drawDance(d);
      const acc = accuracy(d);
      d.score.textContent = `${d.who || ''} ile dans · uyum %${Math.round(acc * 100)}${d.combo > 3 ? ` · ${d.combo} seri!` : ''}`;
      if (d.t >= d.secs) endDance(false);
      else if (game.input && game.input.context !== 'menu') safe(() => game.input.setContext('menu'));
    },
    dispose() { window.removeEventListener('keydown', onKey, true); hangUp(); closePanel(true); endDance(true); if (layer) layer.remove(); layer = null; },
  };
}
