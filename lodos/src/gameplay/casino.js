// casino — "Altın Boğaz Kulüp", the city's (fictional) casino. Registered system 'casino' (after the activities).
//   Venue (gameplay/venues.js, chip badge on the map) near Dolmabahçe / Beşiktaş → interiors room 'casino'
//   (world/leisureRooms.js: roulette + blackjack tables with croupiers, slot machines, the horse-race betting wall, bar,
//   chandeliers, guests). Walk up to a table / machine / the betting counter (interact) → Deniz takes his place, a
//   table-side camera shot, and the game panel (ui/casinoUI.js) opens:
//     Rulet       European single zero, inside / outside bets, animated wheel + ball.
//     Blackjack   hit / stand / double, dealer stands on 17, 3:2 blackjack.
//     Slot        3 reels (simit, çay, nazar boncuğu, martı, lale, Kız Kulesi), one payline, RTP ≈ 90 %.
//     At yarışı   6 horses with odds, simulated 2D race.
//   Money comes from / goes to the player's wallet; table limits per game (LIMITS); gambling statistics are saved
//   under 'casino' ({ rounds, wagered, won, biggest, games: { id: { rounds, wagered, won } } }).
// API: venue, ui (casinoUI API: rulet / blackjack / slot / at views for scripted play), stats, LIMITS,
//      play(gameId) → bool (opens a game panel directly, e.g. from tests / the dev menu; needs no room), close(),
//      reset(), dispose().
// Events: 'casino:round' { game, stake, payout }, 'casino:open' { game, open }.
import { createVenues } from './venues.js';
import { createCasinoUI } from '../ui/casinoUI.js';
import '../world/leisureRooms.js';

const SLOT = 'casino';
export const CASINO_SITE = { id: 'altin_bogaz', name: 'Altın Boğaz Kulüp', sub: 'Kumarhane · Beşiktaş', target: { x: -300, z: -60 } };
export const LIMITS = Object.freeze({
  rulet: { min: 10, max: 2000, table: 5000 },
  blackjack: { min: 20, max: 2500 },
  slot: { min: 10, max: 250 },
  at: { min: 20, max: 3000 },
});
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const fresh = () => ({ rounds: 0, wagered: 0, won: 0, biggest: 0, games: {} });

export function createCasino(game) {
  let stats = fresh(), venues = null, venue = null, offs = [], promptKey = null, seated = null;
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('casino', 'casino', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const interiors = () => (real(game.activities) ? game.activities.interiors : null);
  const rng = { next: () => (game.rng && typeof game.rng.next === 'function' ? game.rng.next() : Math.random()) };
  const persist = () => safe(() => game.save.set(SLOT, stats));
  function load() {
    const d = safe(() => game.save.get(SLOT, null));
    stats = fresh();
    if (d && typeof d === 'object') { for (const k of ['rounds', 'wagered', 'won', 'biggest']) stats[k] = num(d[k]); if (d.games && typeof d.games === 'object') stats.games = JSON.parse(JSON.stringify(d.games)); }
  }
  const bank = {
    rng, limits: LIMITS,
    money: () => num(game.player && game.player.money),
    take(n) { const p = game.player; if (!p || num(p.money) < n || !(n > 0)) return false; safe(() => p.addMoney(-n)); return true; },
    give(n) { const p = game.player; if (p && n > 0) safe(() => p.addMoney(n)); },
    record(id, stake, payout) {
      stats.rounds++; stats.wagered += stake; stats.won += payout; stats.biggest = Math.max(stats.biggest, payout - stake);
      const g = stats.games[id] || (stats.games[id] = { rounds: 0, wagered: 0, won: 0 });
      g.rounds++; g.wagered += stake; g.won += payout;
      persist();
      game.events.emit('casino:round', { game: id, stake, payout });
    },
    stats: () => stats,
  };
  const cui = createCasinoUI(game, bank);

  function setPrompt(text, short) {
    const key = text || null;
    if (key === promptKey) return;
    promptKey = key;
    const u = ui();
    if (u) safe(() => u.prompt(key ? 'interact' : null, key || undefined));
    safe(() => game.input.setPrompt('interact', key ? short || 'Oyna' : null));
  }
  function inside() { const it = interiors(); return it && it.inside && it.kind === 'casino' && it.spec && it.spec.spots ? it : null; }

  function sit(spot) {
    const it = inside(), p = game.player;
    if (!it || !p || cui.isOpen) return false;
    const a = it.anchor, st = spot.stand;
    p.frozen = true;
    safe(() => p.holsterWeapon && p.holsterWeapon());
    if (st) safe(() => p.teleport(a.x + st.x, a.y + 0.05, a.z + st.z, st.yaw));
    if (spot.view && real(game.cameraRig)) {
      const v = spot.view;
      safe(() => game.cameraRig.cinematic({ position: [a.x + v.position[0], a.y + v.position[1], a.z + v.position[2]], lookAt: [a.x + v.lookAt[0], a.y + v.lookAt[1], a.z + v.lookAt[2]], fov: v.fov || 50, blend: 0.5 }));
    }
    seated = spot.id;
    setPrompt(null);
    return play(spot.id, true);
  }
  function play(id, fromSpot) {
    if (!LIMITS[id]) return false;
    const ok = cui.open(id, { sub: CASINO_SITE.name, onClose: () => onClosed(id) });
    if (!ok && fromSpot) onClosed(id);
    if (ok) game.events.emit('casino:open', { game: id, open: true });
    return ok;
  }
  function onClosed(id) {
    const p = game.player;
    if (seated) { seated = null; if (real(game.cameraRig)) safe(() => game.cameraRig.endCinematic(0.5)); }
    if (p) p.frozen = false;
    game.events.emit('casino:open', { game: id, open: false });
  }

  function init() {
    load();
    venues = createVenues(game, { interiors });
    venue = venues.add({ id: CASINO_SITE.id, room: 'casino', name: CASINO_SITE.name, sub: 'Kumarhane', label: CASINO_SITE.sub, color: 0xd9a93a, signScale: 1.6, badge: 'casino', blipLabel: `Kumarhane · ${CASINO_SITE.name}`, target: CASINO_SITE.target });
    const ev = game.events;
    offs = [
      ev.on('flow:continued', load),
      ev.on('flow:newGame', () => { stats = fresh(); persist(); }),
      ev.on('interior:exit', () => { if (cui.isOpen) cui.close(true); setPrompt(null); }),
      ev.on('player:wasted', () => { if (cui.isOpen) cui.close(true); }),
      ev.on('interior:threat', () => { if (cui.isOpen) cui.close(true); }),
    ];
  }
  function update(dt) {
    if (venues) venues.update(dt);
    const it = inside();
    if (!it || cui.isOpen || game.mode !== 'play' || !game.player || game.player.frozen || it.scared) { if (promptKey && !cui.isOpen) setPrompt(null); return; }
    const p = game.player.position, a = it.anchor;
    let near = null;
    for (const s of it.spec.spots) if (Math.hypot(p.x - (a.x + s.x), p.z - (a.z + s.z)) < s.r) { near = s; break; }
    setPrompt(near ? near.label : null, near && near.short);
    if (near && safe(() => game.input.pressed('interact')) === true) sit(near);
  }

  return {
    name: 'casino',
    init, update,
    frameUpdate(realDt) { cui.update(realDt); },
    get venue() { return venue; },
    get stats() { return stats; },
    ui: cui, LIMITS, play,
    close() { cui.close(); },
    reset() { stats = fresh(); persist(); },
    dispose() { for (const off of offs) safe(off); offs = []; cui.dispose(); if (venues) venues.dispose(); setPrompt(null); },
  };
}
