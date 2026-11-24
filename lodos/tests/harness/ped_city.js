// peds + npcs once through the REAL world.js (city meshes + colliders) at the ferry pier start.
//   node tools/harness.mjs tests/harness/ped_city.js --seconds 400 --quality medium
import { bootAi, createPlot, r2 } from './ped_common.js';
import { createWorld } from '../../src/world/world.js';
import { createSky } from '../../src/world/sky.js';

const { game, R, check, look, shot, errs } = await bootAi({ world: createWorld, sky: createSky });
const { peds, npcs, player } = game;
try {
  const poi = game.world.poi('ferry_pier');
  player.spawn({ x: poi.x, z: poi.z, yaw: poi.yaw });
  game.advance(8);
  const plot = createPlot(game);
  let graphRoad = 0, onRoad = 0, samples = 0, sunk = 0, minLive = 99;
  for (let i = 0; i < 120; i++) {
    game.advance(0.5); plot.sample(); minLive = Math.min(minLive, peds.count);
    for (const c of peds.list) {
      const st = peds.stateOf(c);
      if (!['walk', 'pause', 'talk', 'wait'].includes(st)) continue;
      samples++;
      if (game.world.isRoad(c.position.x, c.position.z) && !peds.onCrossing(c)) {
        let graph = false;
        for (const e of game.world.nav.walkEdges) {
          if (e.kind === 'crossing') continue;
          const dx = e.bx - e.ax, dz = e.bz - e.az; let u = ((c.position.x - e.ax) * dx + (c.position.z - e.az) * dz) / (dx * dx + dz * dz || 1); u = Math.max(0, Math.min(1, u));
          const qx = e.ax + dx * u, qz = e.az + dz * u;
          if (Math.hypot(qx - c.position.x, qz - c.position.z) < 1.35 && game.world.isRoad(qx, qz)) { graph = true; break; }
        }
        if (graph) graphRoad++; else onRoad++;
      }
      const sy = game.world.surfaceY ? game.world.surfaceY(c.position.x, c.position.z) : 0;
      if (Math.abs(c.group.position.y - sy) > 0.08) sunk++;
    }
  }
  const P = player.position;
  R.n.city = { target: peds.target, live: peds.count, minLive, samples, onRoad, graphRoad, heightMismatch: sunk, bodies: peds.list.filter((c) => c.body).length, stats: { ...peds.stats } };
  plot.draw(P.x, P.z, 260, `ferry pier, 60 s  live ${peds.count}/${peds.target}`); await shot('city_plot'); plot.hide();
  check('city: budget', peds.count >= peds.target - 2, [peds.count, peds.target]);
  check('city: carriageway', onRoad <= samples * 0.01, [onRoad, samples]);
  const near = peds.list.slice().sort((a, b) => a.position.distanceTo(P) - b.position.distanceTo(P))[0];
  if (near) { const q = near.position; look([q.x + 7, 3.2, q.z + 7], [q.x, 1, q.z]); game.advance(0.1); R.n.nearPed = { pos: [r2(q.x), r2(q.y), r2(q.z)], groupY: r2(near.group.position.y), visible: near.group.visible, water: game.world.isWater(q.x, q.z), h: game.world.heightAt(q.x, q.z), state: peds.stateOf(near), body: !!near.body, player: [r2(P.x), r2(P.y), r2(P.z)] }; await shot('city_ped'); }
  // an NPC walks 60 m through the real city colliders, a guard fights a gangster
  const sp = game.world.findSpawn(P, { kind: 'foot', min: 40, max: 70 });
  const goal = { x: sp.x, z: sp.z };
  const walker = npcs.spawn({ preset: 'selin', team: 'ally', position: [P.x + 2, P.y, P.z + 2], weapon: 'pistol', tag: 'c' });
  let ok = 0; walker.goTo(goal, { run: true, onArrive: () => { ok = 1; } });
  let t = 0; while (!ok && t < 60) { game.advance(0.25); t += 0.25; }
  R.n.cityGoTo = { metres: r2(Math.hypot(goal.x - P.x, goal.z - P.z)), seconds: t, arrived: ok };
  check('city: goTo arrives', ok === 1, R.n.cityGoTo);
  const thug = npcs.spawn({ preset: 'gang_a', team: 'gang', position: [goal.x + 10, 0.2, goal.z], weapon: 'pistol', accuracy: 0.3, behavior: 'guard', tag: 'c' });
  walker.setBehavior('guard'); walker.accuracy = 0.9;
  t = 0; while (thug.alive && walker.alive && t < 40) { game.advance(0.25); t += 0.25; }
  R.n.cityFight = { seconds: t, thugAlive: thug.alive, walkerAlive: walker.alive };
  check('city: fight resolves', !thug.alive || !walker.alive, R.n.cityFight);
  look([goal.x + 12, 6, goal.z + 12], [goal.x + 4, 1, goal.z]); await shot('city_fight');
  npcs.clear();
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
