// Casino: venue → interior (screens), each game UI, payouts / charges / limits / stats.
//   node tools/harness.mjs tests/harness/leisure_casino.js --seconds 300 --mobile
import { bootLeisure } from './leisure_common.js';
import { roulettePayout, slotPayout, HORSES } from '../../src/gameplay/casinoGames.js';

const { game, run, shot, R, check } = await bootLeisure();
const pl = game.player, cas = game.casino, ui = cas.ui;
game.flow.newGame && (await Promise.race([game.flow.newGame(), new Promise((r) => setTimeout(r, 4000))]));
game.flow.finish && game.flow.finish();
await run(1);
if (game.missions.active) game.missions.abort();
pl.addMoney(100000 - pl.money);
const v = cas.venue;
check('venue found', !!v, v && { x: Math.round(v.x), z: Math.round(v.z) });
pl.teleport(v.x + v.door.nx * 4, 0, v.z + v.door.nz * 4, v.yaw + Math.PI);
await run(1.5);
await shot('casino_front');
pl.teleport(v.x, 0, v.z, v.yaw + Math.PI);
await run(2.5, () => game.activities.interiors.inside);
check('inside casino', game.activities.interiors.inside && game.activities.interiors.kind === 'casino');
const it = game.activities.interiors, a = it.anchor;
const cam = (p, t, fov = 60) => { game.cameraRig.cinematic({ position: [a.x + p[0], a.y + p[1], a.z + p[2]], lookAt: [a.x + t[0], a.y + t[1], a.z + t[2]], fov, blend: 0 }); };
await run(1.5);
await shot('casino_spawn');
cam([0, 3.2, -8.5], [0, 0.8, 2], 70); await run(0.8); await shot('casino_overview');
cam([-8, 2.6, -6], [-5, 1.0, 0], 60); await run(0.5); await shot('casino_roulette_slots');
cam([8, 2.4, -6.5], [5, 1.0, -1], 60); await run(0.5); await shot('casino_blackjack_bar');
cam([2, 2.0, 0], [0, 2.4, 9], 62); await run(0.5); await shot('casino_horses_wall');
game.cameraRig.endCinematic(0);
// walk to the roulette spot and press interact
const spot = (id) => it.spec.spots.find((s) => s.id === id);
async function useSpot(id) {
  const s = spot(id);
  pl.teleport(a.x + s.x, a.y + 0.05, a.z + s.z, 0);
  await run(0.4);
  await window.__key('KeyE', 'down'); await run(0.15); await window.__key('KeyE', 'up'); await run(0.4);
  if (!ui.isOpen) { await window.__key('KeyF', 'down'); await run(0.15); await window.__key('KeyF', 'up'); await run(0.4); }
  return ui.isOpen && ui.gameId === id;
}
// ---- roulette
check('rulet opens at the table', await useSpot('rulet'));
let m0 = pl.money;
check('rulet bet red', ui.rulet.bet('red', null, 100));
check('rulet bet 17', ui.rulet.bet('num', 17, 50));
check('rulet single-bet limit', ui.rulet.bet('num', 5, 2500) === false);
const rr = ui.rulet.spin();
check('rulet charges the stake', rr && pl.money === m0 - 150, { m0, m: pl.money, rr });
await run(1.0); await shot('game_rulet_spin');
ui.rulet.skip();
const expect = roulettePayout({ type: 'red' }, rr.n) * 100 + roulettePayout({ type: 'num', n: 17 }, rr.n) * 50;
check('rulet pays out correctly', rr.payout === expect && pl.money === m0 - 150 + expect, { n: rr.n, payout: rr.payout, expect, money: pl.money });
await run(0.3); await shot('game_rulet_result');
ui.close(); await run(0.6);
check('rulet closed, player free', !ui.isOpen && !pl.frozen);
// ---- blackjack
check('blackjack opens', await useSpot('blackjack'));
m0 = pl.money;
check('blackjack deal', ui.blackjack.deal(200));
check('blackjack charged', pl.money === m0 - 200, { m: pl.money, m0 });
await run(0.4); await shot('game_blackjack_deal');
const g = ui.blackjack.game;
if (g.state === 'player') ui.blackjack.stand();
check('blackjack pays per result', pl.money === m0 - g.bet + g.payout && ({ win: 400, blackjack: 500, push: 200, lose: 0, bust: 0 })[g.result] === g.payout, { result: g.result, payout: g.payout, money: pl.money });
await run(0.4); await shot('game_blackjack_result');
ui.close(); await run(0.4);
// ---- slots
check('slot opens', await useSpot('slot'));
m0 = pl.money;
const sr = ui.slot.spin(50);
check('slot charges', sr && pl.money === m0 - 50);
await run(0.7); await shot('game_slot_spin');
ui.slot.skip();
check('slot pays mult × bet', pl.money === m0 - 50 + slotPayout(sr.stops, 50).mult * 50, { sr, money: pl.money });
await run(0.3); await shot('game_slot_result');
// force a jackpot line to check the paytable (kule × 3)
let jackpot = null; const rng0 = game.rng.next; let k = 0; game.rng.next = () => 0.0;   // stop 0 = kule on every reel
m0 = pl.money; jackpot = ui.slot.spin(10); ui.slot.skip(); game.rng.next = rng0; void k;
check('slot jackpot pays 500×', jackpot && jackpot.mult === 500 && pl.money === m0 - 10 + 5000, { jackpot, d: pl.money - m0 });
await run(0.3); await shot('game_slot_jackpot');
ui.close(); await run(0.4);
// ---- horses
check('at opens', await useSpot('at'));
m0 = pl.money;
ui.at.bet(2, 500);
const hr = ui.at.run();
check('at charges', hr && pl.money === m0 - 500);
await run(3.5); await shot('game_at_race');
ui.at.skip();
const win = hr.order[0] === 2;
check('at pays odds on a win', pl.money === m0 - 500 + (win ? Math.round(500 * HORSES[2].odds) : 0), { order: hr.order, money: pl.money - m0 });
await run(0.3); await shot('game_at_result');
// ---- limits / no money
pl.addMoney(-pl.money + 5);
m0 = pl.money;
check('no money: slot refuses', ui.at.run() === null && pl.money === m0);
ui.close(); await run(0.4);
const st = game.save.get('casino');
check('stats saved', st && st.rounds === 5 && st.games.rulet.rounds === 1 && st.games.slot.rounds === 2, st);
R.stats = st;
R.errors = game.errors.map((e) => `${e.system}.${e.hook}: ${e.message}`);
check('no system errors', game.errors.length === 0, R.errors);
window.__harnessResult = R;
window.__harnessDone = true;
