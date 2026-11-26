// Car radio (src/audio/radio.js) inside the page with a real AudioContext (muted output):
// station list, live timelines (switch away and back = the broadcast moved on), recorded pieces streamed across a
// chunk boundary, level balance procedural vs recorded vs jingle vs talk bed, captions with game-state tokens,
// per-vehicle memory, police scanner, bus default, parked-car stereo fading out with distance, radio volume
// setting, finale cue override, bounded node / source counts, no errors.
//   node tools/harness.mjs tests/harness/radio_live.js --seconds 200 --shots 0 [--quality low]
import { bootWith } from '../../src/debug/boot.js';
import { createAudio } from '../../src/audio/audio.js';
import { createFlatWorld as createWorld } from './flatWorld.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { problems: [], steps: {} };
const expect = (ok, msg) => { if (!ok) out.problems.push(msg); };

const game = await bootWith({ audio: createAudio, world: createWorld }, { start: false });
const audio = game.audio, r = audio.radio;
const caps = [], changes = [];
game.events.on('radio:caption', (e) => { if (e) caps.push(e); });
game.events.on('radio:changed', (e) => changes.push(e.id));
async function run(ms) { const end = performance.now() + ms; while (performance.now() < end) { game.tick(1 / 60, false); await sleep(16); } }
async function level(ms) {
  let peak = 0, sum = 0, n = 0;
  const end = performance.now() + ms;
  while (performance.now() < end) { game.tick(1 / 60, false); const m = audio.meter(); if (m.peak > peak) peak = m.peak; sum += m.rms * m.rms; n++; await sleep(30); }
  return { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / Math.max(1, n)).toFixed(4) };
}
const L = (x, z) => audio.setListener({ x, y: 1.6, z }, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 });
L(0, 0);
audio.unlock();
for (let i = 0; i < 100 && !audio.unlocked; i++) await sleep(20);
await run(300);
for (let i = 0; i < 100 && !r.ready; i++) await run(50);

// ---- 1. stations
out.steps.stations = r.stations.map((s) => `${s.id}:${s.name} ${s.freq}`);
expect(r.stations.length >= 5 && r.stations.length <= 8, 'station count');
expect(r.list().indexOf('telsiz') < 0, 'scanner offered outside a police car');
out.steps.index = r.stats().indexTracks;
expect(out.steps.index >= 10, 'recorded track index missing');

// ---- 2. a civilian car: enter → radio on with the last station; per-vehicle memory
const car = { def: { id: 'sedan', name: 'Test' }, position: { x: 0, y: 0, z: 0 }, alive: true };
const cop = { def: { id: 'police', livery: 'police' }, position: { x: 4, y: 0, z: 0 }, alive: true };
const bus = { def: { id: 'otobus' }, position: { x: 8, y: 0, z: 0 }, alive: true };
game.vehicles = { list: [car, cop, bus] };
r.set('lodos');
game.events.emit('player:enterVehicle', { vehicle: car });
expect(r.active && r.current === 'lodos', 'enter car: radio on lodos');
r.set('bogaz');
await run(400);

// ---- 3. level balance: procedural song, recorded songs (one mid-way across a chunk boundary), jingle, talk bed
const levels = {};
const progs = {};
for (const s of r.stations) progs[s.id] = r.programme(s.id);
const findItem = (id, f) => progs[id].findIndex(f);
async function measure(label, id, idx, offset, ms = 2500) {
  if (idx < 0) { out.problems.push('no item for ' + label); return; }
  r.set(id); r.debugJump(id, idx, offset);
  await run(900);                                  // fetch + decode / first offline segment
  levels[label] = { ...(await level(ms)), now: r.nowPlaying() };
}
await measure('gen_lodos', 'lodos', findItem('lodos', (i) => i.kind === 'song' && i.gen), 20);
await measure('rec_volatile', 'bogaz', findItem('bogaz', (i) => i.rec === 'volatile_reaction'), 18.6, 3500);   // crosses 20 s
await measure('rec_hard_boiled', 'bogaz', findItem('bogaz', (i) => i.rec === 'hard_boiled'), 30);
await measure('rec_cloud', 'kordon', findItem('kordon', (i) => i.rec === 'cloud_dancer'), 40);
await measure('rec_hitman', 'kaldirim', findItem('kaldirim', (i) => i.rec === 'hitman'), 30);
await measure('gen_trap', 'kaldirim', findItem('kaldirim', (i) => i.gen === 'trap'), 20);
await measure('rec_swing', 'cayocagi', findItem('cayocagi', (i) => i.rec === 'hillbilly_swing'), 40);
await measure('talk_bed', 'cayocagi', findItem('cayocagi', (i) => i.kind === 'talk'), 2, 3000);
await measure('jingle', 'gece', findItem('gece', (i) => i.kind === 'jingle'), 0, 2000);
out.steps.levels = levels;
for (const k in levels) expect(levels[k].peak > (k === 'talk_bed' ? 0.004 : 0.02), `${k} is silent`);
const songs = ['gen_lodos', 'rec_volatile', 'rec_hard_boiled', 'rec_cloud', 'rec_hitman', 'gen_trap', 'rec_swing'].map((k) => levels[k] && levels[k].rms).filter((v) => v > 0);
out.steps.balance = +(Math.max(...songs) / Math.min(...songs)).toFixed(2);
expect(out.steps.balance < 3.2, 'songs differ too much in loudness: ×' + out.steps.balance);
expect(levels.rec_volatile.now && levels.rec_volatile.now.offset > 21, 'recorded song did not run across the chunk boundary');

// ---- 4. live timeline: away and back = the broadcast moved on
r.set('bogaz'); r.debugJump('bogaz', findItem('bogaz', (i) => i.rec === 'rocket_power'), 10);
await run(1500);
const a0 = r.nowPlaying();
r.set('gece'); await run(3000);
r.set('bogaz'); await run(300);
const a1 = r.nowPlaying();
out.steps.live = { before: a0 && a0.offset, after: a1 && a1.offset, title: a1 && a1.title };
expect(a0 && a1 && a1.title === a0.title && a1.offset - a0.offset > 2.6 && a1.offset - a0.offset < 4.5, 'station did not keep broadcasting while tuned away');

// ---- 5. captions + tokens
caps.length = 0;
game.wanted = { level: 3 };
r.set('cayocagi'); r.debugJump('cayocagi', findItem('cayocagi', (i) => i.kind === 'news'), 0);
await run(9000);
out.steps.captions = caps.slice(0, 4).map((c) => `${c.kind}|${c.who}: ${c.text}`);
expect(caps.length >= 2, 'no radio captions during news');
expect(caps.every((c) => c.text.indexOf('{') < 0), 'unfilled token in a caption');
out.steps.tokens = r.format('{istasyon} {frekans}: saat {saat}. {hava} Semt: {semt}. {yildiz} yıldız. {aranan} {haber}', 'lodos');
expect(out.steps.tokens.indexOf('{') < 0 && out.steps.tokens.indexOf('Lodos FM 98.4') === 0, 'token filling');

// ---- 6. per-vehicle memory, police scanner, bus default
game.events.emit('player:exitVehicle', { vehicle: car });
game.events.emit('player:enterVehicle', { vehicle: cop });
expect(r.current === 'telsiz' && r.list()[0] === 'telsiz', 'police car should start on the scanner');
caps.length = 0;
await run(7000);
out.steps.scanner = { captions: caps.filter((c) => c.kind === 'scanner').length, sample: caps[0] && caps[0].text, level: await level(1500) };
expect(out.steps.scanner.captions >= 1, 'scanner chatter missing');
r.next(); expect(r.current === r.stations[0].id, 'next() from the scanner');
game.events.emit('player:exitVehicle', { vehicle: cop });
game.events.emit('player:enterVehicle', { vehicle: bus });
expect(r.current === 'cayocagi', 'bus should start on the talk station, got ' + r.current);
game.events.emit('player:exitVehicle', { vehicle: bus });
game.events.emit('player:enterVehicle', { vehicle: car });
expect(r.current === 'cayocagi', 'car should remember its station (cayocagi), got ' + r.current);
game.events.emit('player:exitVehicle', { vehicle: car });
game.events.emit('player:enterVehicle', { vehicle: cop });
expect(r.current === r.stations[0].id, 'police car should remember the station chosen in it');

// ---- 7. parked-car stereo: audible near the car, fades, stops beyond ~40 m
game.events.emit('player:exitVehicle', { vehicle: cop });
game.events.emit('player:enterVehicle', { vehicle: car });
r.set('lodos'); await run(1500);
const inCar = await level(1500);
game.events.emit('player:exitVehicle', { vehicle: car });
L(3, 0); await run(500);
const near = await level(1500);
expect(r.parked && r.audible, 'parked stereo should keep playing');
L(25, 0); await run(800);
const mid = await level(1500);
L(60, 0); await run(800);
const far = await level(1200);
out.steps.parked = { inCar, near, mid, far, parkedAfter: r.parked };
expect(near.rms > 0 && near.rms < inCar.rms, 'parked stereo should be quieter than in the car');
expect(mid.rms < near.rms, 'parked stereo should fade with distance');
expect(!r.parked && !r.audible, 'parked stereo should stop far away');
L(0, 0);

// ---- 8. radio volume setting, finale override, captions off on foot
game.events.emit('player:enterVehicle', { vehicle: car });
await run(1500);
const v1 = await level(1200);
game.setSetting('radioVolume', 0);
await run(600);
const v0 = await level(1200);
game.setSetting('radioVolume', 0.8);
audio.music('finale'); await run(300);
const fin = r.audible;
audio.music(null);
out.steps.volume = { normal: v1, zero: v0, radioDuringFinale: fin };
expect(v0.rms < v1.rms * 0.15 && v1.peak > 0.02, 'radioVolume 0 should silence the radio (ambience stays)');
expect(fin === false, 'finale cue should override the radio');

// ---- 9. channel surfing + stats
for (let i = 0; i < 16; i++) { r.next(); await run(120); }
r.set(null); await run(1500);
game.events.emit('player:exitVehicle', { vehicle: car });
await run(2500);
const st = audio.stats();
out.steps.stats = { nodes: st.nodes, musicSources: st.musicSources, radio: st.radio };
expect(st.radio.parts === 0 && st.radio.sources === 0, 'radio parts leaked');
expect(st.radio.chunkCache <= 4, 'chunk cache unbounded');
out.steps.changes = changes.length;
out.errors = game.errors.length;
expect(game.errors.length === 0, 'game.errors is not empty');
out.ok = out.problems.length === 0;
window.__harnessResult = out;
window.__harnessDone = true;
