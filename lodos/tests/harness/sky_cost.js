// Per-frame cost of the photographic vs procedural sky (same frame rendered N times, synced with a 1-px readback).
// Software GL: compare the two columns, not absolute numbers.
import { setupSkyScene } from './sky_common.js';
const s = await setupSkyScene();
const { game, sky } = s;
sky.setTimePaused(true);
const gl = game.renderer.getContext();
const px = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
const R = { cost: {} };
async function cost(view, h) {
  sky.setTime(h); s.view(view);
  const out = {};
  for (const on of [true, false, true, false]) {
    sky.setPhotoEnabled(on); await sky.skyReady(8000);
    game.render(1 / 60); sync();
    const t0 = performance.now();
    for (let i = 0; i < 12; i++) { game.render(1 / 60); sync(); }
    const ms = (performance.now() - t0) / 12;
    const k = on ? 'photo' : 'proc';
    out[k] = Math.min(out[k] ?? 1e9, +ms.toFixed(1));
  }
  sky.setPhotoEnabled(true);
  return out;
}
R.cost.up13 = await cost('up', 13);
R.cost.west19 = await cost('west', 19);
R.cost.sea0 = await cost('sea', 0);
for (const q of ['low', 'high']) {
  game.setQuality(q);
  R.cost['up13_' + q] = await cost('up', 13);
}
R.gpu = game.renderer.info.memory;
R.errors = game.errors;
window.__harnessResult = R;
window.__harnessDone = true;
