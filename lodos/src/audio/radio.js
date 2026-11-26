// Car radio (San Andreas style) — createRadio(game, host); used by audio.js as game.audio.radio.
//
// Stations (radioData.js): 7 music / talk stations + the police scanner (police vehicles only). Each station is a
// "live" broadcast: its programme (songs, DJ intros / outros, jingles, ad breaks, news, talk) is laid out on a
// station timeline that runs on the wall clock whether anyone listens or not, so tuning away and back continues
// where the broadcast is now. Songs are either procedural (music.js styles rendered ahead offline by MusicStream) or
// recorded (Kevin MacLeod, CC BY 4.0; assets/radio/<track>/<nn>.mp3 in ~20 s pieces — tools/radio-gen.mjs) streamed
// piece by piece: one piece is fetched + decoded (into a 24 kHz OfflineAudioContext: ~1.9 MB PCM) shortly before it
// is needed, so a potato phone never holds a whole song in memory. Talk, adverts and news are TEXT: they are emitted
// as radio captions over a quiet music bed (no TTS); jingles and scanner chatter are synthesised offline.
//
// API (contract: stations, current, set(id|null), next(), prev(), setActive(bool); 'radio:changed' { id, name })
//   stations                 [{ id, name, freq, genre, dj, color }] the regular stations (no scanner)
//   list()                   stations selectable now (+ 'telsiz' in a police vehicle)
//   current, active, audible (bool: something is on air: in a car, or a parked car's radio nearby)
//   parked                   bool: the player left the car and its stereo keeps playing (spatial, muffled)
//   vehicle                  the vehicle whose radio is in use (or null)
//   nowPlaying()             { station, kind, title, artist, offset, duration } | null
//   station(id)              station data | null
//   stats()                  { tuned, item, parts, chunkCache, chunksLoaded, indexTracks, captions, parked, volume }
//   events: 'radio:changed' { id, name, freq, genre, color, dj } · 'radio:caption' { id, station, color, who, text,
//           seconds, kind: 'dj'|'song'|'ident'|'ad'|'news'|'talk'|'scanner' } (shown by ui/hudRadio.js)
// The radio follows 'player:enterVehicle' / 'player:exitVehicle' itself: per-vehicle station memory (police cars
// start on the scanner, the city bus on the talk station, other new vehicles on the last station the player chose —
// saved as game.save 'radio'), parked-car stereo after leaving the car (fades with distance, stops ~40 m away).
// Volume: settings.radioVolume (0..1, default 0.8) — independent of the score's musicVolume. Ducks under voiced
// dialogue (shared duck stage) and cutscenes; the score cue 'finale' overrides the radio.
// host (from audio.js): { ctx(), rig(), running(), tier(), play(name), cue(), listener }
import { MusicStream } from './musicStream.js';
import { createKit } from './music.js';
import { OfflineContextClass, newOfflineContext, renderOffline, spatialGain, BUS_TRIM, mulberry, hashString, driveCurve } from './synth.js';
import {
  RADIO_STATIONS, ADS, NEWS, NEWS_CRIME, TRAFFIC, WEATHER, TALK, SCANNER_CALM, SCANNER_HOT, WEATHER_PHRASE, WANTED_PHRASE,
  NEWS_ANCHOR, GEN_SONGS,
} from './radioData.js';

const RADIO_OFF_NAME = 'Radyo kapalı';
const BASE = 'assets/radio/';
const REC_GAIN = 1.9;             // recorded tracks (-17 LUFS mono) vs. the procedural kits' level on the same bus (measured: tests/harness/radio_live.js)
const BED_GAIN = 0.3;             // music bed under talk / adverts / news
const JINGLE_GAIN = 2.2;
const SCANNER_GAIN = 0.9;
const PREFETCH = 7;               // s: fetch + decode the next piece this long before it is due
const CACHE_MAX = 4;              // decoded pieces kept (LRU)
const PARK_MAX = 40;              // m: a parked car's stereo stops beyond this distance
const LOGIC_DT = 0.1;
const DEFAULT_VOLUME = 0.8;

const num = (v, d) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const perceptual = (v) => { v = clamp(num(v, 0), 0, 1); return v * v; };
const noop = () => {};
const readTime = (text) => clamp(1.4 + String(text).length * 0.058, 2.6, 8.5);

/** Station timeline: items laid end to end, repeating every `length` seconds. */
class Program {
  constructor(st, index, rng) {
    this.st = st; this.items = []; this.length = 0;
    const tracks = index ? index.tracks : null;
    const pick = (list) => list[Math.floor(rng() * list.length)];
    const push = (item) => { item.start = this.length; this.length += item.dur; this.items.push(item); };
    const lines = (list, who, t0 = 0.5, gap = 0.35) => {
      const caps = []; let t = t0;
      for (const l of list) {
        const w = Array.isArray(l) ? l[0] : who, text = Array.isArray(l) ? l[1] : l;
        const d = readTime(text);
        caps.push({ at: t, who: w, text, dur: d, kind: null });
        t += d + gap;
      }
      return { caps, end: t };
    };
    const ident = () => {
      const { caps } = lines([pick(st.idents)], st.name, 0.2);
      caps[0].kind = 'ident';
      push({ kind: 'jingle', dur: 3.4, caps });
    };
    const breakItem = (withNews) => {
      const caps = []; let t = 0.6;
      const nAds = st.ads > 0 ? 1 + Math.floor(rng() * st.ads) : 0;
      for (let i = 0; i < nAds; i++) {
        const r = lines(pick(ADS), 'Spiker', t);
        for (const c of r.caps) { c.kind = 'ad'; caps.push(c); }
        t = r.end + 0.9;
      }
      if (withNews) {
        const news = ['{istasyon} haberleri. Saat {saat}.', '{haber}', pick(NEWS), pick(TRAFFIC), pick(WEATHER)];
        const r = lines(news, NEWS_ANCHOR, t);
        for (const c of r.caps) { c.kind = 'news'; caps.push(c); }
        t = r.end + 0.6;
      }
      if (caps.length) push({ kind: withNews ? 'news' : 'ads', bed: st.bed, dur: t, caps });
    };
    const songs = st.music;
    if (!songs || songs.length === 0) return;
    for (let pass = 0; pass < 3; pass++) {
      const order = songs.slice();
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
      for (let k = 0; k < order.length; k++) {
        const e = order[k];
        if (k % 2 === 0) ident();
        if (e.talk) {
          const segs = [];
          for (let i = 0; i < e.talk; i++) segs.push(...pick(TALK), ['', '']);
          const r = lines(segs.filter((s) => s[1]), st.dj, 0.6, 0.5);
          for (const c of r.caps) c.kind = 'talk';
          push({ kind: 'talk', bed: st.bed, dur: r.end + 0.8, caps: r.caps });
          continue;
        }
        const tr = e.rec && tracks ? tracks[e.rec] : null;
        const item = { kind: 'song', dur: 0, caps: [] };
        if (tr) {
          item.rec = e.rec; item.dur = tr.duration + 0.4; item.title = tr.title; item.artist = 'Kevin MacLeod';
          item.credit = `${tr.title} — Kevin MacLeod (incompetech.com) · CC BY 4.0`;
        } else {
          item.gen = e.gen || st.fallback; item.dur = 150 + rng() * 60;
          const pool = GEN_SONGS[item.gen] || GEN_SONGS.lodos;
          item.title = pick(pool.titles); item.artist = pick(pool.artists);
          item.credit = `${item.title} — ${item.artist}`;
        }
        // DJ over the intro, then the song credit; sometimes an outro over the last bars
        let t = 1.2;
        if (st.intros.length && rng() < 0.75) {
          const text = pick(st.intros), d = readTime(text);
          item.caps.push({ at: t, who: st.dj, text, dur: d, kind: 'dj' });
          t += d + 0.3;
        }
        item.caps.push({ at: t, who: '♪', text: item.credit, dur: 4.5, kind: 'song' });
        if (st.outros.length && rng() < 0.45 && item.dur > 60) {
          const text = pick(st.outros), d = readTime(text);
          item.caps.push({ at: item.dur - d - 1.5, who: st.dj, text, dur: d, kind: 'dj' });
        }
        push(item);
        if (k % 2 === 1 && (st.ads > 0 || st.news > 0)) breakItem(rng() < st.news);
      }
    }
  }
  /** Index of the item on air at programme time t (0 ≤ t < length). */
  indexAt(t) {
    const it = this.items;
    let lo = 0, hi = it.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (it[mid].start <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }
}

export function createRadio(game, host) {
  const ev = game.events;
  const stations = RADIO_STATIONS.filter((s) => !s.police).map((s) => Object.freeze({ id: s.id, name: s.name, freq: s.freq, genre: s.genre, dj: s.dj, color: s.color }));
  const byId = new Map();
  for (const s of RADIO_STATIONS) byId.set(s.id, s);
  const regularIds = stations.map((s) => s.id);

  let saved;
  try { saved = game.save && typeof game.save.get === 'function' ? game.save.get('radio', undefined) : undefined; } catch (err) { saved = undefined; }
  let lastChoice = regularIds.indexOf(saved) >= 0 || saved === null ? saved : regularIds[0];

  // ---- timeline
  const epoch = Math.random() * 7200;
  const clock = () => epoch + (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  const phaseShift = new Map();     // debug / tests: extra programme offset per station (s)
  const phaseOf = (id) => (hashString('phase:' + id) % 100000) / 100000;
  const progTime = (id, prog, t) => { const x = (t + phaseOf(id) * prog.length + (phaseShift.get(id) || 0)) % prog.length; return x < 0 ? x + prog.length : x; };
  const programs = new Map();
  let index = null, indexState = 'idle';      // 'idle' | 'loading' | 'ready' | 'none'
  function loadIndex() {
    if (indexState !== 'idle') return;
    indexState = 'loading';
    const done = (idx) => { index = idx && idx.tracks ? idx : null; indexState = index ? 'ready' : 'none'; programs.clear(); };
    const timer = setTimeout(() => { if (indexState === 'loading') done(null); }, 6000);
    try {
      fetch(BASE + 'index.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { clearTimeout(timer); if (indexState === 'loading') done(j); }, () => { clearTimeout(timer); if (indexState === 'loading') done(null); });
    } catch (err) { clearTimeout(timer); done(null); }
  }
  function programOf(st) {
    let p = programs.get(st.id);
    if (!p) { p = new Program(st, index, mulberry(hashString('prog:' + st.id))); programs.set(st.id, p); }
    return p;
  }

  // ---- token filling (game state → text)
  function district() {
    try {
      const L = host.listener, w = game.world;
      const d = w && typeof w.districtAt === 'function' ? w.districtAt(L.x, L.z) : null;
      return d && d.name ? d.name : 'şehir merkezi';
    } catch (err) { return 'şehir merkezi'; }
  }
  const wantedLevel = () => { try { return clamp(Math.round(num(game.wanted && game.wanted.level, 0)), 0, 5); } catch (err) { return 0; } };
  function clockText() {
    let h = num(game.sky && game.sky.timeOfDay, 12);
    h = ((h % 24) + 24) % 24;
    const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return `${hh < 10 ? '0' : ''}${hh}.${mm < 10 ? '0' : ''}${mm}`;
  }
  function weatherText() {
    const w = game.sky && typeof game.sky.weather === 'string' ? game.sky.weather : 'clear';
    if (w === 'clear' && num(game.sky && game.sky.nightFactor, 0) > 0.5) return WEATHER_PHRASE.clearNight;
    return WEATHER_PHRASE[w] || WEATHER_PHRASE.clear;
  }
  function fill(text, st) {
    if (text.indexOf('{') < 0) return text;
    return text.replace(/\{(\w+)\}/g, (m, k) => {
      switch (k) {
        case 'saat': return clockText();
        case 'hava': return weatherText();
        case 'semt': return district();
        case 'yildiz': return String(wantedLevel());
        case 'aranan': return WANTED_PHRASE[wantedLevel()];
        case 'haber': { const lv = wantedLevel(); return lv > 0 ? fill(NEWS_CRIME[Math.floor(Math.random() * NEWS_CRIME.length)], st) : NEWS[Math.floor(Math.random() * NEWS.length)]; }
        case 'istasyon': return st ? st.name : '';
        case 'frekans': return st ? st.freq : '';
        case 'dj': return st ? st.dj : '';
        default: return m;
      }
    });
  }

  // ---- output chain: deck → muffle (parked) → volume (settings + cutscene) → gain + pan (parked spatial) → duck stage
  let out = null;          // { deck, muffle, vol, sp: { g, p } }
  function ensureOut() {
    if (out) return out;
    const ctx = host.ctx(), rig = host.rig();
    if (!ctx || !rig || !rig.duckGain) return null;
    const deck = ctx.createGain();
    const muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 18000; muffle.Q.value = 0.6;
    const vol = ctx.createGain(); vol.gain.value = volumeTarget();
    const g = ctx.createGain(); g.gain.value = 1;
    const p = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    // bass boost (gameplay/modShop.js "Bas" upgrade: vehicle.bassBoost) — a low shelf whose gain follows the radio volume
    const bass = ctx.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 130; bass.gain.value = 0;
    deck.connect(bass); bass.connect(muffle); muffle.connect(vol); vol.connect(g);
    if (p) { g.connect(p); p.connect(rig.duckGain); } else g.connect(rig.duckGain);
    out = { deck, bass, muffle, vol, g, p, lastVol: vol.gain.value, lastG: 1, lastPan: 0, lastMuffle: 18000, lastBass: 0 };
    return out;
  }
  let cutDuck = 1;
  function volumeTarget() {
    const s = game.settings || {};
    return perceptual(num(s.radioVolume, DEFAULT_VOLUME)) * BUS_TRIM.music * cutDuck;
  }
  function applyVolume(tau = 0.08) {
    if (!out) return;
    const v = volumeTarget();
    if (Math.abs(v - out.lastVol) < 1e-4) return;
    out.lastVol = v;
    const ctx = host.ctx();
    out.vol.gain.setTargetAtTime(v, ctx.currentTime, tau);
  }

  // ---- recorded pieces: fetch + decode on demand, small LRU
  const cache = new Map();      // key → { promise, buf }
  let decodeCtx = null, chunksLoaded = 0;
  function decoder() {
    if (decodeCtx) return decodeCtx;
    const sr = index && index.sampleRate ? index.sampleRate : 24000;
    decodeCtx = OfflineContextClass ? newOfflineContext(1, 1, sr) : null;
    return decodeCtx || host.ctx();
  }
  function decode(ab) {
    const dc = decoder();
    return new Promise((res, rej) => {
      try {
        const p = dc.decodeAudioData(ab, res, rej);
        if (p && typeof p.then === 'function') p.then(res, rej);
      } catch (err) { rej(err); }
    });
  }
  function loadChunk(track, i) {
    const key = track + '/' + i;
    let e = cache.get(key);
    if (e) { cache.delete(key); cache.set(key, e); return e.promise; }       // LRU touch
    e = { promise: null, buf: null };
    e.promise = fetch(BASE + track + '/' + String(i).padStart(2, '0') + '.mp3')
      .then((r) => { if (!r.ok) throw new Error('radio chunk ' + r.status); return r.arrayBuffer(); })
      .then(decode)
      .then((b) => { e.buf = b; chunksLoaded++; return b; });
    e.promise.catch(() => cache.delete(key));
    cache.set(key, e);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return e.promise;
  }

  /** Recorded song player: schedules ~20 s pieces back to back (linear cross-fade over the overlap). */
  class RecPart {
    constructor(track, offset, startClock) {
      const ctx = host.ctx();
      this.ctx = ctx; this.track = track; this.info = index.tracks[track];
      this.chunk = index.chunk; this.ov = index.overlap; this.n = this.info.chunks;
      this.out = ctx.createGain(); this.out.gain.value = REC_GAIN; this.out.connect(out.deck);
      this.t0 = -1; this.next = 0; this.loading = false; this.failed = false; this.disposed = false;
      this.srcs = [];
      this.startClock = startClock; this.offset0 = offset;
      const first = Math.max(0, Math.min(this.n - 1, Math.floor(offset / this.chunk)));
      this._load(first, true);
    }
    _load(i, first) {
      this.loading = true;
      loadChunk(this.track, i).then((buf) => {
        this.loading = false;
        if (this.disposed) return;
        if (first) {
          const offs = this.offset0 + (clock() - this.startClock);       // live position by now
          this.t0 = this.ctx.currentTime + 0.03 - offs;
        }
        this._schedule(i, buf);
        this.next = i + 1;
      }, () => { this.loading = false; this.failed = true; });
    }
    _schedule(i, buf) {
      const ctx = this.ctx, now = ctx.currentTime, C = this.chunk, OV = this.ov;
      const a = i === 0 ? 0 : i * C - OV;
      let when = this.t0 + a, offs = 0;
      if (when < now + 0.01) { offs = now + 0.01 - when; when = now + 0.01; }
      if (offs >= buf.duration - 0.02) return;
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buf; src.connect(g); g.connect(this.out);
      const startT = this.t0 + a;
      if (offs > 0) { g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(1, when + 0.03); }      // joined mid-piece: no click
      else if (i > 0) { g.gain.setValueAtTime(0, startT); g.gain.linearRampToValueAtTime(1, startT + OV); }   // cross-fade in
      if (i < this.n - 1) {
        const e = this.t0 + (i + 1) * C;
        if (e - OV > when + 0.03) { g.gain.setValueAtTime(1, e - OV); g.gain.linearRampToValueAtTime(0, e); }
      }
      src.onended = () => {
        try { src.disconnect(); g.disconnect(); } catch (err) { /* gone */ }
        const k = this.srcs.indexOf(src); if (k >= 0) { this.srcs[k] = this.srcs[this.srcs.length - 1]; this.srcs.pop(); }
      };
      src.start(when, offs);
      this.srcs.push(src);
    }
    /** Pump: fetch the next piece ahead of time. Returns false when the play head drifted (suspended context). */
    pump(now, expectedOffset) {
      if (this.disposed || this.failed || this.t0 < 0) return true;
      if (Math.abs((now - this.t0) - expectedOffset) > 2.5) return false;
      if (!this.loading && this.next < this.n && this.t0 + this.next * this.chunk - now < PREFETCH) this._load(this.next, false);
      return true;
    }
    get sources() { return this.srcs.length; }
    stop(fade) {
      if (this.disposed) return;
      this.disposed = true;
      const t = this.ctx.currentTime, gg = this.out.gain;
      gg.cancelScheduledValues(t); gg.setValueAtTime(gg.value, t); gg.linearRampToValueAtTime(0, t + fade);
      const srcs = this.srcs.slice(), o = this.out;
      setTimeout(() => {
        for (const s of srcs) { s.onended = null; try { s.stop(); s.disconnect(); } catch (err) { /* gone */ } }
        try { o.disconnect(); } catch (err) { /* gone */ }
      }, fade * 1000 + 80);
      this.srcs.length = 0;
    }
  }

  /** Procedural song / bed: a MusicStream (offline-rendered segments) or a live Kit without OfflineAudioContext. */
  class GenPart {
    constructor(style, level, fadeIn) {
      const ctx = host.ctx(), rig = host.rig();
      this.ctx = ctx;
      this.out = ctx.createGain(); this.out.gain.value = level; this.out.connect(out.deck);
      const seed = (Math.random() * 0x7fffffff) | 0, form = 1 + ((Math.random() * 3) | 0);
      if (OfflineContextClass) {
        const sr = host.tier() === 'low' ? 24000 : Math.min(48000, ctx.sampleRate);
        this.kit = new MusicStream(ctx, this.out, style, { seed, startSection: form, radio: true, sampleRate: sr });
        this.kit.start(ctx.currentTime, fadeIn);
      } else {
        this.kit = createKit(rig, style, this.out, { seed, startSection: form, radio: true });
        this.kit.start(ctx.currentTime + 0.03, fadeIn);
      }
      this.disposed = false;
    }
    pump(now) { if (!this.disposed) this.kit.schedule(now + 0.6, now); return true; }
    get sources() { return this.kit.sources || 0; }
    stop(fade) {
      if (this.disposed) return;
      this.disposed = true;
      const t = this.ctx.currentTime;
      this.kit.fade(t, 0, fade);
      const kit = this.kit, o = this.out;
      // keep pumping the fading stream until it is silent (it renders ahead anyway), then free it
      setTimeout(() => { try { kit.dispose(); o.disconnect(); } catch (err) { /* gone */ } }, fade * 1600 + 150);
    }
  }

  /** One-shot buffer (jingle, scanner transmission) or a looping bed (scanner static). */
  class BufPart {
    constructor(bufPromise, level, loop) {
      this.ctx = host.ctx(); this.disposed = false; this.src = null; this.done = false;
      this.out = this.ctx.createGain(); this.out.gain.value = level; this.out.connect(out.deck);
      bufPromise.then((buf) => {
        if (!buf) this.done = true;
        if (this.disposed || !buf) return;
        const s = this.src = this.ctx.createBufferSource();
        s.buffer = buf; s.loop = !!loop; s.connect(this.out);
        s.onended = () => { try { s.disconnect(); } catch (err) { /* gone */ } if (this.src === s) this.src = null; this.done = true; };
        s.start(this.ctx.currentTime + 0.02, loop ? Math.random() * buf.duration : 0);
      }, noop);
    }
    pump() { return true; }
    get sources() { return this.src ? 1 : 0; }
    stop(fade) {
      if (this.disposed) return;
      this.disposed = true;
      const t = this.ctx.currentTime, g = this.out.gain, s = this.src, o = this.out;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => { if (s) { s.onended = null; try { s.stop(); s.disconnect(); } catch (err) { /* gone */ } } try { o.disconnect(); } catch (err) { /* gone */ } }, fade * 1000 + 80);
    }
  }

  // ---- synthesised sounds (rendered offline, cached)
  const sounds = new Map();
  function rendered(key, seconds, build) {
    let p = sounds.get(key);
    if (p) return p;
    const sr = host.tier() === 'low' ? 22050 : 32000;
    const octx = newOfflineContext(1, seconds, sr);
    if (!octx) return Promise.resolve(null);
    try { build(octx, octx.destination); } catch (err) { return Promise.resolve(null); }
    p = renderOffline(octx).catch(() => null);
    sounds.set(key, p);
    return p;
  }
  function noiseBuffer(octx, seconds, seed) {
    const n = Math.ceil(seconds * octx.sampleRate), b = octx.createBuffer(1, n, octx.sampleRate), d = b.getChannelData(0);
    const r = mulberry(seed);
    for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
    return b;
  }
  /** Station ident: an arpeggiated sting over a short pad and a rising whoosh. */
  function jingleSound(st) {
    const J = st.jingle;
    if (!J) return Promise.resolve(null);
    const dur = J.notes.length * J.tempo + 1.6;
    return rendered('jingle:' + st.id, dur, (c, dest) => {
      const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
      const master = c.createGain(); master.gain.value = 0.5;
      let head = master;
      if (J.drive) { const sh = c.createWaveShaper(); sh.curve = driveCurve(3); master.connect(sh); head = sh; }
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200; head.connect(lp); lp.connect(dest);
      J.notes.forEach((n, i) => {
        const t = 0.05 + i * J.tempo, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
        o.type = J.wave; o2.type = 'sine';
        o.frequency.value = mtof(J.root + 12 + n); o2.frequency.value = mtof(J.root + 24 + n);
        o.connect(g); o2.connect(g); g.connect(master);
        const last = i === J.notes.length - 1, len = last ? 1.3 : J.tempo * 1.6;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.32, t + 0.008); g.gain.setTargetAtTime(0, t + 0.02, len / 3);
        o.start(t); o2.start(t); o.stop(t + len + 0.5); o2.stop(t + len + 0.5);
      });
      // pad: root + fifth, swelling under the sting
      for (const k of [0, 7, 12]) {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'triangle'; o.frequency.value = mtof(J.root + k); o.connect(g); g.connect(master);
        g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(0.12, dur * 0.45); g.gain.linearRampToValueAtTime(0, dur - 0.05);
        o.start(0); o.stop(dur);
      }
      // whoosh
      const nz = c.createBufferSource(); nz.buffer = noiseBuffer(c, dur, hashString(st.id));
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.5;
      bp.frequency.setValueAtTime(400, 0); bp.frequency.exponentialRampToValueAtTime(6000, J.notes.length * J.tempo + 0.1);
      const ng = c.createGain(); ng.gain.setValueAtTime(0, 0); ng.gain.linearRampToValueAtTime(0.16, J.notes.length * J.tempo); ng.gain.linearRampToValueAtTime(0, J.notes.length * J.tempo + 0.5);
      nz.connect(bp); bp.connect(ng); ng.connect(master); nz.start(0);
    });
  }
  /** Scanner transmission: squelch click, band-limited "voice" garble (buzz + noise, syllable gated), roger beep. */
  function scannerSound(seconds, seed) {
    const dur = seconds + 0.5;
    return rendered('scan:' + seed + ':' + seconds.toFixed(1), dur, (c, dest) => {
      const r = mulberry(seed);
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2900;
      const sh = c.createWaveShaper(); sh.curve = driveCurve(4);
      hp.connect(lp); lp.connect(sh); sh.connect(dest);
      const nz = c.createBufferSource(); nz.buffer = noiseBuffer(c, dur, seed);
      // squelch open / close
      const sq = c.createGain(); sq.gain.setValueAtTime(0, 0); sq.gain.linearRampToValueAtTime(0.5, 0.01); sq.gain.linearRampToValueAtTime(0.05, 0.07);
      sq.gain.setValueAtTime(0.05, seconds + 0.12); sq.gain.linearRampToValueAtTime(0.45, seconds + 0.14); sq.gain.linearRampToValueAtTime(0, seconds + 0.3);
      nz.connect(sq); sq.connect(hp);
      // voice: buzz + formant noise, gated per syllable
      const buzz = c.createOscillator(); buzz.type = 'sawtooth'; buzz.frequency.value = 105 + r() * 50;
      const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 3; f1.frequency.value = 700;
      const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 4; f2.frequency.value = 1700;
      const vg = c.createGain(); vg.gain.value = 0;
      buzz.connect(f1); buzz.connect(f2); f1.connect(vg); f2.connect(vg);
      const nz2 = c.createBufferSource(); nz2.buffer = noiseBuffer(c, dur, seed + 7);
      const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 2200; nf.Q.value = 1;
      const ng = c.createGain(); ng.gain.value = 0.25; nz2.connect(nf); nf.connect(ng); ng.connect(vg);
      vg.connect(hp);
      let t = 0.12;
      while (t < seconds - 0.1) {
        const syl = 0.09 + r() * 0.16;
        vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(0.5 + r() * 0.3, t + 0.02); vg.gain.linearRampToValueAtTime(0, t + syl);
        f1.frequency.setValueAtTime(450 + r() * 600, t); f2.frequency.setValueAtTime(1300 + r() * 1100, t);
        buzz.frequency.setValueAtTime(100 + r() * 70, t);
        t += syl + (r() < 0.18 ? 0.18 + r() * 0.25 : 0.02 + r() * 0.05);
      }
      // roger beep
      const bp = c.createOscillator(), bg = c.createGain(); bp.type = 'sine'; bp.frequency.value = 1250;
      bg.gain.setValueAtTime(0, seconds); bg.gain.linearRampToValueAtTime(0.3, seconds + 0.005); bg.gain.setValueAtTime(0.3, seconds + 0.1); bg.gain.linearRampToValueAtTime(0, seconds + 0.11);
      bp.connect(bg); bg.connect(lp);
      nz.start(0); nz2.start(0); buzz.start(0); bp.start(seconds); bp.stop(seconds + 0.12); buzz.stop(dur);
    });
  }
  function staticBed() {
    return rendered('static', 2.5, (c, dest) => {
      const nz = c.createBufferSource(); nz.buffer = noiseBuffer(c, 2.5, 991);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.5;
      const g = c.createGain(); g.gain.value = 0.05;
      nz.connect(bp); bp.connect(g); g.connect(dest); nz.start(0);
    });
  }

  // ---- on-air state
  const radio = {
    stations,
    current: lastChoice,
    active: false,
    parked: false,
    vehicle: null,
    get audible() { return wantAudible(); },
    list,
    station(id) { return byId.get(id) || null; },
    set(id) { setStation(id, true); },
    next() { const l = list(); const i = radio.current === null ? l.length : l.indexOf(radio.current); setStation(i < 0 ? l[0] : i + 1 >= l.length ? (i + 1 === l.length ? null : l[0]) : l[i + 1], true); },
    prev() { const l = list(); const i = radio.current === null ? l.length : l.indexOf(radio.current); setStation(i < 0 ? l[0] : i === 0 ? null : l[i - 1], true); },
    setActive(on) { on = !!on; if (on === radio.active) return; radio.active = on; if (on) { radio.parked = false; } dirty = true; host.sync(); },
    nowPlaying,
    stats,
    /** Tests / debug: the station's programme items [{ kind, rec?, gen?, bed?, title, start, dur }]. */
    programme(id) { const st = byId.get(id); if (!st || st.police || indexState === 'loading' || indexState === 'idle') return null; return programOf(st).items.map((i) => ({ kind: i.kind, rec: i.rec || null, gen: i.gen || null, bed: i.bed || null, title: i.title || null, start: i.start, dur: i.dur })); },
    /** Tests / debug: shift a station's live timeline so that item `index` is on air at `offset` s now (retunes). */
    debugJump(id, index, offset = 0) {
      const st = byId.get(id); if (!st || st.police) return false;
      const prog = programOf(st), it = prog.items[index]; if (!it) return false;
      phaseShift.set(id, 0);
      const cur = progTime(id, prog, clock());
      phaseShift.set(id, it.start + offset - cur);
      if (tuned && tuned.st.id === id) detune();
      dirty = true;
      return true;
    },
    get ready() { return indexState === 'ready' || indexState === 'none'; },
    /** Tests / debug: fill the game-state tokens ({saat} {hava} {semt} {yildiz} {aranan} {haber} …) of a caption text. */
    format(text, id) { return fill(String(text), byId.get(id) || null); },
  };
  let dirty = true;
  let tuned = null;          // { st, prog|null, idx, item, itemStart (clock), itemEnd, parts: [], caps: [], capIdx }
  let logicAcc = 0, parkCheck = 0, captionsShown = 0;

  function isPoliceVehicle(v) { return !!(v && v.def && v.def.livery === 'police'); }
  function list() {
    const l = regularIds.slice();
    if (isPoliceVehicle(radio.vehicle) && !radio.parked) l.unshift('telsiz');
    return l;
  }
  function stationEvent(id) {
    const s = id ? byId.get(id) : null;
    return { id, name: s ? s.name : RADIO_OFF_NAME, freq: s ? s.freq : '', genre: s ? s.genre : '', color: s ? s.color : '', dj: s ? s.dj : '' };
  }
  function setStation(id, user) {
    if (id !== null && list().indexOf(id) < 0) id = null;
    if (id === radio.current) return;
    radio.current = id;
    if (radio.vehicle) memory.set(radio.vehicle, id);
    if (user && id !== 'telsiz') {
      lastChoice = id;
      try { game.save.set('radio', id); } catch (err) { /* storage is optional */ }
    }
    if (radio.active && user) host.play('radio_tune');
    dirty = true;
    host.sync();
    ev.emit('radio:changed', stationEvent(id));
  }

  const memory = new WeakMap();
  function onEnter(e) {
    const v = e && e.vehicle;
    if (v && v.def && v.def.pedal) return;   // bicycles have no stereo (gear.js)
    radio.vehicle = v || null; radio.parked = false; radio.active = true;
    let id;
    if (v && memory.has(v)) id = memory.get(v);
    else if (isPoliceVehicle(v)) id = 'telsiz';
    else if (v && v.def && v.def.id === 'otobus' && lastChoice !== null) id = 'cayocagi';
    else id = lastChoice;
    if (id !== null && list().indexOf(id) < 0) id = lastChoice;
    if (v) memory.set(v, id);
    if (id !== radio.current) { radio.current = id; dirty = true; }
    host.sync();
    ev.emit('radio:changed', stationEvent(id));
  }
  function onExit(e) {
    const v = (e && e.vehicle) || radio.vehicle;
    radio.vehicle = v || null; radio.active = false;
    // the stereo keeps playing in the parked car (unless it is the scanner or nothing is on)
    radio.parked = !!(v && tuned && radio.current !== null && radio.current !== 'telsiz' && v.alive !== false);
    if (!radio.parked) radio.vehicle = null;
    ev.emit('radio:caption', null);
    dirty = true;
    host.sync();
  }

  function wantAudible() {
    return (radio.active || radio.parked) && radio.current !== null && host.cue() !== 'finale';
  }

  function stopParts(parts, fade) { for (let i = 0; i < parts.length; i++) parts[i].stop(fade); parts.length = 0; }
  function detune() {
    if (!tuned) return;
    stopParts(tuned.parts, 0.3);
    tuned = null;
    ev.emit('radio:caption', null);
  }
  function tune(id) {
    detune();
    const st = byId.get(id);
    if (!st || !ensureOut()) return;
    tuned = { st, prog: null, idx: -1, item: null, itemStart: 0, itemEnd: 0, parts: [], capIdx: 0, scanSeed: hashString(id) };
    if (st.police) {
      tuned.parts.push(new BufPart(staticBed(), SCANNER_GAIN, true));
      nextScanner(clock() + 0.8 + Math.random() * 1.5);
      return;
    }
    const prog = tuned.prog = programOf(st);
    if (!prog.items.length) return;
    const t = clock(), pt = progTime(id, prog, t);
    const idx = prog.indexAt(pt);
    startItem(idx, t - (pt - prog.items[idx].start));
  }
  /** Start item `idx` whose (virtual) start was at clock time `start` — joins mid-item when tuning in. */
  function startItem(idx, start) {
    const prog = tuned.prog, item = prog.items[idx], st = tuned.st;
    tuned.idx = idx; tuned.item = item; tuned.itemStart = start; tuned.itemEnd = start + item.dur;
    const now = clock(), offset = Math.max(0, now - start);
    const parts = tuned.parts;
    if (item.kind === 'jingle') {
      if (offset < 1.5) parts.push(new BufPart(jingleSound(st), JINGLE_GAIN, false));
    } else if (item.rec && index && index.tracks[item.rec]) {
      parts.push(new RecPart(item.rec, offset, now));
    } else if (item.gen) {
      parts.push(new GenPart(item.gen, 1, offset > 1 ? 0.8 : 0.4));
    } else if (item.bed) {
      parts.push(new GenPart(item.bed, BED_GAIN, 0.8));
    }
    // captions: skip what is over, show the one being read now with its remaining time
    tuned.capIdx = 0;
    const caps = item.caps;
    while (tuned.capIdx < caps.length && caps[tuned.capIdx].at + caps[tuned.capIdx].dur * 0.6 < offset) tuned.capIdx++;
  }
  function nextScanner(at) {
    const hot = wantedLevel() > 0;
    const pool = hot && Math.random() < 0.75 ? SCANNER_HOT : SCANNER_CALM;
    const line = pool[Math.floor(Math.random() * pool.length)];
    const d = readTime(line[1]);
    tuned.item = { kind: 'scanner', dur: d + 0.6, caps: [{ at: 0, who: line[0], text: line[1], dur: d, kind: 'scanner' }], title: null };
    tuned.itemStart = at; tuned.itemEnd = at + d + (hot ? 1 + Math.random() * 2 : 2.5 + Math.random() * 5);
    tuned.capIdx = 0; tuned.scanPending = true; tuned.scanDur = d;
  }

  function emitCaption(cap) {
    const st = tuned.st;
    if (!radio.active || radio.parked) return;
    if (game.settings && game.settings.subtitles === false) return;
    if (cutDuck < 0.9) return;
    captionsShown++;
    ev.emit('radio:caption', { id: st.id, station: st.name, color: st.color, who: cap.who === '♪' ? '♪' : fill(cap.who || '', st), text: fill(cap.text, st), seconds: cap.dur, kind: cap.kind || 'dj' });
  }

  function logic() {
    const want = wantAudible();
    const wantId = want ? radio.current : null;
    if ((tuned ? tuned.st.id : null) !== wantId) { if (wantId) tune(wantId); else detune(); }
    dirty = false;
    if (!tuned) return;
    const now = clock(), ctx = host.ctx(), ct = ctx.currentTime;
    // cutscene duck
    const cut = game.input && game.input.context === 'cutscene' ? 0.3 : 1;
    if (cut !== cutDuck) { cutDuck = cut; applyVolume(0.25); }
    if (tuned.st.police) {
      if (tuned.scanPending && now >= tuned.itemStart) {
        tuned.scanPending = false;
        tuned.parts.push(new BufPart(scannerSound(Math.round(tuned.scanDur * 2) / 2, (tuned.scanSeed++ & 0xffff) + 1), SCANNER_GAIN, false));
        emitCaption(tuned.item.caps[0]);
        // prune finished one-shots (keep the static bed at index 0)
        for (let i = tuned.parts.length - 2; i >= 1; i--) if (tuned.parts[i].done) { tuned.parts[i].stop(0.01); tuned.parts.splice(i, 1); }
      }
      if (now >= tuned.itemEnd) nextScanner(now);
      return;
    }
    if (!tuned.item) return;
    // programme: advance through items
    let guard = 0;
    while (now >= tuned.itemEnd && guard++ < 4) {
      stopParts(tuned.parts, tuned.item.kind === 'song' ? 0.8 : 0.4);
      const prog = tuned.prog, idx = (tuned.idx + 1) % prog.items.length;
      startItem(idx, tuned.itemEnd);
    }
    // pump audio; a recorded piece that failed falls back to the station's procedural style
    const offset = now - tuned.itemStart;
    for (let i = 0; i < tuned.parts.length; i++) {
      const p = tuned.parts[i];
      if (p.failed) {
        p.stop(0.2);
        tuned.parts[i] = new GenPart(tuned.st.fallback || 'lodos', 1, 0.5);
        continue;
      }
      if (!p.pump(ct, offset)) {            // context was suspended (app in background): re-join the broadcast
        const it = tuned.item;
        p.stop(0.15);
        tuned.parts[i] = new RecPart(it.rec, Math.max(0, offset), now);
      }
    }
    // prefetch the first piece of the next recorded song
    const nextItem = tuned.prog.items[(tuned.idx + 1) % tuned.prog.items.length];
    if (nextItem.rec && index && index.tracks[nextItem.rec] && tuned.itemEnd - now < PREFETCH) loadChunk(nextItem.rec, 0).catch(noop);
    // captions
    const caps = tuned.item.caps;
    while (tuned.capIdx < caps.length && offset >= caps[tuned.capIdx].at) emitCaption(caps[tuned.capIdx++]);
  }

  function updateParked() {
    if (!out) return;
    const ctx = host.ctx(), t = ctx.currentTime;
    let g = 1, pan = 0, cut = 18000;
    if (radio.parked) {
      const v = radio.vehicle;
      const pos = v && v.position;
      let gone = !pos || v.alive === false;
      if (!gone && (parkCheck -= LOGIC_DT) <= 0) {
        parkCheck = 1;
        const l = game.vehicles && game.vehicles.list;
        if (Array.isArray(l) && l.indexOf(v) < 0) gone = true;
      }
      const s = { gain: 0, pan: 0, dist: 0 };
      if (!gone) spatialGain(host.listener, pos.x, pos.y + 0.8, pos.z, 2.5, 1.1, s);
      if (gone || s.dist > PARK_MAX) { radio.parked = false; radio.vehicle = null; dirty = true; host.sync(); return; }
      const edge = clamp((s.dist - PARK_MAX * 0.6) / (PARK_MAX * 0.4), 0, 1);
      g = s.gain * 0.85 * (1 - edge * edge); pan = s.pan; cut = 1400;
    }
    if (Math.abs(g - out.lastG) > 0.02 * (out.lastG + 0.02)) { out.lastG = g; out.g.gain.setTargetAtTime(g, t, 0.08); }
    if (out.p && Math.abs(pan - out.lastPan) > 0.02) { out.lastPan = pan; out.p.pan.setTargetAtTime(pan, t, 0.08); }
    if (cut !== out.lastMuffle) { out.lastMuffle = cut; out.muffle.frequency.setTargetAtTime(cut, t, 0.12); }
    // bass boost: up to +11 dB at full radio volume (none for a parked car's muffled stereo)
    const bv = radio.vehicle && radio.vehicle.bassBoost > 0 && !radio.parked ? 4 + 7 * clamp(num((game.settings || {}).radioVolume, DEFAULT_VOLUME), 0, 1) : 0;
    if (out.bass && bv !== out.lastBass) { out.lastBass = bv; out.bass.gain.setTargetAtTime(bv, t, 0.15); }
  }

  function nowPlaying() {
    if (!tuned || !tuned.item) return null;
    const it = tuned.item;
    return { station: tuned.st.id, kind: it.kind, title: it.title || null, artist: it.artist || null, rec: it.rec || null, offset: +(clock() - tuned.itemStart).toFixed(2), duration: +it.dur.toFixed(2) };
  }
  function stats() {
    let parts = 0, sources = 0;
    if (tuned) { parts = tuned.parts.length; for (const p of tuned.parts) sources += p.sources; }
    return {
      tuned: tuned ? tuned.st.id : null, item: tuned && tuned.item ? tuned.item.kind : null, parts, sources,
      chunkCache: cache.size, chunksLoaded, index: indexState, indexTracks: index ? Object.keys(index.tracks).length : 0,
      captions: captionsShown, parked: radio.parked, volume: out ? +out.lastVol.toFixed(4) : null,
    };
  }

  return {
    radio,
    init() {
      loadIndex();
      return [ev.on('player:enterVehicle', onEnter), ev.on('player:exitVehicle', onExit),
        ev.on('settings:changed', (e) => { if (e && e.key === 'radioVolume') applyVolume(0.05); })];
    },
    /** Every frame while the context runs (audio.frameUpdate). */
    update(realDt) {
      if (!host.running()) return;
      if (indexState === 'loading') return;          // programmes depend on the track list (a few hundred ms at boot)
      logicAcc += realDt;
      if (!dirty && logicAcc < LOGIC_DT) return;
      logicAcc = 0;
      try { logic(); updateParked(); } catch (err) { if (game.errors && game.errors.length < 50) console.error('[radio]', err); detune(); }
    },
    /** audio.js: the radio is (about to be) audible — the score stays silent. */
    get audible() { return wantAudible(); },
    dispose() { detune(); cache.clear(); sounds.clear(); },
  };
}
