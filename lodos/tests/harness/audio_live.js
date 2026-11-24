// Live-path test of the audio system inside the page (real AudioContext, muted output):
// locked behaviour, unlock, every one-shot, loops, 20 engines, radio / score switching, pause / visibility,
// settings + quality changes, 2000+ simulated frames; asserts no errors and bounded AudioNode counts.
//   node tools/harness.mjs tests/harness/audio_live.js --seconds 120 --shots 0
import { bootWith } from '../../src/debug/boot.js';
import { createAudio } from '../../src/audio/audio.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { problems: [], steps: {} };
const expect = (ok, msg) => { if (!ok) out.problems.push(msg); };

const game = await bootWith({ audio: createAudio, world: createWorld }, { start: false });
const audio = game.audio;
const events = [];
game.events.on('radio:changed', (e) => events.push(`${e.id}|${e.name}`));
game.events.on('audio:unlocked', () => events.push('unlocked'));
/** Run `frames` simulated frames spread over real time so the audio clock advances too. */
async function run(frames, perSleep = 12, each = null) {
  for (let f = 0; f < frames; f++) { if (each) each(f); game.tick(1 / 60, false); if (f % perSleep === perSleep - 1) await sleep(16); }
}
/** Keep ticking in real time until cond() holds (ambience may fire its own one-shots, tails take real seconds). */
async function until(cond, maxSec = 12) {
  const end = performance.now() + maxSec * 1000;
  while (!cond() && performance.now() < end) { game.tick(1 / 60, false); await sleep(16); }
}
let peak = 0;
const listen = () => { const m = audio.meter(); if (m.peak > peak) peak = m.peak; return m; };
async function level(ms) { peak = 0; const end = performance.now() + ms; while (performance.now() < end) { game.tick(1 / 60, false); listen(); await sleep(16); } return +peak.toFixed(4); }

// ---- 1. locked: everything is a safe no-op with valid handles
{
  expect(audio.unlocked === false, 'unlocked before unlock()');
  expect(audio.play('gun_pistol') === null, 'play before unlock should return null');
  const l = audio.loop('siren', { position: { x: 5, y: 0, z: 5 } }); l.setVolume(0.5); l.setPitch(1.1); l.setPosition({ x: 1, y: 2, z: 3 }); l.stop(0.2);
  const e = audio.createEngine(VEHICLE_DEFS.sedan); e.update({ rpm: 0.3, throttle: 0.5, speed: 10 }, { x: 0, y: 0, z: 0 }, true); e.dispose();
  audio.setListener({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 });
  audio.music('menu'); audio.duck(0.5, 1); audio.setPaused(true); audio.setPaused(false);
  expect(Array.isArray(audio.radio.stations) || audio.radio.stations.length >= 4, 'radio.stations missing');
  expect(audio.radio.stations.length >= 4 && audio.radio.stations.every((s) => s.id && s.name), 'need 4+ named stations');
  await run(30);
  out.steps.locked = audio.stats().state;
}
// persistent handles created while locked must come alive after unlock
const earlySiren = audio.loop('siren', { position: { x: 20, y: 0, z: 10 }, volume: 1 });
const earlyEngine = audio.createEngine(VEHICLE_DEFS.muscle);

// ---- 2. unlock (twice), fallback synthesis before the bank is ready
audio.unlock(); audio.unlock();
for (let i = 0; i < 100 && !audio.unlocked; i++) await sleep(20);
expect(audio.unlocked === true, 'context did not start');
game.tick(1 / 60, false);
const early = { fallback: audio.stats().bank !== 'ready' };
early.handles = ['gun_shotgun', 'explosion', 'ui_click', 'mission_passed'].map((n) => !!audio.play(n, n === 'explosion' ? { position: { x: 4, y: 0, z: 6 } } : undefined));
early.level = await level(500);
out.steps.early = early;
expect(early.handles.every(Boolean), 'live-synthesis fallback did not start');
expect(early.level > 0.01, 'no signal from the early shots');
await audio.ready;
out.steps.bank = audio.stats();
expect(out.steps.bank.bank === 'ready' && out.steps.bank.bankCount === out.steps.bank.bankTotal, 'bank incomplete');
await run(240, 6);                       // let the early shots and the menu cue intro run out
audio.music(null); earlySiren.stop(0.1);
await run(200, 6);

// ---- 3. baseline node count (rig + slots + ambience only)
const base = audio.stats();
out.steps.baseline = base;

// ---- 4. every contract one-shot: non-spatial, spatial, delayed, with odd arguments
{
  let started = 0; const missing = [];
  for (const name of audio.names) {
    if (!audio.has(name)) missing.push(name);
    audio.setPaused(false);
    const h = audio.play(name, { volume: 0.8 });
    if (h) started++; else missing.push(name + '(not started)');
    await run(4, 2);
  }
  out.steps.oneShots = { started, of: audio.names.length, level: await level(300) };
  expect(missing.length === 0, 'one-shots failed: ' + missing.join(', '));
  await run(60, 6);
  const spatial = audio.play('gun_rifle', { position: { x: 30, y: 1, z: -40 }, pitch: 1.1, delay: 0.05 });
  expect(!!spatial && spatial.playing, 'spatial shot did not start');
  if (spatial) { spatial.setPosition({ x: 10, y: 0, z: 0 }); spatial.setVolume(0.5); spatial.stop(0.05); }
  expect(audio.play('gun_pistol', { position: { x: 5000, y: 0, z: 0 } }) === null, 'far shot was not culled');
  expect(audio.play('no_such_sound') === null, 'unknown name should return null');
  expect(audio.play('footstep', { surface: 'sand', position: { x: 1, y: 0, z: 1 } }) !== null, 'footstep surface variant');
  expect(audio.play('footstep', { surface: 'grass', position: { x: NaN, y: 0, z: 1 }, volume: NaN, pitch: Infinity }) !== null, 'NaN arguments must be tolerated');
  audio.play('thunder', { volume: 0.7, delay: 0.3 });
  // machine-gun burst + voice stealing: far more requests than voices
  let burst = 0;
  for (let i = 0; i < 300; i++) { if (audio.play(i % 3 ? 'bullet_impact' : 'gun_smg', { position: { x: (i % 20) - 10, y: 0, z: 8 } })) burst++; if (i % 4 === 0) await run(2, 1); }
  out.steps.burst = { started: burst, shotsNow: audio.stats().shots };
  expect(audio.stats().shots <= 26, 'voice limit exceeded: ' + audio.stats().shots);
  await until(() => audio.stats().shots === 0, 14);   // thunder tail
  expect(audio.stats().shots === 0, 'one-shot voices did not free up: ' + audio.stats().shots);
}

// ---- 5. loops: all names, virtualisation cap, moving source, start/stop churn
{
  const levels = {};
  for (const name of audio.loopNames) {
    const h = audio.loop(name, { volume: 1 });
    levels[name] = await level(350);
    h.setPitch(1.3); h.setVolume(0.6); h.setPosition({ x: 6, y: 0, z: 4 });
    await run(20, 4);
    h.stop(0.1);
    expect(levels[name] > 0.003, `loop ${name} is silent (${levels[name]})`);
  }
  out.steps.loops = levels;
  const sirens = [];
  for (let i = 0; i < 8; i++) sirens.push(audio.loop('siren', { position: { x: 10 + i * 12, y: 0, z: 5 } }));
  await run(60, 6, (f) => { for (let i = 0; i < sirens.length; i++) sirens[i].setPosition({ x: 10 + i * 12 - f * 0.4, y: 0, z: 5 }); });
  out.steps.sirens = { handles: audio.stats().loopHandles, voices: audio.stats().loopVoices };
  expect(audio.stats().loopVoices <= 3, 'siren voices exceed the cap');
  for (const s of sirens) s.stop(0.2);
  for (let i = 0; i < 40; i++) { const h = audio.loop(i % 2 ? 'skid' : 'horn', { volume: 0.5 }); await run(3, 3); h.stop(0.05); h.stop(); }
  expect(audio.loop('nope').stop() === undefined, 'unknown loop must return an inert handle');
  await run(120, 6);
  expect(audio.stats().loopHandles === 0 && audio.stats().loopVoices === 0, 'loops leaked');
}

// ---- 6. engines: the early one, then 20 created / updated / disposed, player switching vehicles
{
  const ids = Object.keys(VEHICLE_DEFS), list = [];
  for (let i = 0; i < 20; i++) list.push(audio.createEngine(VEHICLE_DEFS[ids[i % ids.length]]));
  const st = { rpm: 0.2, throttle: 0, speed: 0, gear: 1, slip: 0, onGround: true }, pos = { x: 0, y: 0.5, z: 0 };
  let maxVoices = 0;
  peak = 0;
  await run(600, 6, (f) => {
    const t = f / 60;
    for (let i = 0; i < list.length; i++) {
      st.rpm = 0.2 + 0.7 * Math.abs(Math.sin(t * 0.9 + i)); st.throttle = Math.sin(t * 2 + i) > 0 ? 1 : 0; st.speed = 30 * st.rpm;
      st.gear = 1 + Math.floor(t * 0.7 + i) % 5; st.slip = i === 0 ? 0.6 : 0;
      pos.x = Math.cos(i * 0.7) * (10 + i * 9) - t * 3; pos.z = Math.sin(i * 0.7) * (10 + i * 9);
      list[i].update(st, pos, i === (t > 5 ? 4 : 0));          // the player changes car after 5 s
    }
    earlyEngine.update({ rpm: NaN, throttle: 2, speed: -5 }, null, false);
    audio.setListener({ x: -t * 3, y: 1.5, z: 0 }, { x: Math.sin(t), y: 0, z: Math.cos(t) }, { x: 0, y: 1, z: 0 });
    const v = audio.stats().engineVoices; if (v > maxVoices) maxVoices = v;
    listen();
  });
  out.steps.engines = { handles: audio.stats().engines, maxVoices, level: +peak.toFixed(4), nodes: audio.stats().nodes };
  expect(maxVoices >= 3 && maxVoices <= 6, 'engine voices out of budget: ' + maxVoices);
  expect(peak > 0.01, 'engines are silent');
  for (const e of list) { e.dispose(); e.dispose(); }
  earlyEngine.dispose();
  await run(240, 6);
  expect(audio.stats().engines === 0 && audio.stats().engineVoices === 0, 'engines leaked');
}

// ---- 7. radio + score
{
  const r = audio.radio, levels = {};
  r.set(r.stations[0].id);
  r.setActive(true);
  for (const s of r.stations) { r.set(s.id); expect(r.current === s.id, 'radio.current'); levels[s.id] = await level(1500); expect(levels[s.id] > 0.01, `station ${s.id} is silent`); }
  r.next(); expect(r.current === null, 'next() after the last station should switch the radio off');
  r.next(); expect(r.current === r.stations[0].id, 'next() wraps to the first station');
  r.prev(); expect(r.current === null, 'prev() from the first station is off');
  r.prev(); expect(r.current === r.stations[r.stations.length - 1].id, 'prev() wraps');
  for (let i = 0; i < 12; i++) { r.next(); await run(4, 2); }          // channel surfing
  r.set('bogus'); expect(r.current === null, 'unknown station → off');
  r.setActive(false);
  for (const c of ['menu', 'tension', 'chase', 'calm', 'finale']) { audio.music(c); expect(audio.cue === c, 'cue'); levels['cue_' + c] = await level(1500); expect(levels['cue_' + c] > 0.004, `cue ${c} is silent`); }
  audio.music('chase'); r.set(r.stations[2].id); r.setActive(true);     // radio takes over while driving
  await run(60, 6);
  out.steps.kitsWhileDriving = audio.stats().kits;
  audio.duck(0.7, 0.5);
  game.events.emit('player:exitVehicle', {}); expect(r.active === false, 'exitVehicle should silence the radio');
  game.events.emit('player:enterVehicle', {}); expect(r.active === true, 'enterVehicle should activate the radio');
  r.setActive(false); audio.music('bogus'); expect(audio.cue === null, 'unknown cue → null');
  out.steps.music = levels;
  await until(() => audio.stats().kits === 0, 8);
  expect(audio.stats().kits === 0, 'music kits leaked: ' + audio.stats().kits);
  out.steps.events = events.slice(0, 8).join(' , ') + ` … (${events.length})`;
  expect(events.includes('unlocked') && events.some((e) => e.includes('Radyo Lodos')), 'events missing');
}

// ---- 8. pause, visibility, settings, quality
{
  audio.music('menu');
  await run(60, 6);
  game.setPaused(true);
  expect(audio.play('gun_pistol') === null, 'world one-shots must be muted while paused');
  expect(audio.play('ui_click') !== null, 'UI sounds must work while paused');
  await run(30, 6);
  game.setPaused(false);
  game.events.emit('app:visibility', { hidden: true });
  await sleep(250); game.tick(1 / 60, false);
  const hiddenState = audio.stats().state;
  expect(audio.play('gun_pistol') === null, 'no playback while hidden');
  game.events.emit('app:visibility', { hidden: false });
  for (let i = 0; i < 50 && audio.stats().state !== 'running'; i++) await sleep(20);
  game.tick(1 / 60, false);
  out.steps.visibility = { hidden: hiddenState, back: audio.stats().state };
  expect(hiddenState === 'suspended' && audio.stats().state === 'running', 'suspend / resume failed');
  game.setSetting('sfxVolume', 0);
  await level(500); audio.play('explosion'); const mutedSfx = await level(400);
  game.setSetting('musicVolume', 0); await level(700); const silent = await level(600);
  game.setSetting('sfxVolume', 0.9); game.setSetting('musicVolume', 0.7); game.setSetting('masterVolume', 0.5); game.setSetting('masterVolume', 0.9);
  out.steps.volumes = { musicOnly: mutedSfx, allMuted: silent };
  expect(silent < 0.002, 'volume 0 is not silent: ' + silent);
  for (const q of ['low', 'ultra', 'medium']) { game.setQuality(q); await run(20, 6); }
  audio.music(null);
  await run(300, 6);
}

// ---- 9. soak: 2000 frames of mixed activity, node count sampled
{
  const st = { rpm: 0.3, throttle: 1, speed: 20, gear: 2, slip: 0, onGround: true }, p = { x: 0, y: 0, z: 0 };
  const eng = [audio.createEngine(VEHICLE_DEFS.sport), audio.createEngine(VEHICLE_DEFS.truck), audio.createEngine(VEHICLE_DEFS.hatch)];
  const skid = audio.loop('skid', { volume: 0 }), siren = audio.loop('siren', { position: p });
  const names = audio.names, samples = [];
  audio.radio.set('lodos'); audio.radio.setActive(true);
  await run(2000, 10, (f) => {
    const t = f / 60;
    st.rpm = 0.3 + 0.6 * Math.abs(Math.sin(t)); st.throttle = (f % 240) < 150 ? 1 : 0; st.gear = 1 + (Math.floor(t / 2) % 4); st.slip = (f % 300) < 60 ? 0.8 : 0;
    for (let i = 0; i < eng.length; i++) { p.x = i * 15 + Math.sin(t) * 10; p.z = i * 8; eng[i].update(st, p, i === 0); }
    skid.setVolume(st.slip); skid.setPitch(0.8 + st.rpm * 0.5);
    p.x = 40 * Math.sin(t * 0.5); p.z = 30; siren.setPosition(p);
    audio.setListener({ x: Math.sin(t * 0.2) * 5, y: 1.5, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 });
    if (f % 7 === 0) audio.play(names[(f / 7) % names.length | 0], { position: { x: (f % 40) - 20, y: 0, z: 10 }, volume: 0.6 });
    if (f % 400 === 399) audio.radio.next();
    if (f % 500 === 250) audio.music(['tension', 'chase', null, 'calm'][(f / 500) | 0]);
    if (f % 250 === 0) samples.push(audio.stats().nodes);
    listen();
  });
  out.steps.soak = { nodes: samples.join(' '), stats: audio.stats() };
  for (const e of eng) e.dispose();
  skid.stop(); siren.stop();
  audio.radio.setActive(false); audio.music(null);
  await until(() => { const s = audio.stats(); return s.shots === 0 && s.kits === 0 && s.fading === 0 && s.loopVoices === 0 && s.engineVoices === 0; }, 14);
  await run(60, 6);
  const end = audio.stats();
  out.steps.end = end;
  // the meter's analyser (+1) is the only node that may remain on top of the baseline
  expect(end.nodes <= base.nodes + 1, `AudioNode count grew: ${base.nodes} → ${end.nodes}`);
  expect(Math.max(...samples) < base.nodes + 700, 'node count too high during the soak: ' + Math.max(...samples));
  expect(end.shots === 0 && end.kits === 0 && end.loopVoices === 0 && end.engineVoices === 0 && end.fading === 0, 'voices left over at the end');
}

audio.dispose(); audio.dispose();
expect(audio.play('ui_click') === null, 'play after dispose');
game.tick(1 / 60, false);
out.errors = game.errors.length;
expect(game.errors.length === 0, 'game.errors is not empty');
out.ok = out.problems.length === 0;
window.__harnessResult = out;
window.__harnessDone = true;
