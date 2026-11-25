// World voice barks: walking up to a calm pedestrian → spatial greeting + head turn, global / per-ped cooldowns,
// no greeting while aiming-ish states (wanted), scared bark on damage and after shots (panic), police shout during a
// pursuit, vehicle nudge, no errors.
//   node tools/harness.mjs tests/harness/voice_barks.js --seconds 150 --shots 1
import { bootAi, THREE } from './ped_common.js';
import { createAudio } from '../../src/audio/audio.js';

function createFakeWanted(game) {
  const w = {
    name: 'wanted', fake: true, level: 0, maxLevel: 5, suppressed: false, state: 'none', locked: false,
    setLevel(n) { const prev = w.level; w.level = Math.max(0, Math.min(n, 5)); w.state = w.level > 0 ? 'pursuit' : 'none'; if (prev !== w.level) game.events.emit('wanted:changed', { level: w.level, prev }); },
    add() {}, clear() { w.setLevel(0); }, lock() {}, crime() {}, reportSighting() {},
  };
  return w;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { game, R, check, look, shot, errs } = await bootAi({ audio: createAudio, wanted: createFakeWanted });
const { audio, player, peds, npcs } = game;
const out = {};
const barks = [];
game.events.on('voice:bark', (e) => barks.push({ tag: e.tag, text: e.text, ch: e.character, at: game.time.elapsed }));
async function run(sec) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await sleep(4); } }
const pc = () => player.character;
const CALM = new Set(['walk', 'pause', 'talk', 'wait', 'look', 'shop', 'sit']);

/** A calm walking pedestrian (not one we greeted already). */
function calmPed(exclude) {
  let best = null, bd = 1e9;
  for (const c of peds.list) {
    if (!c.alive || c.vehicle || exclude.has(c)) continue;
    if (!CALM.has(peds.stateOf(c))) continue;
    const d = c.position.distanceTo(pc().position);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
/** Put the player 1.6 m in front of the pedestrian, facing it. */
function approach(c) {
  const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
  const x = c.position.x + fx * 1.6, z = c.position.z + fz * 1.6;
  player.teleport(x, 0, z, Math.atan2(c.position.x - x, c.position.z - z));
}

try {
  audio.unlock();
  const ok = await audio.voices.ready;
  for (let i = 0; i < 60 && !audio.unlocked; i++) await sleep(50);
  check('voices available', ok && audio.voices.available, audio.voices.stats());
  player.spawn({ x: 0, z: 0, yaw: 0 });
  await run(6);
  out.peds = peds.list.length;
  check('peds spawned', peds.list.length > 4, peds.list.length);

  // voice set per look
  const sets = new Set(peds.list.map((c) => audio.barks.voiceSet(c)));
  out.sets = [...sets];

  // ---- 1. greeting
  const used = new Set();
  let a = calmPed(used); used.add(a);
  approach(a); await run(0.1);
  const g0 = barks.length;
  // re-place every slice: the ped keeps walking
  for (let i = 0; i < 6 && barks.length === g0; i++) { approach(a); await run(0.1); }
  const g = barks[g0];
  // the greeter is the faced pedestrian within 2.5 m (usually `a`; a companion walking with it may be nearer)
  check('greeting played by a ped next to the player', g && g.tag === 'greet' && g.ch.position.distanceTo(pc().position) < 2.8, g && { tag: g.tag, same: g.ch === a, d: g.ch.position.distanceTo(pc().position) });
  if (g) { used.add(g.ch); a = g.ch; }
  const h = audio.voices.list.find((v) => v.character === a);
  check('greeting is spatial', !!h && h.spatial && !!h.panner === !!h.src, h && { spatial: h.spatial, pending: h.pending });
  check('greeting voice matches sex', g && (a.look.sex === 'f') === /civ_f/.test(audio.voices.entry(audio.barks.last.id).speaker), [a.look.sex, audio.barks.last.id]);
  check('head turned to the player', a._look && Math.abs(a._look.x - pc().position.x) < 0.5, a._look);
  out.greet = g && { text: g.text, set: audio.barks.voiceSet(a) };
  look([pc().position.x + 3, 2.2, pc().position.z + 3], [a.position.x, 1.4, a.position.z], 45);
  await shot('greeting');

  // ---- 2. global cooldown: another ped within 8 s → silence
  const b = calmPed(used); used.add(b);
  const n1 = barks.length;
  for (let i = 0; i < 20; i++) { approach(b); await run(0.1); }
  check('global greeting cooldown holds', barks.filter((x, i) => i >= n1 && x.tag === 'greet').length === 0, barks.slice(n1).map((x) => x.tag));
  // after the cooldown a pedestrian greets again (keep standing in front of b; switch to others if b moved off)
  const n2 = barks.length, tFirst = g ? g.at : 0;
  const tried = new Set(used);
  let c2 = b;
  for (let i = 0; i < 90 && !barks.slice(n2).some((x) => x.tag === 'greet'); i++) {
    if (!c2 || !c2.alive || c2.position.distanceTo(pc().position) > 2.4 || i % 10 === 9) { tried.add(c2); c2 = calmPed(tried); if (!c2) { tried.clear(); for (const u of used) tried.add(u); c2 = calmPed(tried); } if (!c2) break; }
    approach(c2); await run(0.1);
  }
  const g2 = barks.slice(n2).find((x) => x.tag === 'greet');
  out.regreetAfter = g2 ? +(g2.at - tFirst).toFixed(2) : null;
  if (!g2) out.diag2 = { c2: !!c2, tried: tried.size, peds: peds.list.map((c) => [peds.stateOf(c), +c.position.distanceTo(pc().position).toFixed(1), tried.has(c)]) };
  for (const x of barks.slice(n2)) used.add(x.ch);
  check('greets again after 8 s', g2 && g2.at - tFirst >= 7.95 && g2.at - tFirst < 9.5, out.regreetAfter);
  // ---- 3. per-ped cooldown: ped a again after the global cooldown → no greeting (once per minute)
  await run(8.5);
  const n3 = barks.length;
  if (a.alive) for (let i = 0; i < 10; i++) { approach(a); await run(0.1); }
  check('per-ped cooldown holds', !barks.slice(n3).some((x) => x.tag === 'greet' && x.ch === a), barks.slice(n3).map((x) => x.tag));

  // ---- 4. no greeting while wanted
  await run(8.5);
  game.wanted.setLevel(1);
  const n4 = barks.length;
  const c4 = calmPed(used);
  if (c4) for (let i = 0; i < 6; i++) { approach(c4); await run(0.1); }
  check('no greeting while wanted', !barks.slice(n4).some((x) => x.tag === 'greet'), barks.slice(n4).map((x) => x.tag));
  game.wanted.setLevel(0);

  // ---- 5. scared on damage
  await run(3);
  const v = calmPed(new Set(barks.map((x) => x.ch)));   // one that has not spoken in the last seconds
  const n5 = barks.length;
  let dmg = null; const offD = game.events.on('character:damaged', (e) => { if (e.character === v) dmg = e.amount; });
  v.takeDamage(4, { type: 'melee', source: pc() });
  offD(); out.dmg = dmg;
  await run(0.2);
  check('scared bark on damage', barks.slice(n5).some((x) => x.tag === 'scared' && x.ch === v), barks.slice(n5).map((x) => x.tag));

  // ---- 6. shots → panic → a fleeing ped screams
  await run(5.5);
  const n6 = barks.length;
  { const near = calmPed(new Set()); if (near) { approach(near); await run(0.1); } }
  const p0 = pc().position.clone();
  peds.panic(p0, 40, 8);
  game.events.emit('combat:shot', { owner: pc(), weapon: 'pistol', noise: 60, position: p0 });
  await run(2.5);
  if (!barks.slice(n6).some((x) => x.tag === 'scared')) out.diag6 = peds.list.map((c) => [peds.stateOf(c), +c.position.distanceTo(p0).toFixed(1), barks.filter((x) => x.ch === c).map((x) => +x.at.toFixed(1))]).concat([+game.time.elapsed.toFixed(1)]);
  check('scared bark after shots', barks.slice(n6).some((x) => x.tag === 'scared'), barks.slice(n6).map((x) => x.tag + ':' + peds.stateOf(x.ch)));

  // ---- 7. police shout during a pursuit
  await run(1);
  game.wanted.setLevel(1);
  const pp = pc().position;
  const cop = npcs.spawn({ preset: 'cop', team: 'police', position: new THREE.Vector3(pp.x + 12, 0, pp.z), weapon: 'pistol', behavior: 'idle' });
  const n7 = barks.length;
  await run(1);
  check('police shout', barks.slice(n7).some((x) => (x.tag === 'chase' || x.tag === 'arrest') && x.ch === cop.character), barks.slice(n7).map((x) => x.tag));
  out.cop = barks.slice(n7).filter((x) => x.ch === cop.character).map((x) => x.text);
  // cooldown: no second cop line within 6 s
  const n7b = barks.length; await run(4);
  check('police cooldown', !barks.slice(n7b).some((x) => x.tag === 'chase' || x.tag === 'arrest'), barks.slice(n7b).map((x) => x.tag));
  cop.remove(); game.wanted.setLevel(0);

  // ---- 8. vehicle nudge → complaint (falls back to a scared line when no bump line exists)
  await run(2.5);
  const w = calmPed(new Set(barks.filter((x) => game.time.elapsed - x.at < 6).map((x) => x.ch)));
  const n8 = barks.length;
  game.events.emit('character:hitByVehicle', { character: w, vehicle: null, speed: 3, runOver: false });
  await run(0.1);
  check('vehicle nudge bark', barks.slice(n8).some((x) => x.ch === w), barks.slice(n8).map((x) => x.tag));

  // ---- 9. cutscene mode silences barks
  game.setMode('cutscene');
  const n9 = barks.length;
  game.events.emit('character:damaged', { character: calmPed(new Set()), amount: 3, info: { type: 'melee' } });
  await run(1);
  check('no barks in cutscene', barks.length === n9, barks.slice(n9).map((x) => x.tag));
  game.setMode('play');

  out.stats = { ...audio.barks.stats };
  out.voice = audio.voices.stats();
  out.barks = barks.map((x) => x.tag + ':' + x.text);
} catch (e) { R.fails.push('exception: ' + (e && e.stack || e)); }
check('no game errors', game.errors.length === 0, errs());
window.__harnessResult = { fails: R.fails, ...out };
window.__harnessDone = true;
