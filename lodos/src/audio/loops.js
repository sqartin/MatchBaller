// Sustained (looping) sound designs. Each recipe builds a persistent graph on a synth.Patch and returns a
// controller with pitch(p, t, tau). Volume / position / lifetime are handled by audio.js (which also virtualises
// loops: only the nearest few of each kind own real nodes).
//
//   LOOPS[name]   { gain, ref, roll, max, cap, reverb, doppler, build(patch, out, rand) → { pitch(p, t, tau) } }
//   LOOP_NAMES    contract list: siren horn skid rain fire alarm wind_rush
//                 + prop_engine (light aircraft: 4-cylinder boxer firing + two-blade propeller "whup") and jet_engine
//                 (turbine whine + exhaust roar), used by entities/aircraft.js (pitch = rpm, doppler for listeners outside)
//   prerenderLoops() → Promise   renders every recipe once into a seamless looping AudioBuffer (wave 3: the live
//                 voice is then one BufferSource whose playbackRate carries pitch / doppler instead of a 6-12 node
//                 synth graph per voice); loopBuffer(name) → AudioBuffer|null once rendered
import { controlBuffer, driveCurve, asymCurve, renderLoop } from './synth.js';

const cents = (p) => 1200 * Math.log2(Math.max(0.05, p));

/** 0..1 pitch contour of the police siren: two slow wails, then a burst of yelps. Loops seamlessly (9 s). */
function sirenContour(d, sr) {
  const n = d.length;
  const wailEnd = 5.6, wail = 2.8, yelp = 0.34;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let v;
    if (t < wailEnd) {
      const ph = (t % wail) / wail;                      // quick rise (38 %), slower fall
      v = ph < 0.38 ? 0.5 - 0.5 * Math.cos(Math.PI * ph / 0.38) : 0.5 + 0.5 * Math.cos(Math.PI * (ph - 0.38) / 0.62);
    } else {
      const ph = ((t - wailEnd) % yelp) / yelp;
      v = ph < 0.45 ? 0.5 - 0.5 * Math.cos(Math.PI * ph / 0.45) : 0.5 + 0.5 * Math.cos(Math.PI * (ph - 0.45) / 0.55);
      v = 0.12 + v * 0.88;
    }
    d[i] = v;
  }
}
/** Two-tone car alarm: 0 / 1 alternation with short glides so it never clicks (0.5 s loop). */
function alarmContour(d, sr) {
  const n = d.length, half = n / 2, edge = Math.floor(sr * 0.006);
  for (let i = 0; i < n; i++) {
    const k = i % half, hi = i < half ? 1 : 0;
    const blend = k < edge ? k / edge : 1;
    d[i] = hi ? blend : 1 - blend;
  }
}

export const LOOPS = {
  // ------------------------------------------------------------------ police siren (wail ↔ yelp)
  siren: {
    gain: 0.11, ref: 14, roll: 1, max: 260, cap: 3, reverb: 0.35, doppler: true,
    build(p, out, rand) {
      const ctx = p.ctx;
      const hp = p.filter('highpass', 520, 0.7, out);
      const horn = p.filter('bandpass', 1500, 0.8, hp);          // roof-speaker horn colouration
      const sh = p.shaper(driveCurve(3), horn);
      const mix = p.gain(0.6, sh);
      const a = p.osc('sawtooth', 620, mix), b = p.osc('square', 620, p.gain(0.4, mix));
      const span = p.gain(800);                                   // 620 → 1420 Hz
      const buf = controlBuffer(ctx, 'siren', 9, sirenContour);
      p.buffer(buf, span, 0, true, rand() * 8.9);
      span.connect(a.frequency); span.connect(b.frequency);
      return {
        pitch(v, t, tau) { const c = cents(v); a.detune.setTargetAtTime(c, t, tau); b.detune.setTargetAtTime(c, t, tau); },
      };
    },
  },
  // ------------------------------------------------------------------ dual-tone horn (held)
  horn: {
    gain: 0.13, ref: 10, roll: 1.1, max: 160, cap: 3, reverb: 0.18, doppler: true,
    build(p, out, rand) {
      const hp = p.filter('highpass', 260, 0.7, out);
      const pk = p.filter('peaking', 1900, 1.4, hp, 8);
      const lp = p.filter('lowpass', 3400, 0.7, pk);
      const sh = p.shaper(asymCurve(2.5), lp);
      const k = 0.985 + rand() * 0.03;
      const o1 = p.osc('sawtooth', 415 * k, p.gain(0.5, sh));
      const o2 = p.osc('sawtooth', 523 * k, p.gain(0.45, sh));
      const o3 = p.osc('square', 207.5 * k, p.gain(0.12, sh));
      // slight diaphragm flutter keeps it alive
      const lfo = p.osc('sine', 5.3 + rand()); const depth = p.gain(4);
      lfo.connect(depth); depth.connect(o1.detune); depth.connect(o2.detune);
      return {
        pitch(v, t, tau) { const c = cents(v); o1.detune.setTargetAtTime(c, t, tau); o2.detune.setTargetAtTime(c, t, tau); o3.detune.setTargetAtTime(c, t, tau); },
      };
    },
  },
  // ------------------------------------------------------------------ tyre squeal
  skid: {
    gain: 0.3, ref: 8, roll: 1.2, max: 110, cap: 4, reverb: 0.1, doppler: false,
    build(p, out, rand) {
      const am = p.gain(0.75, out);
      const lfo = p.osc('triangle', 24 + rand() * 8); lfo.connect(p.gain(0.22, am.gain));
      const pink = p.noise('pink'), white = p.noise('white');
      const k = 0.92 + rand() * 0.16;
      const b1 = p.filter('bandpass', 1050 * k, 7, p.gain(3.4, am));
      const b2 = p.filter('bandpass', 1750 * k, 11, p.gain(2.2, am));
      const b3 = p.filter('bandpass', 3100 * k, 4, p.gain(0.22, am));
      pink.connect(b1); pink.connect(b2); white.connect(b3);
      const base = [1050 * k, 1750 * k, 3100 * k];
      return {
        pitch(v, t, tau) {
          const c = Math.min(2.5, Math.max(0.4, v));
          b1.frequency.setTargetAtTime(base[0] * c, t, tau); b2.frequency.setTargetAtTime(base[1] * c, t, tau); b3.frequency.setTargetAtTime(base[2] * c, t, tau);
        },
      };
    },
  },
  // ------------------------------------------------------------------ rain on asphalt
  rain: {
    gain: 0.3, ref: 10, roll: 1, max: 120, cap: 2, reverb: 0, doppler: false,
    build(p, out) {
      const white = p.noise('white'), pink = p.noise('pink'), drops = p.noise('patter');
      const hiss = p.filter('lowpass', 9000, 0.5, p.gain(0.16, out));
      white.connect(p.filter('highpass', 1900, 0.5, hiss));
      const body = p.filter('bandpass', 650, 0.5, p.gain(0.9, out)); pink.connect(body);
      const pat = p.filter('bandpass', 2600, 0.7, p.gain(1.6, out)); drops.connect(pat);
      return {
        pitch(v, t, tau) { const c = Math.min(2, Math.max(0.5, v)); body.frequency.setTargetAtTime(650 * c, t, tau); pat.frequency.setTargetAtTime(2600 * c, t, tau); },
      };
    },
  },
  // ------------------------------------------------------------------ burning wreck
  fire: {
    gain: 0.18, ref: 7, roll: 1.3, max: 90, cap: 3, reverb: 0.05, doppler: false,
    build(p, out, rand) {
      const roar = p.gain(0.6, out);
      const l1 = p.osc('sine', 1.3 + rand() * 0.8), l2 = p.osc('sine', 3.1 + rand() * 1.5);
      l1.connect(p.gain(0.22, roar.gain)); l2.connect(p.gain(0.14, roar.gain));
      const brown = p.noise('brown');
      brown.connect(p.filter('lowpass', 420, 0.6, p.gain(2.6, roar)));
      brown.connect(p.filter('bandpass', 900, 0.8, p.gain(0.6, roar)));
      const crack = p.noise('crackle');
      const cb = p.filter('bandpass', 2600, 0.6, p.gain(2.4, out));
      crack.connect(p.filter('highpass', 800, 0.7, cb));
      crack.playbackRate.value = 0.8 + rand() * 0.5;
      const hiss = p.noise('white'); hiss.connect(p.filter('bandpass', 5200, 0.8, p.gain(0.03, out)));
      return { pitch(v, t, tau) { crack.playbackRate.setTargetAtTime(Math.min(2, Math.max(0.5, v)), t, tau); } };
    },
  },
  // ------------------------------------------------------------------ car alarm
  alarm: {
    gain: 0.09, ref: 9, roll: 1.2, max: 120, cap: 2, reverb: 0.25, doppler: true,
    build(p, out, rand) {
      const ctx = p.ctx;
      const bp = p.filter('bandpass', 1500, 1, out);
      const sh = p.shaper(driveCurve(2), bp);
      const k = 0.94 + rand() * 0.12;
      const o = p.osc('square', 1020 * k, p.gain(0.5, sh)), o2 = p.osc('sawtooth', 1020 * k, p.gain(0.3, sh));
      const span = p.gain(340 * k);
      p.buffer(controlBuffer(ctx, 'alarm', 0.5, alarmContour), span, 0, true, rand() * 0.45);
      span.connect(o.frequency); span.connect(o2.frequency);
      return { pitch(v, t, tau) { const c = cents(v); o.detune.setTargetAtTime(c, t, tau); o2.detune.setTargetAtTime(c, t, tau); } };
    },
  },
  // ------------------------------------------------------------------ air rushing past (speed, falling)
  wind_rush: {
    gain: 0.24, ref: 10, roll: 1, max: 120, cap: 2, reverb: 0, doppler: false,
    build(p, out, rand) {
      const gust = p.gain(0.85, out);
      const flut = p.osc('sine', 0.71 + rand() * 0.4); flut.connect(p.gain(0.12, gust.gain));
      const pink = p.noise('pink'), white = p.noise('white');
      const b1 = p.filter('bandpass', 420, 0.55, p.gain(2.6, gust)); pink.connect(b1);
      const b2 = p.filter('bandpass', 2400, 0.8, p.gain(0.1, gust)); white.connect(b2);
      const lfo = p.osc('sine', 0.23 + rand() * 0.2); lfo.connect(p.gain(90, b1.frequency));
      return {
        pitch(v, t, tau) { const c = Math.min(3, Math.max(0.4, v)); b1.frequency.setTargetAtTime(420 * c, t, tau); b2.frequency.setTargetAtTime(2400 * c, t, tau); },
      };
    },
  },
  // ------------------------------------------------------------------ light-aircraft engine + propeller (80 Hz firing / blade pass)
  prop_engine: {
    gain: 0.3, ref: 22, roll: 0.9, max: 900, cap: 1, reverb: 0.12, doppler: true,
    build(p, out) {
      // exhaust: buzzy pulse train through a shaper and a low-pass (rendered loop: whole 40 Hz cycles in 2 s)
      const lp = p.filter('lowpass', 1100, 0.7, out);
      const sh = p.shaper(asymCurve(2.2), p.gain(0.9, lp));
      const a = p.osc('sawtooth', 80, p.gain(0.42, sh));
      const b = p.osc('square', 40, p.gain(0.22, sh));
      const c = p.osc('sawtooth', 160, p.gain(0.12, sh));
      // propeller: band-limited noise amplitude-modulated at the blade-pass frequency
      const whup = p.gain(0.0, out);
      const am = p.osc('sine', 80); am.connect(p.gain(0.55, whup.gain));
      const pink = p.noise('pink');
      pink.connect(p.filter('bandpass', 420, 0.7, p.gain(1.6, whup)));
      const rumble = p.filter('lowpass', 140, 0.8, p.gain(0.5, out));
      const brown = p.noise('brown'); brown.connect(rumble);
      return {
        pitch(v, t, tau) { const k = cents(v); a.detune.setTargetAtTime(k, t, tau); b.detune.setTargetAtTime(k, t, tau); c.detune.setTargetAtTime(k, t, tau); am.detune.setTargetAtTime(k, t, tau); },
      };
    },
  },
  // ------------------------------------------------------------------ small jet: turbine whine + exhaust roar
  jet_engine: {
    gain: 0.26, ref: 26, roll: 0.9, max: 1100, cap: 1, reverb: 0.15, doppler: true,
    build(p, out) {
      const roar = p.filter('lowpass', 900, 0.6, p.gain(1.3, out));
      const brown = p.noise('brown'), pink = p.noise('pink'), white = p.noise('white');
      brown.connect(roar); pink.connect(p.filter('bandpass', 600, 0.6, p.gain(0.7, out)));
      const hiss = p.filter('highpass', 2500, 0.6, p.gain(0.08, out)); white.connect(hiss);
      const w1 = p.osc('sine', 3200, p.gain(0.05, out)), w2 = p.osc('sine', 4100, p.gain(0.025, out)), w3 = p.osc('triangle', 1600, p.gain(0.03, out));
      return {
        pitch(v, t, tau) { const k = cents(v); w1.detune.setTargetAtTime(k, t, tau); w2.detune.setTargetAtTime(k, t, tau); w3.detune.setTargetAtTime(k, t, tau); },
      };
    },
  },
};
export const LOOP_NAMES = Object.freeze(['siren', 'horn', 'skid', 'rain', 'fire', 'alarm', 'wind_rush', 'prop_engine', 'jet_engine']);

/** Offline render settings per loop (seconds = loop length; the siren / alarm lengths are whole contour periods). */
const RENDER = {
  siren: { seconds: 9, sr: 32000, xfade: 0.25 },
  horn: { seconds: 2, sr: 32000, xfade: 0.3 },
  skid: { seconds: 2, sr: 32000, xfade: 0.3 },
  rain: { seconds: 4, sr: 22050, xfade: 0.4 },
  fire: { seconds: 4, sr: 22050, xfade: 0.5 },
  alarm: { seconds: 2, sr: 32000, xfade: 0.04 },
  wind_rush: { seconds: 4, sr: 22050, xfade: 0.6 },
  prop_engine: { seconds: 2, sr: 22050, xfade: 0.05 },
  jet_engine: { seconds: 3, sr: 32000, xfade: 0.5 },
};
const loopReady = {};
let loopsPromise = null;
export function loopBuffer(name) { return loopReady[name] || null; }
export function prerenderLoops() {
  if (loopsPromise) return loopsPromise;
  loopsPromise = (async () => {
    for (let i = 0; i < LOOP_NAMES.length; i++) {
      const name = LOOP_NAMES[i], r = RENDER[name], def = LOOPS[name];
      await new Promise((res) => setTimeout(res, 0));
      try {
        // the contour sources start at offset 0 when rendered: build with a fixed rand so the loop is reproducible
        const buf = await renderLoop((p, out) => {
          const rnd = () => 0.5;
          def.build(p, out, rnd);
        }, { seconds: r.seconds, sampleRate: r.sr, xfade: r.xfade, warm: name === 'siren' || name === 'alarm' ? 0 : 0.5, seed: 4040 + i });
        if (buf) loopReady[name] = buf;
      } catch (err) { /* live synthesis stays in use */ }
    }
    return loopReady;
  })();
  return loopsPromise;
}
