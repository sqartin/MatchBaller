// npcs AI: cover usage in a 4 v 4 behind crates / a parked car, 10 mixed fights with ranks (no friendly-fire kills,
// line-of-fire holds), reinforcements, retreat when hurt, corpse cleanup.
//   node tools/harness.mjs tests/harness/npc_ai.js --seconds 500
import { bootAi, r2 } from './ped_common.js';

const { game, R, check, look, shot, box, errs } = await bootAi({ player: undefined });
const { npcs, characters, vehicles, events } = game;
const adv = (s) => game.advance(s);
const until = (fn, max, step = 0.1) => { let t = 0; while (t < max && !fn()) { adv(step); t += step; } return t; };
const side = (team) => (team === 'ally' || team === 'player' ? 'A' : team);
let ffDamage = 0, ffKills = 0; const ffWho = [];
events.on('character:damaged', (e) => {
  const s = e.info && e.info.source, v = e.character;
  if (!s || !s.team || s === v || !v.team) return;
  if (side(s.team) === side(v.team)) { ffDamage += e.amount; if (ffWho.length < 6) ffWho.push([s.team, v.team, r2(e.amount), e.info.type]); }
});
events.on('character:died', (e) => { const s = e.info && e.info.source, v = e.character; if (s && s.team && v.team && s !== v && side(s.team) === side(v.team)) ffKills++; });
let helps = 0; events.on('npcs:reinforcements', () => helps++);
try {
  game.peds.setEnabled(false);
  const W = ['pistol', 'smg', 'shotgun', 'rifle'];
  // dry land for every fight (the flat test ground lies over the city data: NPCs never take cover in the sea)
  const wd = game.world, spots = [];
  const dry = (x, z) => { for (let a = -14; a <= 14; a += 3.5) for (let b = -8; b <= 40; b += 4) if (wd.isWater(x + a, z + b)) return false; return true; };
  for (let x = -1080; x <= 1080 && spots.length < 14; x += 90) for (let z = -660; z <= 660 && spots.length < 14; z += 90) if (dry(x, z) && spots.every((p) => Math.hypot(p.x - x, p.z - z) > 85)) spots.push({ x, z });
  R.n.spots = spots.length;

  // ---- 4 v 4 across a yard with crates, a wall and a parked car: cover usage
  {
    const ox = spots[0].x, oz = spots[0].z;
    box(ox - 4, 0.6, oz + 9, 1.2, 0.6, 0.4); box(ox + 5, 0.6, oz + 10, 1.2, 0.6, 0.4); box(ox, 1.2, oz + 16, 0.5, 1.2, 2.5);
    box(ox - 3, 0.6, oz + 23, 1.2, 0.6, 0.4); box(ox + 4, 0.6, oz + 22, 1.2, 0.6, 0.4);
    const car = vehicles.spawn('muscle', { position: [ox + 9, 0.5, oz + 17], yaw: 0 });
    const gang = [], ally = [];
    for (let i = 0; i < 4; i++) {
      gang.push(npcs.spawn({ preset: i % 2 ? 'gang_a' : 'gang_b', team: 'gang', position: [ox + i * 3 - 4.5, 0, oz + 2], yaw: 0, weapon: W[i], accuracy: 0.5, behavior: 'guard', tag: 'cov' }));
      ally.push(npcs.spawn({ preset: i % 2 ? 'worker' : 'selin', team: 'ally', position: [ox + i * 3 - 4.5, 0, oz + 30], yaw: Math.PI, weapon: W[3 - i], accuracy: 0.5, behavior: 'guard', tag: 'cov' }));
    }
    const all = gang.concat(ally);
    const usedCover = new Set(), tactics = {};
    let hideFrames = 0;
    look([ox - 18, 11, oz + 16], [ox, 1, oz + 16]);
    const alive = (l) => l.filter((n) => n.alive).length;
    let t = 0, shotMid = false;
    while (t < 120 && alive(gang) && alive(ally)) {
      adv(0.1); t += 0.1;
      for (const n of all) { if (!n.alive) continue; if (n.cover.on && n.cover.reached) usedCover.add(n); if (n.tactic) tactics[n.tactic] = (tactics[n.tactic] || 0) + 1; if (n.character.state === 'pose') hideFrames++; }
      if (!shotMid && usedCover.size >= 3) { shotMid = true; await shot('cover_4v4'); }
    }
    await shot('cover_4v4_end');
    R.n.cover4v4 = { seconds: r2(t), gangAlive: alive(gang), allyAlive: alive(ally), inCover: usedCover.size, tactics, hideFrames, helps, ff: [r2(ffDamage), ffKills], lofHolds: npcs.stats.lofHolds };
    check('4v4: resolves', !alive(gang) || !alive(ally), R.n.cover4v4);
    check('4v4: at least 4 fighters used cover', usedCover.size >= 4, R.n.cover4v4);
    check('4v4: reinforcement calls', helps >= 1, helps);
    npcs.clear('cov'); vehicles.despawn(car); adv(0.5);
  }

  // ---- 10 fights in ranks (back row behind the front row) — no friendly-fire kills
  {
    const res = [];
    const ff0 = ffKills;
    for (let f = 0; f < 10; f++) {
      const ox = spots[1 + f].x, oz = spots[1 + f].z;
      if (f % 2 === 0) { box(ox - 3, 0.6, oz + 12, 1.2, 0.6, 0.4); box(ox + 3, 0.6, oz + 20, 1.2, 0.6, 0.4); }
      const gang = [], ally = [];
      const per = 3 + (f % 3);
      for (let i = 0; i < per; i++) {
        const row = i % 2, col = (i >> 1) - 0.5;
        gang.push(npcs.spawn({ preset: 'gang_a', team: f % 4 === 3 ? 'police' : 'gang', position: [ox + col * 1.6 + (game.rng.next() - 0.5), 0, oz + 2 - row * 3], yaw: 0, weapon: W[(i + f) % 4], accuracy: 0.3 + 0.1 * (i % 5), behavior: 'guard', tag: 'ff' }));
        ally.push(npcs.spawn({ preset: 'worker', team: f % 4 === 3 ? 'gang' : 'ally', position: [ox + col * 1.6 + (game.rng.next() - 0.5), 0, oz + 30 + row * 3], yaw: Math.PI, weapon: W[(i + f + 1) % 4], accuracy: 0.3 + 0.1 * ((i + 2) % 5), behavior: 'guard', tag: 'ff' }));
      }
      const alive = (l) => l.filter((n) => n.alive).length;
      const t = until(() => !alive(gang) || !alive(ally), 120, 0.1);
      res.push({ t: r2(t), a: alive(gang), b: alive(ally) });
      if (f === 1) { look([ox - 18, 12, oz + 16], [ox, 1, oz + 16]); await shot('ranks_fight'); }
      npcs.clear('ff'); adv(0.3);
    }
    R.n.tenFights = { fights: res, friendlyKills: ffKills - ff0, friendlyDamage: r2(ffDamage), ffSamples: ffWho, lofHolds: npcs.stats.lofHolds, covers: npcs.stats.covers };
    check('10 fights resolve', res.every((r) => !r.a || !r.b), res);
    check('no friendly-fire kills over 10 fights', ffKills - ff0 === 0, R.n.tenFights);
  }

  // ---- retreat when badly hurt + reinforcements join + corpse cleanup
  {
    const ox = spots[12].x, oz0 = spots[12].z;
    const g1 = npcs.spawn({ preset: 'gang_a', team: 'gang', position: [ox, 0, oz0], yaw: 0, weapon: 'smg', accuracy: 0.2, behavior: 'guard', tag: 'r' });
    const mate = npcs.spawn({ preset: 'gang_b', team: 'gang', position: [ox + 30, 0, oz0 - 10], yaw: Math.PI, weapon: 'pistol', accuracy: 0.4, behavior: 'guard', tag: 'r' });
    const foe = npcs.spawn({ preset: 'cop', team: 'police', position: [ox, 0, oz0 + 22], yaw: Math.PI, weapon: 'pistol', accuracy: 0.05, behavior: 'guard', tag: 'r', health: 2000 });
    adv(2.5);
    const joined = mate.target === foe.character;
    g1.character.health = g1.character.maxHealth * 0.25;
    const d0 = Math.hypot(g1.position.x - foe.position.x, g1.position.z - foe.position.z);
    let retreatSeen = false;
    for (let i = 0; i < 30; i++) { adv(0.1); if (g1.tactic === 'retreat' || g1.retreat) retreatSeen = true; }
    const d1 = Math.hypot(g1.position.x - foe.position.x, g1.position.z - foe.position.z);
    R.n.retreat = { joined, retreatSeen, d0: r2(d0), d1: r2(d1), alive: g1.alive };
    check('mate 30 m away joins after the call for help', joined, R.n.retreat);
    check('badly hurt NPC retreats', !g1.alive || (retreatSeen && d1 > d0 + 1), R.n.retreat);
    const before = characters.list.length;
    g1.character.kill(); mate.character.kill();
    look([ox + 200, 30, oz0 + 200], [ox + 260, 0, oz0 + 260]);          // bodies out of view
    adv(50);
    R.n.corpses = { before, after: characters.list.length };
    check('corpses out of view are cleaned up after 45 s', characters.list.length === before - 2, R.n.corpses);
    npcs.clear('r');
  }
  R.n.stats = { ...npcs.stats, thinkMs: r2(npcs.stats.thinkMs) };
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
