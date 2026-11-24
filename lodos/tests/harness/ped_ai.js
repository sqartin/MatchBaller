// peds AI: witnesses of a killing in a crowd flee (and stay off the carriageway), silent kill + perception / contagion,
// aim-at reactions, bodies appear when the player aims at far pedestrians, phone report raises the wanted level.
//   node tools/harness.mjs tests/harness/ped_ai.js --seconds 400 --quality high
import { bootAi, createPlot, r2, THREE } from './ped_common.js';
import { createWanted } from '../../src/gameplay/wanted.js';
window.__ONLY1 = true;

const { game, R, check, look, shot, errs } = await bootAi({ wanted: createWanted });
const { peds, player, combat, wanted, events } = game;
const { layout, nav } = game.world;
const adv = (s) => game.advance(s);
const seg = (px, pz, e) => { const dx = e.bx - e.ax, dz = e.bz - e.az, l2 = dx * dx + dz * dz || 1; let t = ((px - e.ax) * dx + (pz - e.az) * dz) / l2; t = Math.max(0, Math.min(1, t)); return [e.ax + dx * t, e.az + dz * t]; };
function onGraphRoad(x, z) {
  for (const e of nav.walkEdges) { if (e.kind === 'crossing') continue; const [qx, qz] = seg(x, z, e); if (Math.hypot(qx - x, qz - z) < 1.35 && layout.isRoad(qx, qz)) return true; }
  return false;
}
const inLane = (c) => layout.isRoad(c.position.x, c.position.z) && !peds.onCrossing(c) && !onGraphRoad(c.position.x, c.position.z);
const dist = (a, b) => Math.hypot(a.position.x - b.x, a.position.z - b.z);
const reports = [];
events.on('peds:report', (e) => reports.push({ kind: e.kind, t: r2(game.time.elapsed), level: wanted.level }));
try {
  let best = null;
  for (const e of layout.edges) if (e.district === 'merkez' && e.sidewalk > 0 && Math.abs(e.dirX) > 0.95 && (!best || e.length > best.length)) best = e;
  const side = best.width / 2 + best.sidewalk / 2;
  const base = { x: Math.min(best.ax, best.bx) + 20, z: best.az + side };
  player.spawn({ x: base.x, z: base.z, yaw: Math.PI / 2 });
  player.character.invulnerable = true;
  peds.setDensity(2);
  R.n.target = peds.target;
  adv(25);
  const plot = createPlot(game);

  /** The pedestrian with the most neighbours within 25 m (a crowd), not too far from the player. */
  function crowdVictim() {
    let v = null, bn = -1;
    for (const c of peds.list) {
      if (!c.alive || peds.stateOf(c) !== 'walk' && peds.stateOf(c) !== 'pause' && peds.stateOf(c) !== 'talk' && peds.stateOf(c) !== 'shop' && peds.stateOf(c) !== 'wait') continue;
      if (layout.isRoad(c.position.x, c.position.z)) continue;
      const n = peds.list.filter((o) => o !== c && o.alive && dist(o, c.position) < 25).length;
      if (n > bn) { bn = n; v = c; }
    }
    return v;
  }

  // ---- 1) shooting in a crowd (3 incidents along the street)
  const agg = { witnesses: 0, fled: 0, cower: 0, other: [], lane: 0, laneWho: [], awayBefore: 0, awayAfter: 0 };
  player.inventory.give('pistol', 120); player.inventory.select('pistol');
  for (let k = 0; k < 3; k++) {
    adv(2);
    const v = crowdVictim();
    if (!v) { adv(10); continue; }
    // the player walks up to ~7 m, then shoots the victim
    const vx = v.position.x, vz = v.position.z;
    const ax = Math.sign(Math.random() - 0.5) || 1;
    const pp = nav.randomSidewalkPoint({ x: vx, z: vz }, 5, 9, game.rng) || { x: vx + 6 * ax, z: vz };
    player.teleport(pp.x, 0, pp.z, Math.atan2(vx - pp.x, vz - pp.z));
    adv(0.5);
    const V = v.position.clone();
    const wit0 = peds.list.filter((o) => o !== v && o.alive && dist(o, V) < 25);
    const wit = wit0;
    const d0 = wit.map((o) => dist(o, V));
    v.chest(new THREE.Vector3());
    const o = new THREE.Vector3(player.position.x, 1.45, player.position.z), tgt = v.chest(new THREE.Vector3());
    let tries = 0;
    while (v.alive && tries < 12) { combat.fire(player.character, o, tgt.clone().sub(o), { inventory: player.inventory }); adv(0.25); tries++; }
    if (v.alive) v.takeDamage(500, { source: player.character, type: 'bullet', weapon: 'pistol' });
    adv(2);
    let fled = 0, cower = 0;
    for (const c of wit) { const s = peds.stateOf(c); if (s === 'dead' || !c.alive) { agg.shotDead = (agg.shotDead || 0) + 1; continue; } if (s === 'flee') fled++; else if (s === 'cower') cower++; else agg.other.push(s); }
    if (k === 0) { look([V.x + 12, 9, V.z + 12], [V.x, 1, V.z]); await shot('kill_crowd'); plot.draw(V.x, V.z, 120, 'kill +2 s'); await shot('kill_plot'); plot.hide(); }
    // they stay off the traffic lanes while running for 8 s
    for (let i = 0; i < 32; i++) {
      adv(0.25);
      for (const c of wit) if (c.alive && peds.list.includes(c) && inLane(c) && ['flee', 'cower', 'dodge'].includes(peds.stateOf(c))) { agg.lane++; if (agg.laneWho.length < 6) { const e = peds.edgeOf(c); agg.laneWho.push([r2(c.position.x), r2(c.position.z), peds.stateOf(c), k, i, e && [e.kind, r2(e.ax), r2(e.az), r2(e.bx), r2(e.bz), e.width, layout.isRoad(e.ax, e.az), layout.isRoad(e.bx, e.bz)]]); } }
    }
    const still = wit.filter((c) => peds.list.includes(c));
    agg.awayBefore += still.reduce((a, c) => a + d0[wit.indexOf(c)], 0); agg.awayAfter += still.reduce((a, c) => a + dist(c, V), 0);
    agg.witnesses += wit.filter((c) => c.alive).length; agg.fled += fled; agg.cower += cower;
    if (k === 0) { plot.show(); plot.draw(V.x, V.z, 160, 'kill +10 s'); await shot('kill_plot_10s'); plot.hide(); }
    adv(20);
    player.teleport(player.position.x + 160, 0, base.z, Math.PI / 2); adv(15);
  }
  R.n.killCrowd = { ...agg, fleeShare: r2(agg.fled / Math.max(1, agg.witnesses)), reactShare: r2((agg.fled + agg.cower) / Math.max(1, agg.witnesses)), meanDistBefore: r2(agg.awayBefore / Math.max(1, agg.witnesses)), meanDistAfter: r2(agg.awayAfter / Math.max(1, agg.witnesses)), other: agg.other.slice(0, 8) };
  check('crowd kill: enough witnesses', agg.witnesses >= 10, agg.witnesses);
  check('crowd kill: ≥ 90 % of witnesses within 25 m flee', agg.fled >= agg.witnesses * 0.9, R.n.killCrowd);
  check('crowd kill: nobody runs into the traffic lanes', agg.lane === 0, agg.laneWho);
  check('crowd kill: they get away', agg.awayAfter > agg.awayBefore + agg.witnesses * 10, [agg.awayBefore, agg.awayAfter]);

  if (window.__ONLY1) throw new Error('stop');
  // ---- 2) silent kill (fists) → perception + contagion, then a phone call raises the wanted level
  player.inventory.select('fist');
  wanted.clear(); adv(1);
  {
    adv(5);
    const v = crowdVictim();
    const pp = nav.randomSidewalkPoint(v.position, 3, 6, game.rng) || { x: v.position.x + 4, z: v.position.z };
    player.teleport(pp.x, 0, pp.z, 0); adv(0.3);
    const V = v.position.clone();
    const wit = peds.list.filter((o) => o !== v && o.alive && dist(o, V) < 25);
    const lv0 = wanted.level, r0 = reports.length;
    v.kill({ source: player.character, type: 'melee' });
    adv(0.6);
    const early = wit.filter((c) => ['flee', 'cower', 'film'].includes(peds.stateOf(c))).length;
    adv(2.4);
    const late = wit.filter((c) => ['flee', 'cower', 'film', 'phone'].includes(peds.stateOf(c))).length;
    // move the player away (no threat), wait for a call
    player.teleport(player.position.x, 0, player.position.z, Math.PI);
    let t = 0, phoneSeen = 0;
    while (t < 25 && reports.length === r0) { adv(0.25); t += 0.25; if (peds.list.some((c) => peds.stateOf(c) === 'phone')) phoneSeen++; if (phoneSeen === 2) { const c = peds.list.find((q) => peds.stateOf(q) === 'phone'); if (c) { look([c.position.x + 3, 2.2, c.position.z + 3], [c.position.x, 1.3, c.position.z]); await shot('phone_call'); } phoneSeen++; } }
    R.n.silentKill = { witnesses: wit.length, reactedAt0_6s: early, reactedAt3s: late, wantedBefore: lv0, callAfter: r2(t + 3), reports: reports.slice(r0), wantedAfter: wanted.level, heat: r2(wanted.heat) };
    check('silent kill: witnesses react, contagion spreads', late >= Math.max(1, wit.length * 0.8) && late >= early, R.n.silentKill);
    check('phone report raises wanted', reports.length > r0 && wanted.level >= 1 && lv0 === 0, R.n.silentKill);
  }
  wanted.clear();
  adv(25);

  // ---- 3) aim at somebody: hands up / back away / run;  far pedestrians in the aim cone get a body at once
  player.inventory.select('pistol');
  Object.defineProperty(player, 'aiming', { configurable: true, get: () => game.__aim === true });
  {
    const res = {}; let n = 0, side = 0, bodies = 0, farTried = 0;
    for (let k = 0; k < 8; k++) {
      adv(3);
      const P = player.position;
      const c = peds.list.find((o) => o.alive && dist(o, P) > 5 && dist(o, P) < 14 && ['walk', 'pause', 'talk', 'wait', 'shop'].includes(peds.stateOf(o)));
      if (!c) { player.teleport(P.x + 60, 0, P.z, Math.PI / 2); adv(8); continue; }
      const yaw = Math.atan2(c.position.x - P.x, c.position.z - P.z);
      player.teleport(P.x, 0, P.z, yaw); player.character.face(yaw);
      const others = peds.list.filter((o) => o !== c && o.alive && dist(o, P) < 14 && Math.abs(Math.atan2(o.position.x - P.x, o.position.z - P.z) - yaw) > 0.8 && ['walk', 'pause', 'talk', 'wait', 'shop'].includes(peds.stateOf(o)));
      game.__aim = true; adv(1.0);
      const s = peds.stateOf(c); res[s] = (res[s] || 0) + 1; n++;
      side += others.filter((o) => peds.stateOf(o) === 'handsup').length;
      if (k === 0) { look([P.x - Math.sin(yaw) * 4 + 2, 2.4, P.z - Math.cos(yaw) * 4], [c.position.x, 1.2, c.position.z]); await shot('aim_reaction'); }
      game.__aim = false; adv(3);
      // far one: body appears right away
      const far = peds.list.find((o) => o.alive && !o.body && dist(o, P) > 45 && dist(o, P) < 100);
      if (far) {
        farTried++;
        const fy = Math.atan2(far.position.x - P.x, far.position.z - P.z);
        player.teleport(P.x, 0, P.z, fy); player.character.face(fy);
        game.__aim = true; adv(1 / 30);
        if (far.body) bodies++;
        game.__aim = false; adv(1);
      }
      adv(6);
      player.teleport(player.position.x + 40, 0, base.z, Math.PI / 2); adv(6);
    }
    const reacted = (res.handsup || 0) + (res.backaway || 0) + (res.flee || 0);
    R.n.aim = { aimedAt: n, states: res, bystandersHandsUp: side, farBodies: bodies + '/' + farTried };
    check('aim: the one aimed at reacts (hands up / back away / run)', n >= 4 && reacted >= n - 1, R.n.aim);
    check('aim: bystanders out of the cone do not raise hands', side === 0, side);
    check('aim: far pedestrians in the aim cone get a body at once', farTried === 0 || bodies === farTried, R.n.aim);
  }

  // ---- 4) armed player walking through: nervous, nobody touches him; ambient states seen over a minute
  {
    const seen = {};
    for (let i = 0; i < 120; i++) { adv(0.5); for (const c of peds.list) { const s = peds.stateOf(c); seen[s] = (seen[s] || 0) + 1; } }
    R.n.ambientStates = seen;
    check('ambient life: walking, pausing / chatting / shop windows', (seen.walk || 0) > 0 && ((seen.pause || 0) + (seen.talk || 0) + (seen.shop || 0) + (seen.sit || 0)) > 0, seen);
  }
  R.n.stats = { ...peds.stats, thinkMs: r2(peds.stats.thinkMs) };
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
