// Photographic vs procedural sky: same views / times / weathers with the photo path on and off, texture residency,
// GPU texture counts and a per-frame cost comparison (software GL: relative numbers only).
import { setupSkyScene, hhmm } from './sky_common.js';
const s = await setupSkyScene();
const { game, sky } = s;
sky.setTimePaused(true);
const R = { quality: game.quality.name, assets: game.assets.available, times: [], weather: [], cost: {} };
const gl = game.renderer.getContext();
const px = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
const SHOTS = (new URLSearchParams(location.search).get('shots') ?? '1') !== '0';

async function both(label, view) {
  for (const on of [true, false]) {
    sky.setPhotoEnabled(on);
    s.view(view);
    await s.shot(`${label}_${on ? 'photo' : 'proc'}`);
  }
  sky.setPhotoEnabled(true);
}
const lum = (c) => +(c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722).toFixed(4);
for (const h of [6, 9, 13, 17.5, 19, 20.5, 0]) {
  sky.setTime(h);
  await sky.skyReady(8000);
  sky.setTime(h);
  const st = sky.photoStats();
  const fogP = game.scene.fog.color.clone(), hemiP = sky.hemi.color.clone();
  if (SHOTS) await both(`t${hhmm(h)}_west`, 'west');
  if (SHOTS && (h === 13 || h === 19)) await both(`t${hhmm(h)}_shadow`, 'shadow');
  R.times.push({ h, photo: st.active, weights: st.weights, resident: st.resident, gpuTextures: game.renderer.info.memory.textures,
    fog: fogP.toArray().map((v) => +v.toFixed(3)), fogL: lum(fogP), hemi: hemiP.toArray().map((v) => +v.toFixed(2)) });
}
for (const [w, h] of [['cloudy', 15], ['rain', 14], ['storm', 14], ['fog', 10], ['storm', 21.5], ['rain', 19]]) {
  sky.setWeather(w, 0); sky.setTime(h); game.advance(20);
  await sky.skyReady(8000);
  if (SHOTS) await both(`w_${w}_${hhmm(h)}`, 'west');
  const st = sky.photoStats();
  R.weather.push({ w, h, weights: st.weights, resident: st.resident, gpuTextures: game.renderer.info.memory.textures });
}
sky.setWeather('clear', 0);

// ---- cost: same frame rendered N times per mode (sync with a 1-pixel readback)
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
R.final = sky.photoStats();
R.gpu = game.renderer.info.memory;
R.errors = game.errors;
window.__harnessResult = R;
window.__harnessDone = true;
