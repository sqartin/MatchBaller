// Generative, sequenced music: radio stations and adaptive score cues.
//
// A Kit is a small band of PERSISTENT synth voices (kick, snare/clap, hats, hand percussion, bass, pad, keys, pluck,
// lead, ping-pong delay). Notes are nothing but AudioParam automation on those voices, so playing music creates no
// nodes at all. A step sequencer (16th notes, optional swing) is advanced by kit.schedule(untilTime) on the audio
// clock; each style is data (tempo, scale, progressions, pattern banks, section form) and the arranger walks its
// form with a seeded RNG: sections change every 4-8 bars, progressions rotate, drum bars pick variants and fills,
// bass / arp / stab patterns are re-drawn and lead phrases are generated as A A' B A'' over the current chords —
// so a station keeps its identity without ever looping literally.
//
//   STATIONS   [{ id, name, genre }]          radio (fictional stations)
//   CUES       ['menu', 'tension', 'chase', 'calm', 'finale']
//   STYLES     id → style data
//   createKit(rig, styleId, dest, { seed?, startSection?, radio? }) → Kit { schedule(until, now?), start(t, fadeIn?), fade(t, level, seconds), dispose(), info() }
//   Kit also renders in segments (rig = null, then rebind / scheduleSteps / closeSegment per segment): musicStream.js
//   streams a station as offline-rendered buffers so the live audio thread plays 1-2 BufferSources instead of ~25
//   oscillators, ~20 filters and ~150 automation events per second.
import { Patch, mulberry, hashString, driveCurve } from './synth.js';

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const SEAM = 0.04;                     // cross-fade (s) of the continuous parts at streamed-segment joins
const mod7 = (n) => ((n % 7) + 7) % 7;

// ------------------------------------------------------------------------------------------ scales
const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  hicaz: [0, 1, 4, 5, 7, 8, 10],        // phrygian dominant: the "hicaz" tetrachord on the tonic
  huseyni: [0, 2, 3, 5, 7, 9, 10],      // dorian frame; its 2nd and 6th are bent by the lead (micro offsets below)
};
/** Lead-only micro-tuning in cents per scale degree (pads and bass stay equal tempered). */
const MICRO = {
  hicaz: [0, 16, -14, 0, 0, 12, 0],
  huseyni: [0, -38, 0, 0, 0, -20, 0],
};
const NO_MICRO = [0, 0, 0, 0, 0, 0, 0];

// ------------------------------------------------------------------------------------------ lead rhythms (2 bars = 32 steps: [step, length])
const RH = {
  flow: [[0, 3], [3, 3], [6, 2], [8, 6], [16, 3], [19, 3], [22, 2], [24, 8]],
  song: [[0, 4], [4, 2], [6, 2], [8, 4], [12, 4], [16, 6], [22, 2], [24, 8]],
  pick: [[2, 2], [4, 2], [6, 2], [8, 8], [18, 2], [20, 2], [22, 2], [24, 6]],
  busy: [[0, 2], [2, 2], [4, 4], [10, 2], [12, 4], [16, 2], [18, 2], [20, 4], [24, 8]],
  wide: [[0, 6], [8, 8], [20, 4], [24, 8]],
  rare: [[4, 4], [8, 8], [24, 8]],
  riff: [[0, 2], [2, 1], [3, 1], [4, 2], [6, 2], [8, 4], [16, 2], [18, 1], [19, 1], [20, 2], [22, 2], [24, 4]],
  call: [[0, 2], [3, 2], [6, 2], [8, 4], [14, 2], [16, 2], [19, 2], [22, 2], [24, 6]],
  drip: [[0, 2], [6, 2], [12, 4], [18, 2], [24, 4]],
};
/** The game's signature theme (degrees relative to the tonic, D minor): heard in the menu and the finale. */
const THEME = [
  [[0, 4, 0], [4, 2, 2], [6, 2, 1], [8, 4, 0], [12, 4, -3], [16, 4, -2], [20, 2, 0], [22, 2, -1], [24, 8, -3]],
  [[0, 4, 2], [4, 2, 4], [6, 2, 3], [8, 4, 2], [12, 4, 0], [16, 6, 1], [22, 2, 0], [24, 8, 1]],
];

// ------------------------------------------------------------------------------------------ styles
const D808 = { kickF0: 150, kickF1: 46, kickSweep: 0.028, kickDecay: 0.13, kickClick: 0.25, kickDrive: 2, snareF: 2400, snareTone: 190, snareDecay: 0.07, snareGate: 0, hatF: 7500, hatDecay: 0.016, hatOpen: 0.11, clapF: 1300, clapDecay: 0.07 };
const S = (name, bars, on, extra) => ({ name, bars, on, ...extra });

export const STYLES = {
  // ============================================================ RADIO
  lodos: {
    bpm: 100, swing: 0, root: 45, scale: 'minor', chordSize: 3, gain: 1.0, fillChance: 0.6, pump: 0.42,
    progs: [[0, 5, 2, 6], [5, 6, 0, 0], [0, 3, 5, 6], [5, 2, 6, 0]],
    drums: { ...D808, kickDecay: 0.16, snareGate: 0.15, snareF: 1900, snareTone: 175, hatDecay: 0.02 },
    mix: { kick: 0.95, snare: 0.5, hat: 0.13, perc: 0.4, bass: 0.5, pad: 0.24, keys: 0, arp: 0.2, lead: 0.2, delay: 0.3 },
    pat: {
      k: ['x.......x.x.....', 'x.....x.x.......', 'x...x...x...x...'],
      s: ['....x.......x...', '....x.......x..o'],
      h: ['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.xxx.x.', 'x.x.x.xOx.x.x.xO'],
      d: ['................'],
    },
    fill: { s: ['....x.......xxxx', '....x...x.x.xxxx'], d: ['..........TTtttt', '............T.tt'] },
    bass: { wave: 'sawtooth', base: 33, cut: 520, q: 1.4, env: 1.6, envDecay: 0.09, gate: 0.82, sub: 0.6, pats: ['R.r.r.r.R.r.r.r.', 'R.r.r.roR.r.r.ro', 'R.rrr.r.R.rrr.o.'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 9, cut: 1500, base: 57 },
    arp: { wave: 'square', detune: 7, cut: 1700, env: 2.2, decay: 0.09, base: 69, pats: ['0123212301232123', '0.1.2.3.2.1.0.1.', '0213021302130213', '012.012.01230123'], delay: 0.6 },
    lead: { wave: 'sawtooth', wave2: 'square', mix2: 0.4, detune: 9, cut: 3000, vib: 14, glide: 0.012, base: 69, lo: -2, hi: 9, rhythms: ['flow', 'song', 'pick', 'wide'], delay: 0.5, legato: 0.92 },
    delay: { beats: 0.75, fb: 0.36 },
    form: ['intro', 'build', 'main', 'lead', 'break', 'lead2', 'main'], loop: ['main', 'lead', 'break', 'lead2', 'drive'],
    sections: [S('intro', 4, 'pa'), S('build', 4, 'pahb'), S('main', 8, 'kshbpa'), S('lead', 8, 'kshbpal'), S('break', 4, 'pal'), S('lead2', 8, 'kshbpl'), S('drive', 8, 'kshba')],
  },
  kordon: {
    bpm: 78, swing: 0.3, root: 48, scale: 'major', chordSize: 4, gain: 0.7, fillChance: 0.3, pump: 0.2, lofi: 4300, crackle: 0.05, wow: 7,
    progs: [[1, 4, 0, 5], [3, 2, 1, 0], [5, 1, 4, 0], [3, 4, 2, 5]],
    drums: { ...D808, kickF0: 120, kickF1: 50, kickDecay: 0.15, kickClick: 0.1, kickDrive: 1.4, snareF: 1500, snareTone: 210, snareDecay: 0.05, hatF: 6000, hatDecay: 0.022, hatOpen: 0.08 },
    mix: { kick: 0.9, snare: 0.34, hat: 0.1, perc: 0.3, bass: 0.55, pad: 0, keys: 0.34, arp: 0.2, lead: 0.24, delay: 0.25 },
    pat: {
      k: ['x.....x...x.....', 'x......x..x.....', 'x.....x....x..x.'],
      s: ['....x.......x...', '....x..o....x...', '....x.......x.o.'],
      h: ['x.x.x.x.x.x.x.x.', 'x.xox.x.x.xox.x.', 'x.x.x.xox.x.x.x.'],
      d: ['................'],
    },
    fill: { s: ['....x.......x.oo'], d: ['..............r.'] },
    bass: { wave: 'triangle', base: 36, cut: 700, q: 0.8, env: 0.6, envDecay: 0.12, gate: 0.9, sub: 0.8, pats: ['R-----r---5-----', 'R------r--a-----', 'R-----3---5---a-', 'R---------r---a-'] },
    keys: { partials: [1, 0.42, 0.1, 0.2, 0.04, 0.05], cut: 2200, env: 1.2, decay: 0.5, sustain: 0.35, trem: [4.6, 0.12], base: 55, pats: ['x-----x---------', 'x---------x-----', 'x-----x---x-----', 'x---------------'] },
    lead: { pluck: true, wave: 'sine', wave2: 'triangle', mix2: 0.5, detune: 3, cut: 2600, env: 0.6, decay: 0.32, base: 72, lo: -1, hi: 8, rhythms: ['wide', 'rare', 'drip', 'song'], delay: 0.5 },
    delay: { beats: 0.75, fb: 0.3 },
    form: ['intro', 'main', 'lead', 'break', 'main', 'lead'], loop: ['main', 'lead', 'break', 'lead', 'bare'],
    sections: [S('intro', 4, 'e'), S('main', 8, 'kshbe'), S('lead', 8, 'kshbel'), S('break', 4, 'ebl'), S('bare', 4, 'khbe')],
  },
  anadolu: {
    bpm: 112, swing: 0, root: 50, scale: 'hicaz', chordSize: 3, gain: 0.9, fillChance: 0.55, pump: 0.25, clap: true,
    progs: [[0, 0, 1, 0], [0, 6, 1, 0], [3, 0, 1, 0], [0, 1, 6, 0]],
    alt: { scale: 'huseyni', progs: [[0, 6, 0, 6], [0, 3, 6, 0], [0, 2, 6, 0], [0, 4, 3, 0]] },
    drums: { ...D808, kickF0: 130, kickF1: 50, kickDecay: 0.12, hatF: 8500, hatDecay: 0.012, clapDecay: 0.06 },
    mix: { kick: 0.85, snare: 0.3, hat: 0.07, perc: 0.62, bass: 0.48, pad: 0.13, keys: 0, arp: 0.22, lead: 0.24, delay: 0.22 },
    pat: {
      k: ['x...x...x...x...', 'x.....x.x...x...', 'x...x...x.....x.'],
      s: ['....x.......x...', '............x...'],
      h: ['oxoxoxoxoxoxoxox', 'o.x.o.x.o.x.o.x.'],
      d: ['D.T...T.D...T...', 'D..T..T.D..T..Tk', 'D.TkT.TkD.kkT.Tk', 'D.kTk.T.D.D.T.kk'],
    },
    fill: { d: ['D.TkT.TkDkTkTkTk', 'D.T.DkTkD.TkTTTT'], s: ['....x.......x.xx'] },
    bass: { wave: 'sawtooth', base: 38, cut: 600, q: 1.6, env: 1.8, envDecay: 0.08, gate: 0.7, sub: 0.6, pats: ['R..r..r.R..r..o.', 'R..r..5.R..r..o.', 'R.r.r..rR.r.r.o.', 'R..r..r.b..r..R.'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 6, cut: 900, base: 50, drone: true },
    arp: { wave: 'sawtooth', detune: 12, cut: 1300, env: 3.2, decay: 0.07, base: 62, scaleMode: true, pats: ['0.07.04.0.07.10.', '0.40.70.4.01.0.7', '0.07.01.0.47.4.1', '00.700.400.7.1.0'], delay: 0.3 },
    lead: { wave: 'sawtooth', wave2: 'square', mix2: 0.35, detune: 5, filter: 'bandpass', cut: 1500, q: 1.3, vib: 26, vibRate: 6.2, glide: 0.028, attack: 0.02, base: 74, lo: -3, hi: 8, rhythms: ['call', 'flow', 'riff', 'busy'], orn: 0.38, stepwise: true, delay: 0.35, legato: 0.97 },
    delay: { beats: 0.5, fb: 0.28 },
    form: ['intro', 'groove', 'ezgi', 'bridge', 'break', 'ezgi2', 'groove'], loop: ['groove', 'ezgi', 'bridge', 'break', 'ezgi2'],
    sections: [S('intro', 4, 'dpa'), S('groove', 8, 'kdhbap'), S('ezgi', 8, 'kdhbpal'), S('bridge', 8, 'kdshbal', { alt: true }), S('break', 4, 'dal'), S('ezgi2', 8, 'kdshbpl')],
  },
  gece: {
    bpm: 124, swing: 0, root: 45, scale: 'phrygian', chordSize: 3, gain: 0.9, fillChance: 0.5, pump: 0.5, clap: true, acid: true,
    progs: [[0, 0, 0, 0], [0, 0, 1, 0], [0, 0, 5, 6], [0, 3, 1, 0]],
    drums: { ...D808, kickF0: 165, kickF1: 48, kickSweep: 0.022, kickDecay: 0.14, kickClick: 0.35, kickDrive: 2.6, hatF: 8000, hatDecay: 0.014, hatOpen: 0.09, clapDecay: 0.08 },
    mix: { kick: 1, snare: 0.36, hat: 0.11, perc: 0.3, bass: 0.42, pad: 0.16, keys: 0.2, arp: 0, lead: 0.16, delay: 0.3 },
    pat: {
      k: ['x...x...x...x...'],
      s: ['....x.......x...'],
      h: ['xxOxxxOxxxOxxxOx', 'x.O.x.O.x.O.x.Ox', '..O...O...O...O.', 'xoOoxoOoxoOoxoOx'],
      d: ['T..T..T...T..T..', '..T..T....T...T.', 't.....T..t....T.'],
    },
    fill: { k: ['x...x...x.x.x.xx', 'x...x...x.......'], s: ['....x.......x.xx', '....x...x...xxxx'] },
    bass: { wave: 'sawtooth', base: 33, cut: 380, q: 7, env: 3.4, envDecay: 0.07, gate: 0.55, sub: 0.5, pats: [] },
    pad: { wave: 'sawtooth', voices: 3, detune: 14, cut: 700, base: 45, drone: true },
    keys: { wave: 'sawtooth', cut: 1600, env: 2.5, decay: 0.09, sustain: 0, base: 57, pats: ['..x.....x.......', '......x.......x.', '..x...x...x...x.', '...x..x.....x...'], delay: 0.6 },
    lead: { pluck: true, wave: 'sine', wave2: 'square', mix2: 0.2, detune: 0, cut: 4200, env: 1, decay: 0.1, base: 81, lo: -2, hi: 7, rhythms: ['drip', 'rare', 'pick'], delay: 0.8 },
    delay: { beats: 0.75, fb: 0.45 },
    form: ['intro', 'build', 'main', 'peak', 'break', 'peak'], loop: ['main', 'peak', 'break', 'build', 'peak'],
    sections: [S('intro', 4, 'kh', { cut: [0.6, 0.8] }), S('build', 8, 'khdb', { cut: [0.5, 1.5] }), S('main', 8, 'khsdbe', { cut: [1, 1.3] }), S('peak', 8, 'khsdbel', { cut: [1.3, 2.2] }), S('break', 8, 'hpel', { cut: [0.7, 0.7] })],
  },
  // arabesk-trap (Kaldırım FM): half-time snare, rolling hats, long sine 808, hicaz pluck lead
  trap: {
    bpm: 140, swing: 0.08, root: 49, scale: 'hicaz', chordSize: 3, gain: 0.5, fillChance: 0.45, pump: 0.12,
    progs: [[0, 0, 6, 0], [0, 1, 0, 6], [0, 3, 1, 0], [0, 6, 5, 1]],
    drums: { ...D808, kickF0: 115, kickF1: 38, kickSweep: 0.05, kickDecay: 0.42, kickClick: 0.15, kickDrive: 2.2, snareF: 1800, snareTone: 200, snareDecay: 0.09, hatF: 8500, hatDecay: 0.011, hatOpen: 0.08, clapF: 1400, clapDecay: 0.08 },
    mix: { kick: 1, snare: 0.48, hat: 0.1, perc: 0.28, bass: 0.55, pad: 0.12, keys: 0.2, arp: 0, lead: 0.2, delay: 0.3 },
    pat: {
      k: ['x.......x.x.....', 'x......x..x.....', 'x.....x.......x.'],
      s: ['........x.......', '........x......o'],
      h: ['x.x.x.x.x.x.xxx.', 'x.x.xxx.x.x.x.x.', 'xxx.x.x.x.xxx.x.', 'x.x.x.x.xxxxx.x.'],
      d: ['................', '......T.......t.'],
    },
    fill: { s: ['........x...x.xx', '........x.x.xxxx'], d: ['..........TTtttt'] },
    bass: { wave: 'sine', base: 37, cut: 900, q: 0.7, env: 0.3, envDecay: 0.3, gate: 0.98, sub: 0.9, pats: ['R-------r-r-----', 'R-----r---r-5---', 'R---------o-----'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 10, cut: 800, base: 49, drone: true },
    keys: { partials: [1, 0.5, 0.2, 0.1], cut: 2600, env: 1.4, decay: 0.35, sustain: 0.2, trem: [5, 0.05], base: 61, pats: ['x.....x.....x...', 'x.......x...x...', '................'], delay: 0.5 },
    lead: { pluck: true, wave: 'sawtooth', wave2: 'square', mix2: 0.3, detune: 4, cut: 2200, env: 0.8, decay: 0.25, base: 73, lo: -3, hi: 7, rhythms: ['call', 'riff', 'drip'], orn: 0.3, stepwise: true, delay: 0.4 },
    delay: { beats: 0.75, fb: 0.35 },
    form: ['intro', 'verse', 'hook', 'verse', 'break', 'hook'], loop: ['verse', 'hook', 'break', 'hook2'],
    sections: [S('intro', 4, 'pe'), S('verse', 8, 'kshbe'), S('hook', 8, 'kshdbel'), S('break', 4, 'pel'), S('hook2', 8, 'kshdbpl')],
  },
  // ============================================================ SCORE
  menu: {
    bpm: 84, swing: 0, root: 50, scale: 'minor', chordSize: 3, gain: 0.9, fillChance: 0, pump: 0.15,
    progs: [[0, 5, 2, 6], [0, 3, 5, 6]],
    drums: { ...D808, kickF0: 95, kickF1: 44, kickDecay: 0.2, kickClick: 0.05, kickDrive: 1.2, hatF: 9000, hatDecay: 0.03 },
    mix: { kick: 0.6, snare: 0, hat: 0.04, perc: 0.3, bass: 0.42, pad: 0.34, keys: 0, arp: 0.2, lead: 0.24, delay: 0.4 },
    pat: { k: ['x.......x.......', 'x.......x.....x.'], s: ['................'], h: ['..x...x...x...x.'], d: ['D.....T.....T...', 'D.....T...D.T...'] },
    fill: {},
    bass: { wave: 'triangle', base: 38, cut: 500, q: 0.8, env: 0.5, envDecay: 0.2, gate: 0.95, sub: 0.9, pats: ['R---------------', 'R---------r-----'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 10, cut: 1300, base: 57 },
    arp: { wave: 'triangle', detune: 6, cut: 2000, env: 1.5, decay: 0.16, base: 69, pats: ['0.1.2.1.3.2.1.2.', '0...2...1...3...', '0.2.1.3.2.4.3.2.'], delay: 0.7 },
    lead: { wave: 'sawtooth', wave2: 'triangle', mix2: 0.6, detune: 6, cut: 2200, vib: 16, glide: 0.02, attack: 0.03, base: 74, lo: -3, hi: 7, rhythms: ['wide', 'song'], theme: 0.75, delay: 0.6, legato: 0.95 },
    delay: { beats: 0.75, fb: 0.4 },
    form: ['dawn', 'theme', 'swell', 'theme2'], loop: ['swell', 'theme', 'dawn', 'theme2'],
    sections: [S('dawn', 4, 'pa'), S('theme', 8, 'pabl'), S('swell', 8, 'kdhpab'), S('theme2', 8, 'kdhpabl')],
  },
  tension: {
    bpm: 92, swing: 0, root: 50, scale: 'phrygian', chordSize: 3, gain: 0.85, fillChance: 0.2, pump: 0,
    progs: [[0, 0, 0, 0], [0, 0, 1, 0]],
    drums: { ...D808, kickF0: 80, kickF1: 40, kickDecay: 0.22, kickClick: 0, kickDrive: 1.2, hatF: 9500, hatDecay: 0.012 },
    mix: { kick: 0.7, snare: 0, hat: 0.06, perc: 0.32, bass: 0.5, pad: 0.3, keys: 0.16, arp: 0, lead: 0.12, delay: 0.5 },
    pat: { k: ['x..x............', 'x..x......x.....'], s: ['................'], h: ['x...x...x...x..x', 'x...x...x.x.x...'], d: ['......r.......r.', '..r.......r..r..'] },
    fill: {},
    bass: { wave: 'sawtooth', base: 38, cut: 260, q: 2, env: 1.2, envDecay: 0.1, gate: 0.6, sub: 0.9, pats: ['r.r.r.r.r.r.r.r.', 'r.r.r.r.r.r.b.r.'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 16, cut: 520, base: 50, drone: true },
    keys: { wave: 'triangle', cut: 1800, env: 1.5, decay: 0.4, sustain: 0.2, base: 62, cluster: true, pats: ['..........x-----', '................', '....x-----------'], delay: 0.8 },
    lead: { pluck: true, wave: 'sine', wave2: 'sine', mix2: 0.3, detune: 0, cut: 3000, env: 0.5, decay: 0.5, base: 86, lo: -2, hi: 5, rhythms: ['rare'], delay: 0.9 },
    delay: { beats: 1.5, fb: 0.5 },
    form: ['hush', 'pulse', 'creep'], loop: ['pulse', 'creep', 'hush'],
    sections: [S('hush', 4, 'pb'), S('pulse', 8, 'pbkh'), S('creep', 8, 'pbkhdel')],
  },
  chase: {
    bpm: 146, swing: 0, root: 50, scale: 'hicaz', chordSize: 3, gain: 0.72, fillChance: 0.7, pump: 0.3,
    progs: [[0, 0, 1, 0], [0, 6, 1, 0], [0, 0, 6, 1]],
    drums: { ...D808, kickF0: 160, kickF1: 50, kickDecay: 0.11, kickClick: 0.4, kickDrive: 2.6, snareF: 2600, snareTone: 200, snareDecay: 0.08, hatDecay: 0.012 },
    mix: { kick: 1, snare: 0.5, hat: 0.1, perc: 0.36, bass: 0.5, pad: 0.14, keys: 0.2, arp: 0, lead: 0.2, delay: 0.2 },
    pat: {
      k: ['x.....x...x..x..', 'x..x..x...x.....', 'x.....x.x....x..'],
      s: ['....x.......x...', '....x..o....x..o'],
      h: ['xxxxxxxxxxxxxxxx', 'x.xxx.xxx.xxx.xx', 'xxOxxxOxxxOxxxOx'],
      d: ['D..T..T.D..T.Tk.', '..T..T....T...Tk'],
    },
    fill: { s: ['....x.......xxxx', '....x.x.x.x.xxxx'], k: ['x.....x...x.x.x.'] },
    bass: { wave: 'sawtooth', base: 38, cut: 520, q: 3, env: 2.4, envDecay: 0.06, gate: 0.6, sub: 0.6, pats: ['RrRrRroRRrRr5rRo', 'RrrRrrRrRrrRrrbr', 'R.rrR.rrR.rrRobr'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 12, cut: 1100, base: 50, drone: true },
    keys: { wave: 'sawtooth', cut: 2200, env: 2, decay: 0.07, sustain: 0, base: 62, pats: ['..x..x..x...x...', 'x..x..x.....x.x.', '..x.....x..x....'], delay: 0.3 },
    lead: { wave: 'sawtooth', wave2: 'square', mix2: 0.5, detune: 8, cut: 2600, vib: 12, glide: 0.01, base: 74, lo: -2, hi: 8, rhythms: ['riff', 'busy', 'call'], stepwise: true, delay: 0.3, legato: 0.8 },
    delay: { beats: 0.75, fb: 0.3 },
    form: ['hit', 'run', 'run2'], loop: ['run', 'run2', 'hit', 'run2'],
    sections: [S('hit', 4, 'khbe'), S('run', 8, 'kshdbpe'), S('run2', 8, 'kshdbpel')],
  },
  calm: {
    bpm: 72, swing: 0.12, root: 53, scale: 'lydian', chordSize: 4, gain: 0.85, fillChance: 0, pump: 0,
    progs: [[0, 1, 0, 4], [0, 4, 1, 0], [3, 1, 0, 0]],
    drums: { ...D808, hatF: 9000, hatDecay: 0.02 },
    mix: { kick: 0, snare: 0, hat: 0.03, perc: 0, bass: 0.36, pad: 0.34, keys: 0.22, arp: 0.2, lead: 0.2, delay: 0.5 },
    pat: { k: ['................'], s: ['................'], h: ['o.......o.......', 'o...o...o...o...'], d: ['................'] },
    fill: {},
    bass: { wave: 'sine', base: 41, cut: 500, q: 0.7, env: 0.2, envDecay: 0.2, gate: 0.95, sub: 0.6, pats: ['R---------------', 'R-------5-------'] },
    pad: { wave: 'triangle', voices: 4, detune: 8, cut: 1800, base: 53 },
    keys: { partials: [1, 0.3, 0.08, 0.12], cut: 2400, env: 0.8, decay: 0.7, sustain: 0.3, trem: [3.4, 0.1], base: 65, pats: ['x---------------', '........x-------', '................'], delay: 0.5 },
    arp: { wave: 'triangle', detune: 4, cut: 2400, env: 1, decay: 0.25, base: 65, pats: ['0...2...1...3...', '0.....2...3.....', '3...2...1...0...'], delay: 0.8 },
    lead: { pluck: true, wave: 'sine', wave2: 'triangle', mix2: 0.4, detune: 2, cut: 3000, env: 0.5, decay: 0.45, base: 77, lo: -2, hi: 7, rhythms: ['rare', 'wide', 'drip'], delay: 0.7 },
    delay: { beats: 1, fb: 0.42 },
    form: ['still', 'drift'], loop: ['drift', 'still', 'glow'],
    sections: [S('still', 4, 'pa'), S('drift', 8, 'pabe'), S('glow', 8, 'pabhl')],
  },
  finale: {
    bpm: 132, swing: 0, root: 50, scale: 'minor', chordSize: 3, gain: 0.9, fillChance: 0.75, pump: 0.4,
    progs: [[0, 5, 2, 6], [0, 5, 3, 6], [5, 6, 0, 0]],
    drums: { ...D808, kickF0: 160, kickDecay: 0.14, kickClick: 0.35, kickDrive: 2.4, snareGate: 0.12, snareF: 2000, snareTone: 180 },
    mix: { kick: 1, snare: 0.52, hat: 0.11, perc: 0.4, bass: 0.5, pad: 0.26, keys: 0, arp: 0.18, lead: 0.26, delay: 0.3 },
    pat: {
      k: ['x...x...x...x...', 'x...x...x..xx...'],
      s: ['....x.......x...', '....x.......x.o.'],
      h: ['x.x.x.x.x.x.x.x.', 'xxOxxxOxxxOxxxOx', 'x.xxx.xxx.xxx.xx'],
      d: ['................'],
    },
    fill: { s: ['....x...x.x.xxxx', 'x.x.x.x.xxxxxxxx'], d: ['........TTTTtttt', '............TTtt'] },
    bass: { wave: 'sawtooth', base: 38, cut: 600, q: 1.6, env: 1.8, envDecay: 0.08, gate: 0.8, sub: 0.6, pats: ['R.r.r.r.R.r.r.o.', 'R.rrR.rrR.rrR.oo', 'RrrrRrrrRrrrRroo'] },
    pad: { wave: 'sawtooth', voices: 3, detune: 12, cut: 2000, base: 57 },
    arp: { wave: 'square', detune: 8, cut: 2000, env: 2.4, decay: 0.07, base: 69, pats: ['0123212301232123', '0213021302130213', '0120120101201201'], delay: 0.5 },
    lead: { wave: 'sawtooth', wave2: 'sawtooth', mix2: 0.8, detune: 12, cut: 3600, vib: 16, glide: 0.014, base: 74, lo: -3, hi: 8, rhythms: ['song', 'flow'], theme: 0.85, delay: 0.5, legato: 0.94 },
    delay: { beats: 0.75, fb: 0.36 },
    form: ['rise', 'stand', 'charge'], loop: ['charge', 'stand', 'rise', 'charge'],
    sections: [S('rise', 4, 'pasb', { roll: true }), S('stand', 8, 'kshbpal'), S('charge', 8, 'kshbpl')],
  },
};

export const STATIONS = Object.freeze([
  Object.freeze({ id: 'lodos', name: 'Radyo Lodos', genre: 'Gün batımı synthwave' }),
  Object.freeze({ id: 'kordon', name: 'Moda FM', genre: 'Sakin lo-fi' }),
  Object.freeze({ id: 'anadolu', name: 'Anadolu Ekspres', genre: 'Hicaz groove' }),
  Object.freeze({ id: 'gece', name: 'Gece Vardiyası', genre: 'Karanlık tekno' }),
  Object.freeze({ id: 'trap', name: 'Kaldırım FM', genre: 'Arabesk trap' }),
]);
export const CUES = Object.freeze(['menu', 'tension', 'chase', 'calm', 'finale']);

// ------------------------------------------------------------------------------------------ instruments
function makeDrums(p, out, cfg, mix) {
  const white = p.noise('white');
  // kick
  const kGain = p.gain(0, p.shaper(driveCurve(cfg.kickDrive), p.gain(mix.kick, out)));
  const kOsc = p.osc('sine', cfg.kickF1, kGain);
  const kClick = p.gain(0, p.gain(mix.kick, out)); white.connect(p.filter('bandpass', 3200, 1.2, kClick));
  // snare (noise + body) and clap
  const sNoise = p.gain(0, p.gain(mix.snare, out)); white.connect(p.filter('bandpass', cfg.snareF, 0.6, sNoise));
  const sTone = p.gain(0, p.gain(mix.snare, out)); const sOsc = p.osc('triangle', cfg.snareTone, sTone);
  const cG = p.gain(0, p.gain(mix.snare * 1.3, out)); white.connect(p.filter('bandpass', cfg.clapF, 1.3, cG));
  // hats
  const hG = p.gain(0, p.gain(mix.hat, out)); white.connect(p.filter('highpass', cfg.hatF, 0.8, hG));
  // hand percussion: one tonal voice + one noise voice (darbuka dum / tek / ka, toms, rim)
  const pTone = p.gain(0, p.gain(mix.perc, out)); const pOsc = p.osc('sine', 120, pTone);
  const pNoise = p.gain(0, p.gain(mix.perc, out)); const pBP = p.filter('bandpass', 3000, 2, pNoise); white.connect(pBP);
  const tone = (t, v, f0, f1, decay) => {
    pOsc.frequency.setValueAtTime(f0, t); pOsc.frequency.setTargetAtTime(f1, t, 0.02);
    pTone.gain.setTargetAtTime(v, t, 0.001); pTone.gain.setTargetAtTime(0, t + 0.005, decay);
  };
  const tick = (t, v, f, q, decay) => {
    pBP.frequency.setValueAtTime(f, t); pBP.Q.setValueAtTime(q, t);
    pNoise.gain.setTargetAtTime(v, t, 0.0008); pNoise.gain.setTargetAtTime(0, t + 0.003, decay);
  };
  return {
    kick(t, v) {
      kOsc.frequency.setValueAtTime(cfg.kickF0, t); kOsc.frequency.setTargetAtTime(cfg.kickF1, t, cfg.kickSweep);
      kGain.gain.setTargetAtTime(v, t, 0.0015); kGain.gain.setTargetAtTime(0, t + 0.012, cfg.kickDecay);
      if (cfg.kickClick > 0) { kClick.gain.setTargetAtTime(v * cfg.kickClick, t, 0.0005); kClick.gain.setTargetAtTime(0, t + 0.002, 0.004); }
    },
    snare(t, v) {
      sNoise.gain.setTargetAtTime(v, t, 0.001);
      if (cfg.snareGate > 0) {       // 80s gated room: holds, then slams shut
        sNoise.gain.setTargetAtTime(v * 0.4, t + 0.012, 0.07); sNoise.gain.setTargetAtTime(0, t + cfg.snareGate, 0.012);
      } else sNoise.gain.setTargetAtTime(0, t + 0.006, cfg.snareDecay);
      sOsc.frequency.setValueAtTime(cfg.snareTone * 1.6, t); sOsc.frequency.setTargetAtTime(cfg.snareTone, t, 0.012);
      sTone.gain.setTargetAtTime(v * 0.7, t, 0.001); sTone.gain.setTargetAtTime(0, t + 0.006, 0.045);
    },
    clap(t, v) {
      for (let i = 0; i < 3; i++) { const a = t + i * 0.011; cG.gain.setTargetAtTime(v, a, 0.0008); cG.gain.setTargetAtTime(v * 0.1, a + 0.003, 0.003); }
      cG.gain.setTargetAtTime(v * 0.85, t + 0.033, 0.001); cG.gain.setTargetAtTime(0, t + 0.038, cfg.clapDecay);
    },
    hat(t, v, open, long) { hG.gain.setTargetAtTime(v, t, 0.0008); hG.gain.setTargetAtTime(0, t + 0.003, long || (open ? cfg.hatOpen : cfg.hatDecay)); },
    /** code = pattern character: D dum, T tek, k ka, t low tom, r rim */
    perc(t, code, v) {
      if (code === 68) { tone(t, v, 135, 80, 0.085); tick(t, v * 0.3, 900, 1, 0.012); }            // D
      else if (code === 84) { tone(t, v * 0.5, 560, 480, 0.028); tick(t, v, 3800, 2.5, 0.02); }      // T
      else if (code === 107) { tone(t, v * 0.3, 430, 400, 0.018); tick(t, v * 0.7, 2700, 3, 0.012); } // k
      else if (code === 116) { tone(t, v, 150, 95, 0.1); tick(t, v * 0.2, 1200, 1, 0.01); }          // t
      else { tone(t, v * 0.5, 820, 780, 0.02); tick(t, v * 0.8, 1900, 4, 0.012); }                    // r
    },
  };
}

function makeBass(p, out, cfg, level) {
  const g = p.gain(0, p.gain(level, out));
  const lp = p.filter('lowpass', cfg.cut, cfg.q, g);
  const o1 = p.osc(cfg.wave, 55, lp);
  const o2 = p.osc('sine', 55, p.gain(cfg.sub, g));
  let cut = cfg.cut;
  return {
    note(t, midi, vel, len, accent, slide) {
      const f = mtof(midi);
      if (slide) { o1.frequency.setTargetAtTime(f, t, 0.03); o2.frequency.setTargetAtTime(f, t, 0.03); } else { o1.frequency.setValueAtTime(f, t); o2.frequency.setValueAtTime(f, t); }
      lp.frequency.setTargetAtTime(cut * (1 + cfg.env * (accent ? 1.6 : 1)), t, 0.004);
      lp.frequency.setTargetAtTime(cut, t + 0.02, cfg.envDecay);
      g.gain.setTargetAtTime(accent ? vel * 1.15 : vel, t, 0.004); g.gain.setTargetAtTime(0, t + len, 0.03);
    },
    setCut(mul) { cut = cfg.cut * mul; },
  };
}

function makePad(p, out, cfg, level, continued) {
  const g = p.gain(0, out);
  const lp = p.filter('lowpass', cfg.cut, 0.7, g);
  const lfo = p.osc('sine', 0.09); lfo.connect(p.gain(cfg.cut * 0.3, lp.frequency));
  const voices = [];
  for (let i = 0; i < cfg.voices; i++) {
    const vg = p.gain(0.5 / cfg.voices, p.pan(cfg.voices > 1 ? (i / (cfg.voices - 1)) * 1.2 - 0.6 : 0, lp));
    const a = p.osc(cfg.wave, 220, vg), b = p.osc(cfg.wave, 220, vg);
    a.detune.value = -cfg.detune; b.detune.value = cfg.detune;
    voices.push(a, b);
  }
  let on = false, fresh = !!continued;     // a continued segment starts exactly where the previous one sustained
  return {
    chord(t, midis, n) {
      for (let i = 0; i < cfg.voices; i++) {
        const m = cfg.drone ? midis[0] + (i === 1 ? 7 : i === 2 ? 12 : 0) : midis[i % n] + (i >= n ? 12 : 0);
        const f = mtof(m);
        if (fresh) { voices[i * 2].frequency.setValueAtTime(f, t); voices[i * 2 + 1].frequency.setValueAtTime(f, t); } else { voices[i * 2].frequency.setTargetAtTime(f, t, 0.05); voices[i * 2 + 1].frequency.setTargetAtTime(f, t, 0.05); }
      }
      if (on && !fresh) { g.gain.setTargetAtTime(level * 0.72, t, 0.03); g.gain.setTargetAtTime(level, t + 0.09, 0.4); }
    },
    gate(t, open) {
      if (fresh) { fresh = false; on = open; g.gain.setValueAtTime(open ? level : 0, t); return; }
      if (open !== on) { on = open; g.gain.setTargetAtTime(open ? level : 0, t, open ? 0.5 : 0.35); }
    },
  };
}

function makeKeys(p, out, cfg, level, send) {
  const ctx = p.ctx;
  const g = p.gain(0, p.gain(level, out));
  if (send) g.connect(send);
  const lp = p.filter('lowpass', cfg.cut, 0.8, g);
  if (cfg.trem) { const l = p.osc('sine', cfg.trem[0]); const tg = p.gain(1, g); lp.disconnect(); lp.connect(tg); l.connect(p.gain(cfg.trem[1], tg.gain)); }
  let wave = cfg.wave;
  if (cfg.partials) {
    const n = cfg.partials.length, re = new Float32Array(n + 1), im = new Float32Array(n + 1);
    for (let i = 0; i < n; i++) im[i + 1] = cfg.partials[i];
    wave = ctx.createPeriodicWave(re, im);
  }
  const mixg = p.gain(0.25, lp);
  const oscs = [];
  for (let i = 0; i < 4; i++) oscs.push(p.osc(wave, 220, mixg));
  return {
    oscs,
    hit(t, midis, n, vel, len) {
      for (let i = 0; i < 4; i++) oscs[i].frequency.setValueAtTime(mtof(midis[i % n] + (i >= n ? 12 : 0)), t);
      lp.frequency.setTargetAtTime(cfg.cut * (1 + cfg.env), t, 0.003); lp.frequency.setTargetAtTime(cfg.cut, t + 0.012, cfg.decay * 0.6);
      g.gain.setTargetAtTime(vel, t, 0.004); g.gain.setTargetAtTime(vel * cfg.sustain, t + 0.02, cfg.decay);
      g.gain.setTargetAtTime(0, t + len, 0.06);
    },
  };
}

function makePluck(p, out, cfg, level, send) {
  const g = p.gain(0, p.gain(level, out));
  if (send) g.connect(send);
  const lp = p.filter('lowpass', cfg.cut, 1.2, g);
  const o1 = p.osc(cfg.wave, 440, lp), o2 = p.osc(cfg.wave2 || cfg.wave, 440, p.gain(cfg.mix2 === undefined ? 0.6 : cfg.mix2, lp));
  o2.detune.value = cfg.detune;
  return {
    oscs: [o1, o2],
    note(t, freq, vel) {
      o1.frequency.setValueAtTime(freq, t); o2.frequency.setValueAtTime(freq, t);
      lp.frequency.setTargetAtTime(cfg.cut * (1 + cfg.env), t, 0.002); lp.frequency.setTargetAtTime(cfg.cut, t + 0.008, cfg.decay * 0.7);
      g.gain.setTargetAtTime(vel, t, 0.002); g.gain.setTargetAtTime(0, t + 0.008, cfg.decay);
    },
  };
}

function makeLead(p, out, cfg, level, send) {
  const g = p.gain(0, p.gain(level, out));
  if (send) g.connect(send);
  const flt = p.filter(cfg.filter || 'lowpass', cfg.cut, cfg.q || 0.9, g);
  const o1 = p.osc(cfg.wave, 440, flt), o2 = p.osc(cfg.wave2 || cfg.wave, 440, p.gain(cfg.mix2, flt));
  o2.detune.value = cfg.detune;
  const vd = p.gain(0); const lfo = p.osc('sine', cfg.vibRate || 5.4, vd);
  vd.connect(o1.detune); vd.connect(o2.detune);
  const attack = cfg.attack || 0.012;
  return {
    oscs: [o1, o2],
    on(t, freq, vel, glideTau, retrig) {
      o1.frequency.setTargetAtTime(freq, t, glideTau); o2.frequency.setTargetAtTime(freq, t, glideTau);
      g.gain.setTargetAtTime(vel, t, attack);
      if (retrig) { vd.gain.setTargetAtTime(0, t, 0.01); vd.gain.setTargetAtTime(cfg.vib, t + 0.16, 0.12); }
    },
    off(t) { g.gain.setTargetAtTime(0, t, 0.05); },
  };
}

// ------------------------------------------------------------------------------------------ kit
export class Kit {
  constructor(rig, id, dest, opts = {}) {
    const st = STYLES[id];
    this.id = id; this.style = st; this.rig = rig; this.opts = opts;
    const seed = opts.seed === undefined ? hashString(id) : opts.seed;
    this.seed = seed;
    this.rnd = mulberry(seed);
    const beat = 60 / st.bpm;
    this.stepDur = beat / 4;
    this.base = 0;                     // music time → context time offset (segment renders)
    if (rig) this._bind(rig, dest, false);

    // ---- arranger state
    this.step = 0; this.bar = 0; this.nextTime = 0; this.started = false;
    this.secIndex = (opts.startSection || 0) - 1; this.sec = null; this.secStart = 0; this.secCount = 0;
    this.on = { k: false, s: false, h: false, d: false, b: false, p: false, e: false, a: false, l: false };
    this.scale = SCALES[st.scale]; this.micro = MICRO[st.scale] || NO_MICRO; this.progs = st.progs;
    this.prog = st.progs[0]; this.lastProg = -1; this.chordDeg = 0; this.nextDeg = 0;
    this.chord = [0, 0, 0, 0]; this.chordN = st.chordSize;
    this.pk = this.ps = this.ph = this.pd = '................';
    this.pb = this.pe = this.pa = '................';
    this.phrase = null; this.phrasePtr = 0; this.motif = [0, 0, 0]; this.motifRh = ['wide', 'wide']; this.leadHeld = false; this.lastBassRest = true;
    this.themeTurn = 0;
  }

  /**
   * Build the band on `rig` (any BaseAudioContext). `continued` = this is a later segment of a streamed render: the
   * pad starts at its sustained level and the continuous parts (pad, vinyl noise) come in through a short seam fade.
   */
  _bind(rig, dest, continued) {
    const st = this.style, opts = this.opts;
    this.rig = rig;
    const p = this.p = new Patch(rig, this.seed ^ 0x51ed);
    const beat = 60 / st.bpm;

    // ---- output chain: sum → (radio speaker colouring / lo-fi) → fade → dest
    this.fadeGain = p.gain(0, dest);
    let head = this.fadeGain;
    if (opts.radio) {                      // car-speaker voicing: no deep sub, a little presence, soft top
      head = p.filter('lowpass', st.lofi || 7600, 0.6, head);
      head = p.filter('peaking', 2600, 0.9, head, 2.5);
      head = p.filter('highpass', 95, 0.7, head);
    } else if (st.lofi) head = p.filter('lowpass', st.lofi, 0.6, head);
    const sum = p.gain(st.gain * 0.5, head);
    const mus = this.pumpGain = p.gain(1, sum);       // everything the kick ducks
    // continuous parts (pad → pumped mix, vinyl noise → plain mix) pass a seam gain: streamed segments cross-fade there
    const seam = p.gain(continued ? 0 : 1, mus), seamSum = p.gain(continued ? 0 : 1, sum);
    this.seams = [seam, seamSum];
    const mix = st.mix;

    // ---- ping-pong delay
    const dT = st.delay.beats * beat;
    const dIn = this.delayIn = p.gain(1);
    const dL = p.delay(dT, 2.5), dR = p.delay(dT, 2.5);
    const dLP = p.filter('lowpass', 3000, 0.5);
    dIn.connect(dL); dL.connect(dLP); dLP.connect(p.gain(st.delay.fb, dR)); dR.connect(p.gain(st.delay.fb, dL));
    const merger = p.merger(p.gain(mix.delay, sum));
    dL.connect(merger, 0, 0); dR.connect(merger, 0, 1);
    const send = (amount) => (amount ? p.gain(amount, dIn) : null);

    // ---- band
    this.drums = makeDrums(p, sum, st.drums, mix);
    this.bass = makeBass(p, mus, st.bass, mix.bass);
    this.pad = st.pad ? makePad(p, seam, st.pad, mix.pad, continued) : null;
    this.keys = st.keys ? makeKeys(p, mus, st.keys, mix.keys, send(st.keys.delay)) : null;
    this.arp = st.arp ? makePluck(p, mus, st.arp, mix.arp, send(st.arp.delay)) : null;
    const L = st.lead;
    this.lead = L ? (L.pluck ? makePluck(p, sum, L, mix.lead, send(L.delay)) : makeLead(p, sum, L, mix.lead, send(L.delay))) : null;
    if (st.crackle) {                       // vinyl dust (through the seam: no doubled noise at segment joins)
      const c = p.noise('crackle'); c.connect(p.filter('bandpass', 2400, 0.6, p.gain(st.crackle * 6, seamSum)));
      const hiss = p.noise('pink'); hiss.connect(p.filter('highpass', 2500, 0.5, p.gain(st.crackle * 0.5, seamSum)));
    }
    if (st.wow) {                           // tape wow on the pitched voices
      const lfo = p.osc('sine', 0.37), wg = p.gain(st.wow);
      lfo.connect(wg);
      const targets = [].concat(this.keys ? this.keys.oscs : [], this.lead ? this.lead.oscs : [], this.arp ? this.arp.oscs : []);
      for (const o of targets) wg.connect(o.detune);
    }
  }

  /**
   * Render-segment helpers (musicStream.js): rebind the band to a fresh offline context whose time 0 is music time
   * `base`, then schedule whole steps up to step index `stepEnd`.
   */
  rebind(rig, dest, base, continued) {
    this._bind(rig, dest, continued);
    this.base = base;
    this.fadeGain.gain.value = 1;
    this.started = true;
    if (continued) for (const g of this.seams) { g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(1, SEAM); }
    this.leadHeld = false;
  }
  scheduleSteps(stepEnd) {
    while (this.step < stepEnd) {
      this._tick(this.step * this.stepDur - this.base);
      this.step++;
    }
    this.nextTime = this.step * this.stepDur;
  }
  /** Close a segment at local time `end`: seam fade-out of the continuous parts, release a held lead note. */
  closeSegment(end) {
    for (const g of this.seams) { g.gain.setValueAtTime(1, end); g.gain.linearRampToValueAtTime(0, end + SEAM); }
    if (this.leadHeld && this.lead && this.lead.off) { this.lead.off(end); this.leadHeld = false; }
  }
  get barSteps() { return 16; }

  /** Begin at context time t (fades in over `fadeIn` seconds). */
  start(t, fadeIn = 0.6) {
    this.nextTime = t + 0.06; this.started = true;
    const g = this.fadeGain.gain;
    g.setValueAtTime(0, t); g.setTargetAtTime(1, t, Math.max(0.01, fadeIn / 3));
  }
  fade(t, level, seconds) { this.fadeGain.gain.setTargetAtTime(level, t, Math.max(0.01, seconds / 3)); }
  /**
   * Schedule every step that begins before `until` (context time). Steps that are already in the past by more than
   * a few ms (`now` given and the caller stalled) are skipped silently — the arrangement still advances — so a
   * hiccup never produces a burst of late notes.
   */
  schedule(until, now) {
    if (!this.started) return;
    let guard = 0;
    while (this.nextTime < until && guard++ < 512) {
      if (now !== undefined && this.nextTime < now - 0.03) { if ((this.step & 15) === 0) this._planBar(now); } else this._tick(this.nextTime);
      this.nextTime += this.stepDur;
      this.step++;
    }
  }
  info() { return { id: this.id, bar: this.bar, section: this.sec ? this.sec.name : null }; }
  dispose() { this.started = false; this.p.dispose(); }

  // ---- harmony helpers
  _note(deg, base) { return base + this.scale[mod7(deg)] + 12 * Math.floor(deg / 7); }
  _voiceChord(deg) {
    const st = this.style, n = st.chordSize, base = (st.pad || st.keys).base, c = this.chord;
    for (let i = 0; i < n; i++) {
      let m = st.root + this.scale[mod7(deg + i * 2)];
      while (m < base) m += 12;
      while (m >= base + 12) m -= 12;
      c[i] = m;
    }
    if (st.keys && st.keys.cluster) { c[1] = c[0] + 1; c[2] = c[0] + 6; }   // tension: minor second + tritone
    this.chordN = n;
  }
  _pick(list) { const r = this.rnd; return list[r() < 0.55 ? 0 : Math.floor(r() * list.length)]; }

  _nextSection() {
    const st = this.style, r = this.rnd;
    this.secIndex++;
    let name;
    if (this.secIndex < st.form.length) name = st.form[this.secIndex];
    else { do { name = st.loop[Math.floor(r() * st.loop.length)]; } while (this.sec && name === this.sec.name && st.loop.length > 1); }
    const sec = st.sections.find((s) => s.name === name) || st.sections[0];
    this.sec = sec; this.secStart = this.bar; this.secCount++;
    const on = this.on;
    for (const k in on) on[k] = sec.on.indexOf(k) >= 0;
    const alt = sec.alt && st.alt;
    const scaleName = alt ? st.alt.scale : st.scale;
    this.scale = SCALES[scaleName]; this.micro = MICRO[scaleName] || NO_MICRO; this.progs = alt ? st.alt.progs : st.progs;
    // section-wide material
    if (st.acid) this.pb = this._acid(); else this.pb = this._pick(st.bass.pats);
    if (st.keys) this.pe = this._pick(st.keys.pats);
    if (st.arp) this.pa = this._pick(st.arp.pats);
    if (st.lead) {
      const L = st.lead;
      this.motif[0] = Math.floor(r() * 1e9); this.motif[1] = Math.floor(r() * 1e9); this.motif[2] = Math.floor(r() * 1e9);
      this.motifRh[0] = L.rhythms[Math.floor(r() * L.rhythms.length)]; this.motifRh[1] = L.rhythms[Math.floor(r() * L.rhythms.length)];
      this.useTheme = !!L.theme && r() < L.theme;
    }
  }

  /** Random acid line: 16 tokens, rests and octave jumps, re-drawn every section. */
  _acid() {
    const r = this.rnd, tokens = 'RRRRRrrooO3b7';
    let s = '';
    for (let i = 0; i < 16; i++) s += (i % 4 !== 0 && r() < 0.28) ? '.' : (i === 0 ? 'R' : tokens[Math.floor(r() * tokens.length)]);
    return s;
  }

  _planBar(t) {
    const st = this.style, r = this.rnd;
    if (!this.sec || this.bar - this.secStart >= this.sec.bars) this._nextSection();
    const sec = this.sec, b = this.bar - this.secStart, on = this.on;
    if (b % 4 === 0) {
      let i = Math.floor(r() * this.progs.length);
      if (i === this.lastProg && this.progs.length > 1 && r() < 0.7) i = (i + 1) % this.progs.length;
      this.lastProg = i; this.prog = this.progs[i];
      if (b > 0 && r() < 0.35) { if (st.arp) this.pa = this._pick(st.arp.pats); if (st.keys) this.pe = this._pick(st.keys.pats); if (!st.acid) this.pb = this._pick(st.bass.pats); }
    }
    const deg = this.prog[b % 4];
    this.chordDeg = deg; this.nextDeg = this.prog[(b + 1) % 4];
    this._voiceChord(deg);
    // drums: variants and fills at the end of 4-bar groups
    const fill = b % 4 === 3 && r() < st.fillChance, F = st.fill;
    this.pk = fill && F.k ? F.k[Math.floor(r() * F.k.length)] : this._pick(st.pat.k);
    this.ps = fill && F.s ? F.s[Math.floor(r() * F.s.length)] : this._pick(st.pat.s);
    this.ph = this._pick(st.pat.h);
    this.pd = fill && F.d ? F.d[Math.floor(r() * F.d.length)] : this._pick(st.pat.d);
    this.fillBar = fill;
    if (sec.roll && b === sec.bars - 1) { this.ps = 'x.x.x.x.xxxxxxxx'; this.fillBar = true; }
    if (this.pad) { this.pad.chord(t, this.chord, this.chordN); this.pad.gate(t, on.p); }
    if (sec.cut) this.bass.setCut(sec.cut[0] + (sec.cut[1] - sec.cut[0]) * (b / Math.max(1, sec.bars - 1)));
    if (b === 0 && on.k && this.secCount > 1) this.drums.hat(t, 0.9, true, 0.35);          // crash into the new section
    if (b % 2 === 0) this._planPhrase(b);
    this.bar++;
  }

  /** Lead phrases over 2 bars: A A' B A''. Contours come from stored seeds so repeats are recognisable but re-fitted to the chords. */
  _planPhrase(b) {
    const st = this.style, L = st.lead;
    this.phrasePtr = 0;
    if (!L || !this.on.l) { this.phrase = null; return; }
    const slot = (b >> 1) % 4;                                 // 0 A, 1 A', 2 B, 3 A''
    if (this.useTheme) {
      const src = THEME[slot % 2 === 0 ? 0 : 1];
      this.phrase = src.map((n) => ({ step: n[0], len: n[1], deg: n[2], orn: false }));
      return;
    }
    if (L.pluck && this.rnd() < 0.3) { this.phrase = null; return; }  // sparse voices breathe
    const isB = slot === 2;
    const rh = RH[this.motifRh[isB ? 1 : 0]];
    const r = mulberry(this.motif[isB ? 1 : 0]);
    const vary = mulberry(this.motif[2] + slot * 131);
    const chordA = this.chordDeg, chordB = this.nextDeg;
    const out = [];
    let deg = chordA + [0, 2, 4][Math.floor(r() * 3)];
    const snap = (d, c) => {                                   // nearest chord tone of chord degree c
      let best = d, bd = 99;
      for (let k = -1; k <= 2; k++) for (const o of [0, 2, 4]) { const cand = c + o + 7 * k; const dist = Math.abs(cand - d); if (dist < bd) { bd = dist; best = cand; } }
      return best;
    };
    for (let i = 0; i < rh.length; i++) {
      const step = rh[i][0], len = rh[i][1], chord = step >= 16 ? chordB : chordA;
      const tail = i >= rh.length - 2 && slot !== 0;            // A' and A'' re-draw their ending
      const rr = tail ? vary : r;
      if (i > 0) {
        const x = rr();
        let d = L.stepwise ? (x < 0.42 ? -1 : x < 0.84 ? 1 : x < 0.92 ? -2 : 2) : (x < 0.12 ? -2 : x < 0.42 ? -1 : x < 0.52 ? 0 : x < 0.84 ? 1 : x < 0.94 ? 2 : 3);
        if (deg + d > L.hi) d = -Math.abs(d); else if (deg + d < L.lo) d = Math.abs(d);
        deg += d;
      }
      if (step % 8 === 0 || i === rh.length - 1) deg = snap(deg, chord);
      if (deg > L.hi) deg -= 7; else if (deg < L.lo) deg += 7;
      out.push({ step, len, deg, orn: !!L.orn && rr() < L.orn && len >= 2 });
    }
    this.phrase = out;
  }

  _tick(t) {
    const st = this.style, s = this.step & 15, d = this.stepDur, r = this.rnd;
    if (s === 0) this._planBar(t);
    const tt = (s & 1) ? t + st.swing * d : t;
    const on = this.on, D = this.drums;
    let c;
    if (on.k && (c = this.pk.charCodeAt(s)) !== 46) {
      D.kick(tt, c === 111 ? 0.6 : 1);
      if (st.pump > 0) { const pg = this.pumpGain.gain; pg.setTargetAtTime(1 - st.pump, tt, 0.004); pg.setTargetAtTime(1, tt + 0.045, 0.085); }
    }
    if (on.s && (c = this.ps.charCodeAt(s)) !== 46) {
      const v = (c === 111 ? 0.45 : 1) * (this.fillBar && s >= 8 ? 0.55 + 0.45 * (s - 8) / 7 : 1);
      if (st.clap) D.clap(tt, v); else D.snare(tt, v);
    }
    if (on.h && (c = this.ph.charCodeAt(s)) !== 46) D.hat(tt, (c === 111 ? 0.4 : 0.8) * (0.8 + 0.4 * r()) * ((s & 3) === 0 ? 1.15 : 1), c === 79);
    if (on.d && (c = this.pd.charCodeAt(s)) !== 46) D.perc(tt, c, 0.75 + 0.35 * r());
    if (on.b) this._bass(s, tt, d);
    if (on.e && this.keys && this.pe.charCodeAt(s) === 120) {
      let len = 1; while (s + len < 16 && this.pe.charCodeAt(s + len) === 45) len++;
      this.keys.hit(tt, this.chord, this.chordN, 0.8 + 0.2 * r(), len * d * 0.95);
    }
    if (on.a && this.arp && (c = this.pa.charCodeAt(s)) !== 46) {
      const A = st.arp, idx = c - 48;
      const midi = A.scaleMode ? this._arpScale(idx) : this.chord[idx % this.chordN] + 12 * Math.floor(idx / this.chordN) + (A.base - (st.pad || st.keys).base);
      this.arp.note(tt, mtof(midi), ((s & 3) === 0 ? 1 : 0.72) * (0.85 + 0.15 * r()));
    }
    if (this.lead) this._lead(s, tt, d);
  }
  /** Bağlama-style figure: digits are scale steps above the tonic drone (7 = octave). */
  _arpScale(idx) { return this._note(idx, this.style.arp.base); }

  _bass(s, t, d) {
    const c = this.pb.charCodeAt(s);
    if (c === 46) { this.lastBassRest = true; return; }
    if (c === 45) return;
    const st = this.style, B = st.bass;
    let len = 1; while (s + len < 16 && this.pb.charCodeAt(s + len) === 45) len++;
    let deg = this.chordDeg, oct = 0, vel = 0.9, accent = false, midi = -1;
    if (c === 82) accent = (s & 3) === 0;                 // R
    else if (c === 114) vel = 0.62;                       // r
    else if (c === 111) oct = 1;                          // o
    else if (c === 79) { oct = 1; accent = true; }        // O
    else if (c === 53) deg += 4;                          // 5
    else if (c === 51) deg += 2;                          // 3
    else if (c === 55) { deg += 6; oct = -1; }            // 7
    else if (c === 98) deg += 1;                          // b (neighbour above)
    else if (c === 97) midi = B.base + this.scale[mod7(this.nextDeg)] - 1;   // a: chromatic approach to the next root
    if (midi < 0) midi = B.base + this.scale[mod7(deg)] + 12 * oct;
    const slide = st.acid && !this.lastBassRest && this.rnd() < 0.22;
    this.bass.note(t, midi, vel, len * d * B.gate, accent, slide);
    this.lastBassRest = false;
  }

  _lead(s, t, d) {
    const ph = this.phrase;
    if (!ph) { if (this.leadHeld) { this.lead.off(t); this.leadHeld = false; } return; }
    const L = this.style.lead, s2 = ((this.bar - 1 - this.secStart) % 2) * 16 + s;
    while (this.phrasePtr < ph.length && ph[this.phrasePtr].step <= s2) {
      const n = ph[this.phrasePtr++];
      if (n.step < s2) continue;
      const freq = mtof(this._note(n.deg, L.base)) * Math.pow(2, this.micro[mod7(n.deg)] / 1200);
      if (L.pluck) { this.lead.note(t, freq, 0.75 + 0.25 * this.rnd()); continue; }
      const dur = n.len * d * L.legato;
      if (n.orn) {                                            // grace note from the scale step above
        const g = mtof(this._note(n.deg + 1, L.base)) * Math.pow(2, this.micro[mod7(n.deg + 1)] / 1200);
        this.lead.on(t, g, 0.85, 0.004, !this.leadHeld);
        this.lead.on(t + 0.05, freq, 0.9, L.glide, false);
      } else this.lead.on(t, freq, 0.9, this.leadHeld ? L.glide : 0.004, true);
      this.leadHeld = true;
      const next = this.phrasePtr < ph.length ? ph[this.phrasePtr] : null;
      if (!next || next.step > n.step + n.len) { this.lead.off(t + dur); this.leadHeld = false; }
    }
  }
}

export function createKit(rig, id, dest, opts) { return new Kit(rig, id, dest, opts); }
