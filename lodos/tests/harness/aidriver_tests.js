// aiDrivers on the data-only city: goto across town, cruise, chase of a scripted target, flee, a 6-checkpoint race at
// three skill levels, stuck recovery from a wall, and the cost of 14 traffic cars + 8 brains.
//   node tools/harness.mjs tests/harness/aidriver_tests.js --seconds 900 --quality high --shots 0
import * as THREE from 'three';
import { bootCity, createPlot, chaseCam, timeHook, r1 } from './traffic_lib.js';

const game = await bootCity();
const { traffic, vehicles, world, aiDrivers, physics } = game;
const nav = world.nav, layout = world.layout;
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const plot = createPlot(layout);
const only = new URLSearchParams(location.search).get('only');
const shots = []; window.__dbgShot = false;
const COL = ['#ffb347', '#6fd3ff', '#ff5fd2', '#9cff6f', '#ff6f6f', '#d6a6ff', '#fff36f', '#6fffd9'];
const spawnOnLane = (type, x, z, color, toward) => {
  const r = nav.nearestRoad(x, z), e = r.edge, t = r.t, out = { x: 0, z: 0, yaw: 0 };
  let dir = 1;
  if (toward && !e.oneWay) { const pts = nav.findPath({ x, z }, toward); if (pts.length > 1 && (pts[1].x - pts[0].x) * e.dirX + (pts[1].z - pts[0].z) * e.dirZ < 0) dir = -1; }
  nav.laneCenter(e, dir, e.lanes - 1, t, out);
  return vehicles.spawn(type, { position: [out.x, 0.3, out.z], yaw: out.yaw, color });
};
/** Advance until done() or timeout; records trails of the given vehicles. */
const run = (seconds, cars, trails, done, each) => {
  let t = 0;
  for (; t < seconds; t += 1 / 60) {
    game.advance(1 / 60);
    if (each) each(t);
    if (Math.round(t * 60) % 20 === 0) cars.forEach((c, i) => trails.push([c.position.x, c.position.z, i]));
    if (done && done()) break;
  }
  return t;
};
const draw = (cx, cz, half, title, trails, cars, marks = []) => {
  plot.view(cx, cz, half);
  for (const tr of trails) plot.dot(tr[0], tr[1], COL[tr[2] % COL.length], 1.6);
  for (const m of marks) { plot.dot(m.x, m.z, '#ffffff', 6); plot.dot(m.x, m.z, '#e0457b', 4); }
  for (const v of vehicles.list) plot.car(v, cars.includes(v) ? COL[cars.indexOf(v) % COL.length] : '#8a8f98');
  plot.text(title, 12, 20);
};
const offRoad = (v) => {      // metres outside the carriageway (junction boxes count as road)
  const n = nav.nearestNode(v.position.x, v.position.z);
  if (Math.hypot(n.x - v.position.x, n.z - v.position.z) < n.radius + 4) return 0;
  const r = nav.nearestRoad(v.position.x, v.position.z); return r ? r.dist - r.edge.width * 0.5 : 99;
};

try {
  traffic.setEnabled(false);
  game.camera.position.set(0, 300, 0); game.camera.lookAt(0, 0, 1);

  // ---------------------------------------------------------------- goto across town
  {
    const a = layout.poi('ferry_pier'), b = layout.poi('garage');
    const res = {};
    for (const [label, opts, type] of [['fast', { obey: false }, 'sedan'], ['obey', { obey: true }, 'hatch']]) {
      const car = spawnOnLane(type, a.x + 40, a.z, 0xffb347, b), trails = [];
      const d = aiDrivers.attach(car);
      let arrived = false, maxOff = -9, maxV = 0, offAt = null;
      const route = nav.pathLength(nav.findPath(car.position, b));
      d.goto(b, { ...opts, onArrive: () => { arrived = true; } });
      const t = run(360, [car], trails, () => arrived, () => { const o = offRoad(car); if (o > maxOff) { maxOff = o; offAt = [Math.round(car.position.x), Math.round(car.position.z), nav.nearestRoad(car.position.x, car.position.z).edge.kind]; } if (car.speed > maxV) maxV = car.speed; });
      res[label] = { arrived, offAt, time: r1(t), route: Math.round(route), avgKmh: r1(route / t * 3.6), maxKmh: r1(maxV * 3.6), stuck: d.stuckCount, maxOffRoad: r1(maxOff), health: Math.round(car.health), endDist: r1(car.position.distanceTo(new THREE.Vector3(b.x, car.position.y, b.z))) };
      check('goto ' + label + ' arrives across town', arrived && d.arrived && d.state === 'arrived', res[label]);
      check('goto ' + label + ' stays on the road', maxOff < 1.5, maxOff);
      draw(-180, -70, 700, `goto ${label}: ${res[label].time}s for ${res[label].route} m, avg ${res[label].avgKmh} km/h`, trails, [car], [a, b]);
      await __shot('goto_' + label);
      vehicles.despawn(car);
    }
    R.n.goto = res;
  }

  // ---------------------------------------------------------------- cruise (obeys lights) + flee
  {
    const p = layout.poi('police_station');
    const car = spawnOnLane('sedan', p.x, p.z, 0x6fd3ff), trails = [];
    const d = aiDrivers.attach(car); d.cruise();
    let maxOff = -9, redRuns = 0, redStops = 0, lastNode = -1, maxOver = 0, offAt = null;
    const t = run(150, [car], trails, null, () => {
      const o = offRoad(car); if (o > maxOff) { maxOff = o; if (o > 1) offAt = [Math.round(car.position.x), Math.round(car.position.z), nav.nearestRoad(car.position.x, car.position.z).edge.kind, nav.nearestNode(car.position.x, car.position.z).kind]; }
      const st = d.laneState({});
      if (st) { maxOver = Math.max(maxOver, car.speed - st.edge.speedLimit); }
      if (st) {
        const end = nav.nodes[st.dirSign > 0 ? st.edge.b : st.edge.a], dist = Math.hypot(end.x - car.position.x, end.z - car.position.z);
        const red = end.signal && nav.signalState(end.id, st.edge.id, game.time.elapsed) === 'red';
        if (red && car.speed < 0.3 && dist < end.radius + 12) redStops++;
        lastNode = red && dist < end.radius + 6 ? end.id : -1;
      } else if (lastNode >= 0) { if (car.speed > 1.5) { redRuns++; console.error('ran a red light at node', lastNode); } lastNode = -1; }
    });
    R.n.cruise = { offAt, seconds: r1(t), maxOffRoad: r1(maxOff), redRuns, redStopFrames: redStops, maxOverLimit: r1(maxOver), stuck: d.stuckCount, travelled: Math.round(trails.reduce((s, q, i) => s + (i ? Math.hypot(q[0] - trails[i - 1][0], q[1] - trails[i - 1][1]) : 0), 0)) };
    check('cruise stays on the road', maxOff < 1 && R.n.cruise.travelled > 500, R.n.cruise);
    check('cruise obeys red lights', redRuns === 0, [redRuns, redStops]);
    draw(car.position.x, car.position.z, 420, 'cruise 150 s', trails, [car]);
    await __shot('cruise');
    // flee from a parked threat next to it
    const threat = vehicles.spawn('police', { position: [car.position.x - car.forward.x * 12, 0.3, car.position.z - car.forward.z * 12], yaw: car.yaw });
    const d0 = car.position.distanceTo(threat.position);
    d.flee(threat); trails.length = 0;
    run(25, [car], trails);
    R.n.flee = { from: r1(d0), to: r1(car.position.distanceTo(threat.position)), stuck: d.stuckCount, state: d.state };
    check('flee gets away', R.n.flee.to > 180, R.n.flee);
    vehicles.despawn(car); vehicles.despawn(threat);
  }

  // ---------------------------------------------------------------- chase a scripted target
  {
    const a = layout.poi('hospital');
    const target = spawnOnLane('sedan', a.x, a.z, 0x9cff6f);
    const td = aiDrivers.attach(target);
    const stops = ['respray', 'stadium_or_terminal', 'port_gate', 'safehouse'].map((n) => layout.poi(n));
    let leg = 0; const go = () => td.goto(stops[leg++ % stops.length], { obey: false, speed: 17, arriveRadius: 12, onArrive: go }); go();
    game.advance(6);
    const res = {};
    for (const [label, aggression] of [['ram', 0.9], ['tail', 0.2]]) {
      const f = target.forward;
      const cop = spawnOnLane('police', target.position.x - f.x * 130, target.position.z - f.z * 130, undefined, target.position);
      const cd = aiDrivers.attach(cop), trails = [];
      let caughtAt = -1, minD = 999, hits = 0, losFrames = 0, frames = 0, near = 0; const samples = [];
      const off = game.events.on('vehicle:collision', (e) => { if (e.vehicle === cop && e.otherEntity === target) hits++; });
      cd.chase(target, { aggression, onCatch: () => { if (caughtAt < 0) caughtAt = tt; } });
      let tt = 0;
      const t = run(90, [target, cop], trails, () => aggression > 0.5 && caughtAt >= 0 && tt > caughtAt + 3, (x) => {
        tt = x; const dd = cop.position.distanceTo(target.position); if (dd < minD) minD = dd; if (cd.los) losFrames++; if (x > 50) { frames++; if (dd < 32) near++; } if (window.__dbgShot && aggression < 0.5 && [600, 660, 720, 780].includes(Math.round(x * 60))) {
          plot.view(cop.position.x, cop.position.z, 45);
          for (let k = 0; k < cd.buf.n; k++) { plot.dot(cd.buf.x[k], cd.buf.z[k], k <= cd.i ? '#ff4040' : '#3ddc6a', 3); if (k) plot.line(cd.buf.x[k - 1], cd.buf.z[k - 1], cd.buf.x[k], cd.buf.z[k], '#3ddc6a'); }
          plot.car(cop, '#6fd3ff'); plot.dot(cd.aimX, cd.aimZ, '#fff', 4);
          plot.text(`t=${r1(x)} i=${cd.i}/${cd.buf.n} v=${r1(cop.speed)} vt=${r1(cd.targetSpeed)} turning=${cd.turning} rev=${cd.reversing} age=${r1(cd.planAge)} d=${r1(dd)}`, 12, 20);
          shots.push(plot.canvas.toDataURL());
        }
        if (Math.round(x * 60) % 300 === 0) samples.push([r1(dd), r1(cop.speed), r1(target.speed), cd.los ? 1 : 0, cd.stuckCount].join('/'));
        if (Math.round(x * 60) % 15 === 0) chaseCam(game, cop, 16, 8);
      });
      off();
      for (let k = 0; k < shots.length; k++) { const img = new Image(); img.src = shots[k]; await img.decode(); plot.g.drawImage(img, 0, 0); await __shot('dbg_' + label + '_' + k); } shots.length = 0;
      res[label] = { caughtAt: r1(caughtAt), minDist: r1(minD), hits, nearShareLast40s: r1(near / Math.max(1, frames)), samples: samples.join(' '), stuck: cd.stuckCount, seconds: r1(t), copHealth: Math.round(cop.health) };
      draw(cop.position.x, cop.position.z, 380, `chase ${label}: caught at ${res[label].caughtAt}s, min dist ${res[label].minDist} m`, trails, [target, cop]);
      await __shot('chase_' + label);
      if (label === 'ram') { plot.show(false); chaseCam(game, cop, 14, 7); game.render(1 / 60); await __shot('chase_3d'); plot.show(true); }
      vehicles.despawn(cop);
    }
    R.n.chase = res;
    check('chase catches the scripted target', res.ram.caughtAt >= 0 && res.ram.hits > 0, res.ram);
    check('low aggression tails without ramming', res.tail.nearShareLast40s > 0.7 && res.tail.minDist > 3.5, res.tail);
    vehicles.despawn(target);
  }

  // ---------------------------------------------------------------- race: 6 checkpoints, 3 skills
  {
    // a clean loop round two city blocks: straight, right, right, straight, right, right → 6 junctions
    const c0 = layout.poi('police_station'), cps = [];
    const turns = ['straight', 'right', 'right', 'straight', 'right', 'right'];
    const cands = layout.nodes.filter((n) => n.kind === 'junction' && n.edges.length === 4).sort((p, q) => Math.hypot(p.x - c0.x, p.z - c0.z) - Math.hypot(q.x - c0.x, q.z - c0.z));
    search: for (const n0 of cands) for (const e0 of n0.edges) {
      const e = layout.edges[e0]; if (e.oneWay) continue;
      let node = e.a === n0.id ? e.b : e.a, from = e0; const ids = [node];
      for (const want of turns) {
        const x = nav.nextEdges(node, from).find((q) => q.turn === want && !q.edge.oneWay && q.edge.length < 260);
        if (!x) { ids.length = 0; break; }
        from = x.edge.id; node = x.node; ids.push(node);
      }
      if (ids.length === 7 && ids[6] === ids[0] && new Set(ids).size === 6) { ids.slice(0, 6).forEach((id) => cps.push(new THREE.Vector3(layout.nodes[id].x, 0, layout.nodes[id].z))); break search; }
    }
    const res = {}, all = [];
    for (const skill of [0.3, 0.65, 1]) {
      const car = spawnOnLane('sport', (cps[0].x + cps[5].x) / 2, (cps[0].z + cps[5].z) / 2, 0xff5fd2), trails = [];
      const d = aiDrivers.attach(car);
      let finished = false, hit = 0, maxOff = -9, maxV = 0; const laps = [];
      d.race(cps, { skill, loop: true, laps: 2, onCheckpoint: (i) => { hit++; if (i === cps.length - 1) laps.push(r1(d.lastLapTime)); }, onFinish: () => { finished = true; } });
      const t = run(400, [car], trails, () => finished, () => { const o = offRoad(car); if (o > maxOff) maxOff = o; if (car.speed > maxV) maxV = car.speed; });
      // laps[] is filled before lastLapTime updates for that lap, so read the driver afterwards too
      res['skill_' + skill] = { finished, total: r1(t), lap2: r1(d.lastLapTime), checkpoints: hit, maxKmh: r1(maxV * 3.6), maxOffRoad: r1(maxOff), stuck: d.stuckCount, health: Math.round(car.health) };
      check('race completes at skill ' + skill, finished && hit === cps.length * 2 && d.state === 'finished', res['skill_' + skill]);
      trails.forEach((q) => all.push([q[0], q[1], all.length ? (skill === 0.3 ? 0 : skill === 1 ? 2 : 1) : 0]));
      if (skill === 1) { draw(c0.x, c0.z, 300, `race skill 1: 2 laps ${r1(t)} s`, trails, [car], cps); await __shot('race_line'); }
      vehicles.despawn(car);
    }
    res.checkpoints = cps.length;
    R.n.race = res;
    check('six checkpoints', cps.length === 6, cps.length);
    check('skill makes it faster', res.skill_1.total < res['skill_0.65'].total && res['skill_0.65'].total < res['skill_0.3'].total, [res['skill_0.3'].total, res['skill_0.65'].total, res.skill_1.total]);
  }

  // ---------------------------------------------------------------- stuck recovery from a wall
  {
    const e = layout.edges.find((q) => q.kind === 'street' && q.length > 150 && Math.abs(q.dirX) > 0.99 && Math.hypot(q.ax + 300, q.az) > 400) || layout.edges.find((q) => q.length > 150);
    const out = { x: 0, z: 0, yaw: 0 };
    nav.laneCenter(e, 1, 0, 0.3, out);
    const car = vehicles.spawn('sedan', { position: [out.x, 0.3, out.z], yaw: out.yaw + Math.PI / 2, color: 0xfff36f });      // facing the roadside
    const f = { x: Math.sin(out.yaw + Math.PI / 2), z: Math.cos(out.yaw + Math.PI / 2) };
    const wall = physics.addStaticBox({ position: [out.x + f.x * 4.2, 1.5, out.z + f.z * 4.2], halfExtents: [9, 1.5, 0.4], yaw: out.yaw + Math.PI / 2 });
    const goal = { x: 0, z: 0, yaw: 0 }; nav.laneCenter(e, 1, 0, 0.9, goal);
    const d = aiDrivers.attach(car), trails = [];
    game.advance(0.5);
    car.body.velocity.set(f.x * 6, 0, f.z * 6);                    // shoved nose-first into the wall
    game.advance(0.6);
    let arrived = false; d.goto(goal, { onArrive: () => { arrived = true; } });
    const t = run(60, [car], trails, () => arrived);
    R.n.stuck = { arrived, time: r1(t), stuckCount: d.stuckCount, dist: r1(Math.hypot(goal.x - out.x, goal.z - out.z)) };
    check('recovers from a wall and arrives', arrived && d.stuckCount >= 1, R.n.stuck);
    draw(out.x, out.z, 60, `wall recovery: ${R.n.stuck.time}s, reversed ${d.stuckCount}×`, trails, [car], [goal]);
    await __shot('stuck');
    physics.removeBody(wall); vehicles.despawn(car);
  }

  // ---------------------------------------------------------------- performance: 14 traffic cars + 8 brains
  {
    const p = layout.poi('police_station');
    game.player.spawn({ x: p.x, z: p.z + 3, yaw: 0 });
    game.camera.position.set(p.x - 20, 26, p.z - 34); game.camera.lookAt(p.x + 10, 0, p.z + 30); game.camera.updateMatrixWorld(true);
    traffic.setEnabled(true);
    game.advance(8);
    const cars = [], spots = [[60, 0], [-70, 5], [10, 90], [0, -90], [150, 10], [-150, -5], [90, 100], [-80, -100]];
    spots.forEach(([dx, dz], i) => cars.push(spawnOnLane(['sedan', 'hatch', 'suv', 'police', 'sport', 'police', 'van', 'muscle'][i], p.x + dx, p.z + dz, undefined)));
    const ds = cars.map((c) => aiDrivers.attach(c));
    ds[0].cruise(); ds[1].cruise(); ds[2].cruise(); ds[4].cruise();
    ds[3].chase(cars[4], { aggression: 0.8 }); ds[5].chase(cars[0], { aggression: 0.3 });
    ds[6].goto(layout.poi('garage')); ds[7].flee(cars[3]);
    game.advance(3);
    const tT = timeHook(traffic), tD = timeHook(aiDrivers), trails = [];
    const rays0 = aiDrivers.stats.rays, plans0 = aiDrivers.stats.plans;
    const t0 = performance.now();
    run(40, cars, trails);
    const wall = performance.now() - t0, frames = tT.calls;
    R.n.perf = {
      frames, trafficCars: traffic.moving, parked: traffic.parked, drivers: aiDrivers.list.length,
      trafficMs: Math.round(tT.ms / frames * 1000) / 1000, trafficMaxMs: r1(tT.max), driversMs: Math.round(tD.ms / frames * 1000) / 1000, driversMaxMs: r1(tD.max),
      raysPerFrame: r1((aiDrivers.stats.rays - rays0) / frames), maxPlanMs: r1(aiDrivers.stats.maxPlanMs), plansPerSecond: r1((aiDrivers.stats.plans - plans0) / 40), wholeSimMsPerFrame: r1(wall / frames),
    };
    check('AI is cheap', R.n.perf.trafficMs + R.n.perf.driversMs < 1.0, R.n.perf);
    draw(p.x, p.z, 330, `perf: traffic ${R.n.perf.trafficMs} ms + drivers ${R.n.perf.driversMs} ms per frame`, trails, cars);
    await __shot('perf');
  }
  check('no system errors', game.errors.length === 0, game.errors.slice(0, 4).map((e) => String(e && (e.message || (e.error && e.error.stack) || JSON.stringify(e))).slice(0, 400)));
} catch (err) { R.fails.push('EXCEPTION ' + ((err && err.stack) || err)); }
window.__harnessResult = R; window.__harnessDone = true;
