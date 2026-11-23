// fx showcase: every particle type next to reference boxes, by day and by night, shot mid-burst.
import { bootFx, V } from './fx_common.js';
const h = await bootFx();
const { game } = h, fx = game.fx;
const BURST = ['dust', 'sparks', 'muzzle', 'hit_puff', 'debris', 'glass', 'water_splash', 'leaves'];
const CONT = ['smoke', 'exhaust', 'tire_smoke', 'fire'];
const spot = (i, row) => V(row ? 9 - i * 6 : -10.5 + i * 3, row ? 0.3 : 0.4, row ? 10 : -40);
h.refBoxes(-13.5, -40); h.refBoxes(-14, 10); h.refBoxes(66, 0);
const emitters = CONT.map((t, i) => fx.emitter(t, { position: spot(i, 1), rate: t === 'fire' ? 30 : t === 'exhaust' ? 40 : 22 }));
function burst() {
  BURST.forEach((t, i) => {
    const p = spot(i, 0);
    const o = { position: p };
    if (t === 'muzzle') { p.y = 1.4; o.normal = V(1, 0, 0); }
    if (t === 'sparks' || t === 'hit_puff') o.normal = V(0, 1, 0);
    if (t === 'water_splash') p.y = 0;
    fx.emit(t, o);
  });
}
const result = { types: fx.types, shots: [] };
async function pass(tag) {
  game.advance(2.5);
  // bursts: camera looks north (−Z), so +X is on the right; order left → right as in BURST
  h.cam([-6, 1.9, -34.5], [-6, 0.9, -40]); burst(); game.advance(3 / 60); await h.shot(tag + '_a_t0');
  game.advance(0.15); await h.shot(tag + '_a_t1');
  game.advance(0.5); await h.shot(tag + '_a_t2');
  game.advance(3);
  h.cam([6, 1.9, -34.5], [6, 0.9, -40]); burst(); game.advance(3 / 60); await h.shot(tag + '_b_t0');
  game.advance(0.15); await h.shot(tag + '_b_t1');
  game.advance(0.5); await h.shot(tag + '_b_t2');
  // emitters: camera looks south (+Z): smoke, exhaust | tire_smoke, fire (left → right)
  h.cam([6, 2.2, 2.5], [6, 1.9, 10]); await h.shot(tag + '_smoke');
  h.cam([-6, 2.2, 2.5], [-6, 1.9, 10]); await h.shot(tag + '_fire');
  // explosion, staged
  h.cam([60, 3, 14], [60, 3.2, 0]);
  const e = V(60, 0.3, 0);
  fx.emit('explosion', { position: e }); fx.decal('scorch', V(60, 0, 0), V(0, 1, 0), 5);
  game.advance(3 / 60); await h.shot(tag + '_boom_0');
  game.advance(0.2); await h.shot(tag + '_boom_1');
  game.advance(0.45); await h.shot(tag + '_boom_2');
  game.advance(0.9); await h.shot(tag + '_boom_3');
  // tracers + flash
  h.cam([0, 2, -48], [0, 1.4, -40]);
  for (let i = 0; i < 5; i++) fx.tracer(V(-6, 1.4, -42 + i * 0.3), V(8, 1.2 + i * 0.3, -38), i % 2 ? 0x9fd8ff : undefined);
  fx.flash(V(-6, 1.4, -42), 0xffc27a, 1, 0.08);
  game.advance(1 / 60); await h.shot(tag + '_tracers');
  result.shots.push({ tag, stats: { ...fx.stats }, fxDraw: h.drawCalls('fx-') });
  game.advance(4);
}
await pass('day');
h.setNight(true);
await pass('night');
emitters.forEach((e) => e.stop());
game.advance(8);
result.afterStop = { ...fx.stats };
result.errors = game.errors.map((e) => String(e.error || e.message || e));
window.__harnessResult = result;
window.__harnessDone = true;
