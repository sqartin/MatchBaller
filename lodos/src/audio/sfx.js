// One-shot sound designs. Every recipe is a layered synthesis patch written against synth.Patch, so the very same
// function renders into an OfflineAudioContext (the pre-rendered bank used at runtime: one BufferSource per shot)
// and, as a fallback while a buffer is still rendering, straight into the live context.
//
//   SFX[name]            definition: { dur, level (dry peak), reverb (send), bus, variants, ch, prio, gap, ref, max, roll, pv, gv, build }
//   SFX_NAMES            the public contract list (plus surface variants of 'footstep' and a few internal ambience shots)
//   resolveSfxName(name, opts)   maps 'footstep' + opts.surface → bank key
//   renderSfx(name, variant, makeup?) → Promise<AudioBuffer>   dry, peak-normalised to def.level
//   buildSfx(patch, name, variant, t, out)                      live build (same recipe)
import { Patch, driveCurve, asymCurve, mulberry, hashString, newOfflineContext, renderOffline, finishBuffer, createRig } from './synth.js';

const NOTE = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const SFX = {};
const DEFAULTS = { dur: 0.4, level: 0.5, reverb: 0.12, bus: 'sfx', variants: 1, ch: 1, prio: 1, gap: 0.04, ref: 6, max: 80, roll: 1.2, pv: 0.04, gv: 0.1, sr: 44100 };
function def(name, meta, build) { SFX[name] = { ...DEFAULTS, ...meta, name, build }; }

// =================================================================================== interface
def('ui_click', { dur: 0.1, level: 0.2, reverb: 0, bus: 'ui', prio: 3, gap: 0.02, pv: 0.02, gv: 0 }, (p, t, out) => {
  p.tone(t, { f: 1850, f1: 1250, sweep: 0.025, a: 0.001, d: 0.012, g: 0.6, to: out });
  p.tone(t, { type: 'triangle', f: 920, f1: 700, sweep: 0.03, a: 0.001, d: 0.02, g: 0.5, to: out });
  p.hit(t, { f: 4200, q: 1.2, a: 0.0005, d: 0.005, g: 0.2, to: out });
});
def('ui_hover', { dur: 0.08, level: 0.09, reverb: 0, bus: 'ui', prio: 2, gap: 0.03, pv: 0.02, gv: 0 }, (p, t, out) => {
  p.tone(t, { f: 2350, f1: 2050, sweep: 0.02, a: 0.002, d: 0.012, g: 0.6, to: out });
  p.tone(t, { type: 'triangle', f: 1175, a: 0.002, d: 0.01, g: 0.25, to: out });
});
def('ui_back', { dur: 0.2, level: 0.2, reverb: 0, bus: 'ui', prio: 3, gap: 0.03, pv: 0, gv: 0 }, (p, t, out) => {
  p.tone(t, { type: 'triangle', f: 760, f1: 500, sweep: 0.08, a: 0.002, d: 0.04, g: 0.7, to: out });
  p.tone(t, { f: 380, f1: 250, sweep: 0.08, a: 0.002, d: 0.045, g: 0.4, to: out });
  p.hit(t, { f: 2600, q: 1, a: 0.0005, d: 0.006, g: 0.12, to: out });
});
def('ui_confirm', { dur: 0.5, level: 0.26, reverb: 0.05, bus: 'ui', prio: 3, gap: 0.05, pv: 0, gv: 0 }, (p, t, out) => {
  p.bell(t, { f: NOTE(81), ratio: 2, index: 0.6, d: 0.07, g: 0.6, to: out });
  p.bell(t + 0.075, { f: NOTE(88), ratio: 2, index: 0.7, d: 0.13, g: 0.7, to: out });
  p.tone(t + 0.075, { f: NOTE(100), a: 0.004, d: 0.09, g: 0.12, to: out });
  p.hit(t, { filter: 'highpass', f: 7000, a: 0.001, d: 0.012, g: 0.05, to: out });
});

// =================================================================================== rewards / state stingers
def('pickup', { dur: 0.5, level: 0.3, reverb: 0.06, bus: 'ui', prio: 3, gap: 0.05, pv: 0.02, gv: 0 }, (p, t, out) => {
  const seq = [84, 88, 91, 96];
  for (let i = 0; i < seq.length; i++) {
    p.bell(t + i * 0.048, { f: NOTE(seq[i]), ratio: 3, index: 0.5, d: i === 3 ? 0.12 : 0.05, g: 0.55 + i * 0.1, to: out });
    p.tone(t + i * 0.048, { type: 'triangle', f: NOTE(seq[i]), a: 0.002, d: 0.04, g: 0.25, to: out });
  }
});
def('money', { dur: 0.75, level: 0.34, reverb: 0.08, bus: 'ui', prio: 3, gap: 0.08, pv: 0.02, gv: 0 }, (p, t, out, r) => {
  // "ka": drawer mechanism — "ching": bright register bell — coins
  p.hit(t, { f: 2100, q: 2, a: 0.0005, d: 0.008, g: 0.7, to: out });
  p.tone(t, { f: 330, f1: 170, sweep: 0.03, a: 0.001, d: 0.022, g: 0.6, to: out });
  const bellAt = t + 0.065;
  p.ring(bellAt, { f: 2093, ratios: [1, 1.503, 2.76, 3.93, 5.2], d: 0.2, g: 0.6, to: out });
  p.ring(bellAt + 0.11, { f: 2794, ratios: [1, 1.503, 2.76], d: 0.16, g: 0.3, to: out });
  p.hit(bellAt, { filter: 'highpass', f: 6500, a: 0.001, d: 0.03, g: 0.16, to: out });
  for (let i = 0; i < 6; i++) p.tone(bellAt + 0.03 + r() * 0.3, { f: 4500 + r() * 4500, a: 0.001, d: 0.012 + r() * 0.02, g: 0.1 + r() * 0.12, to: out });
});
def('objective', { dur: 0.6, level: 0.3, reverb: 0.08, bus: 'ui', prio: 3, gap: 0.1, pv: 0, gv: 0 }, (p, t, out) => {
  const marimba = (at, m, g, d) => {
    p.tone(at, { f: NOTE(m), a: 0.002, d, g, to: out });
    p.tone(at, { f: NOTE(m) * 4, a: 0.001, d: d * 0.25, g: g * 0.3, to: out });
    p.hit(at, { f: 1500, q: 1.5, a: 0.0005, d: 0.006, g: g * 0.25, to: out });
  };
  marimba(t, 79, 0.7, 0.1);
  marimba(t + 0.11, 86, 0.8, 0.16);
});
def('checkpoint', { dur: 0.8, level: 0.34, reverb: 0.1, bus: 'ui', prio: 3, gap: 0.1, pv: 0, gv: 0 }, (p, t, out) => {
  p.hit(t, { kind: 'pink', f: 700, f1: 2600, sweep: 0.2, q: 1, a: 0.09, d: 0.05, g: 0.5, to: out });
  p.bell(t, { f: NOTE(76), ratio: 2, index: 1.1, d: 0.14, g: 0.6, to: out });
  p.bell(t + 0.09, { f: NOTE(83), ratio: 2, index: 1.1, d: 0.2, g: 0.7, to: out });
  p.bell(t + 0.18, { f: NOTE(88), ratio: 2, index: 0.8, d: 0.22, g: 0.4, to: out });
});
def('countdown_beep', { dur: 0.25, level: 0.3, reverb: 0.04, bus: 'ui', prio: 3, gap: 0.1, pv: 0, gv: 0 }, (p, t, out) => {
  p.tone(t, { f: 880, a: 0.004, hold: 0.08, d: 0.02, g: 0.8, to: out });
  p.tone(t, { type: 'triangle', f: 1760, a: 0.004, hold: 0.07, d: 0.02, g: 0.16, to: out });
});
def('countdown_go', { dur: 0.8, level: 0.4, reverb: 0.1, bus: 'ui', prio: 3, gap: 0.1, pv: 0, gv: 0 }, (p, t, out) => {
  p.tone(t, { f: 1318.5, a: 0.004, hold: 0.28, d: 0.07, g: 0.7, to: out });
  p.tone(t, { type: 'triangle', f: 1975.5, a: 0.004, hold: 0.26, d: 0.07, g: 0.3, to: out });
  p.tone(t, { f: 659.3, a: 0.004, hold: 0.28, d: 0.07, g: 0.4, to: out });
  p.bell(t, { f: 2637, ratio: 2, index: 0.8, d: 0.2, g: 0.2, to: out });
});

/** Synth-brass note: detuned saws + sub square through a blooming low-pass. */
function brass(p, t, out, midi, len, g, bright = 1, pan = 0) {
  const f = NOTE(midi);
  const dst = pan ? p.pan(pan, out) : out;
  const lp = p.filter('lowpass', 500, 1.1, dst);
  lp.frequency.setValueAtTime(450, t);
  lp.frequency.linearRampToValueAtTime(2800 * bright, t + 0.05);
  lp.frequency.setTargetAtTime(1300 * bright, t + 0.06, 0.2);
  p.tone(t, { type: 'sawtooth', f, detune: -8, a: 0.016, hold: len, d: 0.09, g: g * 0.5, to: lp });
  p.tone(t, { type: 'sawtooth', f, detune: 9, a: 0.016, hold: len, d: 0.09, g: g * 0.5, to: lp });
  p.tone(t, { type: 'square', f: f / 2, a: 0.02, hold: len, d: 0.08, g: g * 0.2, to: lp });
}
def('mission_passed', { dur: 3.0, level: 0.5, reverb: 0.18, bus: 'ui', ch: 2, prio: 3, gap: 0.5, pv: 0, gv: 0 }, (p, t, out) => {
  // A4 D5 F#5 → A5, then a full D major chord with timpani and a cymbal swell
  const run = [[0, 69, 0.07], [0.12, 74, 0.07], [0.24, 78, 0.07], [0.36, 81, 0.36]];
  for (const [at, m, len] of run) brass(p, t + at, out, m, len, 0.5, 1.1, 0);
  const hitAt = t + 0.88;
  const chord = [[62, -0.5], [69, 0.5], [74, -0.25], [78, 0.25], [81, 0]];
  for (const [m, pan] of chord) brass(p, hitAt, out, m, 0.85, 0.34, 1.25, pan);
  p.tone(hitAt, { type: 'sawtooth', f: NOTE(38), a: 0.02, hold: 0.8, d: 0.12, g: 0.3, to: p.filter('lowpass', 420, 0.8, out) });
  p.tone(hitAt, { f: NOTE(50), f1: NOTE(38), sweep: 0.12, a: 0.003, d: 0.28, g: 0.8, to: out });           // timpani
  p.tone(t + 0.36, { f: NOTE(57), f1: NOTE(45), sweep: 0.1, a: 0.003, d: 0.16, g: 0.4, to: out });
  p.hit(t + 0.5, { filter: 'highpass', f: 6000, a: 0.36, d: 0.45, g: 0.16, to: out });                        // cymbal swell
  p.hit(hitAt, { filter: 'highpass', f: 4500, a: 0.002, d: 0.3, g: 0.14, to: out });
  p.bell(hitAt, { f: NOTE(93), ratio: 2, index: 0.8, d: 0.5, g: 0.1, to: p.pan(0.4, out) });
  p.bell(hitAt + 0.12, { f: NOTE(98), ratio: 2, index: 0.8, d: 0.5, g: 0.08, to: p.pan(-0.4, out) });
});
def('mission_failed', { dur: 2.2, level: 0.44, reverb: 0.2, bus: 'ui', ch: 2, prio: 3, gap: 0.5, pv: 0, gv: 0 }, (p, t, out) => {
  // three falling notes, the last one sagging — muted, tired brass
  const lp = p.filter('lowpass', 950, 0.9, out);
  lp.frequency.setValueAtTime(1100, t); lp.frequency.setTargetAtTime(380, t + 0.6, 0.6);
  const notes = [[0, 69, 0.2, 0], [0.3, 65, 0.2, 0], [0.6, 62, 0.75, -1.1]];
  for (const [at, m, len, sag] of notes) {
    const f = NOTE(m), fpts = sag ? [0.25, f, 0.25 + len, f * Math.pow(2, sag / 12)] : undefined;
    p.tone(t + at, { type: 'sawtooth', f, fpts, detune: -9, a: 0.03, hold: len, d: 0.12, g: 0.5, to: lp });
    p.tone(t + at, { type: 'sawtooth', f, fpts, detune: 9, a: 0.03, hold: len, d: 0.12, g: 0.5, to: lp });
    p.tone(t + at, { type: 'triangle', f: f / 2, fpts: fpts ? [fpts[0], f / 2, fpts[2], fpts[3] / 2] : undefined, a: 0.03, hold: len, d: 0.12, g: 0.5, to: out });
  }
  p.tone(t + 0.6, { f: 82, f1: 44, sweep: 0.25, a: 0.004, d: 0.3, g: 0.9, to: out });
  p.hit(t + 0.6, { kind: 'brown', filter: 'lowpass', f: 300, a: 0.01, d: 0.25, g: 0.5, to: out });
});
def('wasted', { dur: 3.2, level: 0.44, reverb: 0.3, bus: 'ui', ch: 2, prio: 3, gap: 1, pv: 0, gv: 0 }, (p, t, out) => {
  // impact, then a detuned low cluster that sinks while its filter closes
  p.tone(t, { f: 74, f1: 30, sweep: 0.5, a: 0.003, d: 0.5, g: 1, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 1800, f1: 160, sweep: 0.5, a: 0.002, d: 0.22, g: 0.8, to: out });
  const lpL = p.filter('lowpass', 2200, 1.4, p.pan(-0.45, out)), lpR = p.filter('lowpass', 2200, 1.4, p.pan(0.45, out));
  for (const lp of [lpL, lpR]) { lp.frequency.setValueAtTime(2400, t); lp.frequency.exponentialRampToValueAtTime(170, t + 2.7); }
  const drop = Math.pow(2, -3 / 12);
  const cluster = [[38, 0.5], [45, 0.36], [50, 0.34], [51, 0.2], [57, 0.16]];
  let k = 0;
  for (const [m, g] of cluster) {
    const f = NOTE(m);
    for (const det of [-11, 12]) {
      p.tone(t + 0.02, { type: 'sawtooth', f, fpts: [0.35, f, 2.9, f * drop], detune: det, vib: [4.3, f * 0.004], a: 0.05, hold: 1.5, d: 0.4, g, to: (k++ % 2) ? lpL : lpR });
    }
  }
  p.tone(t + 0.02, { f: NOTE(26), fpts: [0.35, NOTE(26), 2.9, NOTE(26) * drop], a: 0.08, hold: 1.6, d: 0.4, g: 0.55, to: out });
});
def('busted', { dur: 2.4, level: 0.5, reverb: 0.2, bus: 'ui', ch: 2, prio: 3, gap: 1, pv: 0, gv: 0 }, (p, t, out) => {
  // handcuff ratchet, then a stern two-note verdict
  for (let i = 0; i < 6; i++) {
    const at = t + i * 0.034;
    p.hit(at, { f: 3400 + i * 260, q: 6, a: 0.0004, d: 0.005, g: 0.5, to: out });
    p.tone(at, { f: 2100 + i * 150, a: 0.0005, d: 0.006, g: 0.18, to: out });
  }
  p.ring(t + 0.23, { f: 1480, ratios: [1, 1.62, 2.41, 3.3], d: 0.05, g: 0.5, to: out });
  p.hit(t + 0.23, { f: 2600, q: 2, a: 0.0005, d: 0.012, g: 0.6, to: out });
  brass(p, t + 0.42, out, 62, 0.16, 0.7, 0.8, -0.2);
  brass(p, t + 0.42, out, 50, 0.16, 0.5, 0.8, 0.2);
  brass(p, t + 0.72, out, 57, 0.7, 0.75, 0.7, 0.2);
  brass(p, t + 0.72, out, 45, 0.7, 0.6, 0.7, -0.2);
  brass(p, t + 0.72, out, 60, 0.7, 0.3, 0.7, 0);
  p.tone(t + 0.72, { f: 90, f1: 42, sweep: 0.2, a: 0.004, d: 0.3, g: 0.9, to: out });
});
def('wanted_up', { dur: 0.6, level: 0.4, reverb: 0.12, bus: 'ui', prio: 3, gap: 0.2, pv: 0, gv: 0 }, (p, t, out) => {
  const bp = p.filter('bandpass', 1700, 0.9, out);
  for (const [at, m] of [[0, 76], [0.1, 77]]) {
    p.tone(t + at, { type: 'square', f: NOTE(m), a: 0.004, hold: 0.055, d: 0.02, g: 0.6, to: bp });
    p.tone(t + at, { type: 'sawtooth', f: NOTE(m - 12), a: 0.004, hold: 0.055, d: 0.02, g: 0.5, to: bp });
  }
  p.tone(t, { type: 'sawtooth', f: NOTE(40), a: 0.004, hold: 0.16, d: 0.05, g: 0.5, to: p.filter('lowpass', 600, 1, out) });
  p.hit(t, { f: 2400, q: 1.5, a: 0.0005, d: 0.01, g: 0.3, to: out });
  p.hit(t + 0.1, { f: 2800, q: 1.5, a: 0.0005, d: 0.014, g: 0.36, to: out });
});
def('wanted_clear', { dur: 1.0, level: 0.3, reverb: 0.12, bus: 'ui', prio: 3, gap: 0.3, pv: 0, gv: 0 }, (p, t, out) => {
  const seq = [[0, 91, 0.1], [0.1, 88, 0.1], [0.2, 84, 0.12], [0.32, 79, 0.3]];
  for (const [at, m, d] of seq) {
    p.bell(t + at, { f: NOTE(m), ratio: 2, index: 0.5, d, g: 0.6, to: out });
    p.tone(t + at, { type: 'triangle', f: NOTE(m - 12), a: 0.004, d: d * 0.8, g: 0.3, to: out });
  }
});
def('phone_ring', { dur: 1.25, level: 0.28, reverb: 0.05, bus: 'ui', prio: 3, gap: 0.5, pv: 0, gv: 0 }, (p, t, out) => {
  // two trilled bursts through a small-speaker band
  const hp = p.filter('highpass', 800, 0.7, out), lp = p.filter('lowpass', 4200, 0.7, hp);
  for (const base of [0, 0.56]) {
    for (let i = 0; i < 16; i++) {
      const at = t + base + i * 0.026, f = i % 2 ? 1480 : 1175;
      p.tone(at, { type: 'triangle', f, a: 0.003, hold: 0.016, d: 0.006, g: 0.8, to: lp });
      p.tone(at, { f: f * 2, a: 0.003, hold: 0.014, d: 0.006, g: 0.25, to: lp });
    }
  }
});

// =================================================================================== weapons
function gunshot(p, t, out, c) {
  const drive = p.shaper(driveCurve(c.drive || 2.5), out);
  const pre = p.gain(c.pre || 0.9, drive);
  p.hit(t, { filter: 'highpass', f: c.snapF, a: 0.0003, d: c.snapD, g: c.snap, to: pre });
  p.hit(t, { f: c.crackF0, f1: c.crackF1, sweep: c.crackD * 2.5, q: 0.6, a: 0.0005, d: c.crackD, g: c.crack, to: pre });
  p.tone(t, { f: c.bodyF0, f1: c.bodyF1, sweep: c.bodyD * 1.6, a: 0.0008, d: c.bodyD, g: c.body, to: pre });
  p.hit(t + 0.003, { kind: 'pink', filter: 'lowpass', f: c.tailF0, f1: c.tailF1, sweep: c.tailD * 3, a: 0.004, d: c.tailD, g: c.tail, to: out });
}
const GUN = { prio: 2, gap: 0.035, ref: 14, max: 260, roll: 1, pv: 0.035, gv: 0.08, variants: 2 };
def('gun_pistol', { ...GUN, dur: 0.6, level: 0.84, reverb: 0.3 }, (p, t, out, r) => {
  gunshot(p, t, out, { snapF: 4200, snapD: 0.006, snap: 0.9, crackF0: 2600 + r() * 500, crackF1: 850, crackD: 0.034, crack: 1.5, bodyF0: 185, bodyF1: 58, bodyD: 0.05, body: 1, tailF0: 3200, tailF1: 500, tailD: 0.075, tail: 1.6 });
  p.hit(t + 0.055, { f: 3800, q: 6, a: 0.0005, d: 0.004, g: 0.1, to: out });   // slide
});
def('gun_smg', { ...GUN, dur: 0.34, level: 0.66, reverb: 0.22, gap: 0.03, variants: 3 }, (p, t, out, r) => {
  gunshot(p, t, out, { drive: 3, snapF: 5000, snapD: 0.004, snap: 1, crackF0: 3300 + r() * 500, crackF1: 1300, crackD: 0.021, crack: 1.5, bodyF0: 215, bodyF1: 85, bodyD: 0.028, body: 0.8, tailF0: 3600, tailF1: 800, tailD: 0.04, tail: 1.1 });
});
def('gun_shotgun', { ...GUN, dur: 1.0, level: 0.95, reverb: 0.42, ch: 2, gap: 0.08, ref: 16 }, (p, t, out, r) => {
  // two decorrelated reports left / right for width, a deep shared thump, then the pump action
  for (const pan of [-0.6, 0.6]) {
    gunshot(p, t, p.pan(pan, out), { drive: 3, snapF: 3500, snapD: 0.008, snap: 0.7, crackF0: 1900 + r() * 300, crackF1: 420, crackD: 0.085, crack: 1.3, bodyF0: 140, bodyF1: 40, bodyD: 0.1, body: 0.5, tailF0: 2400, tailF1: 260, tailD: 0.15, tail: 1.5 });
  }
  p.tone(t, { f: 120, f1: 36, sweep: 0.18, a: 0.001, d: 0.12, g: 1.1, to: out });
  p.hit(t, { kind: 'brown', filter: 'lowpass', f: 900, f1: 180, sweep: 0.3, a: 0.002, d: 0.14, g: 1.4, to: out });
  const pump = t + 0.44;
  p.hit(pump, { f: 1500, f1: 2600, sweep: 0.05, q: 1.5, a: 0.006, d: 0.018, g: 0.14, to: out });
  p.hit(pump + 0.05, { f: 2600, q: 4, a: 0.0005, d: 0.006, g: 0.2, to: out });
  p.hit(pump + 0.15, { f: 2400, f1: 1500, sweep: 0.05, q: 1.5, a: 0.006, d: 0.018, g: 0.14, to: out });
  p.hit(pump + 0.2, { f: 3000, q: 4, a: 0.0005, d: 0.007, g: 0.24, to: out });
  p.tone(pump + 0.2, { f: 420, f1: 300, sweep: 0.02, a: 0.001, d: 0.012, g: 0.12, to: out });
});
def('gun_rifle', { ...GUN, dur: 0.8, level: 0.9, reverb: 0.4, ref: 16, max: 320 }, (p, t, out, r) => {
  // supersonic crack first, then the muzzle report and a rolling tail
  p.hit(t, { filter: 'highpass', f: 6000, a: 0.0002, d: 0.0035, g: 1.6, to: out });
  p.hit(t, { f: 4500, q: 1.2, a: 0.0002, d: 0.007, g: 1.2, to: out });
  gunshot(p, t + 0.002, out, { drive: 3.2, snapF: 3800, snapD: 0.007, snap: 0.9, crackF0: 2300 + r() * 400, crackF1: 650, crackD: 0.05, crack: 1.5, bodyF0: 160, bodyF1: 48, bodyD: 0.065, body: 1, tailF0: 2600, tailF1: 300, tailD: 0.16, tail: 1.7 });
});
def('gun_sniper', { ...GUN, dur: 1.5, level: 0.97, reverb: 0.5, ch: 2, gap: 0.2, ref: 22, max: 520, variants: 2 }, (p, t, out, r) => {
  // heavy supersonic crack, a deep muzzle report with a long rolling tail, then the bolt: lift, back, forward, lock
  p.hit(t, { filter: 'highpass', f: 5500, a: 0.0002, d: 0.004, g: 1.8, to: out });
  p.hit(t, { f: 3800, q: 1.1, a: 0.0002, d: 0.009, g: 1.3, to: out });
  for (const pan of [-0.5, 0.5]) {
    gunshot(p, t + 0.002, p.pan(pan, out), { drive: 3.4, snapF: 3300, snapD: 0.009, snap: 0.9, crackF0: 2000 + r() * 300, crackF1: 420, crackD: 0.07, crack: 1.5, bodyF0: 130, bodyF1: 38, bodyD: 0.1, body: 1.1, tailF0: 2100, tailF1: 220, tailD: 0.3, tail: 1.6 });
  }
  p.tone(t, { f: 90, f1: 30, sweep: 0.25, a: 0.001, d: 0.16, g: 0.9, to: out });
  p.hit(t + 0.06, { kind: 'brown', filter: 'lowpass', f: 420, f1: 120, sweep: 0.8, a: 0.04, d: 0.35, g: 0.9, to: out });
  const bolt = t + 0.55;
  p.hit(bolt, { f: 2900, q: 5, a: 0.0004, d: 0.005, g: 0.35, to: out });                                       // handle up
  p.hit(bolt + 0.07, { f: 1700, f1: 2900, sweep: 0.08, q: 1.4, a: 0.008, d: 0.03, g: 0.22, to: out });       // drawn back
  p.hit(bolt + 0.16, { f: 3400, q: 4, a: 0.0004, d: 0.006, g: 0.3, to: out });                                // case ejected
  p.tone(bolt + 0.3, { f: 3900 + r() * 400, a: 0.001, d: 0.03, g: 0.05, to: out });                          // brass ring
  p.hit(bolt + 0.26, { f: 2700, f1: 1600, sweep: 0.07, q: 1.4, a: 0.008, d: 0.03, g: 0.24, to: out });       // pushed home
  p.hit(bolt + 0.35, { f: 2400, q: 3, a: 0.0004, d: 0.008, g: 0.55, to: out });                               // locked
  p.tone(bolt + 0.35, { f: 380, f1: 260, sweep: 0.02, a: 0.0005, d: 0.014, g: 0.3, to: out });
});
def('rocket_launch', { ...GUN, dur: 2.4, level: 1, reverb: 0.55, ch: 2, gap: 0.3, ref: 26, max: 650, roll: 0.9, pv: 0.04, gv: 0.05, variants: 2 }, (p, t, out, r) => {
  // ignition pop + booster thump, the motor's roar sweeping down as it leaves, a hissing tail and a hollow tube ring
  const drive = p.shaper(driveCurve(2.4), out);
  const pre = p.gain(0.85, drive);
  p.hit(t, { filter: 'highpass', f: 3200, a: 0.0003, d: 0.01, g: 1.1, to: pre });
  p.tone(t, { f: 110, f1: 32, sweep: 0.35, a: 0.001, d: 0.2, g: 1.3, to: pre });
  p.hit(t, { kind: 'brown', filter: 'lowpass', f: 1400, f1: 160, sweep: 0.5, a: 0.002, d: 0.22, g: 1.6, to: pre });
  for (const pan of [-0.6, 0.6]) {
    const side = p.pan(pan, out);
    p.hit(t + 0.01, { kind: 'pink', filter: 'bandpass', f: 2400 + r() * 300, f1: 700, sweep: 1.2, q: 0.6, a: 0.02, hold: 0.25, d: 0.35, g: 1.1, to: side });
    p.hit(t + 0.02, { kind: 'white', filter: 'highpass', f: 5200, f1: 2600, sweep: 1.4, a: 0.03, hold: 0.2, d: 0.4, g: 0.35, to: side });
  }
  p.ring(t + 0.005, { f: 340 + r() * 40, ratios: [1, 2.32, 4.1], d: 0.12, g: 0.18, to: out });
  p.hit(t + 0.08, { kind: 'brown', filter: 'lowpass', f: 240, a: 0.08, d: 0.55, g: 0.9, to: out });
});
def('rocket_whoosh', { dur: 2.8, level: 0.6, reverb: 0.35, ch: 2, prio: 1, gap: 0.2, ref: 18, max: 400, roll: 1, pv: 0.05, gv: 0.08, variants: 2 }, (p, t, out, r) => {
  // a passing motor: noise band falling in pitch (doppler) with a slow swell and a fade into the distance
  for (const [pan, d] of [[-0.7, 0], [0.7, 0.04]]) {
    const side = p.pan(pan, out);
    p.hit(t + d, { kind: 'pink', filter: 'bandpass', f: 1900 + r() * 200, f1: 520, sweep: 2.2, q: 1.4, a: 0.35, hold: 0.25, d: 0.55, g: 1.2, to: side });
    p.hit(t + d, { kind: 'white', filter: 'bandpass', f: 4200, f1: 1500, sweep: 2.2, q: 2, a: 0.3, hold: 0.2, d: 0.45, g: 0.4, to: side });
  }
  p.tone(t, { type: 'sawtooth', f: 180, f1: 110, sweep: 2.2, a: 0.3, hold: 0.2, d: 0.5, g: 0.07, to: p.filter('lowpass', 600, 0.7, out) });
  p.hit(t + 0.1, { kind: 'brown', filter: 'lowpass', f: 300, a: 0.4, hold: 0.3, d: 0.6, g: 0.6, to: out });
});
def('gun_empty', { dur: 0.14, level: 0.2, reverb: 0.04, gap: 0.06, ref: 5, max: 30 }, (p, t, out) => {
  p.hit(t, { f: 3200, q: 5, a: 0.0004, d: 0.004, g: 0.8, to: out });
  p.tone(t, { f: 1150, a: 0.0005, d: 0.008, g: 0.3, to: out });
  p.hit(t + 0.045, { f: 2300, q: 4, a: 0.0004, d: 0.005, g: 0.35, to: out });
});
def('reload', { dur: 0.9, level: 0.3, reverb: 0.05, gap: 0.3, ref: 5, max: 30 }, (p, t, out) => {
  p.hit(t, { f: 2600, q: 4, a: 0.0004, d: 0.005, g: 0.6, to: out });                                   // mag release
  p.hit(t + 0.01, { f: 1300, f1: 700, sweep: 0.06, q: 1.2, a: 0.01, d: 0.03, g: 0.25, to: out });
  p.tone(t + 0.3, { f: 270, f1: 170, sweep: 0.03, a: 0.001, d: 0.02, g: 0.7, to: out });               // mag seated
  p.hit(t + 0.3, { f: 1800, q: 2, a: 0.0004, d: 0.008, g: 0.6, to: out });
  p.hit(t + 0.36, { f: 3100, q: 5, a: 0.0004, d: 0.004, g: 0.35, to: out });
  p.hit(t + 0.58, { f: 1900, f1: 3300, sweep: 0.05, q: 1.5, a: 0.005, d: 0.02, g: 0.4, to: out });     // slide back
  p.hit(t + 0.67, { f: 2800, q: 3, a: 0.0004, d: 0.007, g: 0.9, to: out });                            // slide home
  p.tone(t + 0.67, { f: 430, f1: 300, sweep: 0.02, a: 0.0005, d: 0.012, g: 0.45, to: out });
});
def('punch', { dur: 0.3, level: 0.5, reverb: 0.06, gap: 0.08, ref: 6, max: 40, pv: 0.07, variants: 2 }, (p, t, out, r) => {
  p.tone(t, { f: 150 + r() * 30, f1: 55, sweep: 0.06, a: 0.001, d: 0.04, g: 1, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 1500, a: 0.0008, d: 0.022, g: 2.2, to: out });
  p.hit(t, { f: 2600 + r() * 600, q: 1, a: 0.0005, d: 0.008, g: 0.3, to: out });
});
def('bullet_impact', { dur: 0.3, level: 0.42, reverb: 0.16, prio: 0, gap: 0.03, ref: 7, max: 90, pv: 0.1, variants: 3 }, (p, t, out, r) => {
  p.hit(t, { f: 2200 + r() * 1500, f1: 700, sweep: 0.05, q: 0.8, a: 0.0004, d: 0.02, g: 0.9, to: out });
  p.tone(t, { type: 'triangle', f: 480 + r() * 320, f1: 180, sweep: 0.03, a: 0.0005, d: 0.014, g: 0.7, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 900, a: 0.004, d: 0.05, g: 0.9, to: out });
  const n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) p.hit(t + 0.02 + r() * 0.15, { f: 2800 + r() * 3500, q: 3, a: 0.0004, d: 0.004, g: 0.12 + r() * 0.15, to: out });
});
def('bullet_flesh', { dur: 0.22, level: 0.36, reverb: 0.04, prio: 0, gap: 0.04, ref: 6, max: 50, pv: 0.08, variants: 2 }, (p, t, out, r) => {
  p.tone(t, { f: 125 + r() * 20, f1: 55, sweep: 0.05, a: 0.001, d: 0.035, g: 1, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 520, a: 0.001, d: 0.03, g: 2, to: out });
  p.hit(t, { kind: 'pink', f: 1100, q: 1, a: 0.001, d: 0.012, g: 0.5, to: out });
});
def('ricochet', { dur: 0.65, level: 0.28, reverb: 0.28, prio: 0, gap: 0.05, ref: 8, max: 100, pv: 0.12, variants: 3 }, (p, t, out, r) => {
  const f0 = 2500 + r() * 1500, f1 = f0 * (0.32 + r() * 0.12), wob = 30 + r() * 20;
  p.hit(t, { f: 5200, q: 2, a: 0.0003, d: 0.004, g: 0.6, to: out });
  p.tone(t, { f: f0, f1, sweep: 0.42, vib: [wob, f0 * 0.03], a: 0.004, d: 0.12, g: 0.6, to: out });
  p.tone(t, { type: 'triangle', f: f0 * 1.5, f1: f1 * 1.5, sweep: 0.42, vib: [wob, f0 * 0.04], a: 0.004, d: 0.07, g: 0.2, to: out });
  p.hit(t, { f: f0, f1, sweep: 0.42, q: 9, a: 0.004, d: 0.1, g: 0.5, to: out });
});

// =================================================================================== destruction
def('explosion', { dur: 3.6, level: 0.98, reverb: 0.55, ch: 2, prio: 2, gap: 0.12, ref: 28, max: 600, roll: 0.9, pv: 0.06, gv: 0.05, variants: 2 }, (p, t, out, r) => {
  const drive = p.shaper(driveCurve(2.2), out);
  const pre = p.gain(0.8, drive);
  // initial crack + sub drop
  p.hit(t, { filter: 'highpass', f: 3000, a: 0.0004, d: 0.012, g: 0.8, to: pre });
  p.hit(t, { f: 1500, f1: 300, sweep: 0.2, q: 0.5, a: 0.0006, d: 0.08, g: 1.2, to: pre });
  p.tone(t, { f: 96, f1: 27, sweep: 0.65, a: 0.002, d: 0.42, g: 1.3, to: pre });
  p.tone(t, { type: 'triangle', f: 150, f1: 40, sweep: 0.3, a: 0.001, d: 0.14, g: 0.6, to: pre });
  // fireball: broadband burst with a falling low-pass, decorrelated per side
  for (const pan of [-0.7, 0.7]) {
    const side = p.pan(pan, out);
    p.hit(t, { kind: 'white', filter: 'lowpass', f: 6500, f1: 170, sweep: 1.3, q: 0.6, a: 0.003, d: 0.42, g: 0.5, to: side });
    p.hit(t, { kind: 'brown', filter: 'lowpass', f: 1200, f1: 90, sweep: 1.8, q: 0.6, a: 0.01, d: 0.75, g: 1.5, to: side });
  }
  // debris crackle raining down
  const n = 26;
  for (let i = 0; i < n; i++) {
    const at = t + 0.12 + Math.pow(r(), 1.4) * 1.9, late = (at - t) / 2;
    p.hit(at, { f: 900 + r() * 4200, q: 2 + r() * 3, a: 0.0005, d: 0.004 + r() * 0.014, g: (0.3 + r() * 0.3) * (1 - late * 0.8), to: p.pan(r() * 1.6 - 0.8, out) });
  }
  // long rumble
  p.hit(t + 0.05, { kind: 'brown', filter: 'lowpass', f: 130, a: 0.15, d: 0.8, g: 1.2, to: out });
});
function crash(p, t, out, size, r) {
  const drive = p.shaper(driveCurve(1.6), out);
  // body thud
  p.tone(t, { f: 115 - 40 * size, f1: 45, sweep: 0.1, a: 0.001, d: 0.05 + 0.07 * size, g: 1, to: drive });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 1400 - 500 * size, a: 0.001, d: 0.03 + 0.05 * size, g: 2.2, to: drive });
  // sheet metal: two inharmonic clunks
  const base = (520 - 300 * size) * (0.9 + r() * 0.2);
  p.ring(t, { type: 'triangle', f: base, ratios: [1, 1.47, 2.09, 2.56, 3.31, 4.13], d: 0.05 + 0.14 * size, g: 0.55, spread: 0.03, to: out });
  p.ring(t + 0.022 + 0.03 * size, { type: 'triangle', f: base * 1.31, ratios: [1, 1.52, 2.27, 3.05], d: 0.04 + 0.1 * size, g: 0.3, spread: 0.03, to: out });
  // crumple: grains of band-passed noise
  const grains = Math.round(6 + 14 * size), span = 0.05 + 0.3 * size;
  for (let i = 0; i < grains; i++) {
    const at = t + Math.pow(r(), 1.3) * span;
    p.hit(at, { f: 500 + r() * 2600, q: 1 + r() * 2, a: 0.0006, d: 0.006 + r() * 0.016, g: (0.5 + r() * 0.5) * (1 - (at - t) / span * 0.6), to: drive });
  }
  if (size >= 0.55) {     // glass + plastic
    p.hit(t + 0.01, { filter: 'highpass', f: 4500, a: 0.001, d: 0.03 + 0.03 * size, g: 0.5 * size, to: out });
    const tinkles = Math.round(12 * size);
    for (let i = 0; i < tinkles; i++) {
      const f = 2800 + r() * 5500;
      p.tone(t + 0.03 + Math.pow(r(), 1.5) * 0.55 * size, { f, a: 0.0006, d: 0.008 + r() * 0.03, g: 0.08 + r() * 0.14, to: out });
    }
  }
  if (size >= 0.9) {      // loose parts settling
    for (let i = 0; i < 5; i++) {
      const at = t + 0.35 + r() * 0.6;
      p.hit(at, { f: 1200 + r() * 2000, q: 3, a: 0.0006, d: 0.008, g: 0.2, to: out });
      p.tone(at, { type: 'triangle', f: 500 + r() * 900, a: 0.0006, d: 0.015, g: 0.1, to: out });
    }
  }
}
const CRASH = { prio: 2, gap: 0.09, ref: 10, max: 160, pv: 0.08, variants: 2 };
def('crash_small', { ...CRASH, dur: 0.5, level: 0.5, reverb: 0.14, prio: 1 }, (p, t, out, r) => crash(p, t, out, 0.3, r));
def('crash_medium', { ...CRASH, dur: 0.9, level: 0.72, reverb: 0.2 }, (p, t, out, r) => crash(p, t, out, 0.62, r));
def('crash_big', { ...CRASH, dur: 1.5, level: 0.92, reverb: 0.28 }, (p, t, out, r) => crash(p, t, out, 1, r));
def('glass', { dur: 1.0, level: 0.6, reverb: 0.16, gap: 0.08, ref: 8, max: 90, pv: 0.08, variants: 2 }, (p, t, out, r) => {
  p.hit(t, { filter: 'highpass', f: 3800, a: 0.0005, d: 0.022, g: 0.9, to: out });
  p.hit(t, { f: 2400, q: 1, a: 0.0005, d: 0.035, g: 0.6, to: out });
  for (let i = 0; i < 24; i++) {
    const at = t + 0.008 + Math.pow(r(), 1.6) * 0.72, f = 2400 + r() * 6800, late = (at - t) / 0.75;
    p.tone(at, { f, a: 0.0005, d: 0.008 + r() * 0.04, g: (0.12 + r() * 0.25) * (1 - late * 0.7), to: out });
    if (r() < 0.5) p.tone(at, { f: f * 1.48, a: 0.0005, d: 0.006 + r() * 0.02, g: 0.06, to: out });
  }
});
def('metal_scrape', { dur: 0.85, level: 0.34, reverb: 0.14, gap: 0.25, ref: 9, max: 110, pv: 0.1, variants: 2 }, (p, t, out, r) => {
  const len = 0.5, k = 0.85 + r() * 0.3;
  const body = p.gain(0, out);
  body.gain.setValueAtTime(0, t); body.gain.linearRampToValueAtTime(1, t + 0.04);
  body.gain.setValueAtTime(1, t + len); body.gain.setTargetAtTime(0, t + len, 0.07);
  // chatter: the panel sticks and slips ~25 times a second
  const chat = p.gain(0.65, body);
  const lfo = p.osc('sawtooth', 21 + r() * 9, null, t); const depth = p.gain(0.35, chat.gain); lfo.connect(depth); lfo.stop(t + 0.85);
  const exc = p.gain(1);
  p.hit(t, { kind: 'white', filter: 'highpass', f: 500, a: 0.02, hold: len + 0.2, d: 0.02, g: 1, to: exc });
  p.tone(t, { type: 'sawtooth', f: 97 * k, a: 0.02, hold: len + 0.2, d: 0.02, g: 0.5, to: exc });
  for (const [f, q, g] of [[1150, 14, 1], [2350, 18, 0.8], [3900, 22, 0.5], [640, 8, 0.6]]) {
    const bp = p.filter('bandpass', f * k, q); const gg = p.gain(g, chat);
    bp.frequency.setValueAtTime(f * k, t); bp.frequency.exponentialRampToValueAtTime(f * k * (1.08 + r() * 0.14), t + len);
    exc.connect(bp); bp.connect(gg);
  }
});
def('prop_hit', { dur: 0.45, level: 0.44, reverb: 0.14, gap: 0.07, ref: 7, max: 80, pv: 0.1, variants: 3 }, (p, t, out, r) => {
  const k = 0.8 + r() * 0.5;
  p.tone(t, { f: 300 * k, f1: 170 * k, sweep: 0.03, a: 0.0008, d: 0.025, g: 0.9, to: out });
  p.hit(t, { f: 1700 * k, q: 1.2, a: 0.0005, d: 0.02, g: 0.9, to: out });
  p.ring(t, { type: 'triangle', f: 640 * k, ratios: [1, 1.71, 2.83, 3.6], d: 0.07, g: 0.35, spread: 0.04, to: out });
  p.hit(t + 0.05 + r() * 0.05, { f: 2500, q: 3, a: 0.0005, d: 0.006, g: 0.15, to: out });
  p.hit(t + 0.13 + r() * 0.08, { f: 2100, q: 3, a: 0.0005, d: 0.006, g: 0.1, to: out });
});
def('splash', { dur: 1.2, level: 0.5, reverb: 0.12, gap: 0.15, ref: 9, max: 110, pv: 0.08, variants: 2 }, (p, t, out, r) => {
  p.hit(t, { f: 1500, f1: 480, sweep: 0.16, q: 0.6, a: 0.003, d: 0.09, g: 1, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 2600, f1: 650, sweep: 0.4, a: 0.02, d: 0.2, g: 2, to: out });
  p.tone(t, { f: 92, f1: 48, sweep: 0.1, a: 0.002, d: 0.06, g: 0.6, to: out });
  p.hit(t + 0.02, { filter: 'highpass', f: 5000, a: 0.03, d: 0.17, g: 0.25, to: out });
  for (let i = 0; i < 11; i++) {
    const f = 380 + r() * 900;
    p.tone(t + 0.1 + r() * 0.75, { f, f1: f * (1.4 + r() * 0.5), sweep: 0.03, a: 0.002, d: 0.012, g: 0.1 + r() * 0.16, to: out });
  }
});
def('thunder', { dur: 7.5, level: 0.86, reverb: 0.4, ch: 2, prio: 2, gap: 1, pv: 0.08, gv: 0.1, variants: 2, sr: 22050 }, (p, t, out, r, v) => {
  if (v === 0) {      // close strike: a tearing crack opens the roll
    p.hit(t, { f: 1900, f1: 280, sweep: 0.35, q: 0.5, a: 0.004, d: 0.11, g: 0.7, to: out });
    p.hit(t + 0.06, { f: 1200, f1: 220, sweep: 0.3, q: 0.5, a: 0.004, d: 0.12, g: 0.5, to: p.pan(-0.5, out) });
  }
  const rolls = 9;
  for (let i = 0; i < rolls; i++) {
    const at = t + (v === 0 ? 0.05 : 0.3) + i * 0.48 * (0.6 + r() * 0.8), fade = 1 - i / (rolls + 2);
    p.hit(at, { kind: 'brown', filter: 'lowpass', f: 110 + r() * 190, q: 0.7, a: 0.08 + r() * 0.3, d: 0.35 + r() * 0.5, g: (0.9 + r() * 0.8) * fade, to: p.pan(r() * 1.6 - 0.8, out) });
  }
  p.tone(t + 0.05, { f: 50, f1: 34, sweep: 2.5, a: 0.06, d: 1.1, g: 0.5, to: out });
  p.hit(t + 0.1, { kind: 'brown', filter: 'lowpass', f: 70, a: 0.5, hold: 2.5, d: 0.9, g: 0.9, to: out });
});

// =================================================================================== vehicles
def('door_open', { dur: 0.32, level: 0.34, reverb: 0.07, gap: 0.1, ref: 6, max: 50 }, (p, t, out) => {
  p.hit(t, { f: 2400, q: 3, a: 0.0005, d: 0.005, g: 0.6, to: out });
  p.tone(t + 0.045, { f: 210, f1: 130, sweep: 0.04, a: 0.001, d: 0.025, g: 0.8, to: out });
  p.hit(t + 0.045, { kind: 'pink', filter: 'lowpass', f: 1500, a: 0.001, d: 0.02, g: 1.6, to: out });
  p.tone(t + 0.08, { f: 900, f1: 1350, sweep: 0.13, a: 0.04, d: 0.03, g: 0.03, to: out });
});
def('door_close', { dur: 0.4, level: 0.46, reverb: 0.08, gap: 0.1, ref: 7, max: 60 }, (p, t, out) => {
  p.tone(t, { f: 132, f1: 58, sweep: 0.07, a: 0.001, d: 0.05, g: 1, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 800, a: 0.001, d: 0.03, g: 2.4, to: out });
  p.hit(t, { kind: 'pink', f: 240, q: 5, a: 0.001, d: 0.06, g: 2, to: out });
  p.hit(t + 0.012, { f: 3000, q: 4, a: 0.0005, d: 0.004, g: 0.35, to: out });
  p.hit(t + 0.07, { f: 1900, q: 3, a: 0.0005, d: 0.006, g: 0.1, to: out });
});
def('engine_start', { dur: 1.4, level: 0.26, reverb: 0.08, gap: 0.5, ref: 8, max: 80, pv: 0.05 }, (p, t, out) => {
  // starter motor cranking, then the engine catches and settles
  const crank = p.gain(0.5, p.filter('lowpass', 950, 0.8, out));
  const lfo = p.osc('sine', 11.5, null, t); const depth = p.gain(0.45, crank.gain); lfo.connect(depth); lfo.stop(t + 0.62);
  p.tone(t, { type: 'sawtooth', f: 58, f1: 66, sweep: 0.5, a: 0.02, hold: 0.5, d: 0.02, g: 1, to: crank });
  p.tone(t, { type: 'square', f: 117, f1: 131, sweep: 0.5, a: 0.02, hold: 0.5, d: 0.02, g: 0.4, to: crank });
  p.tone(t, { type: 'sawtooth', f: 610, f1: 720, sweep: 0.5, a: 0.03, hold: 0.48, d: 0.02, g: 0.05, to: out });
  p.hit(t, { f: 2500, q: 2, a: 0.03, hold: 0.48, d: 0.02, g: 0.1, to: out });
  const c = t + 0.55;
  const lp = p.filter('lowpass', 400, 1, p.shaper(asymCurve(2), out));
  lp.frequency.setValueAtTime(350, c); lp.frequency.linearRampToValueAtTime(1900, c + 0.12); lp.frequency.setTargetAtTime(650, c + 0.14, 0.15);
  p.tone(c, { type: 'sawtooth', f: 36, fpts: [0.13, 92, 0.6, 50], a: 0.03, hold: 0.42, d: 0.1, g: 0.8, to: lp });
  p.tone(c, { type: 'square', f: 72, fpts: [0.13, 184, 0.6, 100], a: 0.03, hold: 0.42, d: 0.1, g: 0.3, to: lp });
  p.hit(c, { kind: 'pink', filter: 'lowpass', f: 1300, a: 0.03, d: 0.13, g: 1.4, to: out });
});
/** Shared two-tone car horn voice (also used by the looping horn). */
export function hornTones(p, t, out, len, k = 1) {
  const hp = p.filter('highpass', 260, 0.7, out);
  const pk = p.filter('peaking', 1900, 1.4, hp, 8);
  const lp = p.filter('lowpass', 3400, 0.7, pk);
  const sh = p.shaper(asymCurve(2.5), lp);
  p.tone(t, { type: 'sawtooth', f: 415 * k, a: 0.012, hold: len, d: 0.022, g: 0.5, to: sh });
  p.tone(t, { type: 'sawtooth', f: 523 * k, a: 0.012, hold: len, d: 0.022, g: 0.45, to: sh });
  p.tone(t, { type: 'square', f: 207.5 * k, a: 0.012, hold: len, d: 0.022, g: 0.12, to: sh });
}
def('horn_tap', { dur: 0.34, level: 0.42, reverb: 0.2, gap: 0.12, ref: 10, max: 140, pv: 0.03, gv: 0.04 }, (p, t, out) => hornTones(p, t, out, 0.17));
def('siren_chirp', { dur: 0.45, level: 0.22, reverb: 0.3, gap: 0.2, ref: 12, max: 200, pv: 0.02, gv: 0.04 }, (p, t, out) => {
  const hp = p.filter('highpass', 600, 0.7, out);
  const bp = p.filter('bandpass', 1650, 1.1, hp);
  const sh = p.shaper(driveCurve(3), bp);
  const fpts = [0.13, 1500, 0.32, 780];
  p.tone(t, { type: 'sawtooth', f: 700, fpts, a: 0.01, hold: 0.27, d: 0.02, g: 0.6, to: sh });
  p.tone(t, { type: 'square', f: 700, fpts, a: 0.01, hold: 0.27, d: 0.02, g: 0.3, to: sh });
});

// =================================================================================== on foot
const STEP = { dur: 0.24, reverb: 0.05, prio: 0, gap: 0.05, ref: 5, max: 32, pv: 0.09, gv: 0.2, variants: 4 };
def('footstep', { ...STEP, level: 0.2 }, (p, t, out, r) => {
  // asphalt / pavement: heel thud + gritty scuff, then the softer toe
  p.tone(t, { f: 150 + r() * 30, f1: 80, sweep: 0.03, a: 0.001, d: 0.018, g: 1, to: out });
  p.hit(t, { f: 1700 + r() * 600, q: 1, a: 0.0008, d: 0.016, g: 0.8, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 700, a: 0.001, d: 0.02, g: 2, to: out });
  const toe = t + 0.03 + r() * 0.012;
  p.hit(toe, { f: 2300 + r() * 700, q: 1.2, a: 0.001, d: 0.012, g: 0.35, to: out });
  p.tone(toe, { f: 190, f1: 120, sweep: 0.02, a: 0.001, d: 0.012, g: 0.3, to: out });
});
def('footstep_sand', { ...STEP, level: 0.15 }, (p, t, out, r) => {
  p.hit(t, { kind: 'pink', f: 950 + r() * 250, f1: 480, sweep: 0.09, q: 0.6, a: 0.014, d: 0.05, g: 2, to: out });
  p.hit(t + 0.01, { filter: 'highpass', f: 3500, a: 0.02, d: 0.035, g: 0.12, to: out });
  p.tone(t, { f: 95, f1: 60, sweep: 0.04, a: 0.004, d: 0.02, g: 0.35, to: out });
});
def('footstep_grass', { ...STEP, level: 0.13 }, (p, t, out, r) => {
  p.hit(t, { f: 3400 + r() * 900, q: 0.8, a: 0.008, d: 0.04, g: 0.5, to: out });
  p.hit(t + 0.006, { filter: 'highpass', f: 5200, a: 0.01, d: 0.03, g: 0.25, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 500, a: 0.003, d: 0.022, g: 1.6, to: out });
  p.tone(t, { f: 110, f1: 70, sweep: 0.03, a: 0.003, d: 0.016, g: 0.35, to: out });
});
def('footstep_water', { ...STEP, level: 0.2, dur: 0.34 }, (p, t, out, r) => {
  p.hit(t, { f: 1300 + r() * 400, f1: 600, sweep: 0.1, q: 0.7, a: 0.004, d: 0.05, g: 1, to: out });
  p.hit(t + 0.01, { filter: 'highpass', f: 4500, a: 0.012, d: 0.05, g: 0.2, to: out });
  for (let i = 0; i < 3; i++) { const f = 500 + r() * 700; p.tone(t + 0.04 + r() * 0.14, { f, f1: f * 1.5, sweep: 0.03, a: 0.002, d: 0.01, g: 0.16, to: out }); }
});
def('jump', { dur: 0.3, level: 0.15, reverb: 0.04, prio: 0, gap: 0.15, ref: 5, max: 30, pv: 0.08 }, (p, t, out) => {
  p.hit(t, { f: 1700, q: 1, a: 0.001, d: 0.015, g: 0.5, to: out });
  p.tone(t, { f: 140, f1: 90, sweep: 0.03, a: 0.001, d: 0.02, g: 0.4, to: out });
  p.hit(t, { kind: 'pink', f: 600, f1: 1500, sweep: 0.13, q: 0.9, a: 0.05, d: 0.04, g: 1.6, to: out });
});
def('land', { dur: 0.36, level: 0.3, reverb: 0.05, prio: 0, gap: 0.15, ref: 5, max: 36, pv: 0.08 }, (p, t, out) => {
  p.tone(t, { f: 125, f1: 52, sweep: 0.06, a: 0.001, d: 0.045, g: 1, to: out });
  p.tone(t + 0.035, { f: 135, f1: 60, sweep: 0.05, a: 0.001, d: 0.035, g: 0.6, to: out });
  p.hit(t, { kind: 'pink', filter: 'lowpass', f: 1100, a: 0.001, d: 0.035, g: 2.2, to: out });
  p.hit(t, { f: 2000, q: 1, a: 0.001, d: 0.02, g: 0.25, to: out });
  p.hit(t + 0.02, { kind: 'pink', f: 900, q: 0.8, a: 0.02, d: 0.05, g: 0.6, to: out });
});
def('ped_scream', { dur: 0.55, level: 0.3, reverb: 0.22, gap: 0.25, ref: 8, max: 90, pv: 0.07, variants: 4 }, (p, t, out, r, v) => {
  // brief startled yelp: glottal saw with a rise-fall contour through three moving formants ("a" → "e")
  const high = v % 2 === 0;
  const f0 = high ? 400 + r() * 110 : 220 + r() * 60, k = high ? 1.15 : 1;
  const len = 0.2 + r() * 0.12;
  const src = p.gain(1);
  p.tone(t, { type: 'sawtooth', f: f0 * 0.82, fpts: [0.05, f0 * 1.25, len * 0.6, f0 * 1.16, len + 0.06, f0 * 0.7], vib: [7 + r() * 3, f0 * 0.018], a: 0.02, hold: len, d: 0.03, g: 1, to: src });
  p.hit(t, { kind: 'pink', filter: 'highpass', f: 1800, a: 0.02, hold: len, d: 0.03, g: 0.5, to: src });
  const formants = [[820 * k, 620 * k, 7, 1], [1350 * k, 1800 * k, 9, 0.6], [2900 * k, 2750 * k, 10, 0.3]];
  for (const [fa, fb, q, g] of formants) {
    const bp = p.filter('bandpass', fa, q);
    bp.frequency.setValueAtTime(fa, t); bp.frequency.linearRampToValueAtTime(fb, t + len);
    src.connect(bp); bp.connect(p.gain(g, out));
  }
});

// =================================================================================== internal (engine + ambience)
def('exhaust_pop', { dur: 0.18, level: 0.3, reverb: 0.2, prio: 0, gap: 0.04, ref: 10, max: 90, pv: 0.14, gv: 0.3, variants: 3 }, (p, t, out, r) => {
  p.hit(t, { kind: 'pink', f: 600 + r() * 300, f1: 240, sweep: 0.05, q: 0.8, a: 0.0008, d: 0.02, g: 2.4, to: out });
  p.tone(t, { f: 150 + r() * 40, f1: 70, sweep: 0.04, a: 0.0008, d: 0.024, g: 0.8, to: out });
  p.hit(t, { f: 2200, q: 1, a: 0.0005, d: 0.005, g: 0.3, to: out });
});
def('gear_shift', { dur: 0.14, level: 0.12, reverb: 0.02, prio: 0, gap: 0.1, pv: 0.06 }, (p, t, out) => {
  p.tone(t, { f: 185, f1: 110, sweep: 0.02, a: 0.001, d: 0.014, g: 0.7, to: out });
  p.hit(t, { f: 1400, q: 2, a: 0.0006, d: 0.007, g: 0.5, to: out });
  p.hit(t + 0.03, { f: 2100, q: 3, a: 0.0006, d: 0.005, g: 0.2, to: out });
});
def('radio_tune', { dur: 0.36, level: 0.16, reverb: 0, bus: 'ui', prio: 2, gap: 0.1, pv: 0.1 }, (p, t, out, r) => {
  // a blip of inter-station static with a heterodyne whistle
  p.hit(t, { f: 1800, f1: 3200, sweep: 0.2, q: 0.7, a: 0.01, hold: 0.16, d: 0.03, g: 0.6, to: out });
  p.hit(t, { kind: 'crackle', filter: 'highpass', f: 900, a: 0.005, hold: 0.2, d: 0.03, g: 1.5, to: out });
  p.tone(t + 0.03, { f: 900 + r() * 600, f1: 2600, sweep: 0.14, a: 0.01, d: 0.04, g: 0.2, to: out });
});
def('amb_gull', { dur: 1.5, level: 0.2, reverb: 0.5, prio: 0, gap: 1, ref: 30, max: 400, pv: 0.08, gv: 0.3, variants: 3 }, (p, t, out, r) => {
  const n = 3 + Math.floor(r() * 3);
  let at = t, base = 1450 + r() * 450;
  for (let i = 0; i < n; i++) {
    const len = (i === 0 ? 0.24 : 0.1) + r() * 0.07;
    const src = p.gain(1);
    p.tone(at, { type: 'sawtooth', f: base * 0.6, fpts: [len * 0.35, base, len + 0.03, base * 0.68], vib: [18, base * 0.012], a: 0.02, hold: len * 0.75, d: 0.03, g: 1, to: src });
    const b1 = p.filter('bandpass', 1900, 5, out), b2 = p.filter('bandpass', 3300, 6, p.gain(0.5, out));
    src.connect(b1); src.connect(b2);
    at += len + 0.07 + r() * 0.07; base *= 0.92 + r() * 0.05;
  }
});
def('amb_horn_far', { dur: 1.1, level: 0.12, reverb: 0.7, prio: 0, gap: 1, ref: 40, max: 600, pv: 0.12, gv: 0.3, variants: 3 }, (p, t, out, r, v) => {
  const lp = p.filter('lowpass', 850, 0.7, out);
  const k = 0.82 + r() * 0.4;
  const beeps = v === 1 ? [[0, 0.12], [0.2, 0.3]] : [[0, 0.3 + r() * 0.3]];
  for (const [at, len] of beeps) {
    p.tone(t + at, { type: 'sawtooth', f: 415 * k, a: 0.03, hold: len, d: 0.05, g: 0.5, to: lp });
    p.tone(t + at, { type: 'sawtooth', f: 523 * k, a: 0.03, hold: len, d: 0.05, g: 0.45, to: lp });
  }
});
def('amb_ship', { dur: 4.0, level: 0.2, reverb: 0.8, prio: 0, gap: 5, ref: 60, max: 900, pv: 0.05, gv: 0.2 }, (p, t, out) => {
  // ferry horn drifting in from the port
  const lp = p.filter('lowpass', 520, 0.8, out);
  lp.frequency.setValueAtTime(260, t); lp.frequency.linearRampToValueAtTime(560, t + 0.5);
  const sh = p.shaper(asymCurve(2), lp);
  for (const [f, g] of [[87.3, 0.6], [130.8, 0.45], [174.6, 0.2]]) {
    p.tone(t, { type: 'sawtooth', f, detune: -6, a: 0.35, hold: 2.2, d: 0.3, g: g * 0.5, to: sh });
    p.tone(t, { type: 'sawtooth', f, detune: 7, a: 0.35, hold: 2.2, d: 0.3, g: g * 0.5, to: sh });
  }
});
def('amb_bird', { dur: 0.8, level: 0.09, reverb: 0.35, prio: 0, gap: 0.5, ref: 15, max: 200, pv: 0.12, gv: 0.3, variants: 3 }, (p, t, out, r) => {
  const n = 3 + Math.floor(r() * 4);
  let at = t;
  const base = 3200 + r() * 1800;
  for (let i = 0; i < n; i++) {
    const up = r() < 0.6, f = base * (0.85 + r() * 0.3), len = 0.035 + r() * 0.05;
    p.tone(at, { f: up ? f * 0.75 : f * 1.2, f1: up ? f * 1.2 : f * 0.8, sweep: len, a: 0.006, hold: len * 0.5, d: 0.012, g: 0.6 + r() * 0.4, to: out });
    at += len + 0.03 + r() * 0.08;
  }
});

// =================================================================================== registry helpers
/** Names promised by the contract (ARCHITECTURE.md → audio). */
export const SFX_NAMES = Object.freeze([
  'ui_click', 'ui_hover', 'ui_back', 'ui_confirm', 'pickup', 'money', 'objective', 'mission_passed', 'mission_failed', 'wasted', 'busted',
  'gun_pistol', 'gun_smg', 'gun_shotgun', 'gun_rifle', 'gun_empty', 'reload', 'punch', 'bullet_impact', 'bullet_flesh', 'ricochet', 'explosion',
  'crash_small', 'crash_medium', 'crash_big', 'glass', 'metal_scrape', 'door_open', 'door_close', 'engine_start', 'horn_tap', 'footstep', 'jump', 'land',
  'ped_scream', 'siren_chirp', 'checkpoint', 'countdown_beep', 'countdown_go', 'phone_ring', 'wanted_up', 'wanted_clear', 'splash', 'thunder', 'prop_hit',
]);
/** Render order of the bank: what the player hears first comes first. */
export const BANK_ORDER = Object.freeze([
  'ui_click', 'ui_hover', 'ui_confirm', 'ui_back', 'footstep', 'gun_pistol', 'engine_start', 'door_open', 'door_close', 'horn_tap', 'crash_small', 'crash_medium',
  ...Object.keys(SFX),
].filter((n, i, a) => a.indexOf(n) === i));

const SURFACES = { asphalt: 'footstep', sidewalk: 'footstep', sand: 'footstep_sand', dirt: 'footstep_sand', grass: 'footstep_grass', water: 'footstep_water' };
/** 'footstep' + opts.surface → bank key; every other name maps to itself. */
export function resolveSfxName(name, opts) {
  if (name === 'footstep' && opts && opts.surface) return SURFACES[opts.surface] || 'footstep';
  return name;
}

const seedOf = (name, variant) => (hashString(name) + variant * 7919) >>> 0;

/** Build a recipe on an existing patch (live fallback path). */
export function buildSfx(patch, name, variant, t, out) {
  const d = SFX[name];
  patch.rand = mulberry(seedOf(name, variant));
  d.build(patch, t, out, patch.rand, variant);
}

/** Render one variant offline → dry AudioBuffer normalised to def.level. Resolves null when offline rendering is unavailable. */
export async function renderSfx(name, variant = 0) {
  const d = SFX[name];
  const ctx = newOfflineContext(d.ch, d.dur, d.sr);
  if (!ctx) return null;
  const rig = createRig(ctx, { bare: true });
  const patch = new Patch(rig, seedOf(name, variant));
  d.build(patch, 0.002, ctx.destination, patch.rand, variant);
  const buf = await renderOffline(ctx);
  finishBuffer(buf, d.level);
  return buf;
}
