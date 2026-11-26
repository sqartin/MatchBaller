// Audio system — createAudio(game). Everything is synthesised with the Web Audio API (no audio files).
//
// Helpers: synth.js (mixer rig, Patch toolkit), sfx.js (one-shot recipes, pre-rendered into a buffer bank),
// loops.js (sustained recipes), engineSound.js (combustion engines), music.js (generative radio + score),
// ambient.js (environment beds).
//
// Contract (ARCHITECTURE.md "audio"): unlock(), unlocked, play, loop, createEngine, setListener, radio, music, duck,
// setPaused. Nothing here throws; before unlock() (or without Web Audio) every call is a silent no-op that still
// returns valid handles — loops, engines, the radio station and the score cue are remembered and start sounding
// once the context runs.
//
// API beyond the contract
//   play(name, opts)        opts.surface 'asphalt'|'sidewalk'|'sand'|'dirt'|'grass'|'water' selects the footstep variant.
//                           handle = { stop(fadeSec=0.05), setVolume(v), setPosition(v3), playing }
//                           Returns null when nothing was started (locked, unknown name, out of range, rate limited,
//                           world sound while paused, or every voice is busy with higher priorities).
//   loop(name, opts)        opts { position?, volume?=1, pitch?=1 }; setPosition(null) makes the loop listener-relative.
//                           Loops are virtual: only the nearest few of each kind own real nodes.
//   radio.active            bool;  radio.next()/prev() cycle through the stations and "off" (null);
//                           the station is persisted in game.save under 'radio'. 'radio:changed' { id, name }.
//                           The radio also follows 'player:enterVehicle' / 'player:exitVehicle' by itself.
//   music(cue)              the radio has priority over the score while it is audible, except for the 'finale' cue.
//   cue                     current score cue (string|null)
//   ready                   Promise resolved when the one-shot bank has finished rendering
//   names / loopNames       the contract name lists;  has(name) → bool
//   stats()                 { state, nodes, shots, loopVoices, loopHandles, engines, engineVoices, kits, fading, bank, bankCount, bankTotal,
//                             bankBytes, tier, latencyHint, sampleRate, baseLatency, ambienceSources, musicSources, engineBuffered, streamed }
//   context                 the live AudioContext (null before unlock) — tests / debug only
//   tier                    'low' | 'high' audio tier (see AUDIO_TIER below; settings key 'audioQuality': 'auto'|'low'|'high')
//   meter()                 { peak, rms } of the last ~46 ms of the master output (debug HUD, tests)
//   dispose()
//   events: 'audio:unlocked' {} (first time the context runs)
// Voice-over (voice.js / voiceBarks.js; Turkish lines pre-generated offline into assets/voice by tools/voice-gen.mjs):
//   voice(ref, opts?) → handle|null   ref = line id | { speaker, text } | index entry; opts { position?, character?, volume?,
//                                     duck?, key? }. Spatial with position / character, otherwise a dialogue line (music
//                                     ducked). One voice per speaker. handle { duration, playing, pending, stop(fade) }.
//   voices                            { ready, available, count, entry(ref), find(speaker, text), pick(set, tag),
//                                       preload(refs | lines), stopAll(fade?), active, stats() }
//   barks                             ambient world barks (greetings, panic, police, gang): { enabled, stats, last,
//                                       speak(character, tag), voiceSet(character) } → 'voice:bark' { character, tag, id, text }
// The system installs its own gesture listeners (pointerdown / touchend / keydown), so unlock() from other modules
// is welcome but not required; they also recover an iOS 'interrupted' context.
//
// Wave 3 — phone crackle fix (Android WebView reported constant crackling):
//   * the context is created with latencyHint 'playback' on phones (bigger device buffer: no underruns while the
//     GPU / main thread are busy) and the device sample rate (never forced);
//   * no PannerNode / AudioListener automation any more: spatial sounds are Gain + StereoPanner driven from JS
//     (synth.spatialGain), updated at most 20 times per second with smoothed ramps;
//   * ambience beds, loops, the player's engine and the radio / score are rendered OFFLINE (OfflineAudioContext, off the
//     audio thread) into looping / streamed buffers: the live graph is a handful of BufferSources instead of
//     ~130 always-running oscillators / noise sources;
//   * master: limiter-style compressor + safety clipper that is linear below 0.9 (no constant saturation);
//   * low tier (potato / low presets, or settings.audioQuality 'low'): delay-based reverb instead of the convolver,
//     fewer one-shot / AI-engine voices, 24 / 32 kHz music renders.
import { AudioContextClass, OfflineContextClass, createRig, measureMakeup, Patch, silentBuffer, driveCurve, glide, makeImpulse, spatialGain, SpatialOut } from './synth.js';
import { SFX, SFX_NAMES, BANK_ORDER, resolveSfxName, renderSfx, buildSfx } from './sfx.js';
import { LOOPS, LOOP_NAMES, prerenderLoops, loopBuffer } from './loops.js';
import { EngineManager } from './engineSound.js';
import { STATIONS, CUES, createKit } from './music.js';
import { MusicStream } from './musicStream.js';
import { createAmbience, prerenderBeds } from './ambient.js';
import { createVoice } from './voice.js';
import { createBarks } from './voiceBarks.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const noop = () => {};

/** Polyphony budgets per quality preset: [simultaneous world one-shots, spatial AI engine voices, reverb seconds]. */
const BUDGET = { potato: [10, 2, 1.0], low: [12, 3, 1.1], medium: [16, 4, 1.7], high: [20, 5, 1.7], ultra: [20, 5, 1.7] };
const SFX_SLOTS = 20, UI_SLOTS = 6;
const PARAM_DT = 0.05;            // spatial / loop parameter updates: at most 20 per second (smoothed ramps in between)
const IS_MOBILE = typeof navigator !== 'undefined' && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.userAgent || '')));
/** Audio tier for a quality preset (preset.audio.tier from config.js when present) and the user setting. */
function tierFor(q, setting) {
  if (setting === 'low' || setting === 'high') return setting;
  if (q && q.audio && (q.audio.tier === 'low' || q.audio.tier === 'high')) return q.audio.tier;
  const n = q && q.name;
  return n === 'potato' || n === 'low' || (q && q.lowEnd) ? 'low' : 'high';
}
const LOOKAHEAD = 0.3;            // music scheduling horizon (s)
const RADIO_OFF_NAME = 'Radyo kapalı';

// ------------------------------------------------------------------------------------------ one-shot voices
class Shot {
  constructor(slot) { this.slot = slot; this.gen = slot.gen; }
  get playing() { return this.slot.gen === this.gen && this.slot.busy; }
  stop(fadeSec = 0.05) { if (this.playing) this.slot.stop(clamp(num(fadeSec, 0.05), 0.005, 5)); }
  setVolume(v) { if (this.playing) this.slot.setVolume(clamp(num(v, 1), 0, 4)); }
  setPosition(p) { if (this.playing && p) this.slot.setPosition(num(+p.x, NaN), num(+p.y, NaN), num(+p.z, NaN)); }
}

/** Persistent voice: in → SpatialOut (distance gain + stereo pan, or unity / centre) → bus, in → reverb send. */
function createSlot(rig, bus, spatial, listener) {
  const ctx = rig.ctx;
  const g = ctx.createGain(); g.gain.value = 0;
  const send = ctx.createGain(); send.gain.value = 0;
  g.connect(send); if (rig.reverbIn) send.connect(rig.reverbIn);
  let sp = null;
  rig.nodeCount += 2;
  if (spatial) { sp = new SpatialOut(ctx, bus, rig); g.connect(sp.input); } else g.connect(bus);
  const sg = { gain: 0, pan: 0, dist: 0 };
  const slot = {
    gen: 0, busy: false, src: null, patch: null, prio: 0, start: 0, end: 0,
    isSpatial: false, x: 0, y: 0, z: 0, ref: 1, roll: 1,
    release() {
      if (slot.src) { try { slot.src.disconnect(); } catch (err) { /* gone */ } slot.src = null; }
      if (slot.patch) { slot.patch.dispose(); slot.patch = null; }
      slot.busy = false;
    },
    onEnded(e) {
      if (e.target === slot.src) slot.release(); else { try { e.target.disconnect(); } catch (err) { /* gone */ } }
    },
    /** Fade the current sound out; the slot frees itself when the source ends. */
    stop(fade) {
      const t = ctx.currentTime;
      g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, fade / 4);
      if (slot.src) { try { slot.src.stop(t + fade + 0.01); } catch (err) { /* not started */ } }
      slot.end = t + fade + 0.01;
    },
    setVolume(v) { g.gain.setTargetAtTime(v, ctx.currentTime, 0.02); },
    setPosition(x, y, z) { if (slot.isSpatial && x === x && y === y && z === z) { slot.x = x; slot.y = y; slot.z = z; } },
    /** Follow listener / source motion (≤ 20 Hz, smoothed). */
    track(t) {
      if (!sp || !slot.isSpatial) return;
      spatialGain(listener, slot.x, slot.y, slot.z, slot.ref, slot.roll, sg);
      sp.update(sg.gain, sg.pan, t, 0.04);
    },
    /** Level and routing for the next shot. */
    configure(def, volume, when, stolen, x, y, z, isSpatial, sendLevel) {
      const t = ctx.currentTime, gain = g.gain;
      gain.cancelScheduledValues(t);
      if (stolen) { gain.setTargetAtTime(0, t, 0.004); gain.setValueAtTime(volume, when); } else gain.setValueAtTime(volume, t);
      send.gain.cancelScheduledValues(t); send.gain.setValueAtTime(sendLevel, stolen ? when : t);
      slot.isSpatial = isSpatial;
      if (sp) {
        if (isSpatial) {
          slot.x = x; slot.y = y; slot.z = z; slot.ref = def.ref; slot.roll = def.roll;
          spatialGain(listener, x, y, z, def.ref, def.roll, sg);
          sp.snap(sg.gain, sg.pan);
        } else sp.snap(1, 0);
      }
    },
    connectSource(node) { node.connect(g); },
    input: g,
  };
  return slot;
}

// ------------------------------------------------------------------------------------------ loops (virtual handles)
class LoopHandle {
  constructor(owner, name, def) {
    this.owner = owner; this.name = name; this.def = def;
    this.volume = 1; this.pitch = 1; this.x = 0; this.y = 0; this.z = 0; this.spatial = false;
    this.alive = true; this.voice = null; this.dist = 0; this.prevDist = -1; this.doppler = 1; this.quiet = 0; this.want = false;
  }
  setVolume(v) { v = +v; if (v === v) this.volume = clamp(v, 0, 3); }
  setPitch(p) { p = +p; if (p === p) this.pitch = clamp(p, 0.25, 4); }
  setPosition(p) {
    if (!p) { this.spatial = false; return; }
    const x = +p.x, y = +p.y, z = +p.z;
    if (x === x && y === y && z === z) { this.x = x; this.y = y; this.z = z; this.spatial = true; }
  }
  stop(fadeSec = 0.1) {
    if (!this.alive) return;
    this.alive = false;
    this.owner(this, clamp(num(fadeSec, 0.1), 0.01, 10));
  }
}

// ------------------------------------------------------------------------------------------ system
export function createAudio(game) {
  const listener = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0 };
  let ctx = null, rig = null, running = false, everRan = false, hidden = false, paused = false, disposed = false;
  let latencyHint = 'interactive', paramAcc = 0, resumeTimer = 0;
  let makeup = 0, pumpTimer = 0, analyser = null, meterData = null;
  const meterOut = { peak: 0, rms: 0 };
  let budget = BUDGET[game.quality && game.quality.name] || BUDGET.medium;
  const tierSetting = () => { try { return game.settings && game.settings.audioQuality; } catch (err) { return undefined; } };
  let tier = tierFor(game.quality, tierSetting());
  const offs = [];
  const rand = Math.random;

  // ---- one-shot bank
  const bank = {};                       // key → AudioBuffer[] (rendered variants; holes while rendering)
  const bankReady = {};                  // key → number of rendered variants
  const lastAt = {};                     // key → context time of the last start (rate limiting)
  for (const key in SFX) { bank[key] = []; bankReady[key] = 0; lastAt[key] = -100; }
  let bankCount = 0, bankBytes = 0, bankTotal = 0, bankState = 'idle';
  for (const key in SFX) bankTotal += SFX[key].variants;
  let sfxSlots = [], uiSlots = [];

  // Perf (wave 3): the offline renders build their graphs and normalise the buffers on the main thread (tens of ms
  // each on a phone). On the low tier only 2 variants per sound are rendered (the picker already lives with fewer
  // ready variants) and each render waits for an idle slot (requestIdleCallback) and, during play, at least 120 ms.
  const idleWait = () => new Promise((res) => {
    const lowTier = tier === 'low';
    const go = () => (lowTier && typeof requestIdleCallback === 'function' ? requestIdleCallback(() => res(), { timeout: 1500 }) : res());
    if (lowTier && game.mode === 'play') setTimeout(go, 120); else setTimeout(go, 0);
  });
  async function renderBank() {
    bankState = 'rendering';
    let maxVariants = 1;
    for (const key in SFX) maxVariants = Math.max(maxVariants, SFX[key].variants);
    if (tier === 'low') { maxVariants = Math.min(maxVariants, 2); bankTotal = 0; for (const key in SFX) bankTotal += Math.min(SFX[key].variants, maxVariants); }
    // variant 0 of every sound first, so the whole vocabulary is available quickly
    for (let v = 0; v < maxVariants; v++) {
      for (let i = 0; i < BANK_ORDER.length; i++) {
        const key = BANK_ORDER[i], def = SFX[key];
        if (v >= def.variants) continue;
        if (disposed) return;
        let buf = null;
        try { buf = await renderSfx(key, v); } catch (err) { buf = null; }
        if (!buf) { bankState = 'unavailable'; return; }      // no offline rendering here: live synthesis is used instead
        bank[key][bankReady[key]++] = buf;
        bankCount++; bankBytes += buf.length * buf.numberOfChannels * 4;
        await idleWait();                                     // stay out of the way of the frame loop
      }
    }
    bankState = 'ready';
  }
  let readyPromise = null;

  // ---- loops, engines, music, ambience state
  const loops = {};                      // name → LoopHandle[]
  for (let i = 0; i < LOOP_NAMES.length; i++) loops[LOOP_NAMES[i]] = [];
  const graveyard = [];                  // patches / kits fading out: { item, at }
  let ambience = null, ambTimer = 0;
  const env = { sea: 0, city: 0.35, park: 0, night: 0, rain: 0, wind: 2, inCar: 0 };
  let radioKit = null, scoreKit = null, cue = null;

  const engines = new EngineManager({
    get rig() { return running ? rig : null; },
    listener,
    play: (name, opts) => play(name, opts),
    get aiVoices() { return budget[1]; },
    get buffered() { return true; },
  });

  // ---- voice-over (bundled mp3 lines) + world barks
  const voiceSys = createVoice(game, { ctx: () => ctx, rig: () => rig, running: () => running && !disposed, listener });
  let barks = null;

  // ============================================================================ context / unlock
  function applyVolumes() {
    if (!rig) return;
    const s = game.settings || {};
    rig.setVolumes({ master: num(s.masterVolume, 0.9), music: num(s.musicVolume, 0.7), sfx: num(s.sfxVolume, 0.9) });
  }

  function buildRig() {
    rig = createRig(ctx, { makeup: makeup || undefined, reverbSeconds: budget[2], reverb: tier === 'low' ? 'delay' : 'convolver', seed: (rand() * 0x7fffffff) | 0 });
    applyVolumes();
    rig.setPaused(paused);
    sfxSlots = []; uiSlots = [];
    for (let i = 0; i < SFX_SLOTS; i++) sfxSlots.push(createSlot(rig, rig.buses.sfx, true, listener));
    for (let i = 0; i < UI_SLOTS; i++) uiSlots.push(createSlot(rig, rig.buses.ui, false, listener));
    ambience = createAmbience(rig, rig.buses.ambient, { play: (name, opts) => play(name, opts), listener });
    pumpTimer = setInterval(pumpMusic, 90);
  }

  function onState() {
    if (!ctx || disposed) return;
    const now = ctx.state === 'running';
    if (now === running) return;
    running = now;
    if (running) {
      syncMusic();
      if (!everRan) { everRan = true; game.events.emit('audio:unlocked', {}); }
    }
  }

  function unlock() {
    if (disposed || !AudioContextClass) return;
    try {
      if (!ctx) {
        // phones: a larger device buffer ('playback') — the small 'interactive' buffer underruns (crackles) whenever the
        // audio thread is starved by GPU / main-thread work. The device sample rate is used (no forced resampling).
        latencyHint = IS_MOBILE || tier === 'low' ? 'playback' : 'interactive';
        try { ctx = new AudioContextClass({ latencyHint }); } catch (err) { latencyHint = 'default'; ctx = new AudioContextClass(); }
        ctx.onstatechange = onState;
        buildRig();
      }
      if (ctx.state !== 'running' && ctx.state !== 'closed' && !hidden) {
        const p = ctx.resume();
        if (p && typeof p.then === 'function') p.then(onState, noop);
        // iOS only starts the clock after a source was started inside the gesture
        const s = ctx.createBufferSource(); s.buffer = silentBuffer(ctx); s.connect(ctx.destination); s.start(0);
      }
      onState();
    } catch (err) { /* Web Audio refused: stay silent */ }
  }
  const onGesture = () => { if (!running) unlock(); };

  function setHidden(h) {
    hidden = !!h;
    if (!ctx) return;
    try {
      const p = hidden ? ctx.suspend() : (everRan ? ctx.resume() : null);
      if (p && typeof p.then === 'function') p.then(onState, noop);
    } catch (err) { /* closed */ }
  }

  function setPaused(p) {
    paused = !!p;
    if (rig) rig.setPaused(paused);
    voiceSys.setPaused(paused);
  }

  // ============================================================================ one-shots
  function acquire(list, limit, prio) {
    let victim = null;
    for (let i = 0; i < limit; i++) {
      const s = list[i];
      if (!s.busy) return s;
      if (!victim || s.prio < victim.prio || (s.prio === victim.prio && s.start < victim.start)) victim = s;
    }
    return victim && victim.prio <= prio ? victim : null;
  }

  function play(name, opts) {
    if (!running) return null;
    const key = resolveSfxName(name, opts);
    const def = SFX[key];
    if (!def) return null;
    const ui = def.bus === 'ui';
    if (paused && !ui) return null;
    const t = ctx.currentTime;
    let volume = 1, pitch = 1, delay = 0, pos = null;
    if (opts) { volume = clamp(num(opts.volume, 1), 0, 4); pitch = clamp(num(opts.pitch, 1), 0.25, 4); delay = clamp(num(opts.delay, 0), 0, 60); pos = opts.position || null; }
    if (volume <= 0.001) return null;
    let when = t + delay;
    if (when - lastAt[key] < def.gap) return null;

    // spatial set-up: cull beyond the audible range, soften the edge, wetter with distance
    let spatial = false, x = 0, y = 0, z = 0, sendLevel = def.reverb;
    if (pos && !ui) {
      x = +pos.x; y = +pos.y; z = +pos.z;
      if (x === x && y === y && z === z) {
        const dx = x - listener.x, dy = y - listener.y, dz = z - listener.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > def.max) return null;
        spatial = true;
        const edge = (d - def.max * 0.7) / (def.max * 0.3);
        if (edge > 0) volume *= 1 - edge * edge;
        const att = def.ref / (def.ref + def.roll * (Math.max(d, def.ref) - def.ref));
        sendLevel = def.reverb * Math.pow(att, 0.55);
      }
    }
    volume *= 1 + (rand() * 2 - 1) * def.gv;
    pitch *= 1 + (rand() * 2 - 1) * def.pv;

    const slot = ui ? acquire(uiSlots, UI_SLOTS, def.prio) : acquire(sfxSlots, budget[0], def.prio);
    if (!slot) return null;
    const stolen = slot.busy;
    if (stolen) {
      const old = slot.src;
      slot.src = null;                                   // its onended only disconnects it
      if (old) { try { old.stop(t + 0.016); } catch (err) { /* not started */ } }
      if (slot.patch) { slot.patch.dispose(); slot.patch = null; }
      if (when < t + 0.016) when = t + 0.016;
    }
    lastAt[key] = when;
    slot.gen++; slot.busy = true; slot.prio = def.prio; slot.start = when;
    slot.configure(def, volume, when, stolen, x, y, z, spatial, sendLevel);

    const ready = bankReady[key];
    if (ready > 0) {
      const buf = bank[key][ready > 1 ? (rand() * ready) | 0 : 0];
      const src = ctx.createBufferSource();
      src.buffer = buf; src.playbackRate.value = pitch;
      src.onended = slot.onEnded;
      slot.connectSource(src);
      src.start(when);
      slot.src = src; slot.end = when + buf.duration / pitch;
    } else {
      // bank not rendered (yet): synthesise live behind a soft limiter that bounds the level like the bank does
      const patch = new Patch(rig, (rand() * 0x7fffffff) | 0);
      const post = patch.gain(def.level, slot.input);
      const pre = patch.gain(0.6, patch.shaper(driveCurve(1), post));
      buildSfx(patch, key, (rand() * def.variants) | 0, when + 0.002, pre);
      slot.patch = patch; slot.end = when + def.dur;
    }
    return new Shot(slot);
  }

  function sweepSlots(list, t) {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      // live-synthesised shots have no single source to report 'ended'; stopped / stuck sources are reclaimed too
      if (s.busy && t > s.end + (s.patch ? 0 : 0.25)) s.release();
    }
  }

  // ============================================================================ loops
  function loopStopped(h, fade) {
    const list = loops[h.name], i = list.indexOf(h);
    if (i >= 0) { list[i] = list[list.length - 1]; list.pop(); }
    if (h.voice) releaseLoopVoice(h, fade);
  }

  function loop(name, opts) {
    const def = LOOPS[name];
    const h = new LoopHandle(def ? loopStopped : noop, name, def || null);
    if (opts) { h.setVolume(num(opts.volume, 1)); h.setPitch(num(opts.pitch, 1)); if (opts.position) h.setPosition(opts.position); }
    if (def) loops[name].push(h); else h.alive = false;
    return h;
  }

  const _lsp = { gain: 0, pan: 0, dist: 0 };
  function buildLoopVoice(h) {
    const def = h.def;
    const p = new Patch(rig, (rand() * 0x7fffffff) | 0);
    const out = p.gain(0);
    let sp = null;
    if (h.spatial) { sp = new SpatialOut(ctx, rig.buses.sfx, rig); out.connect(sp.input); spatialGain(listener, h.x, h.y, h.z, def.ref, def.roll, _lsp); sp.snap(_lsp.gain, _lsp.pan); } else out.connect(rig.buses.sfx);
    if (def.reverb > 0 && rig.reverbIn) out.connect(p.gain(def.reverb, rig.reverbIn));
    const buf = loopBuffer(h.name);
    let ctl;
    if (buf) {
      // pre-rendered loop: one BufferSource, pitch / doppler through playbackRate (slight per-voice detune for variety)
      const k = 0.98 + rand() * 0.04;
      const src = p.buffer(buf, out, 0, true, rand() * (buf.duration - 0.01));
      src.playbackRate.value = k;
      ctl = { pitch(v, t, tau) { src.playbackRate.setTargetAtTime(v * k, t, tau); } };
    } else ctl = def.build(p, out, p.rand);
    h.voice = { patch: p, out, sp, ctl, spatial: h.spatial, c: new Float32Array([-1, -1]) };
  }

  function releaseLoopVoice(h, fade) {
    const v = h.voice, t = ctx.currentTime;
    h.voice = null;
    v.out.gain.cancelScheduledValues(t);
    v.out.gain.setTargetAtTime(0, t, fade / 4);
    v.patch.dispose(t + fade + 0.05);
    graveyard.push({ item: v.patch, at: t + fade + 0.1, kit: false, sp: v.sp });
  }

  function updateLoops(dt, t, params) {
    for (let k = 0; k < LOOP_NAMES.length; k++) {
      const list = loops[LOOP_NAMES[k]];
      if (list.length === 0) continue;
      const def = LOOPS[LOOP_NAMES[k]];
      let voiced = 0, farthest = null, nearest = null;
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        let d = 0;
        if (h.spatial) { const dx = h.x - listener.x, dy = h.y - listener.y, dz = h.z - listener.z; d = Math.sqrt(dx * dx + dy * dy + dz * dz); }
        if (def.doppler && h.spatial && h.prevDist >= 0 && dt > 1e-4 && Math.abs(d - h.prevDist) < 25) {
          const vr = clamp((d - h.prevDist) / dt, -60, 60);
          h.doppler += (1 / (1 + vr / 343) - h.doppler) * Math.min(1, dt * 6);
        } else if (!h.spatial) h.doppler = 1;
        h.prevDist = d; h.dist = d;
        if (h.volume > 0.003 && d < def.max) h.quiet = 0; else h.quiet += dt;
        h.want = h.quiet < 1.2;                               // keep the voice through short silences (skid on/off)
        if (h.voice && (!h.want || h.voice.spatial !== h.spatial)) releaseLoopVoice(h, 0.08);
        if (h.voice) { voiced++; if (!farthest || d > farthest.dist) farthest = h; } else if (h.want && (!nearest || d < nearest.dist)) nearest = h;
      }
      if (nearest) {
        if (voiced < def.cap) buildLoopVoice(nearest);
        else if (farthest && nearest.dist < farthest.dist * 0.8) releaseLoopVoice(farthest, 0.15);
      }
      if (!params) continue;
      for (let i = 0; i < list.length; i++) {
        const h = list[i], v = h.voice;
        if (!v) continue;
        const edge = clamp((h.dist - def.max * 0.7) / (def.max * 0.3), 0, 1);
        glide(v.out.gain, v.c, 0, def.gain * h.volume * (1 - edge * edge), t, 0.06, 0.02);
        const pitch = h.pitch * h.doppler;
        if (Math.abs(pitch - v.c[1]) > 0.003) { v.c[1] = pitch; v.ctl.pitch(pitch, t, 0.06); }
        if (v.sp) { spatialGain(listener, h.x, h.y, h.z, def.ref, def.roll, _lsp); v.sp.update(_lsp.gain, _lsp.pan, t, 0.06); }
      }
    }
  }

  // ============================================================================ music (radio + score)
  const stationIds = STATIONS.map((s) => s.id);
  const stationName = (id) => { for (let i = 0; i < STATIONS.length; i++) if (STATIONS[i].id === id) return STATIONS[i].name; return RADIO_OFF_NAME; };
  let savedStation;
  try { savedStation = game.save && typeof game.save.get === 'function' ? game.save.get('radio', undefined) : undefined; } catch (err) { savedStation = undefined; }

  function retireKit(kit, seconds) {
    const t = ctx.currentTime;
    kit.fade(t, 0, seconds);
    graveyard.push({ item: kit, at: t + seconds * 1.6 + 0.1, kit: true });
  }
  function startKit(id, isRadio, fadeIn) {
    const form = isRadio ? 1 + ((rand() * 3) | 0) : 0;         // tuning in mid-programme vs. a cue's composed opening
    const seed = (rand() * 0x7fffffff) | 0;
    if (OfflineContextClass) {
      // streamed: rendered ahead offline in whole-bar segments, played back as 1-2 BufferSources
      // low tier: the radio's car-speaker voicing tops out at 7.6 kHz → 24 kHz renders; score cues 32 kHz
      const sr = tier === 'low' ? (isRadio ? 24000 : 32000) : Math.min(48000, ctx.sampleRate);
      const st = new MusicStream(ctx, rig.buses.music, id, { seed, startSection: form, radio: isRadio, sampleRate: sr });
      st.start(ctx.currentTime, fadeIn);
      return st;
    }
    const kit = createKit(rig, id, rig.buses.music, { seed, startSection: form, radio: isRadio });
    const t = ctx.currentTime;
    kit.start(t + 0.03, fadeIn);
    kit.schedule(t + LOOKAHEAD, t);
    return kit;
  }
  /** Reconcile the two decks with what should be audible now. */
  function syncMusic() {
    if (!running) return;
    const radioOn = radio.active && radio.current !== null && cue !== 'finale';
    const wantRadio = radioOn ? radio.current : null, wantScore = radioOn ? null : cue;
    if ((radioKit ? radioKit.id : null) !== wantRadio) {
      if (radioKit) retireKit(radioKit, 0.35);
      radioKit = wantRadio ? startKit(wantRadio, true, 0.5) : null;
    }
    if ((scoreKit ? scoreKit.id : null) !== wantScore) {
      if (scoreKit) retireKit(scoreKit, 1.5);
      scoreKit = wantScore ? startKit(wantScore, false, 1.2) : null;
    }
  }
  function pumpMusic() {
    if (!running) return;
    const t = ctx.currentTime, until = t + LOOKAHEAD;
    if (radioKit) radioKit.schedule(until, t);
    if (scoreKit) scoreKit.schedule(until, t);
    for (let i = 0; i < graveyard.length; i++) if (graveyard[i].kit) graveyard[i].item.schedule(until, t);
  }
  function sweepGraveyard(t) {
    for (let i = graveyard.length - 1; i >= 0; i--) {
      const g = graveyard[i];
      if (t < g.at) continue;
      if (g.kit) g.item.dispose(); else { g.item.disconnect(); if (g.sp) g.sp.disconnect(); }
      graveyard[i] = graveyard[graveyard.length - 1]; graveyard.pop();
    }
  }

  const radio = {
    stations: STATIONS,
    current: stationIds.indexOf(savedStation) >= 0 || savedStation === null ? savedStation : stationIds[0],
    active: false,
    set(id) {
      id = stationIds.indexOf(id) >= 0 ? id : null;
      if (id === radio.current) return;
      radio.current = id;
      try { game.save.set('radio', id); } catch (err) { /* storage is optional */ }
      if (radio.active) play('radio_tune');
      syncMusic();
      game.events.emit('radio:changed', { id, name: stationName(id) });
    },
    next() { const i = radio.current === null ? stationIds.length : stationIds.indexOf(radio.current); radio.set(i + 1 > stationIds.length ? stationIds[0] : (stationIds[i + 1] || null)); },
    prev() { const i = radio.current === null ? stationIds.length : stationIds.indexOf(radio.current); radio.set(i === 0 ? null : stationIds[i - 1]); },
    setActive(on) { on = !!on; if (on === radio.active) return; radio.active = on; syncMusic(); },
  };

  function music(next) {
    next = CUES.indexOf(next) >= 0 ? next : null;
    if (next === cue) return;
    cue = next;
    syncMusic();
  }

  // ============================================================================ listener / ambience
  function setListener(position, forward, up) {
    if (position) { const x = +position.x, y = +position.y, z = +position.z; if (x === x && y === y && z === z) { listener.x = x; listener.y = y; listener.z = z; } }
    if (forward) {
      const x = +forward.x, y = +forward.y, z = +forward.z, l = Math.sqrt(x * x + y * y + z * z);
      if (l > 1e-4 && l < 1e6) { listener.fx = x / l; listener.fy = y / l; listener.fz = z / l; }
    }
    if (up) {
      const x = +up.x, y = +up.y, z = +up.z, l = Math.sqrt(x * x + y * y + z * z);
      if (l > 1e-4 && l < 1e6) { listener.ux = x / l; listener.uy = y / l; listener.uz = z / l; }
    }
  }
  /** Pull the surroundings from world / sky (either may be an absorbing stub). */
  function sampleEnvironment() {
    const world = game.world, sky = game.sky;
    let a = null;
    if (world && !world.isStub && typeof world.ambientAt === 'function') { try { a = world.ambientAt(listener); } catch (err) { a = null; } }
    if (a && typeof a === 'object') { env.sea = clamp(num(a.sea, 0), 0, 1); env.city = clamp(num(a.city, 0), 0, 1); env.park = clamp(num(a.park, 0), 0, 1); }
    if (sky && !sky.isStub) {
      env.night = clamp(num(sky.nightFactor, 0), 0, 1);
      env.rain = clamp(num(sky.rain, 0), 0, 1);
      const w = sky.wind;
      if (w && typeof w === 'object') env.wind = clamp(Math.sqrt(num(w.x, 0) ** 2 + num(w.z, 0) ** 2), 0, 40);
    }
    env.inCar = radio.active ? 1 : 0;
  }

  // ============================================================================ system object
  const audio = {
    get unlocked() { return everRan; },
    get context() { return ctx; },
    get tier() { return tier; },
    unlock, play, loop, setListener, radio, music, setPaused,
    get cue() { return cue; },
    createEngine(def) { return engines.create(def); },
    duck(amount, seconds) { if (rig) rig.duck(num(amount, 0), num(seconds, 1)); },
    voice(ref, opts) { return voiceSys.voice(ref, opts); },
    voices: voiceSys.voices,
    get barks() { return barks; },
    names: SFX_NAMES, loopNames: LOOP_NAMES,
    has(name) { return !!SFX[name]; },
    ready: null,
    stats() {
      let shots = 0, loopVoices = 0, loopHandles = 0;
      for (let i = 0; i < sfxSlots.length; i++) if (sfxSlots[i].busy) shots++;
      for (let i = 0; i < uiSlots.length; i++) if (uiSlots[i].busy) shots++;
      for (let k = 0; k < LOOP_NAMES.length; k++) { const l = loops[LOOP_NAMES[k]]; loopHandles += l.length; for (let i = 0; i < l.length; i++) if (l[i].voice) loopVoices++; }
      let kits = (radioKit ? 1 : 0) + (scoreKit ? 1 : 0), musicSources = 0;
      for (let i = 0; i < graveyard.length; i++) if (graveyard[i].kit) kits++;
      if (radioKit && radioKit.sources !== undefined) musicSources += radioKit.sources;
      if (scoreKit && scoreKit.sources !== undefined) musicSources += scoreKit.sources;
      return {
        state: ctx ? ctx.state : 'locked', nodes: rig ? rig.nodeCount : 0, shots, loopVoices, loopHandles,
        engines: engines.handles.length, engineVoices: engines.voiceCount, kits, fading: graveyard.length,
        bank: bankState, bankCount, bankTotal, bankBytes,
        tier, latencyHint, sampleRate: ctx ? ctx.sampleRate : 0, baseLatency: ctx && ctx.baseLatency !== undefined ? ctx.baseLatency : null,
        ambienceSources: ambience ? ambience.sources : 0, musicSources, engineBuffered: engines.playerBuffered,
        streamed: !!((radioKit && radioKit.sources !== undefined) || (scoreKit && scoreKit.sources !== undefined)),
      };
    },

    meter() {
      meterOut.peak = 0; meterOut.rms = 0;
      if (!running) return meterOut;
      if (!analyser) { analyser = ctx.createAnalyser(); analyser.fftSize = 2048; meterData = new Float32Array(2048); rig.output.connect(analyser); rig.nodeCount++; }
      analyser.getFloatTimeDomainData(meterData);
      let peak = 0, sum = 0;
      for (let i = 0; i < meterData.length; i++) { const v = meterData[i], a = v < 0 ? -v : v; if (a > peak) peak = a; sum += v * v; }
      meterOut.peak = peak; meterOut.rms = Math.sqrt(sum / meterData.length);
      return meterOut;
    },

    init() {
      const ev = game.events;
      offs.push(ev.on('settings:changed', (e) => {
        if (e && (e.key === 'masterVolume' || e.key === 'musicVolume' || e.key === 'sfxVolume')) applyVolumes();
        if (e && e.key === 'audioQuality') tier = tierFor(game.quality, tierSetting());     // takes full effect on the next start
      }));
      offs.push(ev.on('quality:changed', (q) => {
        const next = BUDGET[q && q.name] || BUDGET.medium;
        tier = tierFor(q, tierSetting());
        // the reverb tail length is part of the preset: swap the impulse response when it changes
        if (rig && rig.convolver && next[2] !== budget[2]) { try { rig.convolver.buffer = makeImpulse(ctx, next[2]); } catch (err) { /* keep the old tail */ } }
        budget = next;
      }));
      offs.push(ev.on('app:visibility', (e) => setHidden(e && e.hidden)));
      offs.push(ev.on('game:paused', (e) => setPaused(e && e.paused)));
      offs.push(ev.on('player:enterVehicle', () => radio.setActive(true)));
      offs.push(ev.on('player:exitVehicle', () => radio.setActive(false)));
      if (typeof window !== 'undefined' && AudioContextClass) {
        const o = { capture: true, passive: true };
        for (const type of ['pointerdown', 'touchend', 'keydown']) {
          window.addEventListener(type, onGesture, o);
          offs.push(() => window.removeEventListener(type, onGesture, o));
        }
      }
      voiceSys.load();
      barks = createBarks(game, audio);
      barks.init();
      // background work that needs no user gesture: compressor make-up calibration, then the one-shot bank
      // then the always-needed loops (ambience beds, sustained loops), then the one-shot bank — one render at a time
      audio.ready = measureMakeup()
        .then((m) => { makeup = m; if (rig) rig.setMakeup(m); })
        .then(() => (OfflineContextClass ? prerenderBeds() : null))
        .then(() => (OfflineContextClass ? prerenderLoops() : null))
        .then(renderBank)
        .catch(() => { bankState = 'unavailable'; });
    },

    /** Runs every frame, also while paused: context housekeeping, listener, loops, music, ambience. */
    frameUpdate(realDt) {
      if (!ctx) return;
      if ((ctx.state === 'running') !== running) onState();
      if (!running) {
        // interrupted (phone call, audio focus loss, Android WebView pause) while visible: retry resume about once a second
        if (everRan && !hidden && !paused && ctx.state !== 'closed' && (resumeTimer -= realDt) <= 0) {
          resumeTimer = 1;
          try { const p = ctx.resume(); if (p && p.then) p.then(onState, noop); } catch (err) { /* needs a gesture */ }
        }
        return;
      }
      const t = ctx.currentTime;
      paramAcc += realDt;
      const params = paramAcc >= PARAM_DT;
      if (params) paramAcc = Math.min(paramAcc - PARAM_DT, PARAM_DT);
      sweepSlots(sfxSlots, t); sweepSlots(uiSlots, t);
      if (params) { for (let i = 0; i < sfxSlots.length; i++) if (sfxSlots[i].busy) sfxSlots[i].track(t); voiceSys.update(t); }
      sweepGraveyard(t);
      updateLoops(realDt, t, params);
      pumpMusic();
      if (!paused && ambience) {
        ambTimer -= realDt;
        if (ambTimer <= 0) { ambTimer = 0.2; sampleEnvironment(); }
        ambience.update(realDt, t, env);
      }
    },
    /** Simulated frames only: world voice barks (reads peds / npcs / player state). */
    update(dt) { if (barks && running) barks.update(dt); },
    /** Simulated frames only: engines (vehicles have written their state during update). */
    lateUpdate(dt) { if (dt > 0) engines.update(dt); },

    dispose() {
      if (disposed) return;
      disposed = true; running = false;
      for (let i = 0; i < offs.length; i++) { try { offs[i](); } catch (err) { /* already removed */ } }
      offs.length = 0;
      if (pumpTimer) clearInterval(pumpTimer);
      engines.reset();
      voiceSys.dispose(); if (barks) barks.dispose();
      for (let k = 0; k < LOOP_NAMES.length; k++) loops[LOOP_NAMES[k]].length = 0;
      if (ctx) { ctx.onstatechange = null; try { const p = ctx.close(); if (p && p.catch) p.catch(noop); } catch (err) { /* closed */ } }
    },
  };
  return audio;
}
