// Low-level Web Audio toolkit shared by every audio module (no game dependencies).
//
// Everything here works on ANY BaseAudioContext, so the same code drives the live AudioContext and
// OfflineAudioContext renders (one-shot bank pre-rendering, automated tests).
//
//   createRig(ctx, opts)      mixer graph: buses { sfx, music, ambient, engine, ui } → master → rumble filter → limiter-style
//                             compressor (6 ms look-ahead) → output gain → safety soft clipper (transparent below 0.9)
//                             plus the outdoor reverb send (rig.reverbIn: convolver, or a cheap ping-pong delay with
//                             opts.reverb 'delay' for low-end phones) and volume / pause / duck helpers
//   spatialGain(L, x,y,z, ref, roll, max, out)   JS distance + equal-power pan (replaces PannerNode + AudioListener:
//                             no sample-accurate panner path, no zipper from per-frame position jumps). out = { gain, pan, dist }
//   SpatialOut                Gain → StereoPanner pair driven by spatialGain with smoothed (setTargetAtTime) updates
//   renderLoop(build, opts)   offline render of any live recipe into a seamless looping AudioBuffer
//   Patch                     tracked bundle of nodes (one voice / instrument / bed); dispose() stops + disconnects all
//                             patch.tone() / patch.hit() / patch.ring() / patch.bell() are the one-shot building blocks
//   noiseBuffer(ctx, kind)    cached loopable noise: 'white' | 'pink' | 'brown' | 'crackle' | 'patter'
//   controlBuffer(ctx, key, seconds, fill)  cached low-rate control-signal buffers (siren / alarm contours)
//   driveCurve / softClipCurve, makeImpulse, measureMakeup, renderOffline, mulberry, hashString

const W = typeof window !== 'undefined' ? window : {};
export const AudioContextClass = W.AudioContext || W.webkitAudioContext || null;
export const OfflineContextClass = W.OfflineAudioContext || W.webkitOfflineAudioContext || null;

/**
 * Master dynamics (shared by the live rig, offline rigs and the make-up calibration). A limiter-style setting: the
 * compressor (which has a 6 ms look-ahead in every engine) holds peaks; the soft clipper after it is only a safety net.
 * Before wave 3 a gentle compressor fed a +8 dB output gain straight into a clipper that started at 0.6, so every loud
 * moment (voices, engines, music peaks) was saturated — audible as crackle / distortion on phone speakers.
 */
export const COMP = Object.freeze({ threshold: -14, knee: 8, ratio: 12, attack: 0.002, release: 0.25 });
/** Gain after the compressor: quiet material (music, ambience) is lifted for phone speakers; the compressor's steady
 *  ceiling × this ≈ -4 dBFS, leaving ~5 dB for transients that outrun the 2 ms attack before the safety clipper. */
export const OUTPUT_GAIN = 2.5;
/** Make-up gain Chromium / WebKit / Gecko apply for COMP (measured); refined at runtime by measureMakeup(). */
export const COMP_MAKEUP_DEFAULT = 2.01;

// ------------------------------------------------------------------------------------------ random
/** Small deterministic PRNG → () => [0,1). */
export function mulberry(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ------------------------------------------------------------------------------------------ buffers
const bufferCache = new Map();

function newBuffer(ctx, channels, length, sampleRate) {
  try { return new AudioBuffer({ numberOfChannels: channels, length, sampleRate }); } catch (err) { /* old Safari */ }
  return ctx.createBuffer(channels, length, sampleRate);
}

function fillNoise(kind, n, sr, rnd) {
  const X = 4096;                       // cross-fade length that makes the loop seamless
  const total = n + X;
  const g = new Float32Array(total);
  if (kind === 'white') {
    for (let i = 0; i < total; i++) g[i] = rnd() * 2 - 1;
  } else if (kind === 'pink') {         // Paul Kellet's economy filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < total; i++) {
      const w = rnd() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      g[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  } else if (kind === 'brown') {
    let b = 0;
    for (let i = 0; i < total; i++) { b = (b + 0.02 * (rnd() * 2 - 1)) / 1.02; g[i] = b * 3.5; }
  } else {
    // sparse impulses: 'crackle' = fire / vinyl pops, 'patter' = dense rain drops
    const rate = kind === 'patter' ? 240 : 16;
    const count = Math.floor(rate * total / sr);
    for (let k = 0; k < count; k++) {
      const at = Math.floor(rnd() * (total - 400));
      const amp = Math.pow(rnd(), kind === 'patter' ? 2.2 : 3) * (rnd() < 0.5 ? -1 : 1);
      const len = Math.floor(sr * (kind === 'patter' ? 0.0004 + rnd() * 0.0012 : 0.0003 + rnd() * 0.003));
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const e = Math.exp(-5 * i / len);
        lp += ((rnd() * 2 - 1) - lp) * 0.6;
        g[at + i] += amp * e * (0.5 + lp);
      }
    }
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = g[i];
  for (let i = 0; i < X; i++) { const w = i / X; out[i] = g[i] * w + g[n + i] * (1 - w); }
  return out;
}

/** Cached, loopable ~3 s mono noise buffer. AudioBuffers are context independent, so one copy serves every context. */
export function noiseBuffer(ctx, kind) {
  const sr = ctx.sampleRate;
  const key = `${kind}@${sr}`;
  let buf = bufferCache.get(key);
  if (!buf) {
    const n = 131072;
    buf = newBuffer(ctx, 1, n, sr);
    buf.getChannelData(0).set(fillNoise(kind, n, sr, mulberry(hashString(kind) + 77)));
    bufferCache.set(key, buf);
  }
  return buf;
}

/** Cached control-signal buffer (8 kHz). `fill(data, sampleRate)` writes the contour once. */
export function controlBuffer(ctx, key, seconds, fill) {
  const k = `ctl:${key}`;
  let buf = bufferCache.get(k);
  if (!buf) {
    const sr = 8000;
    buf = newBuffer(ctx, 1, Math.round(seconds * sr), sr);
    fill(buf.getChannelData(0), sr);
    bufferCache.set(k, buf);
  }
  return buf;
}

/** One sample of silence (iOS unlock kick). */
export function silentBuffer(ctx) {
  const key = `silent@${ctx.sampleRate}`;
  let buf = bufferCache.get(key);
  if (!buf) { buf = newBuffer(ctx, 1, 2, ctx.sampleRate); bufferCache.set(key, buf); }
  return buf;
}

// ------------------------------------------------------------------------------------------ curves
const curveCache = new Map();
/** tanh drive curve normalised to ±1 (amount 1 = gentle … 8 = heavy). */
export function driveCurve(amount) {
  const key = `d${amount}`;
  let c = curveCache.get(key);
  if (!c) {
    const n = 1025; c = new Float32Array(n);
    const norm = Math.tanh(amount);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(amount * x) / norm; }
    curveCache.set(key, c);
  }
  return c;
}
/** Asymmetric soft saturation (adds even harmonics — exhausts, horns, brass). */
export function asymCurve(amount) {
  const key = `a${amount}`;
  let c = curveCache.get(key);
  if (!c) {
    const n = 1025; c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = x >= 0 ? Math.tanh(amount * x) / Math.tanh(amount) : Math.tanh(amount * 0.55 * x) / Math.tanh(amount * 0.55) * 0.82;
    }
    curveCache.set(key, c);
  }
  return c;
}
export const CLIP_CEILING = 0.99;
const CLIP_RANGE = 2;           // shaper input ±1 represents signal ±2 (the rig feeds it through a 0.5 gain)
const CLIP_KNEE = 0.9;
/** Master safety clipper: exactly linear below 0.9 (where the limited mix lives), then smoothly saturating; never exceeds CLIP_CEILING. */
export function softClipCurve() {
  let c = curveCache.get('clip');
  if (!c) {
    const n = 8193, T = CLIP_KNEE, L = CLIP_CEILING; c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * CLIP_RANGE, ax = Math.abs(x);
      const y = ax <= T ? ax : T + (L - T) * Math.tanh((ax - T) / (L - T));
      c[i] = x < 0 ? -y : y;
    }
    curveCache.set('clip', c);
  }
  return c;
}

// ------------------------------------------------------------------------------------------ impulse response
/**
 * Synthetic outdoor "city street" impulse response: a few discrete slap-back reflections off facades
 * followed by a diffuse tail whose high end dies first. Stereo, energy-normalised.
 */
export function makeImpulse(ctx, seconds) {
  const sr = ctx.sampleRate;
  const key = `ir${seconds}@${sr}`;
  let buf = bufferCache.get(key);
  if (buf) return buf;
  const n = Math.floor(seconds * sr);
  buf = newBuffer(ctx, 2, n, sr);
  let energy = 0;
  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry(9001 + ch * 31);
    const d = buf.getChannelData(ch);
    // early reflections
    const taps = ch === 0 ? [0.019, 0.037, 0.061, 0.089, 0.127, 0.171] : [0.023, 0.043, 0.057, 0.097, 0.119, 0.183];
    for (let k = 0; k < taps.length; k++) {
      const at = Math.floor(taps[k] * sr), amp = (0.75 - k * 0.09) * (rnd() < 0.5 ? -1 : 1);
      for (let i = 0; i < 24 && at + i < n; i++) d[at + i] += amp * Math.exp(-i / 5) * (0.6 + 0.4 * (rnd() * 2 - 1));
    }
    // diffuse tail
    const tau = seconds / 6.2;
    let lp = 0, hp = 0, prev = 0;
    const start = Math.floor(0.012 * sr);
    for (let i = start; i < n; i++) {
      const t = i / sr;
      const fc = 1100 + 7500 * Math.exp(-t / (seconds * 0.22));
      const a = 1 - Math.exp(-6.2832 * fc / sr);
      lp += ((rnd() * 2 - 1) - lp) * a;
      hp = 0.985 * (hp + lp - prev); prev = lp;          // gentle low cut: no mud
      const build = Math.min(1, (t - 0.012) / 0.05);
      d[i] += hp * Math.exp(-t / tau) * build * 0.9;
    }
    for (let i = 0; i < n; i++) energy += d[i] * d[i];
  }
  const norm = 1 / Math.sqrt(energy / 2);
  for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < n; i++) d[i] *= norm; }
  bufferCache.set(key, buf);
  return buf;
}

// ------------------------------------------------------------------------------------------ offline helpers
export function newOfflineContext(channels, seconds, sampleRate) {
  if (!OfflineContextClass) return null;
  const length = Math.max(1, Math.ceil(seconds * sampleRate));
  try { return new OfflineContextClass(channels, length, sampleRate); } catch (err) { return null; }
}
/** startRendering() for both the promise and the legacy callback flavour. */
export function renderOffline(ctx) {
  return new Promise((resolve, reject) => {
    let settled = false;
    ctx.oncomplete = (e) => { if (!settled) { settled = true; resolve(e.renderedBuffer); } };
    try {
      const p = ctx.startRendering();
      if (p && typeof p.then === 'function') p.then((b) => { if (!settled) { settled = true; resolve(b); } }, reject);
    } catch (err) { reject(err); }
  });
}

let makeupPromise = null;
/** Measures the automatic make-up gain DynamicsCompressorNode adds for COMP so the rig can cancel it exactly. */
export function measureMakeup() {
  if (makeupPromise) return makeupPromise;
  makeupPromise = (async () => {
    const sr = 22050;
    const ctx = newOfflineContext(1, 0.5, sr);
    if (!ctx) return COMP_MAKEUP_DEFAULT;
    try {
      const osc = ctx.createOscillator(); osc.frequency.value = 1000;
      const g = ctx.createGain(); g.gain.value = 0.01;
      const comp = ctx.createDynamicsCompressor();
      applyCompSettings(comp);
      osc.connect(g); g.connect(comp); comp.connect(ctx.destination); osc.start(0);
      const buf = await renderOffline(ctx);
      const d = buf.getChannelData(0);
      let s = 0; const from = d.length >> 1;
      for (let i = from; i < d.length; i++) s += d[i] * d[i];
      const m = Math.sqrt(s / (d.length - from)) / (0.01 / Math.SQRT2);
      return Number.isFinite(m) && m > 0.25 && m < 8 ? m : COMP_MAKEUP_DEFAULT;
    } catch (err) { return COMP_MAKEUP_DEFAULT; }
  })();
  return makeupPromise;
}
function applyCompSettings(comp) {
  comp.threshold.value = COMP.threshold; comp.knee.value = COMP.knee; comp.ratio.value = COMP.ratio;
  comp.attack.value = COMP.attack; comp.release.value = COMP.release;
}

// ------------------------------------------------------------------------------------------ rig
/** Bus trims: the house mix. Gunshots stay on top, music sits under dialogue. */
export const BUS_TRIM = Object.freeze({ sfx: 0.8, ui: 0.8, engine: 0.18, ambient: 0.55, music: 0.31 });
const perceptual = (v) => { v = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0; return v * v; };

/**
 * Builds the mixer on `ctx`.
 * opts: { makeup?: number, reverbSeconds?: number (0 = no reverb), reverb?: 'convolver'|'delay', seed?: number,
 *         bare?: bool (no mixer: buses all = destination) }
 */
export function createRig(ctx, opts = {}) {
  const rig = {
    ctx, sampleRate: ctx.sampleRate, nodeCount: 0, rand: mulberry(opts.seed || 12345),
    buses: {}, master: null, reverbIn: null, paused: false, volumes: { master: 0.9, music: 0.7, sfx: 0.9 },
  };
  if (opts.bare) {
    const d = ctx.destination;
    rig.buses = { sfx: d, ui: d, engine: d, ambient: d, music: d };
    rig.master = d; rig.reverbIn = null;
    return rig;
  }
  const makeup = opts.makeup || COMP_MAKEUP_DEFAULT;
  const clip = ctx.createWaveShaper(); clip.curve = softClipCurve(); clip.connect(ctx.destination);
  const post = ctx.createGain(); post.gain.value = (OUTPUT_GAIN / makeup) / CLIP_RANGE; post.connect(clip);
  const comp = ctx.createDynamicsCompressor(); applyCompSettings(comp); comp.connect(post);
  // subsonic / DC blocker: asymmetric shapers leave DC and phone speakers cannot use anything down there
  const rumble = ctx.createBiquadFilter(); rumble.type = 'highpass'; rumble.frequency.value = 24; rumble.Q.value = 0.707; rumble.connect(comp);
  const master = ctx.createGain(); master.connect(rumble);
  const world = ctx.createGain(); world.connect(master);           // muted while the game is paused
  const musicLP = ctx.createBiquadFilter(); musicLP.type = 'lowpass'; musicLP.frequency.value = 20000; musicLP.Q.value = 0.5; musicLP.connect(master);
  const duck = ctx.createGain(); duck.connect(musicLP);
  const mk = (to) => { const g = ctx.createGain(); g.connect(to); return g; };
  rig.buses = { sfx: mk(world), engine: mk(world), ambient: mk(world), ui: mk(master), music: mk(duck) };
  rig.master = master; rig.world = world; rig.duckGain = duck; rig.musicLP = musicLP; rig.comp = comp; rig.post = post; rig.output = clip;
  rig.nodeCount = 12;
  const seconds = opts.reverbSeconds === undefined ? 1.7 : opts.reverbSeconds;
  if (seconds > 0 && opts.reverb === 'delay') {
    // cheap outdoor send for low-end phones: two cross-fed facade echoes (no FFT convolution on the audio thread)
    const send = ctx.createGain();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2800; lp.Q.value = 0.5;
    const dL = ctx.createDelay(0.5), dR = ctx.createDelay(0.5);
    dL.delayTime.value = 0.067; dR.delayTime.value = 0.103;
    const fbL = ctx.createGain(), fbR = ctx.createGain();
    const fb = Math.min(0.55, 0.22 + seconds * 0.16);
    fbL.gain.value = fb; fbR.gain.value = fb;
    const merger = ctx.createChannelMerger(2);
    const ret = ctx.createGain(); ret.gain.value = 0.42;
    send.connect(lp); lp.connect(dL); lp.connect(dR);
    dL.connect(fbL); fbL.connect(dR); dR.connect(fbR); fbR.connect(dL);
    dL.connect(merger, 0, 0); dR.connect(merger, 0, 1); merger.connect(ret); ret.connect(rig.buses.sfx);
    rig.reverbIn = send; rig.convolver = null; rig.reverbKind = 'delay';
    rig.nodeCount += 9;
  } else if (seconds > 0) {
    const conv = ctx.createConvolver(); conv.normalize = false; conv.buffer = makeImpulse(ctx, seconds);
    const ret = ctx.createGain(); ret.gain.value = 0.5;
    const send = ctx.createGain();
    send.connect(conv); conv.connect(ret); ret.connect(rig.buses.sfx);   // wet follows sfx volume + pause
    rig.reverbIn = send; rig.convolver = conv; rig.reverbKind = 'convolver';
    rig.nodeCount += 3;
  }
  rig.setMakeup = (m) => { if (Number.isFinite(m) && m > 0) post.gain.value = (OUTPUT_GAIN / m) / CLIP_RANGE; };
  rig.setVolumes = (v, tau = 0.05) => {
    const t = ctx.currentTime, b = rig.buses;
    if (v) { rig.volumes.master = v.master; rig.volumes.music = v.music; rig.volumes.sfx = v.sfx; }
    const s = perceptual(rig.volumes.sfx);
    master.gain.setTargetAtTime(perceptual(rig.volumes.master), t, tau);
    b.music.gain.setTargetAtTime(perceptual(rig.volumes.music) * BUS_TRIM.music, t, tau);
    b.sfx.gain.setTargetAtTime(s * BUS_TRIM.sfx, t, tau);
    b.ui.gain.setTargetAtTime(s * BUS_TRIM.ui, t, tau);
    b.engine.gain.setTargetAtTime(s * BUS_TRIM.engine, t, tau);
    b.ambient.gain.setTargetAtTime(s * BUS_TRIM.ambient, t, tau);
  };
  /** World pause: gameplay buses fade out, music is muffled and lowered, the UI bus stays live for menu sounds. */
  rig.setPaused = (paused) => {
    const t = ctx.currentTime;
    rig.paused = !!paused;
    world.gain.setTargetAtTime(paused ? 0 : 1, t, paused ? 0.03 : 0.08);
    musicLP.frequency.setTargetAtTime(paused ? 700 : 20000, t, paused ? 0.08 : 0.15);
  };
  /** Lowers the music bus by `amount` (0..1) for `seconds`, then lets it swell back. */
  rig.duck = (amount, seconds2) => {
    const t = ctx.currentTime, g = duck.gain;
    const a = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
    const s = Math.max(0.05, Number.isFinite(seconds2) ? seconds2 : 1);
    // hold the current (possibly mid-ramp) value so a re-duck never jumps: no zipper / click on the music bus
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { const v = g.value; g.cancelScheduledValues(t); g.setValueAtTime(v, t); }
    g.setTargetAtTime(1 - a * 0.85, t, 0.07);
    g.setTargetAtTime(1, t + s, 0.35);
  };
  rig.setVolumes(null, 0.001);
  // start from the exact values so offline renders have no fade-in
  const b = rig.buses, s0 = perceptual(rig.volumes.sfx);
  master.gain.value = perceptual(rig.volumes.master);
  b.music.gain.value = perceptual(rig.volumes.music) * BUS_TRIM.music;
  b.sfx.gain.value = s0 * BUS_TRIM.sfx; b.ui.gain.value = s0 * BUS_TRIM.ui;
  b.engine.gain.value = s0 * BUS_TRIM.engine; b.ambient.gain.value = s0 * BUS_TRIM.ambient;
  return rig;
}

// ------------------------------------------------------------------------------------------ envelopes
/** 0 → peak (linear, `a` s) → hold → exponential decay with time constant `d`. Returns the time the tail is ~-60 dB. */
export function envelope(param, t, peak, a, hold, d) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + a);
  if (hold > 0) param.setValueAtTime(peak, t + a + hold);
  param.setTargetAtTime(0, t + a + hold, d);
  return t + a + hold + d * 7;
}

// ------------------------------------------------------------------------------------------ patch
const HAS_STEREO_PANNER = typeof W.StereoPannerNode === 'function';

/** A tracked bundle of nodes. Persistent helpers start their sources immediately; one-shot helpers schedule start/stop. */
export class Patch {
  constructor(rig, seed) {
    this.rig = rig; this.ctx = rig.ctx;
    this.nodes = []; this.sources = [];
    this.rand = seed === undefined ? rig.rand : mulberry(seed);
    this.disposed = false;
  }
  add(node) { this.nodes.push(node); this.rig.nodeCount++; return node; }
  src(node) { this.sources.push(node); return this.add(node); }

  gain(value = 1, to) { const g = this.add(this.ctx.createGain()); g.gain.value = value; if (to) g.connect(to); return g; }
  filter(type, freq, q = 0.707, to, gainDb) {
    const f = this.add(this.ctx.createBiquadFilter());
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    if (gainDb !== undefined) f.gain.value = gainDb;
    if (to) f.connect(to);
    return f;
  }
  shaper(curve, to) { const s = this.add(this.ctx.createWaveShaper()); s.curve = curve; if (to) s.connect(to); return s; }
  delay(time, max = 1, to) { const d = this.add(this.ctx.createDelay(max)); d.delayTime.value = time; if (to) d.connect(to); return d; }
  /** Equal-power stereo placement (-1..1); degrades to a plain pass-through where StereoPannerNode is missing. */
  pan(value, to) {
    let n;
    if (HAS_STEREO_PANNER && typeof this.ctx.createStereoPanner === 'function') { n = this.ctx.createStereoPanner(); n.pan.value = value; } else n = this.ctx.createGain();
    this.add(n); if (to) n.connect(to);
    return n;
  }
  merger(to) { const m = this.add(this.ctx.createChannelMerger(2)); if (to) m.connect(to); return m; }
  panner(ref, rolloff, to) {
    const p = this.add(this.ctx.createPanner());
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = 10000; p.rolloffFactor = rolloff;
    if (to) p.connect(to);
    return p;
  }
  /** Oscillator started at `when` (0 = now). `type` may be a PeriodicWave. */
  osc(type, freq, to, when = 0) {
    const o = this.src(this.ctx.createOscillator());
    if (typeof type === 'string') o.type = type; else o.setPeriodicWave(type);
    o.frequency.value = freq;
    if (to) o.connect(to);
    o.start(when);
    return o;
  }
  /** Looping cached noise started at a random phase. */
  noise(kind, to, when = 0) {
    const s = this.src(this.ctx.createBufferSource());
    s.buffer = noiseBuffer(this.ctx, kind); s.loop = true;
    if (to) s.connect(to);
    s.start(when, this.rand() * (s.buffer.duration - 0.05));
    return s;
  }
  /** Buffer player (looping control signals, crackle beds, banked one-shots). */
  buffer(buf, to, when = 0, loop = false, offset = 0) {
    const s = this.src(this.ctx.createBufferSource());
    s.buffer = buf; s.loop = loop;
    if (to) s.connect(to);
    s.start(when, offset);
    return s;
  }

  // ---- one-shot building blocks (scheduled; they stop themselves) -----------------------------
  /**
   * Pitched partial. o: { type|wave, f, f1?, sweep?, fpts?: [dt, f, dt, f...], detune?, vib?: [rateHz, depthHz],
   *                       a?, hold?, d?, g?, to }
   */
  tone(t, o) {
    const ctx = this.ctx;
    const osc = this.src(ctx.createOscillator());
    if (o.wave) osc.setPeriodicWave(o.wave); else osc.type = o.type || 'sine';
    const fr = osc.frequency;
    fr.setValueAtTime(o.f, t);
    if (o.f1) fr.exponentialRampToValueAtTime(o.f1, t + (o.sweep || 0.08));
    if (o.fpts) for (let i = 0; i < o.fpts.length; i += 2) fr.exponentialRampToValueAtTime(o.fpts[i + 1], t + o.fpts[i]);
    if (o.detune) osc.detune.value = o.detune;
    const g = this.add(ctx.createGain());
    const end = envelope(g.gain, t, o.g ?? 1, o.a ?? 0.002, o.hold || 0, o.d ?? 0.08);
    if (o.vib) {
      const lfo = this.src(ctx.createOscillator()); lfo.frequency.value = o.vib[0];
      const depth = this.add(ctx.createGain()); depth.gain.value = o.vib[1];
      lfo.connect(depth); depth.connect(fr); lfo.start(t); lfo.stop(end);
    }
    osc.connect(g); g.connect(o.to);
    osc.start(t); osc.stop(end);
    return end;
  }
  /**
   * Filtered noise burst. o: { kind?, filter?, f, f1?, sweep?, q?, hp?, lp?, a?, hold?, d?, g?, to }
   */
  hit(t, o) {
    const ctx = this.ctx;
    const src = this.src(ctx.createBufferSource());
    src.buffer = noiseBuffer(ctx, o.kind || 'white'); src.loop = true;
    const flt = this.add(ctx.createBiquadFilter());
    flt.type = o.filter || 'bandpass'; flt.Q.value = o.q ?? 0.8;
    flt.frequency.setValueAtTime(o.f, t);
    if (o.f1) flt.frequency.exponentialRampToValueAtTime(o.f1, t + (o.sweep || 0.08));
    const g = this.add(ctx.createGain());
    const end = envelope(g.gain, t, o.g ?? 1, o.a ?? 0.001, o.hold || 0, o.d ?? 0.05);
    let tail = flt;
    src.connect(flt);
    if (o.hp) { const h = this.filter('highpass', o.hp, 0.707); tail.connect(h); tail = h; }
    if (o.lp) { const l = this.filter('lowpass', o.lp, 0.707); tail.connect(l); tail = l; }
    tail.connect(g); g.connect(o.to);
    src.start(t, this.rand() * (src.buffer.duration - 0.05)); src.stop(end);
    return end;
  }
  /** Inharmonic partial stack (struck metal / glass / wood). o: { f, ratios, d, g, to, type?, a?, spread? } */
  ring(t, o) {
    const ratios = o.ratios;
    let end = t;
    for (let i = 0; i < ratios.length; i++) {
      const e = this.tone(t, {
        type: o.type || 'sine', f: o.f * ratios[i] * (1 + (this.rand() - 0.5) * (o.spread || 0)),
        a: o.a ?? 0.001, d: o.d / (1 + i * 0.55), g: (o.g ?? 1) / (1 + i * 0.7), to: o.to,
      });
      if (e > end) end = e;
    }
    return end;
  }
  /** Two-operator FM bell / chime. o: { f, ratio?, index?, d, g, to, a?, hold? } */
  bell(t, o) {
    const ctx = this.ctx;
    const car = this.src(ctx.createOscillator()); car.frequency.value = o.f;
    const mod = this.src(ctx.createOscillator()); mod.frequency.value = o.f * (o.ratio || 3.5);
    const idx = this.add(ctx.createGain());
    idx.gain.setValueAtTime((o.index ?? 1.5) * o.f, t);
    idx.gain.setTargetAtTime(0, t, o.d * 0.6);
    const g = this.add(ctx.createGain());
    const end = envelope(g.gain, t, o.g ?? 1, o.a ?? 0.002, o.hold || 0, o.d);
    mod.connect(idx); idx.connect(car.frequency); car.connect(g); g.connect(o.to);
    car.start(t); mod.start(t); car.stop(end); mod.stop(end);
    return end;
  }

  /** Stop every source (optionally at a future time) and disconnect everything. Safe to call twice. */
  dispose(when = 0) {
    if (this.disposed) return;
    this.disposed = true;
    const src = this.sources;
    for (let i = 0; i < src.length; i++) { try { src[i].stop(when); } catch (err) { /* already stopped */ } }
    if (when > 0) return;          // caller disconnects later through disconnect()
    this.disconnect();
  }
  disconnect() {
    const nodes = this.nodes;
    for (let i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (err) { /* not connected */ } }
    this.rig.nodeCount -= nodes.length;
    nodes.length = 0; this.sources.length = 0;
  }
}

/** setTargetAtTime that skips redundant calls. `cache` is a Float32Array, `i` the slot of this param. */
export function glide(param, cache, i, value, t, tau, eps) {
  const last = cache[i];
  if (Math.abs(value - last) <= eps * (Math.abs(last) + 1e-4)) return;
  cache[i] = value;
  param.setTargetAtTime(value, t, tau);
}

/** Peak-normalise a rendered buffer to `level` and fade the last few ms (no click if the tail was cut). */
export function finishBuffer(buf, level) {
  let peak = 0;
  const chs = buf.numberOfChannels, n = buf.length;
  for (let c = 0; c < chs; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > peak) peak = a; } }
  const k = peak > 1e-5 ? level / peak : 1;
  const fade = Math.min(n, Math.floor(buf.sampleRate * 0.006));
  for (let c = 0; c < chs; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] *= k;
    for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  }
  return peak;
}

// ------------------------------------------------------------------------------------------ cheap spatialisation
/**
 * Distance attenuation (inverse model, like PannerNode 'inverse') and equal-power pan of a point source for the
 * listener L { x, y, z, fx, fy, fz, ux, uy, uz }. Writes out.gain, out.pan (-1..1), out.dist; returns out.
 * Used instead of PannerNode + AudioListener automation: the panner's sample-accurate path (forced by listener
 * automation) is expensive on phones and per-frame position jumps step its gains (zipper / crackle).
 */
export function spatialGain(L, x, y, z, ref, roll, out) {
  const dx = x - L.x, dy = y - L.y, dz = z - L.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  out.dist = d;
  out.gain = ref / (ref + roll * (Math.max(d, ref) - ref));
  if (d < 1e-3) { out.pan = 0; return out; }
  // right = forward × up
  const rx = L.fy * L.uz - L.fz * L.uy, ry = L.fz * L.ux - L.fx * L.uz, rz = L.fx * L.uy - L.fy * L.ux;
  let pan = (dx * rx + dy * ry + dz * rz) / d;
  if (d < 2) pan *= d / 2;                       // very close sources sit in the middle
  out.pan = pan < -1 ? -1 : pan > 1 ? 1 : pan;
  return out;
}

/** Gain → StereoPanner (→ dest). update(gain, pan, t) glides both (no zipper), skipping changes below ~0.2 dB / 0.02 pan. */
export class SpatialOut {
  constructor(ctx, dest, rig) {
    this.ctx = ctx;
    this.g = ctx.createGain(); this.g.gain.value = 0;
    this.p = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (this.p) { this.g.connect(this.p); this.p.connect(dest); } else this.g.connect(dest);
    this.input = this.g; this.lastG = 0; this.lastP = 0;
    if (rig) rig.nodeCount += this.p ? 2 : 1;
  }
  /** Immediate (use when a voice starts). */
  snap(gain, pan) {
    const t = this.ctx.currentTime;
    this.g.gain.cancelScheduledValues(t); this.g.gain.setValueAtTime(gain, t); this.lastG = gain;
    if (this.p) { this.p.pan.cancelScheduledValues(t); this.p.pan.setValueAtTime(pan, t); } this.lastP = pan;
  }
  update(gain, pan, t, tau = 0.06) {
    const lg = this.lastG;
    if (Math.abs(gain - lg) > 0.025 * (lg + 0.02)) { this.lastG = gain; this.g.gain.setTargetAtTime(gain, t, tau); }
    if (this.p && Math.abs(pan - this.lastP) > 0.02) { this.lastP = pan; this.p.pan.setTargetAtTime(pan, t, tau); }
  }
  disconnect() { try { this.g.disconnect(); } catch (err) { /* gone */ } if (this.p) { try { this.p.disconnect(); } catch (err) { /* gone */ } } }
}

// ------------------------------------------------------------------------------------------ loop pre-rendering
/**
 * Renders a live recipe offline into a seamless looping buffer.
 *   build(patch, out, ctx)   builds the graph into `out` (the offline destination); may schedule automation
 *   opts { seconds, warm=0.4, xfade=0.15, sampleRate=32000, channels=1, seed=1, power=true (equal-power cross-fade,
 *          for noisy material; false = linear, for exactly periodic material) }
 * Resolves to an AudioBuffer of `seconds` (null when offline rendering is unavailable).
 */
export async function renderLoop(build, opts) {
  const sr = opts.sampleRate || 32000, ch = opts.channels || 1;
  const warm = opts.warm === undefined ? 0.4 : opts.warm, X = Math.max(1, Math.floor((opts.xfade || 0.15) * sr));
  const N = Math.max(X + 1, Math.round(opts.seconds * sr)), W = Math.floor(warm * sr);
  const ctx = newOfflineContext(ch, (W + N + X + 64) / sr, sr);
  if (!ctx) return null;
  const rig = createRig(ctx, { bare: true });
  const p = new Patch(rig, opts.seed || 1);
  build(p, ctx.destination, ctx);
  const src = await renderOffline(ctx);
  const out = newBuffer(ctx, ch, N, sr);
  const power = opts.power !== false;
  for (let c = 0; c < ch; c++) {
    const a = src.getChannelData(c), o = out.getChannelData(c);
    for (let i = 0; i < N; i++) o[i] = a[W + i];
    for (let i = 0; i < X; i++) {
      const w = i / X;
      const ga = power ? Math.sin(w * 1.5707963) : w, gb = power ? Math.cos(w * 1.5707963) : 1 - w;
      o[i] = a[W + i] * ga + a[W + N + i] * gb;
    }
  }
  return out;
}
