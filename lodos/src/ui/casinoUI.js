// Casino game panels (DOM + small canvases) for gameplay/casino.js — touch first, keyboard friendly.
// Own layer #casino-layer (z 28: above the shop panel, below #menu-layer). Opening sets input context 'menu'.
//   createCasinoUI(game, bank) → { open(gameId, { title, sub }), close(), isOpen, gameId, update(realDt), dispose(),
//     rulet, blackjack, slot, at }   (the four views' programmatic API — tests / bots)
//   bank = { money() → ₺, take(n) → bool (stake out of the wallet), give(n) (winnings), record(gameId, stake, payout),
//            rng { next() }, limits { [gameId]: { min, max } } }
//   Views: stakes leave the wallet when the round starts; winnings are paid when the animation ends (or skip() / close —
//   nothing is ever lost). Each view: rulet { bet(type, arg, amount) → bool, clear(), spin() → { n, stake, payout } | null }
//   · blackjack { deal(amount) → bool, hit(), stand(), double(), game (Blackjack) } · slot { spin(bet) → { stops, mult,
//   payout } | null } · at { bet(horse, amount) → bool, run() → { order, stake, payout } | null }; all have skip().
import { injectCSS } from './theme.js';
import { h, sfx } from './uiDom.js';
import { rouletteSpin, roulettePayout, betKey, betLabel, isRed, WHEEL_ORDER, Blackjack, handValue, slotSpin, slotPayout, REEL, SLOT_PAYS, TWO_NAZAR, SLOT_SYMBOLS, HORSES, raceResult, horseAt } from '../gameplay/casinoGames.js';

const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
const CSS = `
#casino-layer { position: absolute; inset: 0; z-index: 28; pointer-events: none; }
.cs-root { position: absolute; inset: 0; pointer-events: auto; display: flex; align-items: stretch; justify-content: center; touch-action: none;
  padding: calc(var(--safe-t) + 6px) calc(var(--safe-r) + 8px) calc(var(--safe-b) + 6px) calc(var(--safe-l) + 8px);
  background: radial-gradient(ellipse at 50% 30%, rgba(40, 8, 14, 0.55), rgba(6, 7, 10, 0.86)); animation: cs-in .25s var(--ease) both; font-family: var(--font-body); color: var(--text); }
.cs-root.cs-out { animation: cs-outk .18s ease both; pointer-events: none; }
.cs-panel { position: relative; flex: 1 1 auto; max-width: 1100px; display: flex; flex-direction: column; min-height: 0; background: linear-gradient(180deg, #15110f, #0c0b0d);
  border: 1px solid rgba(217, 169, 58, 0.35); border-top: 2px solid #d9a93a; border-radius: var(--radius); box-shadow: var(--shadow); }
.cs-head { flex: none; display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-bottom: 1px solid var(--line); }
.cs-title { flex: 1 1 auto; min-width: 0; }
.cs-kick { font-family: var(--font-display); font-weight: 600; font-size: 11px; letter-spacing: .3em; text-transform: uppercase; color: #d9a93a; }
.cs-name { font-family: var(--font-display); font-weight: 700; font-size: clamp(20px, 4.6vmin, 30px); line-height: .95; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cs-wallet { text-align: right; font-family: var(--font-display); font-weight: 700; font-size: clamp(16px, 3.8vmin, 24px); color: var(--money); font-variant-numeric: tabular-nums; line-height: 1; }
.cs-wallet small { display: block; font-family: var(--font-body); font-weight: 500; font-size: 10px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
.cs-x { appearance: none; width: 44px; height: 44px; flex: none; border: 1px solid rgba(236, 229, 216, 0.3); background: rgba(236, 229, 216, 0.06); color: var(--text); font: 700 22px var(--font-display); border-radius: var(--radius); cursor: pointer; }
.cs-body { flex: 1 1 auto; min-height: 0; display: flex; gap: 10px; padding: 8px 10px; }
.cs-vis { position: relative; flex: 1 1 48%; min-width: 0; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  background: radial-gradient(ellipse at 50% 45%, #13603a 0%, #0b3d25 70%, #082c1b 100%); border: 1px solid rgba(217, 169, 58, 0.4); border-radius: var(--radius); overflow: hidden; }
.cs-vis canvas { display: block; max-width: 100%; max-height: 100%; }
.cs-ctl { flex: 1 1 52%; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; }
.cs-msg { min-height: 1.3em; font-family: var(--font-display); font-weight: 700; font-size: clamp(15px, 3.4vmin, 20px); letter-spacing: .04em; text-align: center; color: var(--text); }
.cs-msg.win { color: var(--money); } .cs-msg.lose { color: var(--coral); }
.cs-row { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
.cs-row > .cs-btn:not(.cs-chip) { flex: 1 1 0; padding: 0 4px; min-height: 36px; }
.cs-row > .cs-btn.cs-horse { flex: 1 1 46%; padding: 0 8px; }
.cs-btn { appearance: none; min-height: 40px; min-width: 40px; padding: 0 10px; cursor: pointer; outline: none; font: 700 15px var(--font-display); letter-spacing: .08em; text-transform: uppercase;
  color: var(--text); background: rgba(236, 229, 216, 0.07); border: 1px solid rgba(236, 229, 216, 0.28); border-radius: var(--radius); position: relative; transition: transform .08s, background .12s; }
.cs-btn:active { transform: scale(.96); }
.cs-btn.go { background: #d9a93a; color: #160f02; border-color: transparent; flex: 1 1 auto; min-height: 46px; font-size: 18px; }
.cs-btn[disabled] { opacity: .4; cursor: default; }
.cs-btn.on { box-shadow: inset 0 0 0 2px #d9a93a; background: rgba(217, 169, 58, 0.18); }
.cs-chip { width: 44px; height: 44px; min-width: 44px; padding: 0; border-radius: 50%; border: 3px dashed rgba(255, 255, 255, 0.75); font-size: 13px; letter-spacing: 0; color: #fff; }
.cs-chip.on { outline: 3px solid #d9a93a; outline-offset: 2px; }
.cs-amt { position: absolute; right: -4px; top: -6px; min-width: 18px; padding: 0 4px; border-radius: 9px; background: #d9a93a; color: #160f02; font: 700 11px var(--font-display); line-height: 16px; letter-spacing: 0; pointer-events: none; }
.cs-amt:empty { display: none; }
.cs-board { display: grid; grid-template-columns: 34px repeat(12, minmax(24px, 1fr)); grid-template-rows: repeat(3, clamp(28px, 7.5vmin, 36px)); gap: 2px; flex: none; }
.cs-num { min-width: 0; min-height: 0; padding: 0; font-size: 13px; letter-spacing: 0; border-color: rgba(255, 255, 255, 0.2); }
.cs-num.r { background: #a8161f; } .cs-num.b { background: #18181b; } .cs-num.z { background: #0f7a44; grid-row: 1 / span 3; }
.cs-small { font-size: 12px; color: var(--muted); letter-spacing: .04em; }
.cs-cards { display: flex; gap: 6px; min-height: 76px; align-items: center; justify-content: center; flex-wrap: wrap; }
.cs-card { width: 50px; height: 72px; border-radius: 5px; background: #f7f3ea; color: #18181b; display: flex; flex-direction: column; justify-content: space-between; padding: 3px 5px;
  font: 700 18px var(--font-display); box-shadow: 0 2px 6px rgba(0,0,0,.5); animation: cs-deal .25s var(--ease) both; }
.cs-card.red { color: #b3161f; } .cs-card.back { background: repeating-linear-gradient(45deg, #7a1420 0 6px, #9a1b2a 6px 12px); border: 3px solid #f2e6c8; }
.cs-card i { font-style: normal; font-size: 22px; align-self: flex-end; }
.cs-lbl { font: 700 12px var(--font-display); letter-spacing: .2em; color: #f2e6c8; text-transform: uppercase; }
.cs-horse { display: flex; justify-content: space-between; align-items: center; gap: 6px; text-align: left; flex: 1 1 46%; min-height: 40px; }
.cs-horse b { width: 12px; height: 12px; border-radius: 50%; flex: none; border: 1px solid rgba(0,0,0,.5); }
.cs-horse span { flex: 1 1 auto; font-size: 13px; letter-spacing: .04em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cs-horse em { font-style: normal; color: #d9a93a; font-size: 14px; }
.cs-stats { flex: none; padding: 4px 10px 6px; border-top: 1px solid var(--line); font-size: 11px; color: var(--muted); letter-spacing: .06em; display: flex; gap: 14px; flex-wrap: wrap; }
.cs-stats b { color: var(--text); font-weight: 600; }
@media (orientation: portrait) { .cs-body { flex-direction: column; } .cs-vis { flex: 0 0 38%; } }
@keyframes cs-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes cs-outk { to { opacity: 0; } }
@keyframes cs-deal { from { opacity: 0; transform: translateY(-14px) rotate(-6deg); } to { opacity: 1; transform: none; } }
`;
const CHIP_COL = { 10: '#2f6fe0', 20: '#2f8a3a', 50: '#c0202a', 100: '#18181b', 250: '#7a3fc8', 500: '#a8801c', 1000: '#d9a93a', 2500: '#ff7a29' };

// ------------------------------------------------------------------------------------------------ slot symbols
function drawSymbol(c, id, x, y, s) {
  c.save(); c.translate(x, y); c.scale(s / 100, s / 100);
  c.lineCap = 'round'; c.lineJoin = 'round';
  switch (id) {
    case 'simit':
      c.lineWidth = 22; c.strokeStyle = '#a8601e'; c.beginPath(); c.arc(0, 0, 30, 0, Math.PI * 2); c.stroke();
      c.lineWidth = 3; c.strokeStyle = '#6b3a12'; c.beginPath(); c.arc(0, 0, 41, 0, Math.PI * 2); c.stroke();
      c.fillStyle = '#f6e9c8'; for (let i = 0; i < 18; i++) { const a = i * 0.7; c.beginPath(); c.ellipse(Math.cos(a) * (26 + (i % 3) * 5), Math.sin(a) * (26 + (i % 3) * 5), 3, 1.6, a, 0, Math.PI * 2); c.fill(); }
      break;
    case 'cay':
      c.fillStyle = '#c9ccd1'; c.beginPath(); c.ellipse(0, 40, 36, 8, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(240,248,255,0.55)'; c.strokeStyle = '#e8eef4'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(-20, -38); c.bezierCurveTo(-24, -10, -8, 0, -14, 16); c.bezierCurveTo(-18, 30, -16, 36, 0, 36); c.bezierCurveTo(16, 36, 18, 30, 14, 16); c.bezierCurveTo(8, 0, 24, -10, 20, -38); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#b3401e'; c.beginPath(); c.moveTo(-19, -24); c.bezierCurveTo(-20, -6, -7, 2, -13, 16); c.bezierCurveTo(-17, 30, -15, 34, 0, 34); c.bezierCurveTo(15, 34, 17, 30, 13, 16); c.bezierCurveTo(7, 2, 20, -6, 19, -24); c.closePath(); c.fill();
      break;
    case 'nazar': {
      const ring = (r, col) => { c.fillStyle = col; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill(); };
      ring(42, '#1f4fa8'); ring(30, '#f4f1e8'); ring(20, '#7fc4f0'); ring(10, '#101014');
      c.fillStyle = '#fff'; c.beginPath(); c.arc(-6, -6, 4, 0, Math.PI * 2); c.fill();
      break;
    }
    case 'marti':
      c.strokeStyle = '#f4f4f2'; c.lineWidth = 9;
      c.beginPath(); c.moveTo(-44, -2); c.bezierCurveTo(-26, -30, -10, -24, 0, 2); c.bezierCurveTo(10, -24, 26, -30, 44, -2); c.stroke();
      c.strokeStyle = '#1b2130'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#f4f4f2'; c.beginPath(); c.ellipse(0, 6, 10, 7, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#e0a526'; c.beginPath(); c.moveTo(8, 6); c.lineTo(18, 9); c.lineTo(8, 11); c.fill();
      break;
    case 'lale':
      c.strokeStyle = '#2f6b3a'; c.lineWidth = 6; c.beginPath(); c.moveTo(0, 44); c.lineTo(0, 0); c.stroke();
      c.fillStyle = '#2f8a3a'; c.beginPath(); c.moveTo(0, 36); c.bezierCurveTo(-28, 26, -30, 6, -26, -2); c.bezierCurveTo(-12, 10, -4, 20, 0, 36); c.fill();
      c.fillStyle = '#d0202e'; c.beginPath(); c.moveTo(0, 4); c.bezierCurveTo(-24, 2, -28, -24, -20, -42); c.bezierCurveTo(-12, -30, -6, -28, 0, -40); c.bezierCurveTo(6, -28, 12, -30, 20, -42); c.bezierCurveTo(28, -24, 24, 2, 0, 4); c.fill();
      break;
    case 'kule':
      c.fillStyle = '#ffcf3a'; c.strokeStyle = '#7a5208'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(-34, 40); c.lineTo(34, 40); c.lineTo(28, 26); c.lineTo(-28, 26); c.closePath(); c.fill(); c.stroke();
      c.beginPath(); c.rect(-12, -18, 24, 44); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(-15, -18); c.lineTo(15, -18); c.lineTo(0, -46); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#7a5208'; c.fillRect(-4, -8, 8, 12); c.fillRect(-26, 28, 10, 8); c.fillRect(16, 28, 10, 8);
      break;
    default: break;
  }
  c.restore();
}
function drawCardHTML(card, hidden) {
  const el = h('div', 'cs-card');
  if (hidden) { el.classList.add('back'); return el; }
  const R = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][card.r], S = ['♠', '♥', '♦', '♣'][card.s];
  if (card.s === 1 || card.s === 2) el.classList.add('red');
  el.appendChild(h('span', null, R)); el.appendChild(h('i', null, S));
  return el;
}

export function createCasinoUI(game, bank) {
  let layer = null, root = null, cur = null, prevContext = null, msgEl = null, walletEl = null, statsEl = null, onCloseCb = null;
  const views = {};
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('casino', 'ui', err); return undefined; } };
  const money = () => Math.max(0, Math.round(bank.money()));
  const ensure = () => {
    if (layer) return layer;
    injectCSS('lodos-casino', CSS);
    const ui = game.uiRoot || document.getElementById('ui-root') || document.body;
    layer = ui.querySelector('#casino-layer');
    if (!layer) { layer = h('div'); layer.id = 'casino-layer'; ui.appendChild(layer); }
    return layer;
  };
  function msg(text, cls) { if (msgEl) { msgEl.textContent = text || ''; msgEl.className = 'cs-msg' + (cls ? ' ' + cls : ''); } }
  function wallet() { if (walletEl) walletEl.lastChild.textContent = lira(money()); }
  function statsLine() {
    if (!statsEl) return;
    const s = bank.stats ? bank.stats() : null;
    statsEl.innerHTML = '';
    if (!s) return;
    const add = (k, v) => { const sp = h('span', null, k + ' '); sp.appendChild(h('b', null, v)); statsEl.appendChild(sp); };
    add('Oynanan', String(s.rounds)); add('Yatırılan', lira(s.wagered)); add('Kazanılan', lira(s.won)); add('Net', (s.won - s.wagered >= 0 ? '+' : '−') + lira(Math.abs(s.won - s.wagered))); add('En büyük', lira(s.biggest));
    const lim = bank.limits[cur];
    if (lim) add('Masa limiti', `${lira(lim.min)} – ${lira(lim.max)}`);
  }
  function btn(text, cls, fn) {
    const b = h('button', 'cs-btn' + (cls ? ' ' + cls : ''), text);
    b.type = 'button';
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.preventDefault(); sfx(game, 'ui_click'); safe(() => fn(b)); });
    return b;
  }
  function chips(values, selected, onPick) {
    const row = h('div', 'cs-row');
    const els = values.map((v) => {
      const b = btn(v >= 1000 ? v / 1000 + 'B' : String(v), 'cs-chip', () => { els.forEach((e) => e.classList.remove('on')); b.classList.add('on'); onPick(v); });
      b.style.background = CHIP_COL[v] || '#555';
      if (v === selected) b.classList.add('on');
      return b;
    });
    els.forEach((e) => row.appendChild(e));
    return row;
  }
  const limit = (id) => bank.limits[id] || { min: 10, max: 5000 };
  function take(id, n) {
    const L = limit(id);
    if (n < L.min) { msg(`Masa limiti en az ${lira(L.min)}.`, 'lose'); return false; }
    if (n > L.max) { msg(`Masa limiti en çok ${lira(L.max)}.`, 'lose'); return false; }
    if (!bank.take(n)) { msg(`Para yetmiyor: ${lira(n)} lazım.`, 'lose'); sfx(game, 'ui_back'); return false; }
    sfx(game, 'money');
    wallet();
    return true;
  }
  function settle(id, stake, payout) {
    if (payout > 0) bank.give(payout);
    bank.record(id, stake, payout);
    wallet(); statsLine();
  }

  // ================================================================================================ roulette
  views.rulet = (() => {
    const v = { bets: new Map(), chip: 50, spinning: null, last: null };
    let cv = null, ctx = null, boardBtns = new Map(), goBtn = null;
    const total = () => { let t = 0; for (const b of v.bets.values()) t += b.amount; return t; };
    function mark() { for (const [k, el] of boardBtns) { const b = v.bets.get(k); el.querySelector('.cs-amt').textContent = b ? (b.amount >= 1000 ? (b.amount / 1000).toFixed(1).replace('.0', '') + 'B' : b.amount) : ''; } }
    v.bet = (type, arg, amount) => {
      if (v.spinning) return false;
      const b = type === 'num' ? { type, n: arg } : type === 'dozen' ? { type, d: arg } : type === 'col' ? { type, c: arg } : { type };
      const k = betKey(b), cur0 = v.bets.get(k), amt = (cur0 ? cur0.amount : 0) + (amount || v.chip);
      const L = limit('rulet');
      if (amt > L.max) { msg(`Tek bahis en çok ${lira(L.max)}.`, 'lose'); return false; }
      if (total() + (amount || v.chip) > L.table) { msg(`Masa toplamı en çok ${lira(L.table)}.`, 'lose'); return false; }
      v.bets.set(k, { ...b, amount: amt });
      mark(); msg(`${betLabel(b)}: ${lira(amt)}  ·  toplam ${lira(total())}`);
      return true;
    };
    v.clear = () => { if (v.spinning) return; v.bets.clear(); mark(); msg('Bahisler temizlendi.'); };
    v.spin = () => {
      if (v.spinning) return null;
      const stake = total();
      if (stake <= 0) { msg('Önce bir bahis koy: sayıya ya da renge dokun.', 'lose'); return null; }
      if (!take('rulet', stake)) return null;
      const n = rouletteSpin(bank.rng);
      let payout = 0;
      for (const b of v.bets.values()) payout += roulettePayout(b, n) * b.amount;
      v.spinning = { t: 0, dur: 4.2, n, stake, payout, a0: v.angle || 0 };
      msg('Toplar dönüyor…');
      if (goBtn) goBtn.disabled = true;
      sfx(game, 'countdown_beep');
      return { n, stake, payout };
    };
    v.skip = () => { if (v.spinning) { v.spinning.t = v.spinning.dur; v.tick(0); } };
    v.tick = (dt) => {
      const s = v.spinning;
      if (s) {
        s.t += dt;
        const u = Math.min(1, s.t / s.dur);
        const idx = WHEEL_ORDER.indexOf(s.n), seg = (Math.PI * 2) / 37;
        const target = -idx * seg + Math.PI * 2 * 5;
        v.angle = s.a0 % (Math.PI * 2) + (target - (s.a0 % (Math.PI * 2))) * (1 - Math.pow(1 - u, 3));
        v.ball = (1 - Math.pow(1 - u, 2)) * -Math.PI * 2 * 7;
        if (u >= 1) {
          v.spinning = null;
          v.last = s.n;
          settle('rulet', s.stake, s.payout);
          const name = s.n === 0 ? '0 Yeşil' : `${s.n} ${isRed(s.n) ? 'Kırmızı' : 'Siyah'}`;
          if (s.payout > 0) { msg(`${name}  ·  Kazandın: +${lira(s.payout)}`, 'win'); sfx(game, 'mission_passed'); } else { msg(`${name}  ·  Kaybettin: −${lira(s.stake)}`, 'lose'); sfx(game, 'ui_back'); }
          if (goBtn) goBtn.disabled = false;
        }
      }
      draw();
    };
    function draw() {
      if (!ctx) return;
      const W = cv.width, H = cv.height, R = Math.min(W, H) * 0.46, cx = W / 2, cy = H / 2;
      ctx.clearRect(0, 0, W, H);
      const seg = (Math.PI * 2) / 37, a = v.angle || 0;
      ctx.fillStyle = '#3a2414'; ctx.beginPath(); ctx.arc(cx, cy, R * 1.04, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 37; i++) {
        const n = WHEEL_ORDER[i], a0 = a + i * seg - Math.PI / 2 - seg / 2;
        ctx.fillStyle = n === 0 ? '#0f7a44' : isRed(n) ? '#a8161f' : '#18181b';
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0, a0 + seg); ctx.closePath(); ctx.fill();
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(a0 + seg / 2 + Math.PI / 2);
        ctx.fillStyle = '#f2ead8'; ctx.font = `700 ${Math.max(8, R * 0.085)}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText(String(n), 0, -R * 0.86); ctx.restore();
      }
      ctx.fillStyle = '#5a3418'; ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#d9a93a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#d9a93a'; ctx.beginPath(); ctx.arc(cx, cy, R * 0.12, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 4; k++) { ctx.save(); ctx.translate(cx, cy); ctx.rotate(a + k * Math.PI / 2); ctx.fillRect(-2, -R * 0.5, 4, R * 0.4); ctx.restore(); }
      // ball: settles into the winning pocket at the top
      const s = v.spinning, ba = (s ? v.ball : 0) - Math.PI / 2, br = s ? R * (0.95 - 0.18 * Math.min(1, s.t / s.dur)) : R * 0.77;
      if (s || v.last !== null) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx + Math.cos(ba) * br, cy + Math.sin(ba) * br, Math.max(3, R * 0.045), 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#d9a93a'; ctx.beginPath(); ctx.moveTo(cx - 8, cy - R * 1.08); ctx.lineTo(cx + 8, cy - R * 1.08); ctx.lineTo(cx, cy - R * 0.96); ctx.fill();
    }
    v.build = (vis, ctl) => {
      cv = h('canvas'); cv.width = 300; cv.height = 300; ctx = cv.getContext('2d'); vis.appendChild(cv);
      const board = h('div', 'cs-board');
      boardBtns = new Map();
      const add = (b, label, cls, parent) => { const el = btn(label, cls, () => v.bet(b.type, b.n ?? b.d ?? b.c)); el.appendChild(h('span', 'cs-amt')); boardBtns.set(betKey(b), el); parent.appendChild(el); return el; };
      add({ type: 'num', n: 0 }, '0', 'cs-num z', board);
      for (let row = 0; row < 3; row++) for (let col = 0; col < 12; col++) { const n = col * 3 + (3 - row); add({ type: 'num', n }, String(n), 'cs-num ' + (isRed(n) ? 'r' : 'b'), board); }
      ctl.appendChild(board);
      const r1 = h('div', 'cs-row'); for (let d = 0; d < 3; d++) add({ type: 'dozen', d }, `${d + 1}. düzine`, '', r1); ctl.appendChild(r1);
      const r2 = h('div', 'cs-row');
      add({ type: 'low' }, '1–18', '', r2); add({ type: 'even' }, 'Çift', '', r2); add({ type: 'red' }, 'Kırmızı', '', r2).style.background = '#a8161f';
      add({ type: 'black' }, 'Siyah', '', r2).style.background = '#18181b'; add({ type: 'odd' }, 'Tek', '', r2); add({ type: 'high' }, '19–36', '', r2);
      ctl.appendChild(r2);
      const r3 = chips([10, 50, 100, 500, 1000], v.chip, (c) => { v.chip = c; });
      r3.appendChild(btn('Temizle', '', () => v.clear()));
      goBtn = btn('Çevir', 'go', () => v.spin()); r3.appendChild(goBtn);
      ctl.appendChild(r3);
      ctl.appendChild(h('div', 'cs-small', 'Sayı 35 katı · düzine / kolon 2 katı · renk, tek-çift, yarı 1 katı öder. 0 gelirse dış bahisler kaybeder.'));
      mark(); draw();
      msg('Bahsini koy, sonra çevir.');
    };
    v.teardown = () => { if (v.spinning) v.skip(); cv = null; ctx = null; boardBtns = new Map(); goBtn = null; };
    return v;
  })();

  // ================================================================================================ blackjack
  views.blackjack = (() => {
    const v = { game: new Blackjack(bank.rng), amount: 100, reveal: 0, pendingPay: null };
    let dealerEl = null, playerEl = null, dTot = null, pTot = null, btns = {};
    const render = () => {
      if (!dealerEl) return;
      const g = v.game, hide = g.state === 'player';
      dealerEl.innerHTML = ''; playerEl.innerHTML = '';
      g.dealer.forEach((c, i) => dealerEl.appendChild(drawCardHTML(c, hide && i === 1)));
      g.player.forEach((c) => playerEl.appendChild(drawCardHTML(c)));
      dTot.textContent = g.dealer.length ? `Krupiye ${hide ? handValue([g.dealer[0]]) + ' + ?' : handValue(g.dealer)}` : 'Krupiye';
      pTot.textContent = g.player.length ? `Sen ${handValue(g.player)}  ·  bahis ${lira(g.bet)}` : `Bahis ${lira(v.amount)}`;
      const playing = g.state === 'player';
      btns.deal.disabled = playing; btns.hit.disabled = !playing; btns.stand.disabled = !playing; btns.dbl.disabled = !(playing && g.player.length === 2);
    };
    const finish = () => {
      const g = v.game;
      settle('blackjack', g.bet, g.payout);
      const R = { blackjack: ['Blackjack! ', 'win'], win: ['Kazandın! ', 'win'], push: ['Berabere, bahis iade. ', ''], lose: ['Krupiye kazandı. ', 'lose'], bust: ['21\'i geçtin. ', 'lose'] }[g.result] || ['', ''];
      msg(R[0] + (g.payout > 0 ? `+${lira(g.payout)}` : `−${lira(g.bet)}`), R[1]);
      sfx(game, g.payout > g.bet ? 'mission_passed' : g.payout === g.bet ? 'ui_confirm' : 'ui_back');
    };
    v.deal = (amount) => {
      const g = v.game;
      if (g.state === 'player') return false;
      const a = amount || v.amount;
      if (!take('blackjack', a)) return false;
      g.deal(a);
      if (g.state === 'done') finish(); else msg('Kart mı, dur mu?');
      render();
      return true;
    };
    v.hit = () => { const g = v.game; if (!g.hit()) return false; if (g.state === 'done') finish(); render(); return true; };
    v.stand = () => { const g = v.game; if (!g.stand()) return false; finish(); render(); return true; };
    v.double = () => {
      const g = v.game;
      if (g.state !== 'player' || g.player.length !== 2) return false;
      if (!bank.take(g.bet)) { msg(`İkiye katlamak için ${lira(g.bet)} lazım.`, 'lose'); return false; }
      wallet(); g.double(); finish(); render(); return true;
    };
    v.skip = () => {};
    v.tick = () => {};
    v.build = (vis, ctl) => {
      vis.style.justifyContent = 'space-around';
      dTot = h('div', 'cs-lbl', 'Krupiye'); dealerEl = h('div', 'cs-cards'); pTot = h('div', 'cs-lbl', ''); playerEl = h('div', 'cs-cards');
      vis.append(dTot, dealerEl, pTot, playerEl);
      ctl.appendChild(h('div', 'cs-small', 'Bahis seç, dağıt. Krupiye 17\'de durur. Blackjack 3:2 öder, ikiye katla ilk iki kartta.'));
      ctl.appendChild(chips([20, 50, 100, 500, 1000, 2500], v.amount, (c) => { v.amount = c; render(); }));
      const r = h('div', 'cs-row');
      btns.deal = btn('Dağıt', 'go', () => v.deal()); r.appendChild(btns.deal); ctl.appendChild(r);
      const r2 = h('div', 'cs-row');
      btns.hit = btn('Kart', '', () => v.hit()); btns.stand = btn('Dur', '', () => v.stand()); btns.dbl = btn('İkiye katla', '', () => v.double());
      for (const b of [btns.hit, btns.stand, btns.dbl]) { b.style.flex = '1 1 0'; b.style.minHeight = '46px'; r2.appendChild(b); }
      ctl.appendChild(r2);
      render();
      msg('Bahsini seç ve dağıt.');
    };
    v.teardown = () => {
      const g = v.game;
      if (g.state === 'player') { g.stand(); finish(); }      // never leave a hand hanging (the dealer plays it out)
      dealerEl = playerEl = dTot = pTot = null; btns = {};
    };
    return v;
  })();

  // ================================================================================================ slots
  views.slot = (() => {
    const v = { bet: 10, spinning: null, stops: [0, 5, 10], offs: [0, 0, 0] };
    let cv = null, ctx = null, goBtn = null;
    v.spin = (bet) => {
      if (v.spinning) return null;
      const b = bet || v.bet;
      if (!take('slot', b)) return null;
      const stops = slotSpin(bank.rng), res = slotPayout(stops, b);
      v.spinning = { t: 0, stops, payout: res.mult * b, mult: res.mult, stake: b, kind: res.kind, from: v.stops.slice() };
      if (goBtn) goBtn.disabled = true;
      msg('Makaralar dönüyor…');
      sfx(game, 'countdown_beep');
      return { stops, mult: res.mult, payout: res.mult * b };
    };
    v.skip = () => { if (v.spinning) { v.spinning.t = 99; v.tick(0); } };
    v.tick = (dt) => {
      const s = v.spinning;
      if (s) {
        s.t += dt;
        let done = true;
        for (let r = 0; r < 3; r++) {
          const end = 1.1 + r * 0.45, u = Math.min(1, s.t / end);
          if (u < 1) done = false;
          const spins = 3 + r;
          const from = s.from[r], to = s.stops[r] + REEL.length * spins;
          const e = 1 - Math.pow(1 - u, 3);
          v.offs[r] = from + (to - from) * e;
          if (u >= 1) v.stops[r] = s.stops[r];
        }
        if (done) {
          v.spinning = null;
          v.offs = v.stops.slice();
          settle('slot', s.stake, s.payout);
          if (s.payout > 0) { msg(s.kind === 'nazar' ? `İki nazar! +${lira(s.payout)}` : s.mult >= 100 ? `BÜYÜK İKRAMİYE! +${lira(s.payout)}` : `Üçlü! +${lira(s.payout)}`, 'win'); sfx(game, s.mult >= 100 ? 'mission_passed' : 'pickup'); }
          else { msg('Olmadı. Bir daha?', 'lose'); }
          if (goBtn) goBtn.disabled = false;
        }
      }
      draw();
    };
    function draw() {
      if (!ctx) return;
      const W = cv.width, H = cv.height, cw = W / 3, sh = H / 3;
      ctx.fillStyle = '#1a1014'; ctx.fillRect(0, 0, W, H);
      for (let r = 0; r < 3; r++) {
        const off = v.offs[r] % REEL.length, base = Math.floor(off), frac = off - base;
        ctx.save(); ctx.beginPath(); ctx.rect(r * cw + 4, 0, cw - 8, H); ctx.clip();
        ctx.fillStyle = '#f6efe0'; ctx.fillRect(r * cw + 4, 0, cw - 8, H);
        for (let k = -2; k <= 2; k++) {
          const idx = ((base + k) % REEL.length + REEL.length) % REEL.length;
          const y = H / 2 + (k - frac) * sh;
          drawSymbol(ctx, REEL[idx], r * cw + cw / 2, y, sh * 0.78);
        }
        const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(0.3, 'rgba(0,0,0,0)'); g.addColorStop(0.7, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)');
        ctx.fillStyle = g; ctx.fillRect(r * cw, 0, cw, H);
        ctx.restore();
      }
      ctx.strokeStyle = '#d9a93a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, H / 2 - sh / 2); ctx.lineTo(W, H / 2 - sh / 2); ctx.moveTo(0, H / 2 + sh / 2); ctx.lineTo(W, H / 2 + sh / 2); ctx.stroke();
    }
    v.build = (vis, ctl) => {
      vis.style.background = 'radial-gradient(ellipse at 50% 40%, #3a1420, #120a0e)';
      cv = h('canvas'); cv.width = 330; cv.height = 240; ctx = cv.getContext('2d'); vis.appendChild(cv);
      cv.addEventListener('click', () => v.spin());
      v.offs = v.stops.slice();
      ctl.appendChild(h('div', 'cs-small', 'Orta çizgide üç aynı simge kazanır. İki nazar boncuğu da öder.'));
      const pay = h('div', 'cs-row');
      for (const s of SLOT_SYMBOLS) {
        const c = h('canvas'); c.width = 34; c.height = 34; drawSymbol(c.getContext('2d'), s.id, 17, 17, 30);
        const it = h('div', 'cs-small'); it.style.display = 'flex'; it.style.alignItems = 'center'; it.style.gap = '3px'; it.style.flex = '1 1 30%';
        it.append(c, document.createTextNode(`×3 → ${SLOT_PAYS[s.id]}×`));
        pay.appendChild(it);
      }
      { const c = h('canvas'); c.width = 34; c.height = 34; drawSymbol(c.getContext('2d'), 'nazar', 17, 17, 30); const it = h('div', 'cs-small'); it.style.display = 'flex'; it.style.alignItems = 'center'; it.style.gap = '3px'; it.append(c, document.createTextNode(`×2 → ${TWO_NAZAR}×`)); pay.appendChild(it); }
      ctl.appendChild(pay);
      ctl.appendChild(chips([10, 50, 100, 250], v.bet, (c) => { v.bet = c; }));
      const r = h('div', 'cs-row'); goBtn = btn('Çevir', 'go', () => v.spin()); r.appendChild(goBtn); ctl.appendChild(r);
      draw();
      msg('Jetonunu seç, kolu çek.');
    };
    v.teardown = () => { if (v.spinning) v.skip(); cv = null; ctx = null; goBtn = null; };
    return v;
  })();

  // ================================================================================================ horse race
  views.at = (() => {
    const v = { horse: 0, amount: 100, race: null, t: 0, last: null };
    let cv = null, ctx = null, goBtn = null, list = [];
    v.bet = (horse, amount) => { if (v.race) return false; v.horse = Math.max(0, Math.min(HORSES.length - 1, horse | 0)); if (amount) v.amount = amount; list.forEach((b, i) => b.classList.toggle('on', i === v.horse)); msg(`${HORSES[v.horse].name} · ${lira(v.amount)} · oran ${HORSES[v.horse].odds}`); return true; };
    v.run = () => {
      if (v.race) return null;
      if (!take('at', v.amount)) return null;
      const res = raceResult(bank.rng), win = res.order[0] === v.horse;
      const payout = win ? Math.round(v.amount * HORSES[v.horse].odds) : 0;
      v.race = { res, stake: v.amount, payout, horse: v.horse };
      v.t = 0;
      if (goBtn) goBtn.disabled = true;
      msg('Koşu başladı!');
      sfx(game, 'countdown_go');
      return { order: res.order, stake: v.amount, payout };
    };
    v.skip = () => { if (v.race) { v.t = 99; v.tick(0); } };
    v.tick = (dt) => {
      const r = v.race;
      if (r) {
        v.t += dt;
        const end = Math.max(...r.res.times) + 0.4;
        if (v.t >= end) {
          v.race = null; v.last = r;
          settle('at', r.stake, r.payout);
          const w = HORSES[r.res.order[0]].name;
          if (r.payout > 0) { msg(`${w} kazandı! +${lira(r.payout)}`, 'win'); sfx(game, 'mission_passed'); } else { msg(`${w} kazandı. Senin atın ${r.res.order.indexOf(r.horse) + 1}. oldu.`, 'lose'); sfx(game, 'ui_back'); }
          if (goBtn) goBtn.disabled = false;
        }
      }
      draw();
    };
    function draw() {
      if (!ctx) return;
      const W = cv.width, H = cv.height, lanes = HORSES.length, lh = (H - 24) / lanes, x0 = 34, x1 = W - 22;
      ctx.fillStyle = '#2f6a2a'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#b48a56';
      for (let i = 0; i < lanes; i++) { ctx.fillRect(0, 12 + i * lh + 2, W, lh - 4); }
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 1;
      for (let i = 1; i < lanes; i++) { ctx.beginPath(); ctx.moveTo(0, 12 + i * lh); ctx.lineTo(W, 12 + i * lh); ctx.stroke(); }
      ctx.setLineDash([]);
      for (let k = 0; k < 8; k++) { ctx.fillStyle = k % 2 ? '#111' : '#fff'; ctx.fillRect(x1, 12 + (k * (H - 24)) / 8, 6, (H - 24) / 8); }
      const r = v.race || v.last;
      for (let i = 0; i < lanes; i++) {
        const u = r ? (v.race ? horseAt(r.res, i, v.t) : 1 - 0.02 * r.res.order.indexOf(i)) : 0;
        const x = x0 + (x1 - x0 - 16) * u, y = 12 + i * lh + lh / 2;
        const gallop = v.race ? Math.sin(v.t * 18 + i) * 2 : 0;
        ctx.fillStyle = '#4a2c16'; ctx.beginPath(); ctx.ellipse(x, y + gallop * 0.3, 14, 6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(x + 13, y - 4 + gallop * 0.3, 6, 3.5, -0.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = HORSES[i].color; ctx.beginPath(); ctx.arc(x - 2, y - 7 + gallop * 0.4, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#4a2c16'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 9, y + 4); ctx.lineTo(x - 11 + gallop, y + 10); ctx.moveTo(x + 8, y + 4); ctx.lineTo(x + 10 - gallop, y + 10); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = '700 11px sans-serif'; ctx.fillText(String(i + 1), 8, y + 4);
      }
    }
    v.build = (vis, ctl) => {
      cv = h('canvas'); cv.width = 360; cv.height = 230; ctx = cv.getContext('2d'); vis.appendChild(cv);
      const r = h('div', 'cs-row');
      list = HORSES.map((hs, i) => {
        const b = btn('', 'cs-horse', () => v.bet(i));
        const dot = h('b'); dot.style.background = hs.color;
        b.append(dot, h('span', null, `${i + 1}. ${hs.name}`), h('em', null, `${hs.odds.toFixed(1)}×`));
        r.appendChild(b);
        return b;
      });
      ctl.appendChild(r);
      ctl.appendChild(chips([20, 50, 100, 500, 1000], v.amount, (c) => { v.amount = c; v.bet(v.horse); }));
      const r2 = h('div', 'cs-row'); goBtn = btn('Koşuyu başlat', 'go', () => v.run()); r2.appendChild(goBtn); ctl.appendChild(r2);
      ctl.appendChild(h('div', 'cs-small', 'Bir ata oyna. Kazanırsa bahsin orana göre katlanır.'));
      v.bet(v.horse);
      draw();
    };
    v.teardown = () => { if (v.race) v.skip(); cv = null; ctx = null; goBtn = null; list = []; };
    return v;
  })();

  // ================================================================================================ frame
  const TITLES = { rulet: 'Rulet', blackjack: 'Blackjack', slot: 'Slot makinesi', at: 'At yarışı' };
  function open(id, o = {}) {
    if (!views[id]) return false;
    if (root) close(true);
    ensure();
    cur = id;
    onCloseCb = o.onClose || null;
    root = h('div', 'cs-root');
    const panel = h('div', 'cs-panel');
    const head = h('div', 'cs-head');
    const tt = h('div', 'cs-title'); tt.append(h('div', 'cs-kick', o.sub || 'Altın Boğaz Kulüp'), h('div', 'cs-name', o.title || TITLES[id]));
    walletEl = h('div', 'cs-wallet'); walletEl.append(h('small', null, 'Cüzdan'), document.createTextNode(lira(money())));
    const x = btn('✕', 'cs-x', () => close());
    x.setAttribute('aria-label', 'Kapat');
    head.append(tt, walletEl, x);
    const body = h('div', 'cs-body'), vis = h('div', 'cs-vis'), ctl = h('div', 'cs-ctl');
    msgEl = h('div', 'cs-msg');
    body.append(vis, ctl);
    statsEl = h('div', 'cs-stats');
    panel.append(head, body, statsEl);
    root.appendChild(panel);
    layer.appendChild(root);
    views[id].build(vis, ctl);
    ctl.insertBefore(msgEl, ctl.firstChild);
    if (id === 'rulet') { /* message kept from build */ }
    statsLine();
    const input = game.input;
    prevContext = input && typeof input.context === 'string' && input.context !== 'menu' ? input.context : null;
    safe(() => input.setContext('menu'));
    sfx(game, 'ui_confirm');
    return true;
  }
  function close(silent) {
    if (!root) return;
    const id = cur;
    safe(() => views[id].teardown());
    const r = root;
    root = null; cur = null; msgEl = null; walletEl = null; statsEl = null;
    r.classList.add('cs-out');
    setTimeout(() => r.remove(), 200);
    const input = game.input, ctx = prevContext || 'foot';
    prevContext = null;
    const menusOpen = game.ui && game.ui.menus && game.ui.menus.isOpen === true;
    if (!menusOpen && game.mode === 'play') safe(() => input.setContext(ctx));
    if (!silent) sfx(game, 'ui_back');
    const cb = onCloseCb; onCloseCb = null;
    if (typeof cb === 'function') safe(() => cb(id));
  }
  const onKey = (e) => {
    if (!root) return;
    if (e.code === 'Backspace') { e.preventDefault(); close(); return; }
    const v = views[cur];
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      if (cur === 'rulet') v.spin(); else if (cur === 'slot') v.spin(); else if (cur === 'at') v.run(); else if (cur === 'blackjack') { if (v.game.state === 'player') v.stand(); else v.deal(); }
    }
    if (cur === 'blackjack' && e.code === 'KeyH') v.hit();
    if (cur === 'blackjack' && e.code === 'KeyD') v.double();
  };
  window.addEventListener('keydown', onKey, true);
  const offBack = game.events.on('app:back', () => { if (root) close(); });

  return {
    open, close,
    get isOpen() { return !!root; },
    get gameId() { return cur; },
    rulet: views.rulet, blackjack: views.blackjack, slot: views.slot, at: views.at,
    update(realDt) {
      if (!root) return;
      const dt = Math.min(0.1, realDt);
      safe(() => views[cur].tick(dt));
      const input = game.input;
      if (input && input.context !== 'menu' && typeof input.setContext === 'function') safe(() => input.setContext('menu'));
    },
    refresh() { wallet(); statsLine(); },
    dispose() { close(true); window.removeEventListener('keydown', onKey, true); safe(offBack); if (layer) layer.remove(); layer = null; },
  };
}
