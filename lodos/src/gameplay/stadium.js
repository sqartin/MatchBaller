// stadium — San Andreas style stadium events in the Kadıköy Stadyumu landmark (layout landmark type 'stadium'). The
// bowl is closed (world/landmarks.js puts colliders on its outer ring), so, like SA, you enter through a marker at the
// gate: a ticket is paid, the screen fades and the event runs on the pitch (an 88 × 58 m ellipse inside the pitch wall);
// leaving fades you back to the gate on foot (your own car stays outside).
// Events (picked on a card, eventUI.pick):
//   sekiz    "8 Parkuru"        5 laps of a figure-eight with a crossing in the middle, 3–5 AI cars (TrackDriver)
//   derbi    "Yıkım Derbisi"    demolition derby: last car still running wins (cars under 25 % health are out);
//                              rivals ram the nearest car (often you, but they spread out: a car already hunted by
//                              others counts as farther); the extra derby damage is per crash (the hardest contact
//                              of a 0.4 s burst, like vehicles.js), not per contact event; 3 min limit (then the
//                              healthiest car wins)
//   motokros "Toprak Parkuru"   dirt-bike time trial through 12 gates with three jump ramps; medal times
// While an event runs: invisible pitch-wall colliders (24 boxes), cones / ramps (one InstancedMesh + one ramp mesh),
// all removed afterwards. Runs through game.missions.launch (side mission). Save key 'stadium': { [id]: { best, wins } }.
// API (game.stadium): EVENTS, active, current (id), entrance {x,z}, center {x,z,a,b}, start(id) → bool, pick() (opens
//   the event card), records, reset()
// Events: 'stadium:finished' { id, place, time, win }
import * as THREE from 'three';
import { runRace } from './raceRunner.js';
import { createPath, createFlags, TrackDriver, fmtTime, lira, groundY } from './eventKit.js';
import { isLowEnd } from '../core/config.js';

const SLOT = 'stadium';
const ENTRY_R = 4.5, WALL_INSET = 21, DERBY_TIME = 180, OUT_AT = 0.25;
export const STADIUM_EVENTS = [
  { id: 'sekiz', name: '8 Parkuru', desc: 'Sekiz çizen pistte 5 tur. Kavşakta kafa kafaya gelmeye hazır ol.', fee: 150, prize: 1800, vehicle: 'muscle' },
  { id: 'derbi', name: 'Yıkım Derbisi', desc: 'Arenada ayakta kalan son araba kazanır. Çarp, dayan, hayatta kal.', fee: 200, prize: 2500, vehicle: 'pickup' },
  { id: 'motokros', name: 'Toprak Parkuru', desc: 'Motorla 12 kapı, 3 rampa. Altın için 45 saniyenin altı.', fee: 100, prize: 1500, vehicle: 'kartal' },
];
const MEDALS = [[45, 'ALTIN', 1], [55, 'GÜMÜŞ', 0.6], [70, 'BRONZ', 0.3]];
const COLORS = [0xa8201c, 0x1f6fd0, 0xe9b40c, 0x2a8a4a, 0x7a2d6b, 0x14161a];
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m4 = new THREE.Matrix4(), _p3 = new THREE.Vector3(), _s3 = new THREE.Vector3();

export function createStadium(game) {
  const records = {};
  let site = null, entrance = null, flags = null, blip = null, ring = null, offs = [], current = null, picking = false, near = false, shown = false;
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('stadium', 'hook', err); return undefined; } };
  const U = () => (real(game.ui) ? game.ui : null);
  const eui = () => (real(game.jobs) && game.jobs.ui) || null;
  const persist = () => safe(() => game.save.set(SLOT, { ...records }));
  function load() {
    const d = safe(() => game.save.get(SLOT, null)) || {};
    for (const k of Object.keys(records)) delete records[k];
    for (const e of STADIUM_EVENTS) { const s = d[e.id]; records[e.id] = { best: num(s && s.best) || null, wins: num(s && s.wins) }; }
  }

  // ------------------------------------------------------------------ geometry
  function locate() {
    const L = game.world && game.world.layout;
    const lm = L && Array.isArray(L.landmarks) ? L.landmarks.find((l) => l.type === 'stadium') : null;
    if (!lm) return null;
    const w = num(lm.w, 130), d = num(lm.d, 100), yaw = num(lm.yaw);
    const s = { x: lm.x, z: lm.z, yaw, A: w / 2, B: d / 2, a: w / 2 - WALL_INSET, b: d / 2 - WALL_INSET, y: groundY(game, lm.x, lm.z) };
    // entrance: outside the outer wall, on the side facing the stadium POI (or the nearest road)
    const poi = game.world.poi ? game.world.poi('stadium_or_terminal') : null;
    let dx = poi ? poi.x - s.x : -1, dz = poi ? poi.z - s.z : 0;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    let t = 0;
    for (; t < 200; t += 0.5) { const lx = dx * t, lz = dz * t; if ((lx / s.A) ** 2 + (lz / s.B) ** 2 > 1) break; }
    entrance = { x: s.x + dx * (t + 7), z: s.z + dz * (t + 7), yaw: Math.atan2(-dx, -dz) };
    return s;
  }
  /** Local pitch point (u along the long axis, v along the short) → world. */
  function W(u, v) { const c = Math.cos(site.yaw), sn = Math.sin(site.yaw); return { x: site.x + u * c + v * sn, z: site.z - u * sn + v * c }; }

  // ------------------------------------------------------------------ arena (built per event)
  function buildArena(m, kind) {
    const ph = m.sys('physics');
    const bodies = [], meshes = [];
    if (ph) {
      const N = 24, a = site.a, b = site.b;
      for (let i = 0; i < N; i++) {
        const t0 = (i / N) * Math.PI * 2, t1 = ((i + 1) / N) * Math.PI * 2, tm = (t0 + t1) / 2;
        const p0 = W(Math.cos(t0) * a, Math.sin(t0) * b), p1 = W(Math.cos(t1) * a, Math.sin(t1) * b);
        const nx = Math.cos(tm) / a, nz = Math.sin(tm) / b, nl = Math.hypot(nx, nz);
        const pm = W(Math.cos(tm) * a + (nx / nl) * 0.7, Math.sin(tm) * b + (nz / nl) * 0.7);
        const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
        const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
        bodies.push(ph.addStaticBox({ position: [pm.x, site.y + 2, pm.z], halfExtents: [0.7, 2, len / 2 + 0.6], yaw }));
      }
    }
    // cones along the figure-eight / gate cones for the dirt course: one InstancedMesh
    const pts = [];
    if (kind === 'sekiz') {
      const path = eightPath();
      const P = { x: 0, z: 0, yaw: 0 };
      for (let s = 0; s < path.length; s += 7) {
        path.pointAt(s, P);
        for (const side of [-1, 1]) {
          const x = P.x + -Math.cos(P.yaw) * 5.5 * side, z = P.z + Math.sin(P.yaw) * 5.5 * side;
          const lx = (x - site.x), lz = (z - site.z);
          if (Math.abs(lx) < 10 && Math.abs(lz) < 8) continue;          // keep the crossing open
          const cu = lx * Math.cos(site.yaw) - lz * Math.sin(site.yaw), cv = lx * Math.sin(site.yaw) + lz * Math.cos(site.yaw);
          if ((cu / site.a) ** 2 + (cv / site.b) ** 2 > 0.86) continue;  // not against the pitch wall
          pts.push([x, z]);
        }
      }
    }
    if (pts.length) {
      const geo = new THREE.ConeGeometry(0.28, 0.75, 8); geo.translate(0, 0.375, 0);
      const mat = new THREE.MeshLambertMaterial({ color: 0xf06a1e });
      const im = new THREE.InstancedMesh(geo, mat, pts.length);
      pts.forEach((p, i) => im.setMatrixAt(i, _m4.makeTranslation(p[0], site.y + 0.1, p[1])));
      im.frustumCulled = false; im.castShadow = false;
      game.scene.add(im); meshes.push(im);
    }
    if (kind === 'motokros') {
      // three ramps: wedge = tilted box (physics) + the same box drawn (one merged mesh)
      const RAMPS = [[-24, -10, Math.PI / 2], [18, 12, -Math.PI / 2], [0, -16, 0]];
      const geos = [];
      for (const [u, v, ry] of RAMPS) {
        const p = W(u, v), yaw = site.yaw + ry, tilt = 0.26, L = 7, H = 0.5;
        _e.set(-tilt, yaw, 0, 'YXZ'); _q.setFromEuler(_e);
        const cy = site.y + Math.sin(tilt) * L / 2 - 0.15;
        if (ph) bodies.push(ph.addStaticBox({ position: [p.x, cy, p.z], halfExtents: [2.2, H / 2, L / 2], quaternion: { x: _q.x, y: _q.y, z: _q.z, w: _q.w } }));
        const g = new THREE.BoxGeometry(4.4, H, L);
        g.applyMatrix4(_m4.compose(_p3.set(p.x, cy, p.z), _q, _s3.set(1, 1, 1)));
        geos.push(g);
      }
      const merged = mergeBoxes(geos);
      const ramp = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ color: 0x8a6a45 }));
      ramp.castShadow = true; ramp.receiveShadow = true;
      game.scene.add(ramp); meshes.push(ramp);
    }
    m.onCleanup(() => {
      if (ph) for (const b of bodies) safe(() => ph.removeBody(b));
      for (const me of meshes) { game.scene.remove(me); safe(() => { me.geometry.dispose(); me.material.dispose(); }); }
    });
  }
  function mergeBoxes(geos) {
    let n = 0; for (const g of geos) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), idx = [];
    let o = 0;
    for (const g of geos) {
      pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
      for (const i of g.index.array) idx.push(i + o);
      o += g.attributes.position.count; g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setIndex(idx);
    return out;
  }
  /** Figure eight: two loops of radius R around (±D, 0) joined by straights that cross in the middle. Starts at the
   *  lower-left tangent point, so s = L (the length of one straight half) is the crossing, heading up-right. */
  function eightPath() {
    const R = Math.min(14, site.b * 0.48), D = Math.min(24, site.a * 0.55), L = Math.sqrt(D * D - R * R), th = Math.asin(R / D);
    const pts = [], c = Math.cos(th), sn = Math.sin(th);
    const line = (x0, z0, x1, z1) => { const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 3)); for (let i = 0; i < n; i++) pts.push(W(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n)); };
    const arc = (cx, a0, a1) => { const n = Math.ceil(Math.abs(a1 - a0) * R / 3); for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push(W(cx + Math.cos(a) * R, Math.sin(a) * R)); } };
    const f1 = Math.atan2(L * sn, L * c - D);                     // T1 seen from the right centre (> 90°)
    line(-L * c, -L * sn, L * c, L * sn);                          // T4 → crossing → T1
    arc(D, f1, -f1);                                               // round the right loop (clockwise)
    line(L * c, -L * sn, -L * c, L * sn);                          // T2 → crossing → T3
    arc(-D, Math.PI - f1, Math.PI + f1);                           // round the left loop (counter-clockwise)
    return createPath(pts, { loop: true, step: 3 });
  }
  function eightStart(path) { return Math.sqrt(Math.min(24, site.a * 0.55) ** 2 - Math.min(14, site.b * 0.48) ** 2); }
  function grid(n, around = 0) {
    // two rows across the pitch near one end of the long axis, facing the middle
    const out = [];
    for (let i = 0; i < n; i++) {
      const u = -site.a * 0.55 + Math.floor(i / 3) * -7, v = ((i % 3) - 1) * 6;
      const p = W(u, v); out.push({ x: p.x, z: p.z, yaw: site.yaw + Math.PI / 2 + around });
    }
    return out;
  }
  function rivalCount() { const q = game.quality || {}; return q.name === 'potato' ? 3 : isLowEnd(q) ? 4 : 5; }

  // ------------------------------------------------------------------ events
  async function enterArena(m, ev) {
    const p = game.player;
    m.wanted.suppress(true);
    await m.fade(1, 0.4);
    if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
    p.teleport(entrance.x, groundY(game, entrance.x, entrance.z), entrance.z, entrance.yaw);
    const pd = m.sys('peds'); if (pd) { try { pd.clearArea({ x: site.x, y: 0, z: site.z }, 70); } catch (e) { /* optional */ } }
    buildArena(m, ev.id);
    m.onCleanup(() => {
      // back out through the gate, on foot
      try {
        if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
        if (p.alive !== false && ((p.position.x - site.x) / site.A) ** 2 + ((p.position.z - site.z) / site.B) ** 2 < 1.2) {
          p.teleport(entrance.x, groundY(game, entrance.x, entrance.z), entrance.z, entrance.yaw);
          const cam = game.cameraRig; if (cam && cam.snap) cam.snap(true);
        }
      } catch (e) { /* optional */ }
    });
  }
  function seat(m, type, slot, color) {
    const v = m.spawnVehicle(type, slot, { yaw: slot.yaw, color, mode: 'physics' });
    v.teleport(slot.x, site.y + 0.5, slot.z, slot.yaw);
    return v;
  }
  function rivalCar(m, type, slot, color, preset) {
    const v = seat(m, type, slot, color);
    const n = m.spawnNpc({ preset: preset || 'civilian', team: 'civilian', at: { x: slot.x + 2.5, z: slot.z, yaw: slot.yaw } });
    if (n && n.character) { try { n.character.enterVehicle(v, 0); } catch (e) { /* stand-in */ } }
    return v;
  }

  async function runEight(m, ev) {
    const n = rivalCount();
    const path = eightPath();
    // start line on the diagonal between the crossing and the left loop; the grid lines up behind it, two abreast
    const s0 = eightStart(path);
    const P = { x: 0, z: 0, yaw: 0 }, g = [];
    for (let i = 0; i <= n; i++) {
      path.pointAt(s0 - 4 - Math.floor(i / 2) * 7.5, P);
      const side = i % 2 ? 2.3 : -2.3;
      g.push({ x: P.x - Math.cos(P.yaw) * side, z: P.z + Math.sin(P.yaw) * side, yaw: P.yaw });
    }
    const car = seat(m, ev.vehicle, g[0], 0xd9d9d4);
    m.seatPlayer(car);
    const cps = [], K = 8;
    for (let k = 1; k <= K; k++) { path.pointAt(s0 + (k / K) * path.length - (k === K ? 0.01 : 0), P); cps.push({ x: P.x, z: P.z, r: 7 }); }
    car.teleport(g[0].x, site.y + 0.5, g[0].z, g[0].yaw);
    const rivals = [];
    for (let i = 0; i < n; i++) rivals.push({ type: i % 2 ? 'sedan' : 'muscle', color: COLORS[i % COLORS.length], skill: 0.55 + i * 0.05, preset: i % 2 ? 'gang_a' : 'civilian' });
    const cam = m.sys('cameraRig'); if (cam && cam.snap) { try { cam.snap(true); } catch (e) { /* optional */ } }
    await m.wait(0.3); m.fade(0, 0.6);
    const res = await runRace(m, { title: ev.name, kind: 'car', checkpoints: cps, loop: true, laps: 5, grid: g, vehicle: car, rivals, ai: 'track', path, noRoute: true, maxTime: 400 }, { ui: eui(), rings: real(game.races) ? game.races.rings : null });
    return { place: res.place, time: res.time, rows: res.results, lines: [['Süre', res.finished ? fmtTime(res.time) : '—'], ['En iyi tur', res.bestLap ? fmtTime(res.bestLap) : '—']], placeText: res.placeText, win: res.place === 1, record: res.place === 1 ? res.time : 0 };
  }

  async function runDerby(m, ev) {
    const n = rivalCount(), p = game.player;
    const slots = [];
    for (let i = 0; i <= n; i++) {                     // a ring of cars facing the middle
      const t = (i / (n + 1)) * Math.PI * 2, pt = W(Math.cos(t) * site.a * 0.62, Math.sin(t) * site.b * 0.62);
      slots.push({ x: pt.x, z: pt.z, yaw: Math.atan2(site.x - pt.x, site.z - pt.z) });
    }
    const mine = seat(m, ev.vehicle, slots[0], 0xd9d9d4);
    m.seatPlayer(mine);
    const cars = [{ v: mine, you: true, name: 'Deniz', out: false, outT: 0, drv: null }];
    const derbyCars = [mine];                         // TrackDriver avoidance list (filled below)
    const types = ['sedan', 'hatch', 'suv', 'pickup', 'muscle'];
    for (let i = 0; i < n; i++) {
      const v = rivalCar(m, types[i % types.length], slots[i + 1], COLORS[i % COLORS.length], i % 2 ? 'gang_b' : 'gang_a');
      const drv = new TrackDriver(v, eightPath(), { skill: 0.6 + i * 0.05, others: derbyCars });
      derbyCars.push(v);
      cars.push({ v, you: false, name: ['Kara Murat', 'Hurdacı Necmi', 'Selo', 'Gürbüz', 'Tank Ayhan'][i % 5], out: false, outT: 0, drv, retT: 0 });
    }
    const cam = m.sys('cameraRig'); if (cam && cam.snap) { try { cam.snap(true); } catch (e) { /* optional */ } }
    await m.wait(0.3); m.fade(0, 0.6);
    // derby impacts hurt more
    const isDerby = new Set(cars.map((c) => c.v)), outSet = new Set();
    const crash = new Map();                           // victim → { t, d }: one crash = a burst of contact events
    m.on('vehicle:collision', (e) => {
      if (!e || !isDerby.has(e.vehicle) || !(num(e.speed) > 3.5)) return;
      const o = e.otherEntity;
      if (!o || !isDerby.has(o) || outSet.has(o) || outSet.has(e.vehicle)) return;
      const now = game.time.elapsed, dmg = num(e.speed) ** 2 * 1.1;
      let h = crash.get(o);
      if (!h) { h = { t: -1, d: 0 }; crash.set(o, h); }
      let add = dmg;
      if (now - h.t < 0.4) { add = dmg - h.d; if (add <= 0) return; h.d = dmg; } else { h.t = now; h.d = dmg; }
      try { o.takeDamage(add, { type: 'vehicle', source: e.vehicle }); } catch (er) { /* optional */ }
    });
    m.freeze(true);
    for (let k = 3; k >= 1; k--) { const u = m.sys('ui'); if (u) u.banner({ kind: 'info', title: String(k), seconds: 0.8 }); try { game.audio.play('countdown_beep'); } catch (e) { /* optional */ } await m.wait(1); }
    { const u = m.sys('ui'); if (u) u.banner({ kind: 'info', title: 'BAŞLA!', seconds: 1 }); try { game.audio.play('countdown_go'); } catch (e) { /* optional */ } }
    m.freeze(false); m.music('chase');
    m.objective('Rakipleri hurdaya çevir. Ayakta kalan son araba kazanır.');
    for (const c of cars) if (c.drv) c.drv.start();
    let time = 0, hudT = 0, outOrder = [], ended = null, leaveT = 0;
    const hudLabel = `${ev.name} · ayakta`;
    const ui = eui();
    const off = m.every((dt) => {
      time += dt;
      for (const c of cars) {
        const v = c.v;
        if (v.onFire) { v.onFire = false; v.burnTime = 0; }          // derby cars smoke and die, they never blow up
        if (c.out) continue;
        if (v.alive === false || v.health < v.maxHealth * OUT_AT) {
          c.out = true; outOrder.push(c); outSet.add(v);
          v.engineOn = false; if (c.drv) c.drv.stop();
          if (!c.you) { const u = m.sys('ui'); if (u) u.notify(`${c.name} oyun dışı!`, { seconds: 2 }); }
          continue;
        }
        if (c.drv) {
          c.retT -= dt;
          if (c.retT <= 0 || !c.target || c.target.out) {
            c.retT = 2.5 + Math.random() * 2;
            let best = null, bd = Infinity;
            for (const o of cars) {
              if (o === c || o.out) continue;
              let hunted = 0;                            // rivals already after this car: spread out instead of piling on
              for (const q of cars) if (q !== c && !q.out && q.target === o) hunted++;
              const d = Math.hypot(o.v.position.x - v.position.x, o.v.position.z - v.position.z) * (o.you ? 0.8 : 1) * (1 + 0.9 * hunted);
              if (d < bd) { bd = d; best = o; }
            }
            c.target = best; if (best) c.drv.ram(best.v);
          }
          c.drv.update(dt);
        }
      }
      const me = cars[0];
      let left = 0, best = null;
      for (const c of cars) if (!c.out) { left++; if (!best || c.v.health > best.v.health) best = c; }
      if (p.vehicle !== me.v && !me.out) { leaveT += dt; if (leaveT > 8) m.fail('Arenadan kaçtın.'); } else leaveT = 0;
      if (me.out && !ended) ended = 'lost';
      else if (left === 1 && !me.out && !ended) ended = 'won';
      else if (time > DERBY_TIME && !ended) ended = best === me ? 'won' : 'lost';
      hudT -= dt;
      if (hudT <= 0 && ui) { hudT = 0.25; ui.race({ label: hudLabel, place: left, total: cars.length, lap: 0, laps: 0, timeText: fmtTime(Math.max(0, DERBY_TIME - time)), bestText: '' }); }
    });
    await m.until(() => !!ended, { solve: () => { for (const c of cars) if (!c.you && !c.out) { c.v.health = 1; } } });
    off();
    if (ui) ui.race(null);
    for (const c of cars) if (c.drv) c.drv.stop();
    const won = ended === 'won';
    const order = [...cars.filter((c) => !c.out), ...outOrder.slice().reverse()];
    const rows = order.map((c, i) => ({ pos: i + 1, name: c.name, you: c.you, time: c.out ? 'Hurda' : `%${Math.round((c.v.health / c.v.maxHealth) * 100)}` }));
    const place = order.indexOf(cars[0]) + 1;
    return { place, time, rows, placeText: won ? 'AYAKTA KALDIN' : 'HURDAYA DÖNDÜN', win: won, lines: [['Süre', fmtTime(time)], ['Hurdaya dönen rakip', String(outOrder.filter((c) => !c.you).length)]], record: 0 };
  }

  async function runCourse(m, ev) {
    const g = grid(1);
    const bike = seat(m, ev.vehicle, g[0], 0xe2601c);
    m.seatPlayer(bike);
    const a = site.a, b = site.b;
    const local = [[-20, 14], [0, 20], [22, 18], [34, 4], [24, -12], [10, -4], [-6, 8], [-26, 2], [-34, -12], [-14, -20], [8, -22], [-30, -20]];
    const cps = local.map(([u, v]) => { const p = W(u * a / 44, v * b / 29); return { x: p.x, z: p.z, r: 4 }; });
    bike.teleport(g[0].x, site.y + 0.4, g[0].z, Math.atan2(cps[0].x - g[0].x, cps[0].z - g[0].z));
    g[0].yaw = bike.yaw;
    const cam = m.sys('cameraRig'); if (cam && cam.snap) { try { cam.snap(true); } catch (e) { /* optional */ } }
    await m.wait(0.3); m.fade(0, 0.6);
    const res = await runRace(m, { title: ev.name, kind: 'bike', checkpoints: cps, loop: false, laps: 1, grid: g, vehicle: bike, rivals: [], noRoute: true, maxTime: MEDALS[MEDALS.length - 1][0], goal: 'Kapılardan sırayla geç. Rampalarda gazı kesme!' }, { ui: eui(), rings: real(game.races) ? game.races.rings : null });
    const medal = MEDALS.find((md) => res.time <= md[0]);
    return { place: 0, bigText: medal ? medal[1] : '—', time: res.time, rows: [], placeText: medal ? 'MADALYA' : 'MADALYA YOK', win: !!medal, prizeK: medal ? medal[2] : 0, lines: [['Süre', fmtTime(res.time)], ['Altın', '0:45.00'], ['Gümüş', '0:55.00'], ['Bronz', '1:10.00']], record: medal ? res.time : 0 };
  }

  function start(id) {
    const ev = STADIUM_EVENTS.find((e) => e.id === id);
    if (!ev || current || !site || !real(game.missions) || game.missions.active) return false;
    const p = game.player;
    if (num(p.money) < ev.fee) { const u = U(); if (u) u.notify(`Bilet ${lira(ev.fee)}. Paran yetmiyor.`, { seconds: 3 }); return false; }
    if (real(game.jobs) && game.jobs.active) game.jobs.stop('Stadyuma girdin');
    return !!game.missions.launch({
      id: 'stadium_' + id, title: ev.name, reward: 0, start: null,
      async run(m) {
        current = id;
        m.onCleanup(() => { current = null; });
        try { p.addMoney(-ev.fee); } catch (e) { /* optional */ }
        await enterArena(m, ev);
        const r = id === 'sekiz' ? await runEight(m, ev) : id === 'derbi' ? await runDerby(m, ev) : await runCourse(m, ev);
        const st = records[id] || (records[id] = { best: null, wins: 0 });
        let record = false;
        if (r.win) { st.wins++; if (r.record && (!st.best || r.record < st.best)) { st.best = Math.round(r.record * 100) / 100; record = true; } }
        persist();
        const prize = r.win ? Math.round(ev.prize * (r.prizeK || 1)) : 0;
        game.events.emit('stadium:finished', { id, place: r.place, time: r.time, win: r.win });
        const eu = eui();
        if (eu) {
          const lines = r.lines.slice(); if (st.best && id !== 'derbi') lines.push(['Rekor', fmtTime(st.best)]);
          eu.results({ kicker: 'Kadıköy Stadyumu', title: ev.name, place: r.place || 0, bigText: r.bigText, lost: !r.win, placeText: r.placeText, rows: r.rows, lines, prize: prize ? lira(prize) : '', record }, 8);
          await m.until(() => !eu.resultsOpen, { solve: () => (eu.pilotClose ? eu.pilotClose() : eu.closeResults()) });
        }
        await m.fade(1, 0.4);
        if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
        p.teleport(entrance.x, groundY(game, entrance.x, entrance.z), entrance.z, entrance.yaw);
        const cam = m.sys('cameraRig'); if (cam && cam.snap) { try { cam.snap(true); } catch (e) { /* optional */ } }
        m.fade(0, 0.6);
        if (r.win) { m.def.reward = prize; return; }
        m.fail(id === 'derbi' ? 'Arabanı hurdaya çevirdiler.' : id === 'motokros' ? 'Madalya süresini kaçırdın.' : `${r.placeText.charAt(0) + r.placeText.slice(1).toLocaleLowerCase('tr')} oldun.`);
      },
    });
  }

  async function pick() {
    const eu = eui();
    if (!eu || picking || current) return null;
    picking = true;
    game.player.frozen = true;
    const items = STADIUM_EVENTS.map((e) => {
      const r = records[e.id] || {};
      const rec = e.id === 'derbi' ? (r.wins ? `${r.wins} galibiyet` : '') : r.best ? `Rekor ${fmtTime(r.best)}` : '';
      return { id: e.id, name: e.name, desc: e.desc + (rec ? ` · ${rec}` : ''), meta: `Bilet ${lira(e.fee)} · Ödül ${lira(e.prize)}`, disabled: num(game.player.money) < e.fee };
    });
    let id = null;
    try { id = await eu.pick({ kicker: 'Etkinlik seç', title: 'Kadıköy Stadyumu', sub: 'Bu akşam tribünler dolu. Bileti al, sahaya çık.', items }); } finally { picking = false; game.player.frozen = false; }
    if (id) start(id);
    return id;
  }

  // ------------------------------------------------------------------ hooks
  function init() {
    load();
    const ev = game.events;
    offs = [ev.on('flow:newGame', () => { for (const k of Object.keys(records)) delete records[k]; persist(); load(); }), ev.on('flow:continued', load)];
  }
  let tick = 0;
  function update(dt) {
    if (!site) {
      tick -= dt;
      if (tick > 0) return;
      tick = 2;
      site = safe(locate) || null;
      if (!site) return;
      flags = safe(() => createFlags(game, 1)) || null;
      if (flags) flags.add(entrance.x - Math.cos(entrance.yaw) * 3.2, entrance.z + Math.sin(entrance.yaw) * 3.2, entrance.yaw);
      const mk = real(game.markers) ? game.markers : null;
      if (mk) ring = safe(() => mk.add({ type: 'ring', position: { x: entrance.x, y: groundY(game, entrance.x, entrance.z), z: entrance.z }, radius: 2.6, color: 0xe2a640, tag: 'stadium' })) || null;
      const u = U();
      if (u && u.blips) { blip = u.blips.add({ target: { x: entrance.x, z: entrance.z }, type: 'mission', label: 'Kadıköy Stadyumu · Etkinlikler', tag: 'stadium' }); if (blip) blip.badge = 'race'; }
    }
    const p = game.player, eu = eui();
    if (!eu || !p || !p.position || !entrance) return;
    const busy = current || (real(game.missions) && game.missions.active) || (real(game.races) && game.races.active);
    if (ring) ring.visible = !busy;
    if (flags) flags.setVisible(!current);
    near = !busy && game.mode === 'play' && Math.hypot(p.position.x - entrance.x, p.position.z - entrance.z) < ENTRY_R + (p.inVehicle ? 3 : 0) && Math.abs(num(p.vehicle && p.vehicle.speed)) < 4;
    const want = near && !picking;
    if (want === shown) { if (picking && !near && eu.isPicking) eu.cancelPick(); return; }
    shown = want;
    if (want) eu.claim('stadium', { text: 'Kadıköy Stadyumu', sub: 'Etkinlik seç · bilet ' + lira(Math.min(...STADIUM_EVENTS.map((e) => e.fee))) + "'den", icon: 'ticket', prio: 4, onPress: () => { pick(); } });
    else eu.release('stadium');
    if (picking && !near && eu.isPicking) eu.cancelPick();
  }

  return {
    name: 'stadium',
    init, update,
    EVENTS: STADIUM_EVENTS, records,
    get active() { return !!current; },
    get current() { return current; },
    get entrance() { return entrance; },
    get site() { return site; },
    start, pick,
    reset() { for (const k of Object.keys(records)) delete records[k]; persist(); load(); },
    dispose() { for (const o of offs) o(); offs = []; if (flags) flags.dispose(); if (ring) safe(() => ring.remove()); if (blip) safe(() => blip.remove()); },
  };
}
