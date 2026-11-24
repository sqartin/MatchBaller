// peds: budget while the player travels 500 m, carriageway discipline, panic, gunfire, car vs group, corpse cleanup.
//   node tools/harness.mjs tests/harness/ped_tests.js --seconds 240 --quality high
import { bootAi, createPlot, r2, THREE } from './ped_common.js';

const { game, R, check, look, shot, errs } = await bootAi();
const { peds, player, vehicles, combat } = game;
const { layout, nav } = game.world;
const adv = (s) => game.advance(s);
// a pedestrian on the carriageway: is it following a walk-graph edge that itself runs over asphalt (layout data), or straying?
const seg = (px, pz, e) => { const dx = e.bx - e.ax, dz = e.bz - e.az, l2 = dx * dx + dz * dz || 1; let t = ((px - e.ax) * dx + (pz - e.az) * dz) / l2; t = Math.max(0, Math.min(1, t)); return [e.ax + dx * t, e.az + dz * t]; };
const graphKinds = {};
function onGraphRoad(x, z) {
  for (const e of nav.walkEdges) {
    if (e.kind === 'crossing') continue;
    const [qx, qz] = seg(x, z, e);
    if (Math.hypot(qx - x, qz - z) < 1.35 && layout.isRoad(qx, qz)) { graphKinds[e.kind] = (graphKinds[e.kind] || 0) + 1; return true; }
  }
  return false;
}
let graphRoad = 0;
try {
  // start on the sidewalk of a long downtown street
  let best = null;
  const walkNear = (x) => { const mx = (x.ax + x.bx) / 2, mz = (x.az + x.bz) / 2; const lim = x.width / 2 + x.sidewalk + 2; return nav.walkEdges.some((e) => { if (e.kind === 'crossing') return false; const dx = e.bx - e.ax, dz = e.bz - e.az; let u = ((mx - e.ax) * dx + (mz - e.az) * dz) / (dx * dx + dz * dz || 1); u = Math.max(0, Math.min(1, u)); return Math.hypot(e.ax + dx * u - mx, e.az + dz * u - mz) < lim; }); };
  for (const e of layout.edges) if (e.district === 'merkez' && e.sidewalk > 0 && Math.abs(e.dirX) > 0.95 && walkNear(e) && (!best || e.length > best.length)) best = e;
  const side = best.width / 2 + best.sidewalk / 2;
  const sx = Math.min(best.ax, best.bx) - 150, sz = best.az + side;
  player.spawn({ x: sx, z: sz, yaw: Math.PI / 2 });
  const plot = createPlot(game);
  const target = peds.target; R.n.target = target; R.n.quality = game.quality.name;
  adv(4);
  R.n.afterFill = peds.count;
  check('initial fill reaches the budget', peds.count >= target - 1, [peds.count, target]);
  check('list matches', peds.list.length >= peds.count && peds.list.every((c) => c.kind === 'ped' && c.team === 'civilian'), peds.list.length);
  plot.draw(sx, sz, 240, `t=4s start  live ${peds.count}/${target}`); await shot('plot_0_start');

  // ---- 500 m at 10 m/s
  let minCount = 99, sum = 0, samples = 0, onRoad = 0, walkSamples = 0, bodies = 0, maxBodies = 0;
  const presets = {}, states = {};
  const offRoad = [];
  for (let step = 0; step < 100; step++) {
    for (let k = 0; k < 30; k++) { const p = player.position; player.teleport(p.x + 10 / 60, 0, p.z, Math.PI / 2); adv(1 / 60); }
    const c = peds.count; minCount = Math.min(minCount, c); sum += c; samples++;
    bodies = 0;
    for (const ch of peds.list) {
      const st = peds.stateOf(ch);
      states[st] = (states[st] || 0) + 1; presets[ch.preset] = (presets[ch.preset] || 0) + 1;
      if (ch.body) bodies++;
      if (st === 'walk' || st === 'pause' || st === 'talk' || st === 'wait') {
        walkSamples++;
        if (layout.isRoad(ch.position.x, ch.position.z) && !peds.onCrossing(ch)) { if (onGraphRoad(ch.position.x, ch.position.z)) { graphRoad++; continue; } onRoad++; if (offRoad.length < 6) offRoad.push([r2(ch.position.x), r2(ch.position.z), st]); }
      }
    }
    maxBodies = Math.max(maxBodies, bodies);
    plot.sample();
    if (step === 49 || step === 99) { const p = player.position; plot.draw(p.x - 60, p.z, 320, `t=${step / 2 + 4.5}s  moved ${Math.round(p.x - sx)} m  live ${c}/${target}`); await shot('plot_' + (step === 49 ? '1_mid' : '2_end')); }
  }
  R.n.travel = { moved: r2(player.position.x - sx), minCount, avgCount: r2(sum / samples), walkSamples, onRoad, offRoad, maxBodies, states, presets, spawned: peds.stats.spawned, recycled: peds.stats.recycled };
  check('population holds the budget over 500 m', minCount >= Math.ceil(target * 0.6) && sum / samples >= target * 0.85, [minCount, sum / samples]);
  check('nobody on the carriageway except at crossings', onRoad <= walkSamples * 0.004, [onRoad, walkSamples, offRoad]);
  check('far pedestrians have no bodies', maxBodies < target, maxBodies);

  // ---- settle, then crossing behaviour over a longer stay
  let crossed = 0, waited = 0; onRoad = 0; walkSamples = 0;
  plot.clearTrails();
  for (let i = 0; i < 240; i++) {
    adv(0.25); plot.sample();
    for (const ch of peds.list) {
      const st = peds.stateOf(ch);
      if (peds.onCrossing(ch)) crossed++;
      if (st === 'wait') waited++;
      if (st === 'walk' || st === 'pause' || st === 'talk' || st === 'wait') { walkSamples++; if (layout.isRoad(ch.position.x, ch.position.z) && !peds.onCrossing(ch)) { if (onGraphRoad(ch.position.x, ch.position.z)) { graphRoad++; continue; } onRoad++; if (offRoad.length < 3) { const e = peds.edgeOf(ch); offRoad.push([r2(ch.position.x), r2(ch.position.z), st, i, e && [e.kind, e.ax, e.az, e.bx, e.bz, e.width, e.road]]); } } }
    }
  }
  R.n.stay = { seconds: 60, live: peds.count, crossingSamples: crossed, waitSamples: waited, onRoad, walkSamples, offRoad, graphRoad, graphKinds };
  check('stay: budget', peds.count >= target - 2, peds.count);
  check('stay: carriageway discipline', onRoad <= walkSamples * 0.004, [onRoad, walkSamples]);
  { const p = player.position; plot.draw(p.x, p.z, 240, `60 s standing still: trails  live ${peds.count}/${target}`); await shot('plot_3_trails'); }
  plot.hide();
  { const p = player.position; look([p.x - 14, 9, p.z + 12], [p.x + 10, 1, p.z - 4]); await shot('view_street'); }

  // ---- panic
  const P = player.position;
  const near = () => peds.list.filter((c) => c.alive && Math.hypot(c.position.x - P.x, c.position.z - P.z) < 90);
  const meanD = (l) => l.reduce((a, c) => a + Math.hypot(c.position.x - P.x, c.position.z - P.z), 0) / Math.max(1, l.length);
  let group = near(); const d0 = meanD(group);
  peds.panic(P, 95, 10); adv(0.5);
  const fleeing = group.filter((c) => peds.stateOf(c) === 'flee').length, cower = group.filter((c) => peds.stateOf(c) === 'cower').length;
  const fl = group.filter((c) => peds.stateOf(c) === 'flee'); const f0 = meanD(fl);
  adv(4); const alive = group.filter((c) => peds.list.includes(c)); const d1 = meanD(alive); const f1 = meanD(fl);
  const runners = alive.filter((c) => Math.hypot(c.velocity.x, c.velocity.z) > 3.5).length;
  R.n.panic = { group: group.length, fleeing, cower, meanBefore: r2(d0), meanAfter: r2(d1), fleeBefore: r2(f0), fleeAfter: r2(f1), runners };
  check('panic: everybody reacts', fleeing + cower === group.length && fleeing >= group.length * 0.6, [fleeing, cower, group.length, group.map((c) => peds.stateOf(c) + (c.alive ? '' : '+dead') + ':' + c.state).filter((x) => !/^(flee|cower)/.test(x))]);
  check('panic: they get away', f1 > f0 + 5 && runners >= 1, [f0, f1, runners]);   // along the sidewalks: no short cuts over the street
  plot.show(); plot.draw(P.x, P.z, 240, 'panic +4.5 s'); await shot('plot_4_panic'); plot.hide();
  adv(14);
  check('panic ends', peds.list.filter((c) => peds.stateOf(c) === 'flee' || peds.stateOf(c) === 'cower').length === 0, peds.list.map((c) => peds.stateOf(c)));

  // ---- gunfire through the real combat module
  adv(6);
  player.inventory.give('pistol', 60); player.inventory.select('pistol'); adv(0.5);
  group = near().filter((c) => Math.hypot(c.position.x - P.x, c.position.z - P.z) < 45);
  const fired = combat.fire(player.character, new THREE.Vector3(P.x, 1.5, P.z), new THREE.Vector3(0, 1, 0), { inventory: player.inventory });
  adv(0.6);
  const scared = group.filter((c) => ['flee', 'cower', 'look', 'film'].includes(peds.stateOf(c))).length;   // outer band: startled first
  R.n.gunshot = { fired, within45: group.length, scared, bodiesAfterShot: peds.list.filter((c) => c.body).length };
  check('gunshot scares everybody in the noise radius', fired && scared === group.length, [fired, scared, group.length]);
  adv(16);

  // ---- a car driven at a group (3 runs)
  const hits = []; let dodges = 0, hitN = 0, runs = 0, deadN = 0;
  game.events.on('character:hitByVehicle', (e) => { hits.push(r2(e.speed)); });
  const car = vehicles.spawn('muscle', { position: [P.x, 0.4, P.z + 200], yaw: Math.PI / 2, mode: 'kinematic' });
  car.railKnockout = false;
  for (let run = 0; run < 3; run++) {
    const crowd = peds.list.filter((c) => c.alive && peds.stateOf(c) !== 'down').slice(0, 8);
    if (crowd.length < 5) { adv(5); continue; }
    runs++;
    const gx = P.x + 34, gz = P.z + 6 + run * 2;           // target spot (on the sidewalk side, nobody is walking the graph there)
    crowd.forEach((c, i) => c.teleport(gx + (i % 4) * 0.9 - 1.3, 0, gz + (i < 4 ? -0.5 : 0.5), 0));
    const seen = new Set(); const h0 = hits.length; const a0 = crowd.filter((c) => c.alive).length;
    // the driver steers at the middle of the group for the first 2.2 s, then keeps the line
    let cx = gx - 34, cz = gz, ux = 1, uz = 0;
    car.teleport(cx, 0.4, cz, Math.PI / 2);
    for (let f = 0; f < 60 * 5; f++) {
      if (f < 132) {
        let mx = 0, mz = 0, k = 0;
        for (const c of crowd) { mx += c.position.x; mz += c.position.z; k++; }
        const dx = mx / k - cx, dz = mz / k - cz, l = Math.hypot(dx, dz);
        if (l > 3) { ux = dx / l; uz = dz / l; }
      }
      cx += ux * 15 / 60; cz += uz * 15 / 60;
      car.setKinematic(cx, cz, Math.atan2(ux, uz), 15); adv(1 / 60);
      for (const c of crowd) if (peds.stateOf(c) === 'dodge') seen.add(c);
      if (run === 0 && f === 120) { look([gx + 9, 4, gz + 7], [gx - 2, 0.8, gz]); await shot('view_car'); }
      if (run === 0 && f === 140) await shot('view_car_hit');
    }
    car.setKinematic(cx, cz, Math.PI / 2, 0); car.teleport(P.x, 0.4, P.z + 200 + run * 10, 0); adv(0.2);
    dodges += seen.size; hitN += hits.length - h0; deadN += a0 - crowd.filter((c) => c.alive).length;
    adv(16);
  }
  R.n.car = { runs, crowdPerRun: 8, dodged: dodges, knockedDown: hitN, killed: deadN, impactSpeeds: hits.slice(0, 12) };
  check('car: some dodge', dodges >= 2, dodges);
  check('car: some are knocked down', hitN >= 2, hitN);
  vehicles.despawn(car);

  // ---- corpse cleanup + API
  const victim = peds.list.find((c) => c.alive);
  victim.kill(); adv(1);
  check('dead ped tracked', peds.stateOf(victim) === 'dead', peds.stateOf(victim));
  adv(30);
  look([P.x, 80, P.z + 400], [P.x, 0, P.z + 600]); adv(0.5);           // corpses vanish only out of view
  check('dead bodies are removed', !peds.list.includes(victim) && !game.characters.list.includes(victim) && peds.stats.corpses === 0, peds.stats);
  adv(8);
  peds.setDensity(0.5); adv(12);
  check('setDensity lowers the budget', peds.target === Math.round(game.quality.pedsMax * 0.5) && peds.count <= peds.target + 1, [peds.count, peds.target]);
  peds.setDensity(1); adv(6);
  peds.clearArea(P, 60); const left = peds.list.filter((c) => Math.hypot(c.position.x - P.x, c.position.z - P.z) < 60).length;
  check('clearArea', left === 0, left);
  peds.setEnabled(false);
  check('setEnabled(false) removes all', peds.list.length === 0 && game.characters.list.filter((c) => c.kind === 'ped').length === 0, game.characters.list.length);
  peds.setEnabled(true); adv(10);
  check('setEnabled(true) refills', peds.count >= target - 2, peds.count);
  R.n.stats = { ...peds.stats, thinkMs: r2(peds.stats.thinkMs) };
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
