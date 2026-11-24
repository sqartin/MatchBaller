// QA: spawn the player (player.spawn, as flow's respawn does) at EVERY layout POI of the real city, settle 2 s, check the
// feet sit on world.surfaceY (not sunk, not floating, not in the sea) and that the player can walk 10 m from there.
//   node tools/harness.mjs tests/harness/qa_pois.js --seconds 900
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, shot } = Q;
const { player, world } = game;
const sy = (x, z) => (world.surfaceY ? world.surfaceY(x, z) : world.heightAt(x, z));
const bad = [], walkBad = [], rows = [];
try {
  game.flow.startup({}); await run(0.5);
  game.flow.newGame(); await run(2.5); game.flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(0.5); Q.closeMenus();
  game.wanted.clear();
  Q.watch('pois');
  const shots = new Set(['ferry_pier', 'lighthouse', 'beach_club', 'marina_workshop', 'hospital_2', 'garage']);
  for (const p of world.pois) {
    game.wanted.clear();
    if (game.traffic.clearArea) game.traffic.clearArea({ x: p.x, y: 0, z: p.z }, 25);
    player.spawn({ x: p.x, z: p.z, yaw: p.yaw || 0 });
    await run(2);
    const c = player.character, pos = player.position;
    const dy = pos.y - sy(pos.x, pos.z);
    const row = { n: p.name, x: Math.round(pos.x), z: Math.round(pos.z), dy: +dy.toFixed(2), ground: !!(c && c.onGround), water: world.isWater(pos.x, pos.z), alive: player.alive };
    if (Math.abs(dy) > 0.25 || row.water || !row.alive || (c && !c.onGround)) bad.push(row);
    if (shots.has(p.name)) await shot('poi_' + p.name);
    // walk: try 8 headings until one gets 10 m
    let best = 0;
    for (let k = 0; k < 8 && best < 10; k++) {
      const sx = pos.x, sz = pos.z;
      game.cameraRig.yaw = (k / 8) * Math.PI * 2 + (p.yaw || 0);
      drive({ moveY: 1, moveX: 0 }); Q.hold('sprint', true);
      await run(2.4);
      release();
      await run(0.3);
      best = Math.max(best, Math.hypot(pos.x - sx, pos.z - sz));
      const dy2 = pos.y - sy(pos.x, pos.z);
      if (Math.abs(dy2) > 0.3 && !world.isWater(pos.x, pos.z)) { walkBad.push({ n: p.name, k, dy: +dy2.toFixed(2), x: Math.round(pos.x), z: Math.round(pos.z) }); break; }
      if (best < 10) { player.spawn({ x: p.x, z: p.z, yaw: p.yaw || 0 }); await run(0.6); }
    }
    row.walk = Math.round(best);
    if (best < 10) walkBad.push({ n: p.name, best: Math.round(best) });
    rows.push(row);
  }
  check('player stands on the ground at every POI', bad.length === 0, bad);
  check('player walks 10 m from every POI', walkBad.length === 0, walkBad);
  R.notes.pois = rows.length;
  R.notes.sample = rows.filter((r) => /hospital|police|ferry|lighthouse|beach|marina/.test(r.n));
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
