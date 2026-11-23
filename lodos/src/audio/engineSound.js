// Combustion-engine synthesis.
//
// Model: one oscillator runs at the four-stroke CYCLE frequency (rpm / 120) with a custom PeriodicWave whose
// harmonics sit on the firing orders of the engine layout (4 / 6 / 8 / 10 cylinders) plus half-order "burble"
// and a bed of weak random orders. Two such waves (on-load growl / off-throttle burble) are cross-faded by
// throttle, driven into an asymmetric shaper, low-passed (opens with throttle + rpm) and coloured by two fixed
// exhaust / intake formants. Two noise layers are amplitude-modulated at the firing rate (exhaust chuff, intake
// rasp or diesel clatter), a filtered random walk detunes everything slightly, and road / wind / tyre layers follow
// speed and slip.
//
//   profileFor(def)                      vehicle def → engine character
//   createPlayerVoice(rig, dest)         rich non-spatial voice  { setProfile(p), apply(state, t), silence(t), dispose() }
//   createAiVoice(rig, dest)             4-node spatial voice    { setProfile(p), apply(state, level, t), setPosition(x,y,z), silence(t), dispose() }
//   EngineManager                        handles ↔ voices: one player voice, the nearest few AI engines, doppler, shifts, pops
import { Patch, glide, asymCurve, mulberry, hashString } from './synth.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const HARMONICS = 128;

/** Engine characters. Frequencies in Hz, rpm in real rev/min. */
const BASE = {
  cyl: 4, idle: 850, red: 6400, half: 0.3, quarter: 0.1, rough: 0.09, sub: 0.5, tiltLoad: 0.95, tiltCoast: 1.7,
  drive: 2, cut: [520, 5200], formants: [[210, 2, 5], [950, 1.6, 4]], vol: 1, load: 1, coast: 0.8,
  exhaust: { band: [220, 900], q: 0.9, idle: 0.16, load: 0.5, depth: 0.75 },
  top: { band: [1800, 4200], q: 0.8, idle: 0.0, load: 0.3, depth: 0.5, wave: 'sine' },
  jitter: 9, turbo: 0, pops: 0, shift: 0.1,
};
const P = (o) => ({ ...BASE, ...o, exhaust: { ...BASE.exhaust, ...(o.exhaust || {}) }, top: { ...BASE.top, ...(o.top || {}) } });
export const ENGINE_PROFILES = {
  hatch: P({ id: 'hatch', idle: 900, red: 6600, half: 0.42, rough: 0.12, tiltLoad: 0.8, tiltCoast: 1.5, drive: 2.6, cut: [600, 6000], formants: [[320, 2, 4], [1250, 2, 6]], vol: 0.85, jitter: 11 }),
  sedan: P({ id: 'sedan', idle: 800, red: 6200, half: 0.24, rough: 0.07, tiltLoad: 1.15, tiltCoast: 1.9, drive: 1.6, cut: [460, 4200], formants: [[200, 1.6, 4], [800, 1.4, 3]], vol: 0.8, top: { load: 0.2 } }),
  police: P({ id: 'police', cyl: 6, idle: 760, red: 6500, half: 0.5, rough: 0.1, tiltLoad: 0.95, drive: 2.4, cut: [520, 5600], formants: [[230, 2, 5], [1050, 1.8, 5]], vol: 0.95 }),
  sport: P({ id: 'sport', cyl: 6, idle: 950, red: 7800, half: 0.55, rough: 0.12, tiltLoad: 0.72, tiltCoast: 1.45, drive: 3, cut: [650, 7500], formants: [[280, 2, 4], [1500, 2.2, 7]], vol: 1, turbo: 0.25, pops: 1, shift: 0.07, top: { load: 0.42 } }),
  muscle: P({ id: 'muscle', cyl: 8, idle: 680, red: 6200, half: 0.95, quarter: 0.5, rough: 0.2, sub: 0.8, tiltLoad: 0.95, tiltCoast: 1.5, drive: 3.4, cut: [480, 5200], formants: [[150, 2.2, 7], [620, 1.6, 5]], vol: 1.1, coast: 0.95, jitter: 16, pops: 0.8, shift: 0.12, exhaust: { band: [160, 700], idle: 0.24, load: 0.6, depth: 0.9 } }),
  super: P({ id: 'super', cyl: 10, idle: 1000, red: 8800, half: 0.35, rough: 0.08, tiltLoad: 0.6, tiltCoast: 1.35, drive: 3, cut: [750, 9000], formants: [[420, 2, 4], [1900, 2.4, 8]], vol: 1.05, turbo: 0.3, pops: 1, shift: 0.06, top: { load: 0.5, band: [2200, 5200] } }),
  suv: P({ id: 'suv', cyl: 6, idle: 700, red: 5600, half: 0.5, rough: 0.1, sub: 0.7, tiltLoad: 1.1, drive: 2.2, cut: [440, 4200], formants: [[160, 2, 6], [700, 1.5, 4]], vol: 0.95, exhaust: { band: [170, 700], idle: 0.2, load: 0.5 } }),
  pickup: P({ id: 'pickup', cyl: 8, idle: 650, red: 5200, half: 0.85, quarter: 0.4, rough: 0.16, sub: 0.8, tiltLoad: 1.05, drive: 2.8, cut: [420, 4000], formants: [[140, 2, 7], [560, 1.5, 4]], vol: 1.05, jitter: 13, exhaust: { band: [150, 650], idle: 0.24, load: 0.55, depth: 0.85 } }),
  van: P({ id: 'van', idle: 800, red: 4600, half: 0.5, rough: 0.2, tiltLoad: 1.0, tiltCoast: 1.5, drive: 2.4, cut: [500, 3800], formants: [[190, 2, 5], [1100, 2, 5]], vol: 0.95, jitter: 12, turbo: 0.15, top: { band: [2300, 3400], q: 1.3, idle: 0.5, load: 0.22, depth: 1, wave: 'sawtooth' } }),
  truck: P({ id: 'truck', cyl: 6, idle: 600, red: 3000, half: 0.6, rough: 0.24, sub: 0.9, tiltLoad: 0.95, tiltCoast: 1.4, drive: 3, cut: [460, 3400], formants: [[120, 2.2, 8], [820, 1.8, 5]], vol: 1.2, jitter: 13, turbo: 0.4, shift: 0.16, exhaust: { band: [130, 520], idle: 0.3, load: 0.6, depth: 0.9 }, top: { band: [1900, 3000], q: 1.3, idle: 0.55, load: 0.25, depth: 1, wave: 'sawtooth' } }),
};
const BY_BODY = { hatch: 'hatch', sedan: 'sedan', coupe: 'sport', muscle: 'muscle', super: 'super', suv: 'suv', pickup: 'pickup', van: 'van', truck: 'truck' };
/** Vehicle def (entities/vehicleDefs.js) → engine profile. Unknown defs sound like the sedan. */
export function profileFor(def) {
  if (def) {
    if (ENGINE_PROFILES[def.id]) return ENGINE_PROFILES[def.id];
    if (BY_BODY[def.body]) return ENGINE_PROFILES[BY_BODY[def.body]];
  }
  return ENGINE_PROFILES.sedan;
}

const waveCache = new WeakMap();   // ctx → Map(key → PeriodicWave)
function engineWave(ctx, prof, load) {
  let map = waveCache.get(ctx);
  if (!map) { map = new Map(); waveCache.set(ctx, map); }
  const key = prof.id + (load ? ':l' : ':c');
  let wave = map.get(key);
  if (wave) return wave;
  const real = new Float32Array(HARMONICS + 1), imag = new Float32Array(HARMONICS + 1);
  const rnd = mulberry(hashString(key));
  const cyl = prof.cyl, tilt = load ? prof.tiltLoad : prof.tiltCoast, burble = load ? 1 : 1.35;
  for (let n = 1; n <= HARMONICS; n++) {
    const order = n / cyl;
    let a;
    if (n % cyl === 0) a = 1;
    else if (cyl % 2 === 0 && n % (cyl / 2) === 0) a = prof.half * burble;
    else if (cyl % 4 === 0 && n % (cyl / 4) === 0) a = prof.quarter * burble;
    else a = prof.rough * (0.35 + 0.65 * rnd()) * burble;
    a *= order < 1 ? prof.sub * Math.sqrt(order) : Math.pow(order, -tilt);
    const ph = rnd() * 6.2832;
    real[n] = a * Math.cos(ph); imag[n] = a * Math.sin(ph);
  }
  wave = ctx.createPeriodicWave(real, imag);
  map.set(key, wave);
  return wave;
}

/** rpm 0..1 (idle ≈ 0.12) → cycle frequency in Hz. */
function cycleHz(prof, rpm) {
  const rn = clamp((rpm - 0.12) / 0.88, -0.12, 1.06);
  return (prof.idle + (prof.red - prof.idle) * rn) / 120;
}

// ------------------------------------------------------------------------------------------ player voice
const TAU_PITCH = 0.045, TAU_GAIN = 0.06, TAU_FILT = 0.07;

export function createPlayerVoice(rig, dest) {
  const p = new Patch(rig, 4242);
  const ctx = rig.ctx;
  const out = p.gain(0, dest);
  const shift = p.gain(1, out);
  // --- harmonic core
  const eng = p.gain(0.5, shift);
  const f2 = p.filter('peaking', 950, 1.6, eng, 4);
  const f1 = p.filter('peaking', 210, 2, f2, 5);
  const lp = p.filter('lowpass', 800, 0.9, f1);
  const sh = p.shaper(asymCurve(2), lp);
  const pre = p.gain(0.7, sh);
  const gLoad = p.gain(0, pre), gCoast = p.gain(0, pre);
  const oscLoad = p.osc('sawtooth', 8, gLoad), oscCoast = p.osc('sawtooth', 8, gCoast);
  // --- firing-rate amplitude modulation for the noise layers
  const fire = p.osc('sine', 30), fireSharp = p.osc('sawtooth', 30);
  const pink = p.noise('pink'), white = p.noise('white');
  const exG = p.gain(0, shift); const exAM = p.gain(0.5, exG); const exBP = p.filter('bandpass', 400, 0.9, exAM); pink.connect(exBP);
  const exDepth = p.gain(0.4, exAM.gain); fire.connect(exDepth);
  const topG = p.gain(0, shift); const topAM = p.gain(0.5, topG); const topBP = p.filter('bandpass', 2400, 0.8, topAM); white.connect(topBP);
  const topDepthSine = p.gain(0, topAM.gain), topDepthSharp = p.gain(0, topAM.gain);
  fire.connect(topDepthSine); fireSharp.connect(topDepthSharp);
  // --- turbo / induction whistle
  const turboG = p.gain(0, shift); const turbo = p.osc('sine', 3000, turboG);
  // --- organic drift: slow random walk on pitch
  const jit = p.gain(100); const jitLP = p.filter('lowpass', 5, 0.5, jit); p.noise('brown', jitLP);
  jit.connect(oscLoad.detune); jit.connect(oscCoast.detune); jit.connect(fire.detune); jit.connect(fireSharp.detune);
  // --- road, wind, tyres (independent of the gear-shift dip)
  const roadG = p.gain(0, out); const roadBP = p.filter('bandpass', 200, 0.6, roadG); p.noise('brown', roadBP);
  const windG = p.gain(0, out); const windBP = p.filter('bandpass', 900, 0.5, windG); pink.connect(windBP);
  const sqG = p.gain(0, out);
  const sq1 = p.filter('bandpass', 1150, 8, p.gain(3, sqG)), sq2 = p.filter('bandpass', 1900, 11, p.gain(2, sqG));
  pink.connect(sq1); pink.connect(sq2);

  const c = new Float32Array(24).fill(-1);
  let prof = null;
  const voice = {
    patch: p, out, profile: null,
    setProfile(pr) {
      if (pr === prof) return;
      prof = pr; voice.profile = pr;
      oscLoad.setPeriodicWave(engineWave(ctx, pr, true));
      oscCoast.setPeriodicWave(engineWave(ctx, pr, false));
      sh.curve = asymCurve(pr.drive);
      f1.frequency.value = pr.formants[0][0]; f1.Q.value = pr.formants[0][1]; f1.gain.value = pr.formants[0][2];
      f2.frequency.value = pr.formants[1][0]; f2.Q.value = pr.formants[1][1]; f2.gain.value = pr.formants[1][2];
      exBP.Q.value = pr.exhaust.q; exDepth.gain.value = 0.5 * pr.exhaust.depth;
      topBP.Q.value = pr.top.q;
      topDepthSine.gain.value = pr.top.wave === 'sine' ? 0.5 * pr.top.depth : 0;
      topDepthSharp.gain.value = pr.top.wave === 'sine' ? 0 : 0.5 * pr.top.depth;
      jit.gain.value = pr.jitter * 15;
      c.fill(-1);
    },
    /** state: { rpm 0..1, throttle 0..1, speed m/s, slip 0..1, onGround bool } at context time t. */
    apply(s, t) {
      if (!prof) return;
      const rpm = s.rpm, th = clamp(s.throttle, 0, 1), on = rpm > 0.03 ? 1 : 0;
      const rn = clamp((rpm - 0.12) / 0.88, 0, 1);
      const fc = cycleHz(prof, rpm), ff = fc * prof.cyl;
      glide(oscLoad.frequency, c, 0, fc, t, TAU_PITCH, 0.0015);
      glide(oscCoast.frequency, c, 1, fc, t, TAU_PITCH, 0.0015);
      glide(fire.frequency, c, 2, ff, t, TAU_PITCH, 0.003);
      glide(fireSharp.frequency, c, 3, ff, t, TAU_PITCH, 0.003);
      glide(gLoad.gain, c, 4, on * Math.pow(th, 0.7) * prof.load, t, TAU_GAIN, 0.01);
      glide(gCoast.gain, c, 5, on * (1 - 0.72 * th) * prof.coast, t, TAU_GAIN, 0.01);
      glide(lp.frequency, c, 6, (prof.cut[0] + (prof.cut[1] - prof.cut[0]) * th) * (0.42 + 0.75 * rn), t, TAU_FILT, 0.01);
      glide(eng.gain, c, 7, on * (0.42 + 0.58 * th) * (0.55 + 0.45 * rn) * 0.5 * prof.vol, t, TAU_GAIN, 0.01);
      const ex = prof.exhaust, tp = prof.top;
      glide(exBP.frequency, c, 8, ex.band[0] + (ex.band[1] - ex.band[0]) * rn, t, TAU_FILT, 0.01);
      glide(exG.gain, c, 9, on * (ex.idle + (ex.load - ex.idle) * th) * (0.5 + 0.5 * rn) * prof.vol, t, TAU_GAIN, 0.01);
      glide(topBP.frequency, c, 10, tp.band[0] + (tp.band[1] - tp.band[0]) * rn, t, TAU_FILT, 0.01);
      // petrol: intake rasp grows with load and revs — diesel: clatter is loudest at idle
      const topLevel = tp.idle > tp.load ? tp.idle + (tp.load - tp.idle) * Math.max(th, rn) : tp.idle + (tp.load - tp.idle) * th * rn;
      glide(topG.gain, c, 11, on * topLevel * 0.5 * prof.vol, t, TAU_GAIN, 0.01);
      glide(turbo.frequency, c, 12, 2400 + 6500 * rn * (0.4 + 0.6 * th), t, 0.12, 0.005);
      glide(turboG.gain, c, 13, on * prof.turbo * 0.03 * th * rn, t, 0.15, 0.02);
      // rolling noise
      const sp = clamp(Math.abs(s.speed) / 55, 0, 1), ground = s.onGround === false ? 0 : 1;
      glide(roadBP.frequency, c, 14, 150 + 480 * sp, t, 0.1, 0.01);
      glide(roadG.gain, c, 15, ground * Math.pow(sp, 1.25) * 1.5, t, 0.1, 0.01);
      glide(windBP.frequency, c, 16, 650 + 2300 * sp, t, 0.1, 0.01);
      glide(windG.gain, c, 17, sp * sp * 1.4, t, 0.1, 0.01);
      const slip = clamp(s.slip || 0, 0, 1);
      glide(sqG.gain, c, 18, ground * (sp > 0.02 ? 1 : 0.2) * Math.pow(slip, 1.6) * 0.5, t, 0.05, 0.02);
      const sqk = 0.9 + 0.35 * sp;
      glide(sq1.frequency, c, 19, 1150 * sqk, t, 0.1, 0.01);
      glide(sq2.frequency, c, 20, 1900 * sqk, t, 0.1, 0.01);
      glide(out.gain, c, 21, 1, t, 0.08, 0.001);
    },
    /** Momentary power cut of a gear change. */
    shiftDip(t, depth, seconds) {
      shift.gain.setTargetAtTime(depth, t, 0.012);
      shift.gain.setTargetAtTime(1, t + seconds, 0.04);
    },
    silence(t) { glide(out.gain, c, 21, 0, t, 0.08, 0.001); },
    dispose() { p.dispose(); },
  };
  return voice;
}

// ------------------------------------------------------------------------------------------ AI voice (cheap, spatial)
export function createAiVoice(rig, dest) {
  const p = new Patch(rig, 777);
  const ctx = rig.ctx;
  const panner = p.panner(7, 1.5, dest);
  const g = p.gain(0, panner);
  const lp = p.filter('lowpass', 700, 1.2, g);
  const osc = p.osc('sawtooth', 8, lp);
  const c = new Float32Array(4).fill(-1);
  const hasParams = !!panner.positionX;
  let prof = null;
  const voice = {
    patch: p, handle: null, freeAt: 0, profile: null,
    setProfile(pr) { if (pr !== prof) { prof = pr; voice.profile = pr; osc.setPeriodicWave(engineWave(ctx, pr, true)); c.fill(-1); } },
    /** level: extra gain (distance fade), dopplerCents: pitch offset. */
    apply(s, level, dopplerCents, t) {
      if (!prof) return;
      const th = clamp(s.throttle, 0, 1), rn = clamp((s.rpm - 0.12) / 0.88, 0, 1);
      glide(osc.frequency, c, 0, cycleHz(prof, s.rpm) * Math.pow(2, dopplerCents / 1200), t, 0.06, 0.003);
      glide(lp.frequency, c, 1, (prof.cut[0] * 1.3 + (prof.cut[1] * 0.55 - prof.cut[0] * 1.3) * th) * (0.5 + 0.7 * rn), t, 0.08, 0.02);
      glide(g.gain, c, 2, level * (0.4 + 0.6 * th) * (0.5 + 0.5 * rn) * 0.9 * prof.vol, t, 0.08, 0.02);
    },
    setPosition(x, y, z) {
      if (hasParams) { panner.positionX.value = x; panner.positionY.value = y; panner.positionZ.value = z; } else panner.setPosition(x, y, z);
    },
    silence(t) { glide(g.gain, c, 2, 0, t, 0.05, 0.001); },
    dispose() { p.dispose(); },
  };
  return voice;
}

// ------------------------------------------------------------------------------------------ manager
const AI_RANGE = 75;                 // metres: beyond this an engine is silent
const FRESH_FRAMES = 3;              // a handle not updated for this many frames is treated as switched off

class EngineHandle {
  constructor(mgr, profile) {
    this.mgr = mgr; this.profile = profile;
    this.rpm = 0.12; this.throttle = 0; this.speed = 0; this.gear = 0; this.slip = 0; this.onGround = true;
    this.x = 0; this.y = 0; this.z = 0; this.isPlayer = false;
    this.stamp = -1000; this.voice = null; this.dist = Infinity; this.prevDist = -1; this.doppler = 0; this.alive = true;
    this.lastGear = 0; this.lastThrottle = 0; this.pops = 0; this.popTimer = 0;
  }
  /** Contract: update({ rpm, throttle, speed, gear?, slip?, onGround? }, position, isPlayer). Allocation free. */
  update(state, position, isPlayer) {
    if (!state || !this.alive) return;
    const rpm = +state.rpm, th = +state.throttle, sp = +state.speed, slip = +state.slip, gear = +state.gear;
    if (rpm === rpm) this.rpm = rpm < 0 ? 0 : rpm > 1.1 ? 1.1 : rpm;
    if (th === th) this.throttle = th < 0 ? (th < -1 ? 1 : -th) : th > 1 ? 1 : th;
    if (sp === sp && sp > -400 && sp < 400) this.speed = sp;
    this.slip = slip === slip ? (slip < 0 ? 0 : slip > 1 ? 1 : slip) : 0;
    if (gear === gear) this.gear = gear;
    this.onGround = state.onGround !== false;
    if (position) {
      const x = +position.x, y = +position.y, z = +position.z;
      if (x === x && y === y && z === z) { this.x = x; this.y = y; this.z = z; }
    }
    this.isPlayer = !!isPlayer;
    this.stamp = this.mgr.frame;
  }
  dispose() { if (this.alive) { this.alive = false; this.mgr._remove(this); } }
}

export class EngineManager {
  /** host: { rig (getter → rig|null), listener {x,y,z}, play(name, opts), aiVoices (getter → cap) } */
  constructor(host) {
    this.host = host; this.handles = []; this.frame = 0;
    this.player = null; this.playerIdle = 0; this.ai = []; this.rig = null;
    this._popOpts = { volume: 1, pitch: 1 };
  }
  create(def) {
    const h = new EngineHandle(this, profileFor(def));
    this.handles.push(h);
    return h;
  }
  _remove(h) {
    const i = this.handles.indexOf(h);
    if (i >= 0) { this.handles[i] = this.handles[this.handles.length - 1]; this.handles.pop(); }
    if (h.voice) this._release(h.voice, this.rig ? this.rig.ctx.currentTime : 0);
  }
  _release(v, t) {
    if (v.handle) v.handle.voice = null;
    v.handle = null; v.silence(t); v.freeAt = t + 0.2;
  }
  /** Drop every voice (rig rebuilt, quality changed, shutdown). Handles stay valid. */
  reset() {
    if (this.player) { this.player.dispose(); this.player = null; }
    for (let i = 0; i < this.ai.length; i++) { const v = this.ai[i]; if (v.handle) v.handle.voice = null; v.dispose(); }
    this.ai.length = 0; this.rig = null;
  }
  get voiceCount() { let n = this.player ? 1 : 0; for (let i = 0; i < this.ai.length; i++) if (this.ai[i].handle) n++; return n; }

  /** Once per simulated frame (audio.lateUpdate). */
  update(dt) {
    this.frame++;
    const rig = this.host.rig;
    if (!rig) return;
    if (rig !== this.rig) { this.reset(); this.rig = rig; }
    const t = rig.ctx.currentTime, frame = this.frame, handles = this.handles, L = this.host.listener;

    // ---- player engine: rich, non-spatial
    let ph = null;
    for (let i = 0; i < handles.length; i++) { const h = handles[i]; if (h.isPlayer && frame - h.stamp <= FRESH_FRAMES) { ph = h; break; } }
    if (ph) {
      if (ph.voice) this._release(ph.voice, t);
      if (!this.player) this.player = createPlayerVoice(rig, rig.buses.engine);
      const pv = this.player;
      if (pv.profile !== ph.profile) { pv.setProfile(ph.profile); ph.lastGear = ph.gear; ph.lastThrottle = ph.throttle; ph.pops = 0; }
      pv.apply(ph, t);
      this.playerIdle = 0;
      this._drama(ph, pv, dt, t);
    } else if (this.player) {
      this.player.silence(t);
      this.playerIdle += dt;
      if (this.playerIdle > 2.5) { this.player.dispose(); this.player = null; }
    }

    // ---- other engines: nearest few get a pooled spatial voice
    const cap = this.host.aiVoices;
    while (this.ai.length < cap) this.ai.push(createAiVoice(rig, rig.buses.engine));
    while (this.ai.length > cap) { const v = this.ai.pop(); if (v.handle) v.handle.voice = null; v.dispose(); }
    for (let i = 0; i < handles.length; i++) {
      const h = handles[i];
      const active = !h.isPlayer && frame - h.stamp <= FRESH_FRAMES && h.rpm > 0.03;
      if (active) {
        const dx = h.x - L.x, dy = h.y - L.y, dz = h.z - L.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        // doppler from the change of distance (covers listener and source motion)
        if (h.prevDist >= 0 && dt > 1e-4) {
          const vr = clamp((d - h.prevDist) / dt, -60, 60);
          const cents = Math.abs(d - h.prevDist) > 25 ? 0 : -1200 * Math.log2(1 + vr / 343);
          h.doppler += (cents - h.doppler) * Math.min(1, dt * 6);
        }
        h.prevDist = d; h.dist = d;
      } else { h.dist = Infinity; h.prevDist = -1; h.doppler = 0; }
      if (h.voice && h.dist > AI_RANGE * 1.1) this._release(h.voice, t);
    }
    if ((frame & 3) === 0) this._assign(t);
    for (let i = 0; i < this.ai.length; i++) {
      const v = this.ai[i], h = v.handle;
      if (!h) continue;
      const fade = 1 - clamp((h.dist - AI_RANGE * 0.7) / (AI_RANGE * 0.3), 0, 1);
      v.setPosition(h.x, h.y, h.z);
      v.apply(h, fade, h.doppler, t);
    }
  }

  _assign(t) {
    const handles = this.handles, ai = this.ai;
    for (let pass = 0; pass < 2; pass++) {
      let best = null;
      for (let i = 0; i < handles.length; i++) { const h = handles[i]; if (!h.voice && h.dist < AI_RANGE && (!best || h.dist < best.dist)) best = h; }
      if (!best) return;
      let free = null, worst = null;
      for (let i = 0; i < ai.length; i++) {
        const v = ai[i];
        if (!v.handle) { if (t >= v.freeAt && !free) free = v; } else if (!worst || v.handle.dist > worst.handle.dist) worst = v;
      }
      if (free) {
        free.handle = best; best.voice = free;
        free.setProfile(best.profile); free.setPosition(best.x, best.y, best.z);
      } else if (worst && best.dist < worst.handle.dist * 0.8) { this._release(worst, t); return; } else return;
    }
  }

  /** Gear-change dips and lift-off exhaust pops for the player's car. */
  _drama(h, pv, dt, t) {
    const prof = h.profile;
    if (h.gear !== h.lastGear) {
      if (h.gear > h.lastGear && h.lastGear > 0 && h.rpm > 0.2) {
        pv.shiftDip(t, 0.32, prof.shift);
        this._popOpts.volume = 0.5 + 0.5 * h.throttle; this._popOpts.pitch = 1;
        this.host.play('gear_shift', this._popOpts);
        if (prof.pops > 0 && h.throttle > 0.6 && h.rpm > 0.45) { h.pops = 1; h.popTimer = prof.shift * 0.6; }
      }
      h.lastGear = h.gear;
    }
    if (prof.pops > 0) {
      if (h.lastThrottle > 0.6 && h.throttle < 0.15 && h.rpm > 0.5) { h.pops = 2 + Math.floor(Math.random() * 4 * prof.pops); h.popTimer = 0.06; }
      if (h.pops > 0) {
        h.popTimer -= dt;
        if (h.popTimer <= 0) {
          h.pops--; h.popTimer = 0.05 + Math.random() * 0.16;
          this._popOpts.volume = (0.35 + Math.random() * 0.65) * prof.pops; this._popOpts.pitch = 0.85 + Math.random() * 0.3;
          this.host.play('exhaust_pop', this._popOpts);
        }
      }
    }
    // remember the throttle of ~0.1 s ago so a quick lift is detected as an edge
    h.lastThrottle += (h.throttle - h.lastThrottle) * Math.min(1, dt * 12);
  }
}
