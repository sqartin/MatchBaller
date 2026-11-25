// Derived records of the two fenced sites of the enlarged map — layout.airports and layout.militaryBases — plus the
// spatial index behind layout.surfaceAt over the (many) areas. Pure data; used only by world/layout.js (schema there).
import { pointInRect, pointInPoly, round2 } from './layoutGeom.js';
import { AIRPORT, MILITARY } from './layoutSites.js';

const r4 = (v) => Math.round(v * 10000) / 10000;
/** Gate opening (m) for a road of this carriageway width — matches landmarkGeo.gateHalf (posts at ±(w/2 + 1.3)). */
const gateOpening = (roadWidth) => 2 * (roadWidth / 2 + 1.3);

/** Closed polygon → fence runs [{ ax, az, bx, bz }] with an opening of `gap` m centred on (gx, gz). */
function fenceRuns(poly, gx, gz, gap) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
    const s = (gx - ax) * dx + (gz - az) * dz, off = Math.abs(-(gx - ax) * dz + (gz - az) * dx);
    if (off < 1 && s > 0 && s < len) {
      const s0 = s - gap / 2, s1 = s + gap / 2;
      if (s0 > 0.5) out.push({ ax, az, bx: round2(ax + dx * s0), bz: round2(az + dz * s0) });
      if (s1 < len - 0.5) out.push({ ax: round2(ax + dx * s1), az: round2(az + dz * s1), bx, bz });
    } else out.push({ ax, az, bx, bz });
  }
  return out;
}

/** Warning signs every `step` m along fence runs, on the OUTSIDE face (yaw = facing away from `inside`). */
function fenceSigns(runs, inside, step) {
  const out = [];
  for (const f of runs) {
    const len = Math.hypot(f.bx - f.ax, f.bz - f.az), dx = (f.bx - f.ax) / len, dz = (f.bz - f.az) / len;
    for (let s = step / 2; s < len - 10; s += step) {
      const x = f.ax + dx * s, z = f.az + dz * s;
      let nx = -dz, nz = dx; if (inside(x + nx * 3, z + nz * 3)) { nx = -nx; nz = -nz; }
      out.push({ x: round2(x + nx * 0.3), z: round2(z + nz * 0.3), yaw: r4(Math.atan2(nx, nz)) });
    }
  }
  return out;
}

const inBox = (b) => (x, z) => x > b.x - b.w / 2 && x < b.x + b.w / 2 && z > b.z - b.d / 2 && z < b.z + b.d / 2;

/** layout.airports (see the layout.js header). */
export function buildAirports({ buildings, edges, landmarks }) {
  const A = AIRPORT, R = A.runway;
  const len = Math.hypot(R.bx - R.ax, R.bz - R.az), dx = (R.bx - R.ax) / len, dz = (R.bz - R.az) / len;
  const heading = Math.atan2(dx, dz), deg = Math.round(((Math.atan2(dx, -dz) * 180 / Math.PI) + 360) % 360);
  const num = (d) => String(Math.round(d / 10) % 36 || 36).padStart(2, '0');
  const lights = [];
  for (const [end, sx, sz, sgn, n] of [['a', R.ax, R.az, -1, A.approach.west], ['b', R.bx, R.bz, 1, A.approach.east]]) {
    for (let s = A.approach.spacing; s <= n + 0.01; s += A.approach.spacing) lights.push({ end, x: round2(sx + dx * sgn * s), z: round2(sz + dz * sgn * s), bar: s % 150 === 0 ? 30 : 14 });
  }
  const bAt = (x, z) => buildings.find((b) => Math.abs(b.x - x) < 0.5 && Math.abs(b.z - z) < 0.5);
  const term = bAt(A.terminal.x, A.terminal.z);
  const road = edges.find((e) => e.name === 'Kargo Yolu');
  const fence = A.fence.map((p) => [p[0], p[1]]);
  const gw = gateOpening(road ? road.width : 15);
  const ap = A.apron, gates = [], parkingSpots = [];
  [-2940, -2880, -2820, -2760].forEach((x, i) => {
    gates.push({ id: `A${i + 1}`, x, z: round2(ap.z - ap.d / 2 + 6), yaw: r4(Math.PI) });
    parkingSpots.push({ id: parkingSpots.length, kind: 'gate', gate: `A${i + 1}`, x, z: round2(ap.z - ap.d / 2 + 26), yaw: r4(Math.PI), size: 36 });
  });
  for (const x of [-3200, -3130, -3060]) parkingSpots.push({ id: parkingSpots.length, kind: 'apron', gate: null, x, z: round2(ap.z - 10), yaw: r4(Math.PI), size: 30 });
  for (const h of A.hangars) parkingSpots.push({ id: parkingSpots.length, kind: 'hangar', gate: null, x: h.x, z: round2(h.z + h.d / 2 + 18), yaw: r4(Math.PI / 2), size: 20 });
  const tw = A.taxiway;
  return [{
    id: A.id, name: A.name, area: 'airport_airfield',
    runway: {
      ax: R.ax, az: R.az, bx: R.bx, bz: R.bz, width: R.width, length: round2(len), heading: r4(heading), headingDeg: deg, dirX: r4(dx), dirZ: r4(dz),
      surfaceY: 0, name: `${A.name} Pisti ${num(deg)}/${num(deg + 180)}`,
      thresholds: [
        { end: 'a', x: R.ax, z: R.az, yaw: r4(heading), number: num(deg) },
        { end: 'b', x: R.bx, z: R.bz, yaw: r4(heading + (heading > 0 ? -Math.PI : Math.PI)), number: num(deg + 180) },
      ],
      markings: {
        centreline: { dash: 30, gap: 20, width: 0.9, from: 90 },          // from = metres in from each threshold
        edgeLines: { offset: R.width / 2 - 1, width: 0.9 },
        thresholdStripes: { count: 12, length: 30, width: 1.8, inset: 6 },
        numbers: { inset: 50, height: 18 },
        aimingPoints: { at: 300, length: 45, width: 9, offset: 8 },
        touchdown: { at: [150, 450, 600], length: 22, width: 3, offset: 6 },
      },
      edgeLights: { spacing: 60, offset: R.width / 2 + 1.5 },
      approachLights: lights,
    },
    taxiways: [
      { ax: tw.x0, az: tw.z, bx: tw.x1, bz: tw.z, width: tw.width },
      ...tw.links.map((x) => ({ ax: x, az: tw.z, bx: x, bz: R.az, width: tw.width })),
    ],
    apron: { x: ap.x, z: ap.z, w: ap.w, d: ap.d, yaw: 0 },
    terminal: { building: term ? term.id : -1, x: A.terminal.x, z: A.terminal.z, w: A.terminal.w, d: A.terminal.d, yaw: r4(Math.PI) },
    tower: { x: A.tower.x, z: A.tower.z, height: A.tower.height, landmark: (landmarks.find((l) => l.type === 'control_tower') || {}).id || null },
    hangars: A.hangars.map((h) => { const b = bAt(h.x, h.z); return { building: b ? b.id : -1, x: h.x, z: h.z, w: h.w, d: h.d, door: { x: h.x, z: round2(h.z + h.d / 2), yaw: 0 } }; }),
    gates, parkingSpots,
    fence, fenceRuns: fenceRuns(fence, A.gate.x, A.gate.z, gw),
    gate: { x: A.gate.x, z: A.gate.z, yaw: 0, width: round2(gw), name: A.gate.name, road: road ? road.id : -1 },
    carPark: { ...A.carPark, area: 'lot_airport' },
  }];
}

/** layout.militaryBases (see the layout.js header). */
export function buildMilitaryBases({ buildings, edges, landmarks }) {
  const M = MILITARY, poly = M.polygon.map((p) => [p[0], p[1]]);
  const inside = (x, z) => pointInPoly(x, z, poly);
  const road = edges.find((e) => e.name === 'Askeri Bölge Yolu');
  const gw = gateOpening(road ? road.width : 8);
  const runs = fenceRuns(poly, M.gate.x, M.gate.z, gw);
  const towers = landmarks.filter((l) => l.type === 'watchtower').map((l) => ({ x: l.x, z: l.z, height: l.size }));
  const mp = M.motorPool, gx = M.gate.x, gz = M.gate.z;
  const W = -Math.PI / 2;                                         // facing west (out through the gate)
  const spawnPoints = [
    { x: gx + 9, z: gz - 8, yaw: W, kind: 'guard' }, { x: gx + 9, z: gz + 8, yaw: W, kind: 'guard' },
    { x: gx + 40, z: gz, yaw: W, kind: 'guard' },
    { x: 2700, z: -905, yaw: W, kind: 'patrol' }, { x: 2850, z: -1025, yaw: 0, kind: 'patrol' }, { x: 2860, z: -830, yaw: 0, kind: 'patrol' },
    { x: 3000, z: -720, yaw: Math.PI / 2, kind: 'patrol' }, { x: 3150, z: -930, yaw: W, kind: 'patrol' }, { x: 3260, z: -700, yaw: Math.PI, kind: 'patrol' },
    ...towers.map((t) => ({ x: t.x, z: t.z, yaw: 0, kind: 'tower' })),
    { x: mp.x - 40, z: mp.z, yaw: 0, kind: 'vehicle' }, { x: mp.x, z: mp.z, yaw: 0, kind: 'vehicle' }, { x: mp.x + 40, z: mp.z, yaw: 0, kind: 'vehicle' },
    { x: M.helipad.x, z: M.helipad.z, yaw: W, kind: 'heli' },
  ].map((p) => ({ ...p, x: round2(p.x), z: round2(p.z), yaw: r4(p.yaw) }));
  const own = buildings.filter((b) => inside(b.x, b.z)).map((b) => b.id);
  return [{
    id: M.id, name: M.name, area: 'military_poyraz',
    polygon: poly,
    gate: { x: gx, z: gz, yaw: r4(M.gate.yaw), width: round2(gw), road: road ? road.id : -1, barrier: { x: gx - 4, z: gz, yaw: r4(M.gate.yaw) }, booth: { x: gx, z: round2(gz - gw / 2 - 2.7) } },
    spawnPoints,
    helipad: { x: M.helipad.x, z: M.helipad.z, radius: M.helipad.radius, area: 'military_helipad' },
    motorPool: { x: mp.x, z: mp.z, w: mp.w, d: mp.d, yaw: 0, area: 'military_motor_pool', slots: [-40, 0, 40].map((o) => ({ x: mp.x + o, z: mp.z + 12, yaw: 0 })) },
    range: { x: M.range.x, z: M.range.z, w: M.range.w, d: M.range.d, yaw: 0, area: 'military_range', targets: [0, 1, 2, 3, 4].map((i) => ({ x: round2(M.range.x + M.range.w / 2 - 14), z: round2(M.range.z - 16 + i * 8) })) },
    parade: { x: M.parade.x, z: M.parade.z, w: M.parade.w, d: M.parade.d, area: 'military_parade' },
    towers,
    crate: { x: 3200, z: -1043 },
    buildings: own,
    fenceRuns: runs,
    signs: fenceSigns(runs, inside, 110),
    signText: 'ASKERİ BÖLGE — GİRİLMEZ',
  }];
}

/** Uniform-grid index over areas: surfaceAt(x, z) → surface of the first area (in array order) covering the point, or null. */
export function createAreaIndex(areas, cell = 64) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  const boxes = areas.map((a) => {
    let x0, z0, x1, z1;
    if (a.shape === 'circle') { x0 = a.x - a.radius; x1 = a.x + a.radius; z0 = a.z - a.radius; z1 = a.z + a.radius; }
    else if (a.shape === 'rect') { const r = Math.hypot(a.w, a.d) / 2; x0 = a.x - r; x1 = a.x + r; z0 = a.z - r; z1 = a.z + r; }
    else if (a.type === 'military') { x0 = z0 = Infinity; x1 = z1 = -Infinity; for (const [x, z] of a.points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } }
    else return null;                                  // shore strips / beach / islet: analytic in layout.surfaceAt
    minX = Math.min(minX, x0); minZ = Math.min(minZ, z0); maxX = Math.max(maxX, x1); maxZ = Math.max(maxZ, z1);
    return [x0, z0, x1, z1];
  });
  if (minX === Infinity) return { surfaceAt: () => null };
  const nx = Math.ceil((maxX - minX) / cell) + 1, nz = Math.ceil((maxZ - minZ) / cell) + 1;
  const lists = new Map();
  boxes.forEach((b, i) => {
    if (!b) return;
    for (let j = Math.floor((b[1] - minZ) / cell); j <= Math.floor((b[3] - minZ) / cell); j++) for (let k = Math.floor((b[0] - minX) / cell); k <= Math.floor((b[2] - minX) / cell); k++) {
      const key = j * nx + k; let l = lists.get(key); if (!l) lists.set(key, (l = [])); l.push(i);
    }
  });
  const cells = new Array(nx * nz).fill(null);
  for (const [k, l] of lists) cells[k] = Int32Array.from(l);
  return {
    surfaceAt(x, z) {
      if (!(x >= minX && x <= maxX && z >= minZ && z <= maxZ)) return null;
      const l = cells[Math.floor((z - minZ) / cell) * nx + Math.floor((x - minX) / cell)];
      if (!l) return null;
      for (let i = 0; i < l.length; i++) {
        const a = areas[l[i]];
        if (a.shape === 'rect') { if (pointInRect(x, z, a)) return a.surface; }
        else if (a.shape === 'circle') { const dx = x - a.x, dz = z - a.z; if (dx * dx + dz * dz <= a.radius * a.radius) return a.surface; }
        else if (pointInPoly(x, z, a.points)) return a.surface;
      }
      return null;
    },
  };
}
