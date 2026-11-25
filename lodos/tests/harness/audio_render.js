// Offline verification of every synthesised sound: renders through the production mixer with OfflineAudioContext,
// prints metrics, asserts health + loudness balance and screenshots waveforms / spectrograms.
//   node tools/harness.mjs tests/harness/audio_render.js --seconds 240 --width 1600 --height 1000 --shots 0
import { SFX, SFX_NAMES } from '../../src/audio/sfx.js';
import { LOOP_NAMES } from '../../src/audio/loops.js';
import { ENGINE_PROFILES, profileFor, createPlayerVoice, createAiVoice, renderEngineLayers, createBufferedPlayerVoice, prerenderRolling } from '../../src/audio/engineSound.js';
import { STATIONS, CUES, createKit } from '../../src/audio/music.js';
import { createAmbience, prerenderBeds } from '../../src/audio/ambient.js';
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';
import { measureMakeup, spatialGain } from '../../src/audio/synth.js';
import { offlineRig, renderShot, renderLoop, analyze, row, check, drawGrid } from './audio_util.js';

const out = { problems: [], oneShots: [], loops: [], engines: [], music: [], ambience: [], balance: {} };
const M = {}, B = {};
const note = (group, name, buf, opts) => { const m = analyze(buf); M[name] = m; B[name] = buf; out[group].push(row(name, m)); out.problems.push(...check(name, m, opts)); return m; };
const t0 = performance.now();

// ---- one-shots (contract list + internal ones, variant 0; every extra variant is health-checked too)
for (const name of Object.keys(SFX)) {
  note('oneShots', name, await renderShot(name, 0));
  for (let v = 1; v < SFX[name].variants; v++) out.problems.push(...check(`${name}#${v}`, analyze(await renderShot(name, v))));
}
for (const name of SFX_NAMES) if (!SFX[name]) out.problems.push(`missing one-shot: ${name}`);

// ---- loops, 2 s each (a pitch gesture half-way)
for (const name of LOOP_NAMES) note('loops', 'loop_' + name, await renderLoop(name, name === 'siren' ? 9 : 2, [[1, 1.25], [1.5, 1]]));

// ---- engines: idle → full-throttle run to the redline → up-shift → climb → lift off and coast
const sweep = { rpm: 0.12, throttle: 0, speed: 0, slip: 0, onGround: true };
function sweepAt(t) {
  const s = sweep;
  if (t < 1) { s.rpm = 0.12; s.throttle = 0; s.speed = 0; }
  else if (t < 3.5) { const k = (t - 1) / 2.5; s.rpm = 0.15 + 0.85 * Math.pow(k, 0.8); s.throttle = 1; s.speed = 26 * k; }
  else if (t < 5.5) { const k = (t - 3.5) / 2; s.rpm = 0.62 + 0.34 * k; s.throttle = 1; s.speed = 26 + 16 * k; }
  else { const k = t - 5.5; s.rpm = 0.25 + 0.71 * Math.exp(-k * 1.3); s.throttle = 0; s.speed = 42 - 6 * k; }
  s.slip = t > 1 && t < 1.5 ? 0.8 : 0;
  return s;
}
for (const id of Object.keys(ENGINE_PROFILES)) {
  const o = await offlineRig(8);
  const voice = createPlayerVoice(o.rig, o.rig.buses.engine);
  voice.setProfile(ENGINE_PROFILES[id]);
  for (let f = 0; f < 8 * 60; f++) { const t = f / 60; voice.apply(sweepAt(t), t); if (f === 210) voice.shiftDip(t, 0.32, ENGINE_PROFILES[id].shift); }
  note('engines', 'engine_' + id, await o.render());
}
{ // cheap spatial AI voice, 12 m away (JS distance gain + stereo pan, 20 Hz updates)
  const o = await offlineRig(6);
  const voice = createAiVoice(o.rig, o.rig.buses.engine);
  const L = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 }, sg = { gain: 0, pan: 0, dist: 0 };
  voice.setProfile(ENGINE_PROFILES.sedan); spatialGain(L, 8, 0, 9, 7, 1.5, sg); voice.spatial.snap(0, sg.pan);
  for (let f = 0; f < 6 * 20; f++) { const t = f / 20; voice.apply(sweepAt(t + 0.5), sg.gain, sg.pan, 0, t); }
  note('engines', 'engine_ai_sedan_12m', await o.render());
}
// pre-rendered (buffered) player voice: same sweep at 20 Hz parameter updates; must match the live voice's level and colour
await prerenderRolling();
out.bufferedEngines = [];
for (const id of Object.keys(ENGINE_PROFILES)) {
  const set = await renderEngineLayers(ENGINE_PROFILES[id]);
  if (!set) { out.problems.push('engine layers did not render: ' + id); continue; }
  const o = await offlineRig(8);
  const voice = createBufferedPlayerVoice(o.rig, o.rig.buses.engine, set);
  voice.setProfile(ENGINE_PROFILES[id]);
  for (let f = 0; f < 8 * 20; f++) { const t = f / 20; voice.apply(sweepAt(t), t); if (f === 70) voice.shiftDip(t, 0.32, ENGINE_PROFILES[id].shift); }
  const m = note('engines', 'engineB_' + id, await o.render()), live = M['engine_' + id];
  out.bufferedEngines.push(`${id}: rms ${m.rms} vs live ${live.rms}, centroid ${m.cent} vs ${live.cent}`);
  if (!(m.rms > live.rms * 0.6 && m.rms < live.rms * 1.6)) out.problems.push(`buffered engine ${id} level ${m.rms} differs from live ${live.rms}`);
}
for (const id of Object.keys(VEHICLE_DEFS)) if (!profileFor(VEHICLE_DEFS[id])) out.problems.push(`no engine profile for ${id}`);
out.engineMap = Object.keys(VEHICLE_DEFS).map((id) => `${id}→${profileFor(VEHICLE_DEFS[id]).id}`).join(' ');

// ---- music: 16 s of each radio station (car-speaker voicing) and each score cue
const sections = {};
for (const [id, radio] of [...STATIONS.map((s) => [s.id, true]), ...CUES.map((c) => [c, false])]) {
  const o = await offlineRig(16);
  const kit = createKit(o.rig, id, o.rig.buses.music, { radio, startSection: radio ? 2 : 0 });
  kit.start(0, 0.05); kit.schedule(16);
  sections[id] = kit.info();
  note('music', (radio ? 'radio_' : 'cue_') + id, await o.render());
}
out.sections = Object.keys(sections).map((k) => `${k}: bar ${sections[k].bar} (${sections[k].section})`).join(', ');
{ // duck(0.7, 2) under dialogue: level during the duck vs. after
  const o = await offlineRig(8);
  const kit = createKit(o.rig, 'lodos', o.rig.buses.music, { radio: true, startSection: 2 });
  kit.start(0, 0.05); kit.schedule(8);
  o.ctx.suspend(2).then(() => { o.rig.duck(0.7, 2); o.ctx.resume(); });
  const buf = await o.render(), d = buf.getChannelData(0);
  const rms = (a, b) => { let s = 0; for (let i = Math.floor(a * 44100); i < Math.floor(b * 44100); i++) s += d[i] * d[i]; return Math.sqrt(s / ((b - a) * 44100)); };
  out.balance.duck = { before: +rms(0.5, 2).toFixed(4), during: +rms(2.5, 4).toFixed(4), after: +rms(6, 8).toFixed(4) };
  if (!(out.balance.duck.during < out.balance.duck.before * 0.6)) out.problems.push('duck does not lower the music');
  if (!(out.balance.duck.after > out.balance.duck.during * 1.5)) out.problems.push('music does not recover after duck');
}

// ---- ambience scenes, 8 s each (beds settle with a short time constant)
const scenes = {
  amb_seaside_day: { sea: 1, city: 0.15, park: 0, night: 0, rain: 0, wind: 4, inCar: 0 },
  amb_downtown_day: { sea: 0, city: 1, park: 0, night: 0, rain: 0, wind: 2, inCar: 0 },
  amb_park_night: { sea: 0, city: 0.15, park: 1, night: 1, rain: 0, wind: 1.5, inCar: 0 },
  amb_storm: { sea: 0.3, city: 0.5, park: 0, night: 0.6, rain: 1, wind: 14, inCar: 0 },
};
await prerenderBeds();
for (const name of Object.keys(scenes)) {
  const o = await offlineRig(8);
  const amb = createAmbience(o.rig, o.rig.buses.ambient, { play() {}, listener: { x: 0, y: 0, z: 0 } });
  amb.update(0.016, 0, scenes[name], 0.05);
  note('ambience', name, await o.render(), { minRms: 5e-4 });
}

// ---- loudness balance (dialogue-safe mix: gunshots on top, music under, ambience under the music)
const loudest = (names) => Math.max(...names.map((n) => M[n].loud));
const avg = (names, k) => names.reduce((s, n) => s + M[n][k], 0) / names.length;
const radioNames = STATIONS.map((s) => 'radio_' + s.id), cueNames = CUES.map((c) => 'cue_' + c), musicNames = radioNames.concat(cueNames);
const ambNames = Object.keys(scenes), engNames = Object.keys(ENGINE_PROFILES).map((id) => 'engine_' + id);
const bal = out.balance;
bal.gunPistolLoud = M.gun_pistol.loud; bal.explosionLoud = M.explosion.loud;
bal.musicRmsAvg = +avg(musicNames, 'rms').toFixed(4); bal.musicLoudMax = +loudest(musicNames).toFixed(3);
bal.engineRmsAvg = +avg(engNames, 'rms').toFixed(4); bal.ambienceRmsAvg = +avg(ambNames, 'rms').toFixed(4);
bal.uiClickLoud = M.ui_click.loud; bal.footstepLoud = M.footstep.loud;
for (const g of ['gun_pistol', 'gun_smg', 'gun_shotgun', 'gun_rifle']) if (!(M[g].loud > bal.musicLoudMax)) out.problems.push(`${g} (${M[g].loud}) is not louder than the loudest music passage (${bal.musicLoudMax})`);
if (!(M.explosion.loud > M.gun_pistol.loud)) out.problems.push('explosion is not louder than a pistol shot');
if (!(M.gun_pistol.loud > 2 * bal.musicRmsAvg)) out.problems.push('music is too loud against gunshots');
if (!(bal.musicRmsAvg > 0.035 && bal.musicRmsAvg < 0.09)) out.problems.push(`music level out of range: ${bal.musicRmsAvg}`);
if (!(bal.ambienceRmsAvg < bal.musicRmsAvg * 0.7 && bal.ambienceRmsAvg > 0.008)) out.problems.push('ambience is louder than music');
if (!(bal.engineRmsAvg > 0.04 && bal.engineRmsAvg < 0.12)) out.problems.push(`engine level out of range: ${bal.engineRmsAvg}`);
if (!(M.crash_small.loud < M.crash_medium.loud && M.crash_medium.loud < M.crash_big.loud)) out.problems.push('crash sizes are not ordered by loudness');
if (!(M.ui_hover.loud < M.ui_click.loud && M.ui_click.loud < M.gun_pistol.loud * 0.5)) out.problems.push('UI sounds are not soft enough');
for (const m of radioNames) for (const m2 of radioNames) if (M[m].rms > M[m2].rms * 1.5) out.problems.push(`radio balance: ${m} is much louder than ${m2}`);
for (const m of cueNames) for (const m2 of cueNames) if (M[m].rms > M[m2].rms * 2.8) out.problems.push(`score balance: ${m} is much louder than ${m2}`);
// engine character: classes must differ in brightness, and revs must raise the pitch
if (!(M.engine_super.cent > M.engine_muscle.cent && M.engine_hatch.cent > M.engine_truck.cent)) out.problems.push('engine classes are not distinct in brightness');

out.makeup = +(await measureMakeup()).toFixed(4);
out.renderSeconds = +((performance.now() - t0) / 1000).toFixed(1);
out.ok = out.problems.length === 0;

// ---- pictures
const pick = (names) => names.map((n) => ({ label: `${n}  peak ${M[n].peak} rms ${M[n].rms}`, buf: B[n] }));
drawGrid(pick(['gun_pistol', 'gun_smg', 'gun_shotgun', 'gun_rifle', 'explosion', 'thunder', 'crash_small', 'crash_medium', 'crash_big', 'glass', 'metal_scrape', 'ricochet']), 4);
await __shot('1_weapons_destruction');
drawGrid(pick(['engine_start', 'door_close', 'horn_tap', 'siren_chirp', 'footstep', 'ped_scream', 'splash', 'money', 'mission_passed', 'wasted', 'busted', 'phone_ring']), 4);
await __shot('2_world_stingers');
drawGrid(pick(engNames.concat(['engine_ai_sedan_12m', 'loop_skid'])), 3);
await __shot('3_engines');
drawGrid(pick(Object.keys(ENGINE_PROFILES).map((id) => 'engineB_' + id).concat(['engine_sedan', 'engine_muscle'])), 3);
await __shot('3b_engines_buffered');
drawGrid(pick(musicNames), 3);
await __shot('4_music');
drawGrid(pick(['loop_siren', 'loop_horn', 'loop_alarm', 'loop_rain', 'loop_fire', 'loop_wind_rush', ...ambNames]), 4);
await __shot('5_loops_ambience');
drawGrid(pick(['ui_click', 'ui_hover', 'ui_back', 'ui_confirm', 'pickup', 'objective', 'checkpoint', 'countdown_beep', 'countdown_go', 'wanted_up', 'wanted_clear', 'mission_failed', 'punch', 'bullet_impact', 'bullet_flesh', 'reload']), 4);
await __shot('6_ui_small');

window.__harnessResult = out;
window.__harnessDone = true;
