// Live audio cost census in a realistic full-game scene (boot() from bootAll, real AudioContext, muted output):
// driving with traffic, radio on, rain, police sirens, then a loud gunfight + explosion. Counts AudioNodes created,
// live sources, AudioParam automation calls and direct .value writes per second, rig node count and the master peak.
//   node tools/harness.mjs tests/harness/audio_scene.js --mobile --quality low --seconds 400 --shots 0
import { boot } from '../../src/debug/bootAll.js';
import { Kit } from '../../src/audio/music.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const R = { problems: [] };

// ---------------------------------------------------------------- instrumentation (before any context exists)
const C = { created: {}, starts: 0, ended: 0, auto: 0, cancel: 0, value: 0, byMethod: {}, offlineAuto: 0 };
// automation issued while a streamed music segment is being scheduled belongs to an OfflineAudioContext: count apart
let inOffline = 0;
for (const k of ['rebind', 'scheduleSteps', 'closeSegment']) {
  const fn = Kit.prototype[k];
  if (fn) Kit.prototype[k] = function (...a) { inOffline++; try { return fn.apply(this, a); } finally { inOffline--; } };
}
const BAC = (window.BaseAudioContext || window.AudioContext).prototype;
for (const k of Object.getOwnPropertyNames(BAC)) {
  if (!/^create(?!Buffer$|PeriodicWave$)/.test(k) || typeof BAC[k] !== 'function') continue;
  const fn = BAC[k];
  BAC[k] = function (...a) { if (!(this instanceof OfflineAudioContext)) C.created[k] = (C.created[k] || 0) + 1; return fn.apply(this, a); };
}
// AudioBufferSourceNode has its own start(); count every live (non-offline) source start and its 'ended'
const live = { osc: 0, buf: 0 };
for (const [proto, kind] of [[window.AudioScheduledSourceNode.prototype, 'osc'], [window.AudioBufferSourceNode.prototype, 'buf']]) {
  const start0 = proto.start;
  proto.start = function (...a) {
    if (this.context instanceof OfflineAudioContext) return start0.apply(this, a);
    const k = this instanceof AudioBufferSourceNode ? 'buf' : kind;
    C.starts++; live[k]++;
    this.addEventListener('ended', () => { C.ended++; live[k]--; });
    return start0.apply(this, a);
  };
}
const AP = window.AudioParam.prototype;
for (const k of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'setValueCurveAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime']) {
  const fn = AP[k]; if (!fn) continue;
  AP[k] = function (...a) { if (inOffline) C.offlineAuto++; else { C.auto++; C.byMethod[k] = (C.byMethod[k] || 0) + 1; } return fn.apply(this, a); };
}
const vd = Object.getOwnPropertyDescriptor(AP, 'value');
Object.defineProperty(AP, 'value', { get: vd.get, set(v) { if (!inOffline) C.value++; vd.set.call(this, v); }, configurable: true });
const snap = () => ({ created: Object.values(C.created).reduce((a, b) => a + b, 0), starts: C.starts, ended: C.ended, auto: C.auto, value: C.value, offlineAuto: C.offlineAuto, by: { ...C.byMethod } });

// ---------------------------------------------------------------- boot
try { localStorage.removeItem('lodos.game.v1'); } catch (e) { /* none */ }
const game = await boot({ start: false });
{ const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
const audio = game.audio;
game.flow.startup({});
game.flow.newGame();
game.advance(3);
if (game.missions.active) game.missions.abort();
game.advance(0.5);
if (game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
if (game.paused) game.setPaused(false);
audio.unlock();
for (let i = 0; i < 100 && !audio.unlocked; i++) await sleep(20);
await audio.ready;
R.unlocked = audio.unlocked;
R.ctx = (() => { try { const s = audio.stats(); return { state: s.state, sampleRate: s.sampleRate, baseLatency: s.baseLatency, latencyHint: s.latencyHint, tier: s.tier }; } catch (e) { return null; } })();

// input override: drive straight with throttle
const input = game.input;
game.addSystem('audioSceneInput', { frameUpdate() { if (game.player.inVehicle) { input.throttle = 0.8; input.steer = Math.sin(game.time.elapsed * 0.4) * 0.3; } } });

let peak = 0, peakDb = -200, overs = 0;
/** Real-time paced frames; returns per-second rates. */
async function measure(label, seconds, each) {
  const s0 = snap(), n0 = audio.stats().nodes, t0 = performance.now();
  let frames = 0, nodesMax = 0, srcMax = 0; peak = 0;
  while (performance.now() - t0 < seconds * 1000) {
    if (each) each(frames);
    game.tick(1 / 60, false);
    frames++;
    const m = audio.meter();
    if (m.peak > peak) peak = m.peak;
    if (m.peak > 0.99) overs++;
    const st = audio.stats();
    if (st.nodes > nodesMax) nodesMax = st.nodes;
    const live = C.starts - C.ended; if (live > srcMax) srcMax = live;
    const next = t0 + frames * 1000 / 60, now = performance.now();   // pace at 60 fps (real audio clock)
    await sleep(Math.max(0, next - now));
  }
  const s1 = snap(), dt = (performance.now() - t0) / 1000, st = audio.stats();
  const by = {}; for (const k in s1.by) by[k] = Math.round((s1.by[k] - (s0.by[k] || 0)) / dt);
  const row = {
    frames, fps: +(frames / dt).toFixed(1), rigNodes: st.nodes, liveOsc: live.osc, liveBuf: live.buf, rigNodesMax: nodesMax, liveSources: C.starts - C.ended, liveSourcesMax: srcMax,
    nodesCreatedPerSec: Math.round((s1.created - s0.created) / dt), sourcesStartedPerSec: Math.round((s1.starts - s0.starts) / dt),
    automationPerSec: Math.round((s1.auto - s0.auto) / dt), offlineMusicAutomationPerSec: Math.round((s1.offlineAuto - s0.offlineAuto) / dt), automationPerFrame: +((s1.auto - s0.auto) / frames).toFixed(1),
    valueWritesPerSec: Math.round((s1.value - s0.value) / dt), byMethod: by,
    peak: +peak.toFixed(3), peakDbfs: +(20 * Math.log10(peak + 1e-9)).toFixed(1),
    stats: { ambienceSources: st.ambienceSources, musicSources: st.musicSources, engineBuffered: st.engineBuffered, streamed: st.streamed, tier: st.tier, latencyHint: st.latencyHint, shots: st.shots, loopVoices: st.loopVoices, loopHandles: st.loopHandles, engines: st.engines, engineVoices: st.engineVoices, kits: st.kits, fading: st.fading },
  };
  R[label] = row;
  return row;
}

try {
  // ---- 1. on foot, city, clear
  await measure('foot', 4);
  // ---- 2. driving with traffic + radio + rain
  const v = game.vehicles.nearest(game.player.position, 120, (x) => x.alive && x.mode === 'parked') || game.vehicles.spawn('sedan', { position: [game.player.position.x + 4, game.player.position.y + 0.6, game.player.position.z], yaw: 0, mode: 'physics' });
  game.player.enterVehicle(v, { instant: true });
  if (audio.radio.current === null) audio.radio.next();
  if (game.sky.setWeather) game.sky.setWeather('rain', 0.1);
  game.advance(1);
  await measure('drive_radio_rain', 6);
  // ---- 3. + police (sirens)
  game.wanted.setLevel(3);
  for (let i = 0; i < 10; i++) { game.player.heal(100); game.advance(0.5); }
  await measure('drive_police_siren', 6, () => game.player.heal(100));
  // ---- 4. loud: gunfire + explosions + siren + engine + radio
  const P = game.player.position;
  await measure('loud', 5, (f) => {
    game.player.heal(100);
    if (f % 6 === 0) audio.play('gun_rifle', { position: { x: P.x + 3, y: P.y, z: P.z + 2 } });
    if (f % 9 === 0) audio.play('gun_shotgun', { position: { x: P.x - 4, y: P.y, z: P.z + 1 } });
    if (f % 50 === 0) audio.play('explosion', { position: { x: P.x + 6, y: P.y, z: P.z + 6 } });
  });
  R.overs = overs;
} catch (err) { R.problems.push('exception: ' + (err && err.stack || err)); }
R.created = C.created;
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 10);
window.__harnessResult = R; window.__harnessDone = true;
