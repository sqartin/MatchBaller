import { bootFx, V } from './fx_common.js';
const h = await bootFx();
const { game } = h, fx = game.fx;
h.cam([0, 4, -14], [0, 3, 0]);
h.refBoxes(-6, 0);
fx.emit('explosion', { position: V(0, 0.3, 0) });
const log = [];
for (let i = 0; i < 8; i++) { game.advance(0.1); log.push([game.time.elapsed.toFixed(2), fx.stats.alpha, fx.stats.additive]); if (i < 6) await h.shot('b' + i); }
window.__harnessResult = { log, auto: game.renderer.info.autoReset };
window.__harnessDone = true;
