// Street-race helper shared by the story ("Kordon Gecesi") and the activities' race events.
//   buildCheckpoints(m, stops, spacing = 150) → [{ x, z }]     road route through the stops (POI names / points), one
//                                                             checkpoint every `spacing` metres + the finish
//   runRace(m, { checkpoints, vehicle, rivals: [{ type, color, skill, name }], failOnLoss?, lossReason? }) → { place, time }
//       grid + rivals (aiDrivers.race), 3-2-1 countdown with the player frozen, checkpoint gates + route blip,
//       live position counter. With failOnLoss the mission fails as soon as a rival takes the flag first.
const GRID = [[-3.6, 1], [0, -8], [-3.6, -9], [0, -16]];      // [right, forward] of the player's car: the lane beside and behind

export function buildCheckpoints(m, stops, spacing = 150) {
  const nav = m.game.world && m.game.world.nav;
  const pts = stops.map((s) => m.point(s));
  const line = [];
  for (let i = 0; i < pts.length - 1; i++) {
    let leg = null;
    try { if (nav && nav.findPath) leg = nav.findPath(pts[i], pts[i + 1]); } catch (e) { leg = null; }
    if (!leg || leg.length < 2) leg = [pts[i], pts[i + 1]];
    for (const p of leg) line.push(p);
  }
  const out = [];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = Math.hypot(b.x - a.x, b.z - a.z);
    acc += d;
    if (acc >= spacing && i < line.length - 1) { out.push({ x: b.x, z: b.z }); acc = 0; }
  }
  const end = pts[pts.length - 1];
  const last = out[out.length - 1];
  if (last && Math.hypot(last.x - end.x, last.z - end.z) < 50) out.pop();
  out.push({ x: end.x, z: end.z });
  return out;
}

export async function runRace(m, o) {
  const game = m.game, player = m.player, cps = o.checkpoints, car = o.vehicle;
  const origin = m.point(car);
  const rivals = (o.rivals || []).map((r, i) => {
    const g = GRID[i % GRID.length];
    const v = m.spawnVehicle(r.type, m.offset(origin, g[0], g[1]), { color: r.color, mode: 'physics', driver: { preset: r.preset || 'civilian', team: 'civilian', seed: 31 + i * 7 } });
    return { v, name: r.name, skill: r.skill, ci: 0, done: false, driver: null };
  });
  const ui = m.sys('ui');
  // countdown
  m.freeze(true);
  m.objective('Yerini al. Işıklar sönünce gazla.');
  for (let n = 3; n >= 1; n--) {
    if (ui) ui.banner({ kind: 'info', title: String(n), seconds: 0.8 });
    try { game.audio.play('countdown_beep'); } catch (e) { /* optional */ }
    await m.wait(1);
  }
  if (ui) ui.banner({ kind: 'info', title: 'BAŞLA!', seconds: 1 });
  try { game.audio.play('countdown_go'); } catch (e) { /* optional */ }
  m.freeze(false);
  m.music('chase');
  for (const r of rivals) {
    r.driver = m.driver(r.v);
    if (r.driver) r.driver.race(cps, { skill: r.skill, onFinish: () => { r.done = true; r.ci = cps.length; } });
  }
  let pi = 0, time = 0, gate = null, lost = 0;
  const showGate = () => {
    if (gate) gate.remove();
    gate = pi < cps.length ? m.blip(cps[pi], { marker: 'checkpoint', radius: 8, next: cps[pi + 1], type: 'objective' }) : null;
  };
  showGate();
  m.objective('Kontrol noktalarından geç ve ilk sen bitir.');
  const place = () => {
    let p = 1;
    const dn = pi < cps.length ? Math.hypot(cps[pi].x - player.position.x, cps[pi].z - player.position.z) : 0;
    for (const r of rivals) {
      if (r.ci > pi) p++;
      else if (r.ci === pi && pi < cps.length && Math.hypot(cps[pi].x - r.v.position.x, cps[pi].z - r.v.position.z) < dn) p++;
    }
    return p;
  };
  const off = m.every((dt) => {
    time += dt;
    for (const r of rivals) {
      if (r.done || r.ci >= cps.length) continue;
      const c = cps[r.ci];
      if (Math.hypot(c.x - r.v.position.x, c.z - r.v.position.z) < 16) { r.ci++; if (r.ci >= cps.length) r.done = true; }
    }
    if (pi < cps.length && rivals.some((r) => r.done)) lost++;
    m.counter('Sıra', `${place()}/${rivals.length + 1}`);
    if (o.failOnLoss && lost === 1) m.fail(o.lossReason || 'Bayrağı başkası gördü.');
  });
  await m.until(() => {
    if (pi < cps.length && player.inVehicle && Math.hypot(cps[pi].x - player.position.x, cps[pi].z - player.position.z) < 10) {
      pi++;
      try { game.audio.play('checkpoint'); } catch (e) { /* optional */ }
      showGate();
    }
    return pi >= cps.length;
  }, { solve: () => { if (pi < cps.length) { m.seatPlayer(car); const c = cps[pi]; car.teleport(c.x, m.groundY(c.x, c.z) + 0.5, c.z, car.yaw); } } });
  off();
  const result = { place: 1 + rivals.filter((r) => r.done).length, time };
  m.counter('Sıra', null);
  for (const r of rivals) if (r.driver) r.driver.stop();
  return result;
}
