// Casino game rules (pure, deterministic given an rng with next() → [0,1)). Used by gameplay/casino.js + ui casinoUI.
//   Roulette   European single zero. Bets: { type: 'num', n } 35:1 · 'red' 'black' 'odd' 'even' 'low' 'high' 1:1 ·
//              { type: 'dozen', d: 0..2 } / { type: 'col', c: 0..2 } 2:1. House edge 1/37 ≈ 2.7 %.
//              rouletteSpin(rng) → 0..36;  roulettePayout(bet, n) → total returned for a 1 ₺ stake (0 = lost).
//   Blackjack  6-deck shoe, dealer stands on all 17s, blackjack pays 3:2, double on the first two cards, no split.
//              new Blackjack(rng) → { deal(bet), hit(), stand(), double(), state, player[], dealer[], bet, result,
//              payout (total returned), handValue(cards) }. Cards: { r: 1..13, s: 0..3 }.
//   Slots      3 reels × 20 stops (weights below), one payline: three of a kind pays SLOT_PAYS[sym] × bet, exactly two
//              nazar (anywhere) pays 5 × bet. RTP = slotRtp() ≈ 90.5 %.
//   Horses     6 horses, win probability p, decimal odds = floor(10 · 0.85 / p) / 10 (≈ 15 % margin).
//              raceResult(rng) → { order: [horse index…] (winner first), times: [s per horse] }.
export const RED = Object.freeze([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const WHEEL_ORDER = Object.freeze([0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]);
export const isRed = (n) => RED.includes(n);

export function rouletteSpin(rng) { return Math.min(36, Math.floor(rng.next() * 37)); }
export function roulettePayout(bet, n) {
  if (!bet) return 0;
  const z = n === 0;
  switch (bet.type) {
    case 'num': return bet.n === n ? 36 : 0;
    case 'red': return !z && isRed(n) ? 2 : 0;
    case 'black': return !z && !isRed(n) ? 2 : 0;
    case 'odd': return !z && n % 2 === 1 ? 2 : 0;
    case 'even': return !z && n % 2 === 0 ? 2 : 0;
    case 'low': return n >= 1 && n <= 18 ? 2 : 0;
    case 'high': return n >= 19 ? 2 : 0;
    case 'dozen': return !z && Math.floor((n - 1) / 12) === bet.d ? 3 : 0;
    case 'col': return !z && (n - 1) % 3 === bet.c ? 3 : 0;
    default: return 0;
  }
}
export const betKey = (b) => (b.type === 'num' ? 'n' + b.n : b.type === 'dozen' ? 'd' + b.d : b.type === 'col' ? 'c' + b.c : b.type);
export function betLabel(b) {
  switch (b.type) {
    case 'num': return String(b.n);
    case 'red': return 'Kırmızı'; case 'black': return 'Siyah'; case 'odd': return 'Tek'; case 'even': return 'Çift';
    case 'low': return '1–18'; case 'high': return '19–36';
    case 'dozen': return `${b.d + 1}. düzine`; case 'col': return `${b.c + 1}. kolon`;
    default: return '?';
  }
}

// ------------------------------------------------------------------------------------------------ blackjack
export function handValue(cards) {
  let v = 0, aces = 0;
  for (const c of cards) { const r = c.r; if (r === 1) { aces++; v += 11; } else v += r >= 10 ? 10 : r; }
  while (v > 21 && aces > 0) { v -= 10; aces--; }
  return v;
}
const isBJ = (cards) => cards.length === 2 && handValue(cards) === 21;
export class Blackjack {
  constructor(rng, decks = 6) { this.rng = rng; this.decks = decks; this.shoe = []; this.reset(); }
  reset() { this.player = []; this.dealer = []; this.bet = 0; this.state = 'idle'; this.result = null; this.payout = 0; this.doubled = false; }
  _shuffle() {
    const s = [];
    for (let d = 0; d < this.decks; d++) for (let su = 0; su < 4; su++) for (let r = 1; r <= 13; r++) s.push({ r, s: su });
    for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(this.rng.next() * (i + 1)); const t = s[i]; s[i] = s[j]; s[j] = t; }
    this.shoe = s;
  }
  _draw() { if (this.shoe.length < 20) this._shuffle(); return this.shoe.pop(); }
  /** Start a hand with `bet` (already taken from the wallet by the caller). */
  deal(bet) {
    if (this.state === 'player') return false;
    this.reset();
    this.bet = bet; this.state = 'player';
    this.player.push(this._draw()); this.dealer.push(this._draw()); this.player.push(this._draw()); this.dealer.push(this._draw());
    if (isBJ(this.player) || isBJ(this.dealer)) this._settle();
    return true;
  }
  hit() {
    if (this.state !== 'player') return false;
    this.player.push(this._draw());
    if (handValue(this.player) > 21) this._settle();
    else if (handValue(this.player) === 21) this.stand();
    return true;
  }
  /** Double: the caller takes another `bet` from the wallet first. */
  double() {
    if (this.state !== 'player' || this.player.length !== 2) return false;
    this.bet *= 2; this.doubled = true;
    this.player.push(this._draw());
    if (handValue(this.player) > 21) this._settle(); else this.stand();
    return true;
  }
  stand() {
    if (this.state !== 'player') return false;
    this.state = 'dealer';
    while (handValue(this.dealer) < 17) this.dealer.push(this._draw());
    this._settle();
    return true;
  }
  _settle() {
    const p = handValue(this.player), d = handValue(this.dealer), pbj = isBJ(this.player), dbj = isBJ(this.dealer);
    let r, pay;
    if (pbj && dbj) { r = 'push'; pay = this.bet; }
    else if (pbj) { r = 'blackjack'; pay = this.bet * 2.5; }
    else if (dbj) { r = 'lose'; pay = 0; }
    else if (p > 21) { r = 'bust'; pay = 0; }
    else if (d > 21 || p > d) { r = 'win'; pay = this.bet * 2; }
    else if (p === d) { r = 'push'; pay = this.bet; }
    else { r = 'lose'; pay = 0; }
    this.result = r; this.payout = Math.round(pay); this.state = 'done';
  }
}

// ------------------------------------------------------------------------------------------------ slots
export const SLOT_SYMBOLS = Object.freeze([
  { id: 'kule', name: 'Kız Kulesi', weight: 1 },
  { id: 'nazar', name: 'Nazar boncuğu', weight: 2 },
  { id: 'lale', name: 'Lale', weight: 3 },
  { id: 'marti', name: 'Martı', weight: 4 },
  { id: 'cay', name: 'Çay', weight: 5 },
  { id: 'simit', name: 'Simit', weight: 5 },
]);
export const SLOT_PAYS = Object.freeze({ kule: 500, nazar: 100, lale: 40, marti: 20, cay: 10, simit: 10 });
export const TWO_NAZAR = 5;
export const REEL = Object.freeze((() => {
  // interleaved strip (20 stops) so neighbours vary on screen
  const bag = [];
  for (const s of SLOT_SYMBOLS) for (let i = 0; i < s.weight; i++) bag.push(s.id);
  const order = [0, 7, 14, 3, 10, 17, 6, 13, 1, 8, 15, 4, 11, 18, 2, 9, 16, 5, 12, 19];
  return order.map((i) => bag[i]);
})());
export function slotSpin(rng) { return [0, 1, 2].map(() => Math.min(REEL.length - 1, Math.floor(rng.next() * REEL.length))); }
export function slotPayout(stops, bet) {
  const s = stops.map((i) => REEL[i]);
  if (s[0] === s[1] && s[1] === s[2]) return { mult: SLOT_PAYS[s[0]], line: s, kind: 'three' };
  const nz = s.filter((x) => x === 'nazar').length;
  if (nz === 2) return { mult: TWO_NAZAR, line: s, kind: 'nazar' };
  return { mult: 0, line: s, kind: 'none', bet };
}
export function slotRtp() {
  let tot = 0;
  const n = REEL.length;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) tot += slotPayout([a, b, c], 1).mult;
  return tot / (n * n * n);
}

// ------------------------------------------------------------------------------------------------ horses
export const HORSES = Object.freeze([
  { name: 'Boğaz Rüzgârı', color: '#c0202a', p: 0.3 },
  { name: 'Kara Simit', color: '#1f5fb8', p: 0.22 },
  { name: 'Lodos', color: '#e0a526', p: 0.17 },
  { name: 'Çapkın Martı', color: '#f2efe6', p: 0.13 },
  { name: 'Galata Yıldızı', color: '#2f8a3a', p: 0.1 },
  { name: 'Fındık', color: '#8a5a30', p: 0.08 },
].map((h) => ({ ...h, odds: Math.floor((10 * 0.85) / h.p) / 10 })));
export function raceResult(rng) {
  const left = HORSES.map((h, i) => i), order = [];
  while (left.length) {
    let tot = 0; for (const i of left) tot += HORSES[i].p;
    let x = rng.next() * tot, k = 0;
    for (; k < left.length - 1; k++) { x -= HORSES[left[k]].p; if (x <= 0) break; }
    order.push(left.splice(k, 1)[0]);
  }
  const times = new Array(HORSES.length);
  order.forEach((h, rank) => { times[h] = 8 + rank * (0.18 + rng.next() * 0.22); });
  return { order, times };
}
/** 0..1 track position of a horse at time t (s) for a race result — monotonic, lead changes, exact finishing order. */
export function horseAt(res, h, t) {
  const T = res.times[h];
  const u = Math.min(1, t / T);
  const wob = 0.05 * Math.sin(u * Math.PI * (2 + (h % 3))) * Math.sin(u * Math.PI) * (h % 2 ? 1 : -1);
  return Math.max(0, Math.min(1, u + wob * (1 - u)));
}
