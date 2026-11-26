// raceRunner — one checkpoint race inside a mission context `m` (story/missionContext.js), shared by gameplay/races.js
// (street / motorbike / boat races) and gameplay/stadium.js (8 track, dirt-bike course).
//   runRace(m, spec, kit) → Promise<{ place, time, bestLap, results: [{ pos, name, time, you, dnf }] }>
//   spec { title, kind 'car'|'bike'|'boat', checkpoints [{ x, z, r?, water? }] (one lap; for loops the last one is the
//          start / finish line), loop, laps, grid [{ x, z, yaw }] (slot 0 = player), vehicle (player's, seated),
//          rivals [{ type, color, name, skill, preset }], ai 'nav' (aiDrivers.race, road racing line) | 'track'
//          (eventKit.TrackDriver on spec.path), path (eventKit Path for 'track'), y (gate height override, water = −0.5),
//          maxTime (s) }
//   kit  { rings (eventKit course rings), ui (eventUI) }
// Positions = checkpoints passed (all racers counted the same way) then distance to the next one. Rubber band: rivals
// ahead of the player ease off (TrackDriver.speedScale / aiDrivers maxThrottle), rivals far behind push harder.
// Leaving the race vehicle for more than 10 s, or wrecking it, fails the mission.
import { TrackDriver, fmtTime, placeWord, groundY } from './eventKit.js';

const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const real = (s) => !!s && s.isStub !== true;
const GRID_NAMES = ['Kemal "Viraj"', 'Asena', 'Tolga Yıldız', 'Berk Usta', 'Mert Kaya', 'Defne', 'Oğuz', 'Cansu'];

export async function runRace(m, spec, kit = {}) {
  const game = m.game, player = m.player, ui = kit.ui || null, rings = kit.rings || null;
  const cps = spec.checkpoints, N = cps.length, laps = Math.max(1, spec.laps | 0 || 1), total = N * laps;
  const car = spec.vehicle;
  const boat = spec.kind === 'boat';
  const gateY = (c) => (c.water || boat ? -0.45 : groundY(game, c.x, c.z));
  // ---- rivals
  const racers = [{ v: car, name: 'Deniz', you: true, cp: 0, done: false, time: 0, lapT: 0, best: 0, drv: null }];
  const rivals = spec.rivals || [];
  for (let i = 0; i < rivals.length; i++) {
    const r = rivals[i], slot = spec.grid[(i + 1) % spec.grid.length];
    const v = m.spawnVehicle(r.type, { x: slot.x, z: slot.z, yaw: slot.yaw }, { yaw: slot.yaw, color: r.color, mode: 'physics' });
    if (boat) v.teleport(slot.x, -0.4, slot.z, slot.yaw);
    const n = m.spawnNpc({ preset: r.preset || 'civilian', team: 'civilian', at: { x: slot.x + 2, z: slot.z, yaw: slot.yaw } });
    if (n && n.character) { try { n.character.enterVehicle(v, 0); } catch (e) { /* stand-in rider */ } }
    v.engineOn = true;
    racers.push({ v, name: r.name || GRID_NAMES[i % GRID_NAMES.length], you: false, cp: 0, done: false, time: 0, lapT: 0, best: 0, skill: num(r.skill, 0.7), drv: null, nav: null });
  }
  // ---- countdown (player frozen, rivals braking)
  m.freeze(true);
  for (const r of racers) if (!r.you && r.v.controls) { r.v.controls.brake = 1; r.v.controls.throttle = 0; }
  m.objective(spec.objective || 'Işıklar sönünce gazla.');
  let pi = 0, gate = null, blip = null, outT = 0, time = 0, hudT = 0, rubberT = 0, finished = false, afterT = 0;
  const showGate = () => {
    if (gate) { try { gate.remove(); } catch (e) { /* gone */ } gate = null; }
    if (blip) { try { blip.remove(); } catch (e) { /* gone */ } blip = null; }
    const me = racers[0];
    if (me.cp >= total) { if (rings) rings.clear(); return; }
    const c = cps[me.cp % N], nx = me.cp + 1 < total ? cps[(me.cp + 1) % N] : null;
    const mk = m.sys('markers');
    if (mk) gate = mk.add({ type: 'checkpoint', position: { x: c.x, y: gateY(c), z: c.z }, radius: num(c.r, 9), next: nx ? { x: nx.x, y: gateY(nx), z: nx.z } : null, yaw: num(c.yaw), color: me.cp + 1 >= total ? 0xffffff : undefined, tag: 'mission' }) || null;
    const u = m.sys('ui');
    if (u && u.blips) blip = u.blips.add({ target: { x: c.x, z: c.z }, type: 'objective', route: !boat && !spec.noRoute, label: me.cp + 1 >= total ? 'Bitiş' : 'Kontrol noktası', tag: 'mission' });
    if (rings) {
      const pts = [];
      for (let k = me.cp; k < Math.min(total, me.cp + 7); k++) { const q = cps[k % N]; pts.push({ x: q.x, z: q.z, r: num(q.r, 9), water: boat || q.water, y: spec.ringY }); }
      rings.set(pts, k0Color(me.cp + 1 >= total), 9, 0);
    }
  };
  const k0Color = (last) => (last ? 0xf4f5f7 : 0xe2a640);
  showGate();
  m.counter('Sıra', null);
  for (let n = 3; n >= 1; n--) {
    const u = m.sys('ui'); if (u) u.banner({ kind: 'info', title: String(n), seconds: 0.8 });
    try { game.audio.play('countdown_beep'); } catch (e) { /* optional */ }
    await m.wait(1);
  }
  { const u = m.sys('ui'); if (u) u.banner({ kind: 'info', title: 'BAŞLA!', seconds: 1 }); }
  try { game.audio.play('countdown_go'); } catch (e) { /* optional */ }
  m.freeze(false);
  m.music('chase');
  m.objective(spec.goal || 'Kontrol noktalarından geç, ilk sen bitir.');
  // ---- AI on
  const ad = m.sys('aiDrivers');
  const xz = cps.map((c) => ({ x: c.x, z: c.z }));
  const grid = racers.map((r) => r.v);              // TrackDriver: pass slower cars instead of pushing them
  for (const r of racers) {
    if (r.you) continue;
    if (spec.ai === 'nav' && ad) {
      r.nav = m.driver(r.v);
      if (r.nav) r.nav.race(xz, { skill: r.skill, loop: !!spec.loop, laps: spec.loop ? laps : 0, radius: 12 });
    } else if (spec.path) {
      r.drv = new TrackDriver(r.v, spec.path, { skill: r.skill, laneOffset: ((racers.indexOf(r) % 3) - 1) * 1.4, others: grid });
      r.drv.start();
    }
  }
  const progress = (r) => {
    if (r.done) return 1e6 - r.time;
    const c = cps[r.cp % N];
    return r.cp * 1e3 - Math.hypot(c.x - r.v.position.x, c.z - r.v.position.z);
  };
  const placeOf = (me) => { let p = 1; const pm = progress(me); for (const r of racers) if (r !== me && progress(r) > pm) p++; return p; };
  const finishOrder = [];
  const passed = (r) => {
    r.cp++;
    if (r.cp % N === 0 || (!spec.loop && r.cp >= total)) {
      const lap = r.lapT; r.lapT = 0;
      if (spec.loop && (!r.best || lap < r.best)) r.best = lap;
    }
    if (r.cp >= total) { r.done = true; r.time = time; finishOrder.push(r); if (r.drv) r.drv.stop(); if (r.nav) { try { r.nav.stop(); } catch (e) { /* gone */ } } }
  };
  const off = m.every((dt) => {
    time += dt;
    if (rings) rings.update(dt);
    for (const r of racers) {
      if (r.done) continue;
      r.lapT += dt;
      if (r.you) continue;
      if (r.v.alive === false) { r.done = true; r.dnf = true; continue; }
      const c = cps[r.cp % N];
      if (Math.hypot(c.x - r.v.position.x, c.z - r.v.position.z) < num(c.r, 9) + 7) passed(r);
      if (r.drv) r.drv.update(dt);
    }
    // player's checkpoints
    const me = racers[0];
    if (!me.done) {
      const c = cps[me.cp % N];
      const inside = Math.hypot(c.x - car.position.x, c.z - car.position.z) < num(c.r, 9) + 1.5;
      if (inside && player.vehicle === car) {
        passed(me);
        try { game.audio.play('checkpoint'); } catch (e) { /* optional */ }
        if (spec.loop && me.cp % N === 0 && me.cp < total) { const u = m.sys('ui'); if (u) u.notify(`Tur ${me.cp / N}: ${fmtTime(me.best || 0)}${me.cp / N === laps - 1 ? ' · Son tur!' : ''}`, { seconds: 2.5 }); }
        showGate();
        if (me.done) finished = true;
      }
    }
    // out of the car / wrecked
    if (car.alive === false) m.fail(boat ? 'Tekne battı.' : 'Aracın hurdaya döndü.');
    if (player.vehicle !== car) { outT += dt; if (outT > 10) m.fail('Yarışı terk ettin.'); else if (outT > 0.5 && outT - dt <= 0.5) m.objective('Araca geri dön!'); }
    else if (outT > 0) { outT = 0; m.objective(spec.goal || 'Kontrol noktalarından geç, ilk sen bitir.'); }
    // rubber band
    rubberT -= dt;
    if (rubberT <= 0) {
      rubberT = 0.5;
      const pm = progress(me);
      for (const r of racers) {
        if (r.you || r.done) continue;
        const gap = (progress(r) - pm) / 160;          // ≈ checkpoints ahead (+) / behind (−)
        if (r.drv) r.drv.speedScale = clamp(1 - gap * 0.09, 0.74, 1.12);
        if (r.nav) r.nav.maxThrottle = clamp((0.62 + 0.38 * r.skill) * (1 - gap * 0.08), 0.5, 1);
      }
    }
    // HUD
    hudT -= dt;
    if (hudT <= 0 && ui) {
      hudT = 0.1;
      ui.race({ label: spec.title, place: placeOf(me), total: racers.length, lap: Math.floor(me.cp / N) + 1, laps: spec.loop ? laps : 1, timeText: fmtTime(time), bestText: me.best ? fmtTime(me.best) : '' });
    }
    if (finishOrder.length === racers.length - 1 && !me.done) { afterT += dt; if (afterT > 40) finished = true; }
    if (spec.maxTime && time > spec.maxTime && !me.done) m.fail('Süre doldu.');
  });
  m.onCleanup(() => { if (ui) ui.race(null); if (rings) rings.clear(); });
  await m.until(() => finished, { solve: () => {
    const me = racers[0];
    if (me.done) return;
    if (player.vehicle !== car) m.seatPlayer(car);
    const c = cps[me.cp % N];
    car.teleport(c.x, boat ? -0.3 : groundY(game, c.x, c.z) + 0.5, c.z, car.yaw);
  } });
  off();
  if (gate) { try { gate.remove(); } catch (e) { /* gone */ } }
  if (blip) { try { blip.remove(); } catch (e) { /* gone */ } }
  if (ui) ui.race(null);
  for (const r of racers) { if (r.drv) r.drv.stop(); if (r.nav) { try { r.nav.stop(); } catch (e) { /* gone */ } } }
  const me = racers[0];
  const place = me.done ? 1 + finishOrder.indexOf(me) : racers.length;
  const ordered = finishOrder.slice();
  for (const r of racers) if (!ordered.includes(r)) ordered.push(r);
  const results = ordered.map((r, i) => ({ pos: i + 1, name: r.name, you: r.you, dnf: !r.done || r.dnf, time: r.done ? (i === 0 ? fmtTime(r.time) : '+' + fmtTime(r.time - ordered[0].time)) : r.dnf || r.v.alive === false ? 'Bitiremedi' : 'Yarışta' }));
  return { place, time: me.done ? me.time : 0, bestLap: me.best, results, placeText: placeWord(place), finished: me.done, racers: racers.length };
}
