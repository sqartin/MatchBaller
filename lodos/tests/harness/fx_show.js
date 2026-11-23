// fx showcase: every particle type next to reference boxes, by day and by night, shot mid-burst.
import { bootFx, V } from './fx_common.js';
const h = await bootFx();
const { game } = h, fx = game.fx;
const BURST = ['dust', 'sparks', 'muzzle', 'hit_puff', 'debris', 'glass', 'water_splash', 'leaves'];
const CONT = ['smoke', 'exhaust', 'tire_smoke', 'fire'];
const spot = (i, row) => V(-13.5 + i * (row ? 9 : 3.86), row ? 0.3 : 0.4, row ? 9 : 0);
h.refBoxes(-17.5, 0); h.refBoxes(15, 9);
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
  h.cam([0, 5.5, -17], [0, 1.6, 3]);
  game.advance(2.5);
  burst(); game.advance(2 / 60); await h.shot(tag + '_wide_t0');
  game.advance(0.25); await h.shot(tag + '_wide_t1');
  game.advance(0.6); await h.shot(tag + '_wide_t2');
  // close-ups
  h.cam([-9, 2.6, -8], [-8, 1.3, 0]); burst(); game.advance(0.12); await h.shot(tag + '_close_a');
  game.advance(0.8);
  h.cam([7, 2.6, -8], [7.5, 1.3, 0]); burst(); game.advance(0.15); await h.shot(tag + '_close_b');
  h.cam([-9, 3.5, -1], [-9, 2.2, 9]); await h.shot(tag + '_close_smoke');
  h.cam([9, 3.5, -1], [9, 2.2, 9]); await h.shot(tag + '_close_fire');
  // explosion, staged
  h.cam([0, 4, -34], [0, 3.5, -20]);
  const e = V(0, 0.3, -20);
  fx.emit('explosion', { position: e }); fx.decal('scorch', V(0, 0, -20), V(0, 1, 0), 5);
  game.advance(3 / 60); await h.shot(tag + '_boom_0');
  game.advance(0.2); await h.shot(tag + '_boom_1');
  game.advance(0.45); await h.shot(tag + '_boom_2');
  game.advance(0.9); await h.shot(tag + '_boom_3');
  // tracers + flash
  h.cam([0, 2, -8], [0, 1.4, 0]);
  for (let i = 0; i < 5; i++) fx.tracer(V(-6, 1.4, -2 + i * 0.3), V(8, 1.2 + i * 0.3, 2), i % 2 ? 0x9fd8ff : undefined);
  fx.flash(V(-6, 1.4, -2), 0xffc27a, 1, 0.08);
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
