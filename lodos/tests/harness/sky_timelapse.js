// 24 h time-lapse with the clock running (2 game minutes per frame = 120x real speed), photographic and procedural sky:
// reads back every frame. A crossfade / keyframe / loading pop shows up as a SPIKE: a frame-to-frame luminance change far
// above its neighbours' (the trend of dusk itself is removed). Asserts the photo sky's spikes stay below POP or within
// 35% of the procedural sky's (city light events spike both), and that the raw max step is no worse than procedural. At real speed every step is 120x smaller.
// Also tracks panorama residency (max resident keys, GPU texture count), photo-key misses and per-frame cost.
import { setupSkyScene } from './sky_common.js';
const s = await setupSkyScene();
const { game, sky } = s;
const gl = game.renderer.getContext();
const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
const buf = new Uint8Array(W * H * 4);
const POP = 0.006;         // max allowed spike of mean display luminance (0..1) above the local trend
const R = { quality: game.quality.name, size: [W, H], threshold: POP, modes: {} };

function measure() {
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  let all = 0, n = 0, top = 0, nt = 0;
  for (let y = 2; y < H; y += 6) {
    for (let x = 2; x < W; x += 6) {
      const i = (y * W + x) * 4;
      const l = (buf[i] * 0.2126 + buf[i + 1] * 0.7152 + buf[i + 2] * 0.0722) / 255;
      all += l; n++;
      if (y > H * 0.72) { top += l; nt++; }        // readPixels rows start at the bottom: this is the upper sky band
    }
  }
  return [all / n, top / nt];
}

async function sweep(photoOn) {
  sky.setPhotoEnabled(photoOn);
  sky.setWeather('clear', 0);
  sky.setTime(12);
  await sky.skyReady(8000);
  sky.setTimePaused(false);
  sky.timeScale = 120;                                   // game minutes per second → 2 game minutes per 1/60 s frame
  s.view('west');
  const st0 = sky.photoStats();
  let prev = null, maxAll = 0, maxTop = 0, atAll = 0, atTop = 0, maxRes = 0, maxTex = 0, ms = 0, frames = 0;
  const curve = [], dA = [], dT = [];
  const t0 = performance.now();
  for (let f = 0; f < 720; f++) {
    game.advance(1 / 60);
    const tr = performance.now();
    game.render(1 / 60);
    const m = measure();
    ms += performance.now() - tr; frames++;
    if (prev) {
      const da = Math.abs(m[0] - prev[0]), dt = Math.abs(m[1] - prev[1]);
      dA.push([m[0] - prev[0], sky.timeOfDay]); dT.push([m[1] - prev[1], sky.timeOfDay]);
      if (da > maxAll) { maxAll = da; atAll = sky.timeOfDay; }
      if (dt > maxTop) { maxTop = dt; atTop = sky.timeOfDay; }
    }
    prev = m;
    if (f % 30 === 0) curve.push([+sky.timeOfDay.toFixed(2), +m[0].toFixed(3), +m[1].toFixed(3)]);
    if (photoOn) {
      const st = sky.photoStats();
      maxRes = Math.max(maxRes, st.resident.length);
    }
    maxTex = Math.max(maxTex, game.renderer.info.memory.textures);
    await new Promise((r) => setTimeout(r, 0));          // let panorama loads complete like they would in real play
  }
  sky.setTimePaused(true);
  sky.timeScale = 1;
  const st1 = sky.photoStats();
  const spike = (d) => {
    let mx = 0, at = 0;
    for (let i = 2; i < d.length - 2; i++) {
      const trend = (d[i - 2][0] + d[i - 1][0] + d[i + 1][0] + d[i + 2][0]) / 4;
      const e = Math.abs(d[i][0] - trend);
      if (e > mx) { mx = e; at = d[i][1]; }
    }
    return [+mx.toFixed(4), +at.toFixed(2)];
  };
  const [spA, spAt] = spike(dA), [spT, spTt] = spike(dT);
  return {
    maxStepFrame: +maxAll.toFixed(4), at: +atAll.toFixed(2), maxStepSky: +maxTop.toFixed(4), atSky: +atTop.toFixed(2),
    spikeFrame: spA, spikeFrameAt: spAt, spikeSky: spT, spikeSkyAt: spTt,
    pass: spA < POP && spT < POP,
    maxResidentPanoramas: maxRes, maxGpuTextures: maxTex,
    photoMisses: photoOn ? st1.misses - st0.misses : 0, loads: photoOn ? st1.loads - st0.loads : 0, evictions: photoOn ? st1.evictions - st0.evictions : 0,
    renderMsPerFrame: +(ms / frames).toFixed(1), wallSec: +((performance.now() - t0) / 1000).toFixed(1), curve,
  };
}

R.modes.photo = await sweep(true);
R.modes.procedural = await sweep(false);
const P = R.modes.photo, Q = R.modes.procedural;
R.noWorseThanProcedural = P.maxStepFrame <= Q.maxStepFrame * 1.25 + 0.002 && P.maxStepSky <= Q.maxStepSky * 1.25 + 0.002;
// the city itself has a few discrete events (street lights / windows switching, probe refreshes) that spike in BOTH
// modes at the same hours; the photo sky must not add a pop of its own on top of them
R.spikeOk = P.spikeFrame <= Math.max(POP, Q.spikeFrame * 1.35) && P.spikeSky <= Math.max(POP, Q.spikeSky * 1.35);
R.pass = R.spikeOk && R.noWorseThanProcedural && P.photoMisses === 0;
R.errors = game.errors;
window.__harnessResult = R;
window.__harnessDone = true;
