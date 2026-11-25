// Voice-over playback: pre-generated Turkish speech (ElevenLabs, made OFFLINE by tools/voice-gen.mjs) bundled as
// assets/voice/<id>.mp3 + assets/voice/index.json. No API key or network service is used at runtime.
//
// createVoice(game, host) — used by audio.js (host = { ctx(), rig(), running() }); exposed as
//   game.audio.voice(ref, opts?) → handle | null
//       ref   line id (8 hex) | { speaker, text } (exact text as written in the story data) | index entry
//       opts  { position?: Vector3-like (spatial, static), character?: Character (spatial, follows its head),
//               volume?=1, duck?: 0..1 (music ducking while speaking; default 0.6 non-spatial, 0.25 spatial),
//               key?: string (exclusivity key; default character.id or the speaker) }
//       Non-spatial (no position / character) = cutscene / phone / radio line. One voice per speaker (key) at a time:
//       a new line for the same key stops the previous one. Returns null when the line has no voice file, the
//       voice index is unavailable (single-file build, offline) or audio is still locked — callers keep subtitles.
//       handle { id, speaker, text, duration (s, from the index), playing, pending (still loading), done, stop(fade=0.08) }
//   game.audio.voices  { ready: Promise<bool>, available, count, entry(ref), find(speaker, text), pick(speaker, tag) → entry|null,
//                        preload(refs | [{ who|speaker, text }]), stopAll(fade?), active (live voice count), stats() }
// Routing: voice gain → (SpatialOut: distance gain + stereo pan from JS, no PannerNode) → sfx bus (follows the SFX volume
// and the world pause fade). Starts / stops use short linear ramps (no clicks). While the game is paused
// voices are suspended and resume from the same offset. Decoded buffers are cached (LRU, ≤ CACHE_SECONDS of audio).
import { SpatialOut, spatialGain } from './synth.js';

const CACHE_SECONDS = 80;
/** Dialogue level into the sfx bus. Was 1.7 (+4.6 dB): loud lines were pushed into the master clipper (distortion). */
const DIALOGUE_GAIN = 1.5, SPATIAL_GAIN = 1.65; // NPC voices were too quiet on phones
const MAX_VOICES = 6;
const BASE = 'assets/';

const num = (v, d) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const noop = () => {};

const _sg = { gain: 0, pan: 0, dist: 0 };

export function createVoice(game, host) {
  const byId = new Map(), byKey = new Map(), bySet = new Map();
  const buffers = new Map();        // id → { buf: AudioBuffer|null, promise, used }
  let cachedSeconds = 0;
  const active = [];                // live Voice objects
  let available = false, paused = false;
  let readyResolve = noop;
  const ready = new Promise((r) => { readyResolve = r; });

  async function load() {
    try {
      const assets = game.assets;
      if (assets && assets.ready) await assets.ready;
      const man = assets && assets.available && assets.manifest;
      if (!man || !man.voice) { readyResolve(false); return; }
      const res = await fetch(BASE + (man.voice.index || 'voice/index.json'), { cache: 'no-cache' });
      if (!res.ok) { readyResolve(false); return; }
      const idx = await res.json();
      for (const id in idx) {
        const e = idx[id];
        if (!e || typeof e.file !== 'string' || typeof e.text !== 'string') continue;
        const entry = { id, file: e.file, speaker: String(e.speaker || ''), text: e.text, duration: num(e.duration, 1.5), tag: e.tag || null };
        byId.set(id, entry);
        byKey.set(entry.speaker + '\n' + entry.text, entry);
        if (entry.tag) {
          const k = entry.speaker + '|' + entry.tag;
          if (!bySet.has(k)) bySet.set(k, []);
          bySet.get(k).push(entry);
        }
      }
      available = byId.size > 0;
      readyResolve(available);
    } catch (err) { available = false; readyResolve(false); }
  }

  function entry(ref) {
    if (!ref) return null;
    if (typeof ref === 'string') return byId.get(ref) || null;
    if (ref.id && byId.has(ref.id) && ref.file) return ref;
    const sp = ref.speaker != null ? ref.speaker : ref.who;
    if (sp == null || typeof ref.text !== 'string') return null;
    return byKey.get(sp + '\n' + ref.text) || null;
  }
  const lastPick = new Map();
  function pick(speaker, tag) {
    const list = bySet.get(speaker + '|' + tag);
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    const key = speaker + '|' + tag, prev = lastPick.get(key);
    let e = list[(Math.random() * list.length) | 0];
    if (e === prev) e = list[(list.indexOf(e) + 1) % list.length];
    lastPick.set(key, e);
    return e;
  }

  // ---- buffers (fetch + decode on demand, LRU by decoded seconds)
  function evict() {
    if (cachedSeconds <= CACHE_SECONDS) return;
    const list = [];
    for (const [id, b] of buffers) if (b.buf) list.push([id, b]);
    list.sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < list.length && cachedSeconds > CACHE_SECONDS; i++) {
      const [id, b] = list[i];
      let inUse = false;
      for (let k = 0; k < active.length; k++) if (active[k].buf === b.buf) inUse = true;
      if (inUse) continue;
      cachedSeconds -= b.buf.duration; buffers.delete(id);
    }
  }
  function ensure(e) {
    let b = buffers.get(e.id);
    if (b) { b.used = performance.now(); return b; }
    const ctx = host.ctx();
    if (!ctx) return null;
    b = { buf: null, promise: null, used: performance.now(), failed: false };
    buffers.set(e.id, b);
    b.promise = fetch(BASE + e.file)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('voice ' + r.status))))
      .then((ab) => new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.catch) p.catch(rej); }))
      .then((buf) => { b.buf = buf; cachedSeconds += buf.duration; evict(); return buf; })
      .catch(() => { b.failed = true; return null; });
    return b;
  }
  function preload(refs) {
    if (!available || !host.ctx() || !refs) return;
    for (let i = 0; i < refs.length; i++) { const e = entry(refs[i]); if (e) ensure(e); }
  }

  // ---- voices
  class Voice {
    constructor(e, o) {
      this.id = e.id; this.speaker = e.speaker; this.text = e.text; this.duration = e.duration;
      this.key = o.key; this.character = o.character || null; this.spatial = !!(o.character || o.position);
      this.volume = Math.max(0, num(o.volume, 1)); this.duckAmount = num(o.duck, this.spatial ? 0.25 : 0.6);
      this.buf = null; this.src = null; this.gain = null; this.panner = null;
      this.startAt = 0; this.offset = 0; this.pending = true; this.done = false; this.requested = performance.now();
      this.pos = o.position ? { x: num(+o.position.x, 0), y: num(+o.position.y, 1.6), z: num(+o.position.z, 0) } : null;
    }
    get playing() { return !this.done; }
    stop(fade = 0.08) {
      if (this.done) return;
      this.done = true; this.pending = false;
      const ctx = host.ctx();
      if (this.src && ctx) {
        const t = ctx.currentTime, f = Math.max(0.01, num(fade, 0.08));
        try {
          const g = this.gain.gain;
          if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { const v = g.value; g.cancelScheduledValues(t); g.setValueAtTime(v, t); }
          g.linearRampToValueAtTime(0, t + f); this.src.stop(t + f + 0.01);
        } catch (err) { this.release(); }
      } else this.release();
      if (!this.spatial && this.duckAmount > 0) { const rig = host.rig(); if (rig && rig.duck) rig.duck(this.duckAmount, 0.15); }
    }
    release() {
      if (this.src) { this.src.onended = null; try { this.src.disconnect(); } catch (err) { /* gone */ } this.src = null; }
      if (this.gain) { try { this.gain.disconnect(); } catch (err) { /* gone */ } this.gain = null; }
      if (this.panner) { this.panner.disconnect(); this.panner = null; }
      this.done = true;
      const i = active.indexOf(this);
      if (i >= 0) active.splice(i, 1);
    }
    /** (Re)start the source at this.offset. */
    start() {
      const ctx = host.ctx(), rig = host.rig();
      if (!ctx || !rig || !this.buf || this.done) return;
      const t = ctx.currentTime;
      if (!this.gain) {
        this.gain = ctx.createGain();
        if (this.spatial) {
          this.panner = new SpatialOut(ctx, rig.buses.sfx);
          this.gain.connect(this.panner.input);
          this.place(t, true);
        } else this.gain.connect(rig.buses.sfx);
      }
      const g = this.gain.gain;
      g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime((this.spatial ? SPATIAL_GAIN : DIALOGUE_GAIN) * this.volume, t + 0.02);
      const src = ctx.createBufferSource();
      src.buffer = this.buf; src.connect(this.gain);
      src.onended = () => { if (this.src === src) { this.release(); } };
      src.start(t, Math.min(this.offset, Math.max(0, this.buf.duration - 0.01)));
      this.src = src; this.startAt = t - this.offset; this.pending = false;
      if (this.duckAmount > 0 && rig.duck) rig.duck(this.duckAmount, Math.max(0.2, this.buf.duration - this.offset));
    }
    suspend() {
      const ctx = host.ctx();
      if (!this.src || !ctx) return;
      this.offset = ctx.currentTime - this.startAt;
      const s = this.src; this.src = null; s.onended = null;
      try { s.stop(); s.disconnect(); } catch (err) { /* gone */ }
    }
    place(t, snap) {
      if (!this.panner || !host.listener) return;
      let x, y, z;
      const c = this.character;
      if (c && c.position) { x = c.position.x; y = c.position.y + 1.6; z = c.position.z; } else if (this.pos) { x = this.pos.x; y = this.pos.y; z = this.pos.z; } else return;
      if (!(x === x && y === y && z === z)) return;
      spatialGain(host.listener, x, y, z, 2.5, 1.1, _sg);
      const gain = _sg.dist > 200 ? 0 : _sg.gain;
      if (snap) this.panner.snap(gain, _sg.pan); else this.panner.update(gain, _sg.pan, t, 0.05);
    }
  }

  function voice(ref, opts) {
    try {
      if (!available) return null;
      const e = entry(ref);
      if (!e || !host.ctx() || !host.running()) return null;
      const o = opts || {};
      const ch = o.character || null;
      const key = o.key || (ch && ch.id != null ? 'ch:' + ch.id : 'sp:' + e.speaker);
      for (let i = active.length - 1; i >= 0; i--) if (active[i].key === key) active[i].stop(0.06);
      if (active.length >= MAX_VOICES) {
        // drop the oldest spatial bark first, else the oldest voice
        let victim = null;
        for (let i = 0; i < active.length; i++) if (active[i].spatial) { victim = active[i]; break; }
        (victim || active[0]).stop(0.05);
      }
      const v = new Voice(e, { ...o, key });
      active.push(v);
      const b = ensure(e);
      if (!b) { v.release(); return null; }
      if (b.buf) { v.buf = b.buf; if (!paused) v.start(); }
      else if (b.failed) { v.release(); return null; }
      else {
        b.promise.then((buf) => {
          if (v.done) return;
          if (!buf) { v.release(); return; }
          // a world bark that arrives too late is pointless
          if (v.spatial && performance.now() - v.requested > 1200) { v.release(); return; }
          v.buf = buf;
          if (!paused) v.start();
        });
      }
      return v;
    } catch (err) { return null; }
  }

  function setPaused(p) {
    p = !!p;
    if (p === paused) return;
    paused = p;
    for (let i = 0; i < active.length; i++) {
      const v = active[i];
      if (paused) v.suspend(); else if (v.buf && !v.done) v.start();
    }
  }

  /** ≤ 20 Hz from audio.frameUpdate: spatial voices follow their speaker and the listener. */
  function update(t) {
    for (let i = 0; i < active.length; i++) if (active[i].spatial && active[i].src) active[i].place(t, false);
  }

  function stopAll(fade) { for (let i = active.length - 1; i >= 0; i--) active[i].stop(fade); }

  const voices = {
    ready, entry, pick, preload, stopAll,
    find(speaker, text) { return byKey.get(speaker + '\n' + text) || null; },
    get available() { return available; },
    get count() { return byId.size; },
    get active() { return active.length; },
    list: active,
    stats() { return { available, count: byId.size, active: active.length, cached: buffers.size, cachedSeconds: +cachedSeconds.toFixed(1) }; },
  };
  return { voice, voices, load, setPaused, update, dispose() { stopAll(0.01); } };
}
