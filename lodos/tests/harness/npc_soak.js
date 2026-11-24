// peds + npcs together: cost per frame for 16 pedestrians + 12 fighting NPCs, then a 3-minute soak (errors / growth).
//   node tools/harness.mjs tests/harness/npc_soak.js --seconds 500 --quality high
import { bootAi, r2 } from './ped_common.js';

const { game, R, check, shot, look, errs } = await bootAi();
const { npcs, peds, characters, player, physics } = game;
try {
  const nav = game.world.nav;
  const walkNear = (x) => { const mx = (x.ax + x.bx) / 2, mz = (x.az + x.bz) / 2; const lim = x.width / 2 + x.sidewalk + 2; return nav.walkEdges.some((e) => { if (e.kind === 'crossing') return false; const dx = e.bx - e.ax, dz = e.bz - e.az; let u = ((mx - e.ax) * dx + (mz - e.az) * dz) / (dx * dx + dz * dz || 1); u = Math.max(0, Math.min(1, u)); return Math.hypot(e.ax + dx * u - mx, e.az + dz * u - mz) < lim; }); };
  const e = game.world.layout.edges.find((x) => x.district === 'merkez' && x.sidewalk > 0 && x.length > 120 && walkNear(x))
    || game.world.layout.edges.find((x) => x.sidewalk > 0 && x.length > 100 && walkNear(x) && !game.world.isWater((x.ax + x.bx) / 2, (x.az + x.bz) / 2));
  const ox = (e.ax + e.bx) / 2 - e.dirZ * (e.width / 2 + 1), oz = (e.az + e.bz) / 2 + e.dirX * (e.width / 2 + 1);
  player.spawn({ x: ox, z: oz, yaw: 0 });
  player.character.invulnerable = true;
  // time the two systems
  const cost = { peds: 0, npcs: 0, frames: 0 };
  for (const k of ['peds', 'npcs']) { const sys = game[k], up = sys.update; sys.update = (dt) => { const t0 = performance.now(); up(dt); cost[k] += performance.now() - t0; }; }
  const W = ['pistol', 'smg', 'rifle', 'shotgun'];
  const squad = () => {
    // 6 gang v 6 allies around the player, sturdy so the fight lasts; the dead are replaced
    const live = { gang: 0, ally: 0 };
    for (const n of npcs.list) if (n.alive) live[n.team]++;
    for (const team of ['gang', 'ally']) for (let i = live[team]; i < 6; i++) {
      const s = team === 'gang' ? -1 : 1, a = game.rng.range(-1, 1);
      npcs.spawn({ preset: team === 'gang' ? 'gang_a' : 'worker', team, position: [ox + s * 16 * e.dirX + a * 8 * e.dirZ, 0, oz + s * 16 * e.dirZ - a * 8 * e.dirX], weapon: W[i % 4], accuracy: 0.35, health: 300, behavior: 'guard', tag: 'soak' });
    }
  };
  const snap = () => ({ chars: characters.list.length, bodies: physics.world.bodies.length, npcs: npcs.list.length, peds: peds.list.length, live: peds.count, sceneKids: game.scene.children.length, heapMB: performance.memory ? r2(performance.memory.usedJSHeapSize / 1048576) : -1 });
  squad(); game.advance(5);
  look([ox - 22, 16, oz + 22], [ox, 1, oz]); await shot('soak_start');
  cost.peds = cost.npcs = 0;
  let frames = 0, worst = 0;
  for (let i = 0; i < 20; i++) { squad(); const t0 = performance.now(); game.advance(1); worst = Math.max(worst, (performance.now() - t0) / 60); frames += 60; }
  R.n.perf = { pedsLive: peds.count, npcsAlive: npcs.count, pedsMsPerFrame: r2(cost.peds / frames), npcsMsPerFrame: r2(cost.npcs / frames), charactersUpdateMs: r2(characters.stats.updateMs), charactersFixedMs: r2(characters.stats.fixedMs), wholeTickMs: r2(worst) };
  check('ai cost is small', cost.peds / frames < 0.6 && cost.npcs / frames < 0.8, R.n.perf);
  const s0 = snap();
  const series = [];
  for (let i = 0; i < 180; i++) { squad(); game.advance(1); if (i % 45 === 44) series.push(snap()); if (i === 90) peds.panic(player.position, 60, 8); }
  await shot('soak_end');
  npcs.clear('soak'); game.advance(40);
  const s1 = snap();
  R.n.soak = { start: s0, series, afterClear: s1, spawned: peds.stats.spawned, recycled: peds.stats.recycled };
  check('no growth', s1.chars <= s0.chars - 10 && s1.bodies <= s0.bodies && s1.npcs === 0 && series.every((s) => s.chars < 60 && s.npcs <= 30), [s0, s1]);
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
