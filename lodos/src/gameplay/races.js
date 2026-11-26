// races — open street / motorbike / boat races ("Yarışlar"), San Andreas style. Six events across the map, each with a
// start flag (eventKit flags: one instanced draw for all) + a chequered-flag minimap badge. Stop at the flag (any
// vehicle, or on foot) and press the event key (J / tap the plate) to enter: when the player's vehicle is not of the
// race's class (car / bike / boat) a race vehicle is provided. Grid, 3-2-1 countdown, checkpoint gates (markers
// 'checkpoint' with the direction arrow) + the next checkpoints as instanced rings, GPS route on the minimap (roads),
// AI rivals (aiDrivers.race on roads, eventKit.TrackDriver on water) with rubber banding, positions, lap times, cash
// prize, results card, records. Rivals: 3 on potato / low (traffic is cut to 35 % during a race, so the third rival
// costs less than the traffic it replaces), 4 above (boats max 3). Runs through
// game.missions.launch (side mission: retry / cleanup / banners). Independent of activities.js' story-gated races.
// Save key 'races': { [id]: { best (s), lap (s), wins } } (cleared on a new game).
// API (game.races): list [{ id, title, kind, laps, prize, best, lap, wins, start {x,z} }], active (bool), current (id),
//   start(id) → bool, course(id) → { checkpoints, grid, path, loop, laps } (built lazily), rings, flags, reset()
// Events: 'race:finished' { id, place, time, bestLap, record }
import { runRace } from './raceRunner.js';
import { createPath, createCourseRings, createFlags, lanePoint, fmtTime, lira, groundY } from './eventKit.js';
import { isLowEnd } from '../core/config.js';

const SLOT = 'races';
const START_R = 7;
export const RACE_DEFS = [
  { id: 'kadikoy_gece', title: 'Kadıköy Gece Turu', kind: 'car', vehicle: 'sport', loop: true, laps: 2, prize: 2500,
    route: [[600, 306], [1004, 302], [891, 729], [600, 700]], rivals: ['muscle', 'sport', 'sedan', 'super'], skill: [0.62, 0.72] },
  { id: 'avrupa_sprint', title: 'Avrupa Yakası Sprinti', kind: 'car', vehicle: 'muscle', loop: false, laps: 1, prize: 1500,
    route: [[-249, -113], [-600, -216], [-884, -700]], rivals: ['sedan', 'muscle', 'hatch', 'sport'], skill: [0.58, 0.7] },
  { id: 'uskudar_moto', title: 'Üsküdar Motor Kupası', kind: 'bike', vehicle: 'kartal', loop: true, laps: 2, prize: 2000,
    route: [[461, -70], [700, -300], [800, -60], [600, 100]], rivals: ['kartal', 'kartal', 'kartal', 'kartal'], skill: [0.6, 0.72] },
  { id: 'sahil_moto', title: 'Sahil Yolu Motor Sprinti', kind: 'bike', vehicle: 'kartal', loop: false, laps: 1, prize: 1400,
    route: [[437, 615], [1003, -733]], rivals: ['kartal', 'kartal', 'kartal', 'kartal'], skill: [0.58, 0.7] },
  { id: 'bogaz_surat', title: 'Boğaz Sürat Kupası', kind: 'boat', vehicle: 'lodos23', loop: true, laps: 2, prize: 2200,
    water: [[-40, -300], [-60, -600], [-40, -900], [40, -900], [60, -600], [60, -320]], flag: [-107, -241], rivals: ['lodos23', 'lodos23', 'lodos23'], skill: [0.6, 0.74] },
  { id: 'kizkulesi_jet', title: 'Kız Kulesi Jet Ski Turu', kind: 'boat', vehicle: 'yunus', loop: true, laps: 3, prize: 1600,
    water: [[60, -110], [-40, -20], [-30, 120], [60, 150], [75, 30]], flag: [108, -171], rivals: ['yunus', 'yunus', 'yunus'], skill: [0.6, 0.74] },
];
const COLORS = [0xa8201c, 0x1f6fd0, 0xe9b40c, 0x2a8a4a, 0x7a2d6b, 0xd9d9d4];
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);

export function createRaces(game) {
  const state = {};
  const list = RACE_DEFS.map((d) => ({ id: d.id, title: d.title, kind: d.kind, laps: d.laps, prize: d.prize, best: null, lap: null, wins: 0, start: null }));
  const courses = new Map();
  let rings = null, flags = null, offs = [], current = null, blips = [], placed = false, near = null, shownNear = null;
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('races', 'hook', err); return undefined; } };
  const U = () => (real(game.ui) ? game.ui : null);
  const eui = () => (real(game.jobs) && game.jobs.ui) || null;
  const persist = () => safe(() => game.save.set(SLOT, { ...state }));
  function load() {
    const d = safe(() => game.save.get(SLOT, null)) || {};
    for (const k of Object.keys(state)) delete state[k];
    for (const r of list) {
      const s = d[r.id] && typeof d[r.id] === 'object' ? d[r.id] : null;
      state[r.id] = { best: num(s && s.best) || null, lap: num(s && s.lap) || null, wins: num(s && s.wins) };
      r.best = state[r.id].best; r.lap = state[r.id].lap; r.wins = state[r.id].wins;
    }
  }

  // ------------------------------------------------------------------ courses
  function course(id) {
    if (courses.has(id)) return courses.get(id);
    const d = RACE_DEFS.find((x) => x.id === id);
    if (!d || !real(game.world)) return null;
    let c = null;
    if (d.kind === 'boat') c = waterCourse(d); else c = roadCourse(d);
    if (c) courses.set(id, c);
    return c;
  }
  function roadCourse(d) {
    const nav = game.world.nav;
    if (!nav || !nav.findPath) return null;
    const line = [];
    const legs = d.loop ? d.route.length : d.route.length - 1;
    for (let i = 0; i < legs; i++) {
      const a = d.route[i], b = d.route[(i + 1) % d.route.length];
      let leg = null;
      try { leg = nav.findPath({ x: a[0], z: a[1] }, { x: b[0], z: b[1] }); } catch (e) { leg = null; }
      if (!leg || leg.length < 2) leg = [{ x: a[0], z: a[1] }, { x: b[0], z: b[1] }];
      for (const p of leg) { const q = line[line.length - 1]; if (!q || Math.hypot(q.x - p.x, q.z - p.z) > 2) line.push({ x: p.x, z: p.z }); }
    }
    if (line.length < 2) return null;
    if (d.loop) { const q = line[line.length - 1]; if (Math.hypot(q.x - line[0].x, q.z - line[0].z) < 6) line.pop(); }
    const path = createPath(line, { loop: d.loop, step: 4 });
    // checkpoints every ~120 m (a loop ends on the start / finish line)
    const cps = [];
    const spacing = 120, P = { x: 0, z: 0, yaw: 0 };
    const L = path.length;
    const n = Math.max(3, Math.round(L / spacing));
    for (let i = 1; i <= n; i++) {
      path.pointAt(d.loop ? (i / n) * L - (i === n ? 0.01 : 0) : (i / n) * L, P);
      const r = lanePoint(game, P.x, P.z, 20);
      cps.push({ x: P.x, z: P.z, r: Math.max(8, Math.min(12, num(r && r.width, 10) * 0.6)), yaw: P.yaw });
    }
    if (d.loop) { const f = cps[cps.length - 1]; f.x = path.x[0]; f.z = path.z[0]; }
    // grid behind the start, right-hand side of the carriageway
    path.pointAt(0, P);
    const start = { x: P.x, z: P.z, yaw: P.yaw };
    const r0 = lanePoint(game, start.x, start.z, 20), w = num(r0 && r0.width, 9);
    const fx = Math.sin(start.yaw), fz = Math.cos(start.yaw), rx = -fz, rz = fx;
    const cols = w >= 11 ? [Math.max(1.8, w * 0.16), Math.max(4.4, w * 0.36)] : [Math.max(1.6, w * 0.2)];
    const grid = [];
    for (let k = 0; k < 6; k++) {
      const col = cols[k % cols.length], row = Math.floor(k / cols.length), back = 6 + row * (d.kind === 'bike' ? 5 : 8);
      grid.push({ x: start.x + rx * col - fx * back, z: start.z + rz * col - fz * back, yaw: start.yaw });
    }
    // player starts on the second row (slot 2): rotate so slot 0 = player
    const pl = grid.splice(Math.min(2, grid.length - 1), 1)[0]; grid.unshift(pl);
    const flag = { x: start.x + rx * (w / 2 + 1.5), z: start.z + rz * (w / 2 + 1.5), yaw: start.yaw };
    return { checkpoints: cps, grid, path, loop: d.loop, laps: d.laps, start, flag, trigger: { x: start.x + rx * cols[0], z: start.z + rz * cols[0] } };
  }
  function waterCourse(d) {
    const pts = d.water.map((p) => ({ x: p[0], z: p[1] }));
    const path = createPath(pts, { loop: true, step: 6 });
    const cps = [];
    for (let i = 1; i <= pts.length; i++) { const p = pts[i % pts.length]; cps.push({ x: p.x, z: p.z, r: 14, water: true }); }
    const a = pts[0], b = pts[1], yaw = Math.atan2(b.x - a.x, b.z - a.z), fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    const grid = [];
    for (let k = 0; k < 6; k++) { const col = (k % 3 - 1) * 6, back = 12 + Math.floor(k / 3) * 11; grid.push({ x: a.x + rx * col - fx * back, z: a.z + rz * col - fz * back, yaw }); }
    return { checkpoints: cps, grid, path, loop: true, laps: d.laps, start: { x: a.x, z: a.z, yaw }, flag: { x: d.flag[0], z: d.flag[1], yaw: 0 }, trigger: { x: d.flag[0], z: d.flag[1] } };
  }

  // ------------------------------------------------------------------ world markers
  function place() {
    if (placed || !real(game.world) || !game.world.nav) return;
    placed = true;
    if (!flags) flags = safe(() => createFlags(game, 24)) || null;
    const u = U();
    for (const r of list) {
      const c = safe(() => course(r.id));
      if (!c) continue;
      r.start = c.trigger;
      if (flags) flags.add(c.flag.x, c.flag.z, c.flag.yaw + Math.PI / 2, r.kind === 'boat' ? Math.max(0, groundY(game, c.flag.x, c.flag.z)) : undefined);
      if (u && u.blips) { const b = u.blips.add({ target: { x: c.trigger.x, z: c.trigger.z }, type: 'mission', label: 'Yarış: ' + r.title, tag: 'race-start' }); if (b) { b.badge = 'race'; blips.push(b); } }
    }
  }
  function unplace() {
    for (const b of blips) safe(() => b.remove());
    blips.length = 0;
    if (flags) flags.clear();
    placed = false;
  }

  // ------------------------------------------------------------------ start
  const suits = (v, kind) => !!v && v.alive !== false && (kind === 'boat' ? v.isBoat || (v.def && v.def.kind === 'boat') : kind === 'bike' ? v.def && v.def.kind === 'bike' : !v.isBoat && !(v.def && (v.def.kind === 'bike' || v.def.kind === 'boat')) && v.type !== 'tank' && v.type !== 'otobus');
  function rivalCount(kind) {
    const q = game.quality || {};
    let n = isLowEnd(q) ? 3 : 4;      // potato too: a 2-car grid is no race (see the header)
    if (kind === 'boat') n = Math.min(n, 3);
    return n;
  }
  function start(id) {
    const d = RACE_DEFS.find((x) => x.id === id), entry = list.find((x) => x.id === id);
    if (!d || current || !real(game.missions)) return false;
    if (real(game.jobs) && game.jobs.active) game.jobs.stop('Yarışa girdin');
    if (game.missions.active) return false;
    const c = course(id);
    if (!c) return false;
    const kit = { rings, ui: eui() };
    const nR = rivalCount(d.kind);
    const ok = game.missions.launch({
      id: 'race_' + id, title: d.title, reward: 0, start: null,
      async run(m) {
        current = id;
        m.onCleanup(() => { current = null; });
        const p = game.player;
        m.wanted.suppress(true);
        if (d.kind !== 'boat') m.density(0.35, 0.6);
        await m.fade(1, 0.35);
        // the race vehicle
        let car = p.vehicle;
        const g0 = c.grid[0];
        if (!suits(car, d.kind)) {
          car = m.spawnVehicle(d.vehicle, g0, { yaw: g0.yaw, color: 0xd9d9d4, mode: 'physics' });
          m.seatPlayer(car);
        }
        const tr = m.sys('traffic'); if (tr) { try { tr.clearArea({ x: c.start.x, y: 0, z: c.start.z }, 70, 25); } catch (e) { /* optional */ } }
        const pd = m.sys('peds'); if (pd) { try { pd.clearArea({ x: c.start.x, y: 0, z: c.start.z }, 30); } catch (e) { /* optional */ } }
        car.teleport(g0.x, d.kind === 'boat' ? -0.3 : groundY(game, g0.x, g0.z) + 0.5, g0.z, g0.yaw);
        car.repair && car.repair();
        const cam = m.sys('cameraRig'); if (cam && cam.snap) { try { cam.snap(true); } catch (e) { /* optional */ } }
        const rivals = [];
        for (let i = 0; i < nR; i++) rivals.push({ type: d.rivals[i % d.rivals.length], color: COLORS[(i + d.id.length) % COLORS.length], skill: d.skill[0] + (d.skill[1] - d.skill[0]) * (i / Math.max(1, nR - 1)), preset: i % 2 ? 'gang_b' : 'civilian' });
        await m.wait(0.3);
        m.fade(0, 0.6);
        const res = await runRace(m, { title: d.title, kind: d.kind, checkpoints: c.checkpoints, loop: c.loop, laps: c.laps, grid: c.grid, vehicle: car, rivals, ai: d.kind === 'boat' ? 'track' : 'nav', path: c.path, maxTime: 600 }, kit);
        // records + results card
        const st = state[id] || (state[id] = { best: null, lap: null, wins: 0 });
        let record = false;
        if (res.finished && res.place === 1) {
          st.wins++;
          if (!st.best || res.time < st.best) { record = true; st.best = Math.round(res.time * 100) / 100; }
        }
        if (res.bestLap && (!st.lap || res.bestLap < st.lap)) st.lap = Math.round(res.bestLap * 100) / 100;
        if (entry) { entry.best = st.best; entry.lap = st.lap; entry.wins = st.wins; }
        persist();
        const prize = res.place === 1 ? d.prize : res.place === 2 ? Math.round(d.prize * 0.3) : res.place === 3 ? Math.round(d.prize * 0.12) : 0;
        game.events.emit('race:finished', { id, place: res.place, time: res.time, bestLap: res.bestLap, record });
        const lines = [['Süre', res.finished ? fmtTime(res.time) : '—']];
        if (c.loop) lines.push(['En iyi tur', res.bestLap ? fmtTime(res.bestLap) : '—']);
        lines.push(['Rekor', st.best ? fmtTime(st.best) : '—']);
        const eu = eui();
        if (eu) {
          eu.results({ kicker: 'Yarış sonucu', title: d.title, place: res.place, placeText: res.placeText, rows: res.results, lines, prize: prize ? lira(prize) : '', record: record && res.place === 1 }, 8);
          await m.until(() => !eu.resultsOpen, { solve: () => (eu.pilotClose ? eu.pilotClose() : eu.closeResults()) });
        }
        if (res.place === 1) { m.def.reward = prize; return; }
        if (prize > 0) { try { p.addMoney(prize); } catch (e) { /* optional */ } }
        m.fail(res.finished ? `${res.placeText.charAt(0) + res.placeText.slice(1).toLocaleLowerCase('tr')} oldun.${prize ? ' Teselli ödülü ' + lira(prize) + '.' : ''}` : 'Yarışı bitiremedin.');
      },
    });
    return !!ok;
  }

  // ------------------------------------------------------------------ hooks
  function init() {
    load();
    rings = safe(() => createCourseRings(game)) || null;
    const ev = game.events;
    offs = [
      ev.on('flow:newGame', () => { for (const k of Object.keys(state)) delete state[k]; persist(); load(); }),
      ev.on('flow:continued', load),
    ];
  }
  let tick = 0;
  function update(dt) {
    if (!placed) { tick -= dt; if (tick <= 0) { tick = 2; safe(place); } }
    const p = game.player, eu = eui();
    if (!eu || !p || !p.position) return;
    near = null;
    if (!current && game.mode === 'play' && !(real(game.missions) && game.missions.active) && !(real(game.stadium) && game.stadium.active)) {
      for (const r of list) {
        if (!r.start) continue;
        if (Math.hypot(p.position.x - r.start.x, p.position.z - r.start.z) < START_R && Math.abs(num(p.vehicle && p.vehicle.speed)) < 5) { near = r; break; }
      }
    }
    if (near === shownNear) { if (flags) flags.setVisible(!current); return; }
    shownNear = near;
    if (near) {
      const r = near, kindTxt = r.kind === 'boat' ? 'Tekne' : r.kind === 'bike' ? 'Motor' : 'Araba';
      eu.claim('races', { text: r.title, sub: `${kindTxt} yarışı · ödül ${lira(r.prize)}${r.best ? ' · rekor ' + fmtTime(r.best) : ''}`, icon: 'flag', prio: 3, onPress: () => {
        if (real(game.wanted) && num(game.wanted.level) > 0) { const u = U(); if (u) u.notify('Peşinde polis varken yarış olmaz.', { seconds: 3 }); return; }
        start(r.id);
      } });
    } else eu.release('races');
    if (flags) flags.setVisible(!current);
  }

  return {
    name: 'races',
    init, update,
    list, RACE_DEFS,
    get active() { return !!current; },
    get current() { return current; },
    get rings() { return rings; },
    get flags() { return flags; },
    course, start,
    reset() { for (const k of Object.keys(state)) delete state[k]; persist(); load(); },
    dispose() { for (const o of offs) o(); offs = []; unplace(); if (rings) rings.dispose(); if (flags) flags.dispose(); },
  };
}
