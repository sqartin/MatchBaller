// Full game (bootAll, real city): new game, then a shooting in a crowd, an aimed-at pedestrian, a gang fight with
// cover next to the player and two minutes of play — zero system errors.
//   node tools/harness.mjs tests/harness/ped_boot.js --seconds 600 --quality medium
import { boot } from '../../src/debug/bootAll.js';
import * as THREE from 'three';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const { flow, player, peds, npcs, combat, wanted } = game;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); } }
const shot = async (label) => { for (let i = 0; i < 3; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 60)); } await __shot(label); };
const r2 = (v) => Math.round(v * 100) / 100;
const R = { fails: [], n: {}, stubs: Object.keys(game).filter((k) => game[k] && game[k].isStub === true) };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } };
const errs = () => game.errors.slice(0, 6).map((e) => `${e.system}.${e.hook}: ${e.message}`.slice(0, 300));
const reports = []; game.events.on('peds:report', (e) => reports.push(e.kind));
try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  if (game.missions && game.missions.abort) game.missions.abort();
  await run(0.5);
  if (game.ui && game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
  player.character.invulnerable = true;
  await run(15);
  R.n.start = { peds: peds.count, target: peds.target, live: peds.list.length };
  // shooting in a crowd
  player.inventory.give('pistol', 120); player.inventory.select('pistol');
  const P = player.position;
  let v = null, bd = 1e9;
  for (const c of peds.list) { const d = Math.hypot(c.position.x - P.x, c.position.z - P.z); if (c.alive && d < bd) { bd = d; v = c; } }
  if (v) {
    const yaw = Math.atan2(v.position.x - P.x, v.position.z - P.z);
    player.teleport(v.position.x - Math.sin(yaw) * 7, P.y, v.position.z - Math.cos(yaw) * 7, yaw);
    await run(0.6);
    const o = new THREE.Vector3(P.x, P.y + 1.45, P.z);
    for (let i = 0; i < 10 && v.alive; i++) { combat.fire(player.character, o, v.chest(new THREE.Vector3()).sub(o), { inventory: player.inventory }); await run(0.2); }
    await run(1.5);
    const states = {}; for (const c of peds.list) { const s = peds.stateOf(c); states[s] = (states[s] || 0) + 1; }
    R.n.afterShooting = { victimDead: !v.alive, states, wanted: wanted.level };
    await shot('boot_shooting');
  }
  // a gang fight with cover next to the player
  const F = { x: P.x + 10, z: P.z + 10 };
  for (let i = 0; i < 3; i++) {
    npcs.spawn({ preset: 'gang_a', team: 'gang', position: [F.x + i * 2, P.y, F.z], weapon: ['pistol', 'smg', 'rifle'][i], accuracy: 0.4, behavior: 'guard', tag: 'bt' });
    npcs.spawn({ preset: 'worker', team: 'ally', position: [F.x + i * 2, P.y, F.z + 26], yaw: Math.PI, weapon: ['smg', 'pistol', 'shotgun'][i], accuracy: 0.4, behavior: 'guard', tag: 'bt' });
  }
  let covered = 0;
  for (let i = 0; i < 300; i++) { game.advance(0.1); if (i % 5 === 0) await yieldNow(); for (const n of npcs.list) if (n.tag === 'bt' && n.cover && n.cover.reached && n.cover.on) covered++; }
  R.n.fight = { covered, alive: npcs.list.filter((n) => n.tag === 'bt' && n.alive).length };
  await shot('boot_fight');
  npcs.clear('bt');
  await run(90);
  R.n.end = { peds: peds.count, corpses: peds.stats.corpses, reports, stats: { ...peds.stats, thinkMs: r2(peds.stats.thinkMs) }, npcThinkMs: r2(npcs.stats.thinkMs), fps: r2(game.stats.fps) };
  check('peds alive in the city', peds.count >= Math.min(4, peds.target), R.n.end);
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
