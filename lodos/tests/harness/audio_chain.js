// Wave 3 crackle-fix verification, all offline through the production master chain (OfflineAudioContext):
//   1. pre-rendered loops vs. their live recipes (level / colour) + loop-seam click check
//   2. streamed music (MusicStream: offline segments) vs. the live Kit — level, colour, clicks at segment joins
//   3. loud scene (gunfight + explosions + siren + engine + radio + dialogue): peak dBFS, clipped samples, samples in
//      the safety clipper's non-linear zone — new chain vs. the pre-wave-3 chain (rebuilt here for comparison)
//   4. zipper check: a 1 kHz tone through 20 Hz SpatialOut updates / duck ramps vs. raw per-frame .value steps
//   5. a real voice mp3 (22.05 kHz / 32 kbps) decoded + played through the chain with ducking: peak / clipper zone
//   6. render cost: seconds of CPU per second of audio for the old live graph (ambience + kit) vs. buffered playback
//   node tools/harness.mjs tests/harness/audio_chain.js --seconds 300 --shots 0
import { createRig, measureMakeup, newOfflineContext, renderOffline, Patch, SpatialOut, spatialGain, COMP } from '../../src/audio/synth.js';
import { LOOPS, LOOP_NAMES, prerenderLoops, loopBuffer } from '../../src/audio/loops.js';
import { createKit } from '../../src/audio/music.js';
import { MusicStream } from '../../src/audio/musicStream.js';
import { createAmbience, prerenderBeds } from '../../src/audio/ambient.js';
import { SFX, renderSfx } from '../../src/audio/sfx.js';
import { ENGINE_PROFILES, createPlayerVoice, renderEngineLayers, createBufferedPlayerVoice, prerenderRolling } from '../../src/audio/engineSound.js';
import { offlineRig, renderLoop as renderLiveLoop, analyze, SR, fft } from './audio_util.js';

const out = { problems: [], loops: [], music: [], loud: {}, zipper: {}, voice: {}, cost: {} };
const bad = (m) => out.problems.push(m);
const r3 = (v) => +v.toFixed(3);
const db = (v) => +(20 * Math.log10(v + 1e-12)).toFixed(1);

/** Largest |second difference| (click energy) in ±6 ms around each time vs. the 99th percentile elsewhere. */
function clickRatio(buf, times) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length;
  const dd = new Float32Array(n);
  for (let i = 2; i < n; i++) dd[i] = Math.abs(d[i] - 2 * d[i - 1] + d[i - 2]);
  const sorted = Float32Array.from(dd).sort();
  const p99 = sorted[Math.floor(n * 0.995)] || 1e-9;
  let worst = 0;
  for (const t of times) {
    const a = Math.max(2, Math.floor((t - 0.006) * sr)), b = Math.min(n, Math.floor((t + 0.006) * sr));
    for (let i = a; i < b; i++) if (dd[i] > worst) worst = dd[i];
  }
  return r3(worst / p99);
}
/** Clipper statistics of a rendered master output. */
function clipStats(buf) {
  let peak = 0, over99 = 0, over90 = 0, over60 = 0, n = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; if (a >= 0.985) over99++; if (a > 0.9) over90++; if (a > 0.6) over60++; n++; }
  }
  return { peakDbfs: db(peak), clipped: over99, inClipperZone: over90, pctClipperZone: +(100 * over90 / n).toFixed(3), pctAbove06: +(100 * over60 / n).toFixed(3) };
}

// ------------------------------------------------------------------------------------------ 1. loops
await prerenderLoops();
for (const name of LOOP_NAMES) {
  const buf = loopBuffer(name);
  if (!buf) { bad('loop not pre-rendered: ' + name); continue; }
  const def = LOOPS[name];
  const o = await offlineRig(4);
  const p = new Patch(o.rig, 7);
  const g = p.gain(def.gain, o.rig.buses.sfx);
  const src = p.buffer(buf, g, 0, true, 0);
  // play across the loop point twice (the loop seam must not click)
  src.loopStart = 0; src.loopEnd = buf.duration;
  src.stop(4);
  const rb = await o.render();
  const live = analyze(await renderLiveLoop(name, 4)), mb = analyze(rb);
  const seams = []; for (let t = buf.duration; t < 4; t += buf.duration) seams.push(t + 0.0);
  const cr = seams.length ? clickRatio(rb, seams) : 0;
  out.loops.push(`${name}: rms ${mb.rms} (live ${live.rms}) centroid ${mb.cent} (live ${live.cent}) peak ${mb.peak} seamClick×${cr} len ${buf.duration.toFixed(2)}s @${buf.sampleRate}`);
  if (!(mb.rms > live.rms * 0.5 && mb.rms < live.rms * 2)) bad(`loop ${name}: level ${mb.rms} vs live ${live.rms}`);
  if (cr > 3) bad(`loop ${name}: click at the loop seam (${cr}× the 99.5th percentile)`);
}

// ------------------------------------------------------------------------------------------ 2. streamed music
for (const [id, radio] of [['lodos', true], ['kordon', true], ['anadolu', true], ['gece', true], ['tension', false], ['chase', false], ['calm', false]]) {
  const secs = 24;
  const o = await offlineRig(secs);
  const st = new MusicStream(o.ctx, o.rig.buses.music, id, { seed: 1234, startSection: radio ? 2 : 0, radio, sampleRate: 32000 });
  st.start(0, 0.05);
  for (let now = 0; now < secs; now += 0.5) {
    st.schedule(0, now);
    for (let k = 0; k < 400 && st.rendering; k++) await new Promise((r) => setTimeout(r, 5));
  }
  const bs = await o.render();
  const ol = await offlineRig(secs);
  const kit = createKit(ol.rig, id, ol.rig.buses.music, { seed: 1234, startSection: radio ? 2 : 0, radio });
  kit.start(0, 0.05); kit.schedule(secs);
  const bl = await ol.render();
  const ms = analyze(bs), ml = analyze(bl);
  // segment joins
  const bar = 16 * st.kit.stepDur, joins = [];
  let tj = 0.04 + st.firstBars * bar; while (tj < secs - 0.1) { joins.push(tj); tj += st.barsPerSeg * bar; }
  const cr = clickRatio(bs, joins), crRef = clickRatio(bl, joins);
  out.music.push(`${id}: stream rms ${ms.rms} / live ${ml.rms}, centroid ${ms.cent} / ${ml.cent}, peak ${ms.peak}, segments ${st.segIndex}, join click×${cr} (live kit at same times ×${crRef})`);
  if (!(ms.rms > ml.rms * 0.6 && ms.rms < ml.rms * 1.5)) bad(`music ${id}: stream level ${ms.rms} vs live ${ml.rms}`);
  if (cr > Math.max(4, crRef * 2.5)) bad(`music ${id}: clicks at segment joins (${cr})`);
  if (ms.nan) bad(`music ${id}: NaN`);
  st.dispose();
}

// ------------------------------------------------------------------------------------------ 3. loud scene, old vs new chain
/** The pre-wave-3 master: gentle compressor → ×2.6 (make-up cancelled) → clipper linear only below 0.6. */
function oldChain(ctx, rig) {
  // re-route rig.master into a replica of the old dynamics chain
  const OLD = { threshold: -12, knee: 10, ratio: 5, attack: 0.004, release: 0.22 };
  rig.master.disconnect();
  const n = 4097, T = 0.6, L = 0.97, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = ((i / (n - 1)) * 2 - 1) * 2, ax = Math.abs(x); const y = ax <= T ? ax : T + (L - T) * Math.tanh((ax - T) / (L - T)); c[i] = x < 0 ? -y : y; }
  const clip = ctx.createWaveShaper(); clip.curve = c; clip.connect(ctx.destination);
  const post = ctx.createGain(); post.gain.value = (2.6 / 1.5171) / 2; post.connect(clip);
  const comp = ctx.createDynamicsCompressor(); for (const k in OLD) comp[k].value = OLD[k]; comp.connect(post);
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 24; hp.connect(comp);
  rig.master.connect(hp);
}
async function loudScene(old, voiceGain) {
  const secs = 6;
  const o = await offlineRig(secs);
  if (old) oldChain(o.ctx, o.rig);
  const rig = o.rig, ctx = o.ctx;
  const bufs = {};
  for (const k of ['gun_rifle', 'gun_shotgun', 'explosion', 'gun_pistol']) bufs[k] = await renderSfx(k, 0);
  const shot = (k, t, vol) => {
    const s = ctx.createBufferSource(); s.buffer = bufs[k];
    const g = ctx.createGain(); g.gain.value = vol; s.connect(g); g.connect(rig.buses.sfx);
    const send = ctx.createGain(); send.gain.value = SFX[k].reverb; g.connect(send); send.connect(rig.reverbIn);
    s.start(t);
  };
  for (let t = 0.2; t < secs - 0.5; t += 0.1) shot('gun_rifle', t, 0.9);
  for (let t = 0.35; t < secs - 0.5; t += 0.45) shot('gun_shotgun', t, 1);
  for (const t of [1, 3.2, 4.6]) shot('explosion', t, 1);
  // siren + engine + radio
  const sb = loopBuffer('siren');
  const sp = new Patch(rig, 3); sp.buffer(sb, sp.gain(LOOPS.siren.gain * 1.2, rig.buses.sfx), 0, true, 0);
  const set = await renderEngineLayers(ENGINE_PROFILES.muscle);
  const ev = createBufferedPlayerVoice(rig, rig.buses.engine, set); ev.setProfile(ENGINE_PROFILES.muscle);
  for (let f = 0; f < secs * 20; f++) ev.apply({ rpm: 0.5 + 0.4 * Math.sin(f / 15), throttle: 1, speed: 30, slip: 0, onGround: true }, f / 20);
  const kit = createKit(rig, 'gece', rig.buses.music, { seed: 5, startSection: 3, radio: true }); kit.start(0, 0.05); kit.schedule(secs);
  // dialogue at the production gain with ducking
  if (voiceGain) {
    const vb = await loadVoice(ctx);
    if (vb) { const s = ctx.createBufferSource(); s.buffer = vb; const g = ctx.createGain(); g.gain.value = voiceGain; s.connect(g); g.connect(rig.buses.sfx); s.start(0.5); }
  }
  return clipStats(await o.render());
}
let voiceAB = null;
async function loadVoice(ctx) {
  try {
    if (!voiceAB) voiceAB = await (await fetch('assets/voice/1329722f.mp3')).arrayBuffer();
    return await ctx.decodeAudioData(voiceAB.slice(0));
  } catch (err) { return null; }
}
out.makeup = r3(await measureMakeup());
out.comp = COMP;
out.loud.before = await loudScene(true, 1.7);
out.loud.after = await loudScene(false, 1.25);
if (out.loud.after.clipped > 0) bad(`loud scene: ${out.loud.after.clipped} clipped samples`);
if (!(out.loud.after.pctClipperZone < out.loud.before.pctClipperZone * 0.3)) bad('loud scene: safety clipper still engaged too often');

// ------------------------------------------------------------------------------------------ 4. zipper
async function zipper(mode) {
  const secs = 2, ctx = newOfflineContext(2, secs, SR), rig = createRig(ctx, { bare: true });
  const osc = ctx.createOscillator(); osc.frequency.value = 1000; osc.start();
  const L = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 }, sg = { gain: 0, pan: 0, dist: 0 };
  // a car passing by at 30 m/s, 3 m to the side: distance gain / pan change fast
  const pos = (t) => [3, 0, -30 + 30 * t];
  if (mode === 'panner') {
    const p = ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 7; p.rolloffFactor = 1.5;
    osc.connect(p); p.connect(ctx.destination);
    for (let f = 0; f < secs * 60; f++) { const t = f / 60; ctx.suspend(t).then(() => { const [x, y, z] = pos(t); p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; ctx.resume(); }); }
  } else {
    const so = new SpatialOut(ctx, ctx.destination, rig); osc.connect(so.input);
    spatialGain(L, ...pos(0), 7, 1.5, sg); so.snap(sg.gain, sg.pan);
    for (let f = 1; f < secs * 20; f++) { const t = f / 20; ctx.suspend(t).then(() => { spatialGain(L, ...pos(t), 7, 1.5, sg); so.update(sg.gain, sg.pan, t, 0.04); ctx.resume(); }); }
  }
  const buf = await renderOffline(ctx);
  // energy outside 1 kHz ± 120 Hz (modulation sidebands from level steps) relative to total — worst channel, in dB
  let worst = 0;
  const N = 2048, re = new Float32Array(N), im = new Float32Array(N);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let side = 0, tot = 0;
    for (let a = 0; a + N <= d.length; a += N / 2) {
      for (let i = 0; i < N; i++) { re[i] = d[a + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1))); im[i] = 0; }
      fft(re, im);
      for (let k = 1; k < N / 2; k++) { const m = re[k] * re[k] + im[k] * im[k], f = k * SR / N; tot += m; if (Math.abs(f - 1000) > 120) side += m; }
    }
    worst = Math.max(worst, side / (tot + 1e-12));
  }
  return +(10 * Math.log10(worst + 1e-12)).toFixed(1);
}
out.zipper.pannerPerFrameDb = await zipper('panner');
out.zipper.spatialOut20HzDb = await zipper('spatial');
if (!(out.zipper.spatialOut20HzDb < out.zipper.pannerPerFrameDb)) bad('SpatialOut is not cleaner than per-frame PannerNode steps');

// ------------------------------------------------------------------------------------------ 5. voice mp3 through the chain
{
  const o = await offlineRig(8);
  const vb = await loadVoice(o.ctx);
  if (!vb) bad('voice mp3 did not decode');
  else {
    out.voice.file = { sampleRate: vb.sampleRate, duration: r3(vb.duration), channels: vb.numberOfChannels };
    let pk = 0; const d = vb.getChannelData(0); for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
    out.voice.filePeakDbfs = db(pk);
    const kit = createKit(o.rig, 'lodos', o.rig.buses.music, { seed: 9, startSection: 2, radio: true }); kit.start(0, 0.05); kit.schedule(8);
    const s = o.ctx.createBufferSource(); s.buffer = vb; const g = o.ctx.createGain();
    g.gain.setValueAtTime(0, 0.5); g.gain.linearRampToValueAtTime(1.25, 0.52);
    s.connect(g); g.connect(o.rig.buses.sfx); s.start(0.5);
    o.ctx.suspend(0.5).then(() => { o.rig.duck(0.6, vb.duration); o.ctx.resume(); });
    const st = clipStats(await o.render());
    out.voice.throughChain = st;
    if (st.clipped > 0 || st.pctClipperZone > 0.05) bad('dialogue drives the master clipper: ' + JSON.stringify(st));
  }
}

// ------------------------------------------------------------------------------------------ 6. render cost (proxy for audio-thread load)
async function cost(label, secs, build) {
  const ctx = newOfflineContext(2, secs, 48000);
  const rig = createRig(ctx, { makeup: await measureMakeup(), reverbSeconds: 1.1, reverb: 'convolver' });
  await build(ctx, rig);
  const t0 = performance.now(); await renderOffline(ctx); const ms = performance.now() - t0;
  out.cost[label] = { msPerAudioSecond: +(ms / secs).toFixed(2) };
}
const envScene = { sea: 0.4, city: 0.8, park: 0.2, night: 0.7, rain: 1, wind: 8, inCar: 1 };
await prerenderBeds(); await prerenderRolling();
const sedanSet = await renderEngineLayers(ENGINE_PROFILES.sedan);
await cost('old_live_graph(ambience+kit+engine+siren+rain)', 10, (ctx, rig) => {
  // the pre-wave-3 shape: live beds (forced: build the bed recipes directly), live kit, live player engine, live loops
  const p = new Patch(rig, 1), amb = p.gain(0.1, rig.buses.ambient);
  LOOPS.rain.build(p, amb, p.rand); LOOPS.rain.build(p, amb, p.rand); LOOPS.wind_rush.build(p, amb, p.rand);
  for (let i = 0; i < 2; i++) { p.noise('pink', p.filter('lowpass', 750, 0.5, amb)); p.noise('white', p.filter('bandpass', 3800, 0.5, amb)); p.osc('sine', 0.08, p.gain(0.3, amb)); p.osc('sine', 0.1, p.gain(0.3, amb)); }
  p.noise('brown', p.filter('lowpass', 110, 0.6, amb)); p.noise('brown', p.filter('lowpass', 150, 0.6, amb)); p.noise('pink', p.filter('bandpass', 480, 0.4, amb));
  for (let i = 0; i < 3; i++) p.osc('sine', 4000 + i * 300, p.gain(0.01, amb));
  const kit = createKit(rig, 'lodos', rig.buses.music, { seed: 2, startSection: 2, radio: true }); kit.start(0, 0.05); kit.schedule(10);
  const ev = createPlayerVoice(rig, rig.buses.engine); ev.setProfile(ENGINE_PROFILES.sedan);
  for (let f = 0; f < 600; f++) ev.apply({ rpm: 0.4 + 0.3 * Math.sin(f / 40), throttle: 0.7, speed: 20, slip: 0, onGround: true }, f / 60);
  const lp = new Patch(rig, 2); LOOPS.siren.build(lp, lp.gain(0.1, rig.buses.sfx), lp.rand); LOOPS.rain.build(lp, lp.gain(0.1, rig.buses.sfx), lp.rand);
});
await cost('new_buffered(ambience+stream+engine+siren+rain)', 10, async (ctx, rig) => {
  const amb = createAmbience(rig, rig.buses.ambient, { play() {}, listener: { x: 0, y: 0, z: 0 } });
  amb.update(0.016, 0, envScene, 0.05);
  // the streamed deck plays rendered buffers: emulate with two overlapping buffer sources of music
  const st = new MusicStream(ctx, rig.buses.music, 'lodos', { seed: 2, startSection: 2, radio: true, sampleRate: 32000 });
  const tr = performance.now();
  st.start(0, 0.05);
  for (let now = 0; now < 10; now += 0.5) { st.schedule(0, now); for (let k = 0; k < 400 && st.rendering; k++) await new Promise((r) => setTimeout(r, 2)); }
  out.cost.streamSegmentRenderMsPerAudioSecond = +((performance.now() - tr) / 10).toFixed(2);
  const ev = createBufferedPlayerVoice(rig, rig.buses.engine, sedanSet); ev.setProfile(ENGINE_PROFILES.sedan);
  for (let f = 0; f < 200; f++) ev.apply({ rpm: 0.4 + 0.3 * Math.sin(f / 13), throttle: 0.7, speed: 20, slip: 0, onGround: true }, f / 20);
  const lp = new Patch(rig, 2); lp.buffer(loopBuffer('siren'), lp.gain(0.1, rig.buses.sfx), 0, true); lp.buffer(loopBuffer('rain'), lp.gain(0.1, rig.buses.sfx), 0, true);
});
out.ok = out.problems.length === 0;
window.__harnessResult = out; window.__harnessDone = true;
