// Land generation for terrain.js: the ground of both shores (coarse merged grid inland, a 5 m marching-squares band
// along every waterline with vertical stone quay walls, or a smooth heightfield on the Moda beach and the Kız Kulesi
// islet), the sea bed, crisp area surfaces (plazas, courtyards, lots, quays, parks), the raised seaside promenades,
// decks (piers, Galata Köprüsü, the Kız Kulesi causeway, jetties) with piles and railings, tunnel portals / the port
// barrier, the mountain backdrop on all four sides and all non-road colliders (land slabs, shore slabs along the
// traced waterlines, beach slope, islet, decks, railings, portals, world walls).
//
// The OFF-ROAD PARKURU rect (layout.relief) is left out of the flat inland grid and the land slabs: terrainOffroad.js
// builds its relief mesh + heightfield colliders. Area type 'trailhead' gets a dirt underlay (no painted bays).
// API: buildLand(layout, b /* builder */, col /* colliders */, { promenadeY, lazyCol? })
//   lazyCol(x0, z0, x1, z1, fn(col)) — optional: the shore-band gap-filler colliders of each 20 m band cell are produced
//   on demand (fn writes into the col-like object it is given) instead of up front.
import { M } from './terrainBuild.js';
import { LAYER as L, tintOf } from './terrainMaterial.js';
import { offshore, groundAt, quayFactor, coastX, hillHeight, ISLAND, BEACH_WIDTH, BEACH_TOP, SEA_BED, BEACH_Z0, BEACH_Z1 } from './layoutCoast.js';
import { distSqToSeg } from './layoutGeom.js';

const UP = [0, 1, 0];
const CELL = 20, SUB = 4;               // inland grid cell; shore band cells are cut into SUB × SUB pieces (5 m)
const WALL_BOTTOM = SEA_BED - 0.25;
const sm = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

const GROUND_TINT = { [L.grass]: tintOf(L.grass, 104, 124, 62), [L.dirt]: tintOf(L.dirt, 136, 116, 94), [L.sand]: tintOf(L.sand, 216, 194, 152), [L.sidewalk]: tintOf(L.sidewalk, 128, 124, 118), [L.asphalt]: [1.3, 1.3, 1.28], [L.concrete]: tintOf(L.concrete, 150, 148, 142), [L.rock]: tintOf(L.rock, 124, 118, 104) };
const GROUND_WET = { [L.sidewalk]: 0.6, [L.asphalt]: 0.9, [L.concrete]: 0.6 };
const gcache = new Map();
function gm(la, lb) {
  const k = la * 16 + lb; let m = gcache.get(k);
  if (!m) { m = M(la, { lb, bias: 3, tint: GROUND_TINT[la] || [1, 1, 1], wet: GROUND_WET[la] || 0.3 }); gcache.set(k, m); }
  return m;
}

export function buildLand(layout, b, col, opts) {
  const B = layout.bounds, Y = opts.promenadeY, relief = layout.relief || null;
  const H = (x, z) => groundAt(x, z);                    // ground without decks / bridge
  const DEFAULT = { merkez: L.sidewalk, eski_carsi: L.sidewalk, liman: L.asphalt, sanayi: L.dirt, yamaclar: L.grass, kordon: L.grass };
  const isletD = (x, z) => Math.hypot(x - ISLAND.x, z - ISLAND.z);
  const gType = (x, z, u) => {
    if (u > -BEACH_WIDTH - 0.01 && quayFactor(z, x) < 0.5 && isletD(x, z) > 60) return L.sand;
    if (isletD(x, z) < ISLAND.rx + 30) return u > -3 ? L.rock : L.sidewalk;
    if (u > -2.2) return L.concrete;                       // stone coping along the quay walls
    return DEFAULT[layout.districtAt(x, z).id];
  };
  const smoothAt = (x, z) => quayFactor(z, x) < 0.99 || isletD(x, z) < 60;
  const normalAt = (x, z, h) => {
    if (h > -0.02) return UP;
    const e = 1.5, dx = (H(x + e, z) - H(x - e, z)) / (2 * e), dz = (H(x, z + e) - H(x, z - e)) / (2 * e), l = Math.hypot(dx, 1, dz);
    return [-dx / l, 1 / l, -dz / l];
  };
  const gtri = (p, t, n, i, j, k) => {
    const la = t[i], lb = t[j] !== la ? t[j] : t[k];
    const fl = (q) => (q[1] > -0.05 ? 3 : 1);          // ground below the beach top is not layered under anything
    b.tri(p[i], p[j], p[k], gm(la, lb), UP, lb === la ? null : [0, t[j] === la ? 0 : 255, t[k] === la ? 0 : 255], n ? [n[i], n[j], n[k]] : null, [fl(p[i]), fl(p[j]), fl(p[k])]);
  };
  const wallM = M(L.rock, { tint: tintOf(L.rock, 132, 124, 108), wet: 0.6 });

  // ------------------------------------------------------------ ground: inland grid + shore band
  const NX = Math.ceil((B.maxX - B.minX) / CELL), NZ = Math.ceil((B.maxZ - B.minZ) / CELL);
  const landCell = new Uint8Array(NX * NZ);            // 1 = solid land (collider rectangles), 2 = band
  const HD = CELL * 0.7072;
  {
    const xs = [], zs = [];
    for (let i = 0; i <= NX; i++) xs.push(Math.min(B.maxX, B.minX + i * CELL));
    for (let j = 0; j <= NZ; j++) zs.push(Math.min(B.maxZ, B.minZ + j * CELL));
    const kind = new Uint8Array(NX * NZ);               // 0 water, 1 land, 2 band
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const u = offshore((xs[i] + xs[i + 1]) * 0.5, (zs[j] + zs[j + 1]) * 0.5);
      kind[j * NX + i] = u < -(HD + BEACH_TOP + 1) ? 1 : u > HD + 82 ? 0 : 2;
      // 3 = the off-road relief (terrainOffroad.js builds its mesh + heightfield colliders): no flat quad, no land slab
      if (kind[j * NX + i] === 1 && relief && relief.inside((xs[i] + xs[i + 1]) * 0.5, (zs[j] + zs[j + 1]) * 0.5)) kind[j * NX + i] = 3;
    }
    const types = zs.map((z) => xs.map((x) => gType(x, z, -100)));
    for (let j = 0; j < NZ; j++) {
      let run = -1;
      for (let i = 0; i < NX; i++) {
        const k = kind[j * NX + i];
        landCell[j * NX + i] = k;
        if (k !== 1) { run = -1; continue; }
        const t = [types[j][i], types[j][i + 1], types[j + 1][i + 1], types[j + 1][i]];
        const same = t[0] === t[1] && t[1] === t[2] && t[2] === t[3];
        const nextSame = same && i + 1 < NX && kind[j * NX + i + 1] === 1 && types[j][i + 2] === t[0] && types[j + 1][i + 2] === t[0] && Math.floor(xs[i + 1] / 200) === Math.floor(xs[i] / 200);
        if (same) {
          if (run < 0) run = i;
          if (!nextSame) { b.quad([xs[run], 0, zs[j]], [xs[i + 1], 0, zs[j]], [xs[i + 1], 0, zs[j + 1]], [xs[run], 0, zs[j + 1]], gm(t[0], t[0])); run = -1; }
          continue;
        }
        run = -1;
        const p = [[xs[i], 0, zs[j]], [xs[i + 1], 0, zs[j]], [xs[i + 1], 0, zs[j + 1]], [xs[i], 0, zs[j + 1]]];
        gtri(p, t, null, 0, 1, 2); gtri(p, t, null, 0, 2, 3);
      }
    }
    // shore band: 5 m pieces — marching squares + vertical walls on quays, a heightfield on the beach / islet
    const N1 = SUB + 1, PU = new Float64Array(N1 * N1), PH = new Float64Array(N1 * N1), PT = new Uint8Array(N1 * N1), PP = [];
    for (let k = 0; k < N1 * N1; k++) PP.push(null);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      if (kind[j * NX + i] !== 2) continue;
      const x0 = xs[i], z0 = zs[j], sx = (xs[i + 1] - x0) / SUB, sz = (zs[j + 1] - z0) / SUB;
      for (let c = 0; c < N1; c++) for (let r = 0; r < N1; r++) {
        const x = x0 + r * sx, z = z0 + c * sz, k = c * N1 + r, u = offshore(x, z);
        PU[k] = u; PH[k] = H(x, z); PT[k] = gType(x, z, u); PP[k] = [x, 0, z];
      }
      for (let c = 0; c < SUB; c++) for (let r = 0; r < SUB; r++) {
        const K = [c * N1 + r, c * N1 + r + 1, (c + 1) * N1 + r + 1, (c + 1) * N1 + r];
        const cx = x0 + (r + 0.5) * sx, cz = z0 + (c + 0.5) * sz;
        if (smoothAt(cx, cz)) {
          if (K.every((k) => PH[k] <= SEA_BED + 0.01)) continue;
          const p = K.map((k) => [PP[k][0], PH[k], PP[k][2]]), t = K.map((k) => PT[k]), n = K.map((k, q) => normalAt(p[q][0], p[q][2], PH[k]));
          gtri(p, t, n, 0, 1, 2); gtri(p, t, n, 0, 2, 3);
          continue;
        }
        const ins = K.map((k) => PU[k] < 0);
        const cnt = ins.filter(Boolean).length;
        if (!cnt) continue;
        if (cnt === 4) { const p = K.map((k) => PP[k]), t = K.map((k) => PT[k]); gtri(p, t, null, 0, 1, 2); gtri(p, t, null, 0, 2, 3); continue; }
        const poly = [], pt = [], cross = [];
        for (let e = 0; e < 4; e++) {
          const ka = K[e], kb = K[(e + 1) % 4];
          if (ins[e]) { poly.push(PP[ka]); pt.push(PT[ka]); }
          if (ins[e] !== ins[(e + 1) % 4]) {
            const f = PU[ka] / (PU[ka] - PU[kb]), q = [PP[ka][0] + (PP[kb][0] - PP[ka][0]) * f, 0, PP[ka][2] + (PP[kb][2] - PP[ka][2]) * f];
            poly.push(q); pt.push(L.concrete); cross.push(q);
          }
        }
        for (let q = 1; q + 1 < poly.length; q++) { const p = [poly[0], poly[q], poly[q + 1]], t = [pt[0], pt[q], pt[q + 1]]; gtri(p, t, null, 0, 1, 2); }
        const gx = PU[K[1]] + PU[K[2]] - PU[K[0]] - PU[K[3]], gz = PU[K[2]] + PU[K[3]] - PU[K[0]] - PU[K[1]], gl = Math.hypot(gx, gz) || 1;
        const hint = [gx / gl, 0, gz / gl];
        for (let q = 0; q + 1 < cross.length; q += 2) {
          const a = cross[q], c2 = cross[q + 1];
          b.quad([a[0], 0, a[2]], [c2[0], 0, c2[2]], [c2[0], WALL_BOTTOM, c2[2]], [a[0], WALL_BOTTOM, a[2]], wallM, hint);
        }
      }
    }
    b.group = 'seabed';
    b.quad([B.minX - 900, SEA_BED - 0.02, B.minZ - 700], [B.maxX + 900, SEA_BED - 0.02, B.minZ - 700], [B.maxX + 900, SEA_BED - 0.02, B.maxZ + 700], [B.minX - 900, SEA_BED - 0.02, B.maxZ + 700], gm(L.sand, L.sand));
    b.group = null;
  }

  // ------------------------------------------------------------ areas (crisp underlay surfaces)
  const rectPts = (r, grow = 0, y = 0) => {
    const c = Math.cos(r.yaw || 0), s = Math.sin(r.yaw || 0), hw = r.w * 0.5 + grow, hd = r.d * 0.5 + grow;
    return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, lz]) => [r.x + lx * c + lz * s, y, r.z - lx * s + lz * c]);
  };
  const U = (layer, tint, wet) => M(layer, { bias: 2, tint, wet });
  const AREA = {
    quay: U(L.concrete, tintOf(L.concrete, 134, 132, 127), 0.6), container_yard: U(L.concrete, tintOf(L.concrete, 104, 106, 108), 0.7), truck_park: U(L.asphalt, [1.35, 1.33, 1.28], 0.9),
    parking: U(L.asphalt, [1.05, 1.05, 1.07], 0.9), plaza: U(L.plaza, tintOf(L.plaza, 176, 164, 148), 0.6), stadium: U(L.concrete, tintOf(L.concrete, 166, 164, 158), 0.6),
    beach: U(L.sand, tintOf(L.sand, 216, 194, 152), 0.4),       // rect beaches (Kilyos, Riva); the Moda beach is a poly + analytic slope
    park: U(L.grass, tintOf(L.grass, 78, 120, 50), 0.3), trailhead: U(L.dirt, tintOf(L.dirt, 122, 102, 80), 0.35), garden: U(L.grass, tintOf(L.grass, 84, 122, 56), 0.3), scrapyard: U(L.dirt, tintOf(L.dirt, 98, 86, 76), 0.3), tank_farm: U(L.asphalt_worn, tintOf(L.asphalt_worn, 112, 108, 102), 0.5),
  };
  const edging = M(L.concrete, { tint: tintOf(L.concrete, 176, 174, 168), wet: 0.5 });
  for (const a of layout.areas) {
    const m = AREA[a.type];
    if (!m || a.id === 'roundabout') continue;
    if (a.shape === 'rect') {
      const p = rectPts(a);
      b.quad(p[0], p[1], p[2], p[3], m);
      if (a.type === 'plaza' || a.type === 'park' || a.type === 'parking' || a.type === 'garden') {
        const o = rectPts(a, 0.3, 0.006), q = rectPts(a, 0, 0.006);
        for (let i = 0; i < 4; i++) b.quad(q[i], q[(i + 1) % 4], o[(i + 1) % 4], o[i], edging);
      }
    } else if (a.shape === 'circle') {
      const pts = []; for (let i = 0; i < 28; i++) { const g = (i / 28) * Math.PI * 2; pts.push([a.x + Math.cos(g) * a.radius, 0, a.z + Math.sin(g) * a.radius]); }
      b.fan([a.x, 0, a.z], pts, m, true);
    }
  }
  {
    const wp = M(L.asphalt, { bias: 0, paint: true, tint: [0.86, 0.86, 0.83], wet: 0.6 });
    for (const s of layout.parkingSpots) {
      if (s.kind !== 'lot' || s.vehicle) continue;              // (the off-road trailhead is an unmarked dirt lot)
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = fz, rz = -fx;
      for (const sd of [-1, 1]) {
        const cx = s.x + rx * sd * 1.35, cz = s.z + rz * sd * 1.35;
        const P = (l, w) => [cx + fx * l + rx * w, 0.012, cz + fz * l + rz * w];
        b.quad(P(-2.6, -0.05), P(2.6, -0.05), P(2.6, 0.05), P(-2.6, 0.05), wp);
      }
    }
  }

  // ------------------------------------------------------------ promenades (raised, cut where roads cross them)
  for (const prom of layout.areas.filter((a) => a.type === 'promenade')) {
    const pts = prom.points, n = pts.length, half = n >> 1;
    let px0 = Infinity, px1 = -Infinity, pz0 = Infinity, pz1 = -Infinity;
    for (const p of pts) { px0 = Math.min(px0, p[0]); px1 = Math.max(px1, p[0]); pz0 = Math.min(pz0, p[1]); pz1 = Math.max(pz1, p[1]); }
    const near = layout.edges.filter((e) => e.kind !== 'boulevard' && Math.max(e.ax, e.bx) > px0 - 30 && Math.min(e.ax, e.bx) < px1 + 30 && Math.max(e.az, e.bz) > pz0 - 30 && Math.min(e.az, e.bz) < pz1 + 30);
    const decks = layout.decks.filter((d) => d.type === 'pier');
    const blocked = (x, z) => {
      for (const e of near) { const r = e.width * 0.5 + e.sidewalk + 0.4; if (distSqToSeg(x, z, e.ax, e.az, e.bx, e.bz) < r * r) return true; }
      for (const d of decks) { const c = Math.cos(d.yaw), s = Math.sin(d.yaw), dx = x - d.x, dz = z - d.z; if (Math.abs(dx * c - dz * s) < d.w * 0.5 + 1 && Math.abs(dx * s + dz * c) < d.d * 0.5 + 1) return true; }
      return false;
    };
    const deck = M(L.plaza, { tint: tintOf(L.plaza, 180, 166, 146), wet: 0.6 }), kerb = M(L.concrete, { tint: tintOf(L.concrete, 176, 174, 168), wet: 0.5 });
    const seaSide = [pts[0][0] - pts[n - 1][0], 0, pts[0][1] - pts[n - 1][1]];
    const slices = [];
    for (let i = 0; i + 1 < half; i++) {
      const s0 = pts[i], s1 = pts[i + 1], l0 = pts[n - 1 - i], l1 = pts[n - 2 - i];
      for (let k = 0; k < 4; k++) {
        const f0 = k / 4, f1 = (k + 1) / 4, mix = (p, q, f) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
        const a = mix(s0, s1, f0), c = mix(s0, s1, f1), d = mix(l0, l1, f1), e = mix(l0, l1, f0);
        // on the Moda beach the paving starts behind the sand (it used to cover the beach down to the water, while
        // surfaceAt / surfaceY report sand there: props and characters sat 0.35 m inside the paving)
        const mz0 = (a[1] + c[1]) * 0.5, wd = Math.hypot(e[0] - a[0], e[1] - a[1]);
        const fb = prom.points[0][0] > 0 ? Math.min(0.8, (BEACH_WIDTH + 1) * (1 - quayFactor(mz0, 1)) / Math.max(1, wd)) : 0;
        if (fb > 0.01) { const a2 = mix(a, e, fb), c2 = mix(c, d, fb); a[0] = a2[0]; a[1] = a2[1]; c[0] = c2[0]; c[1] = c2[1]; }
        let hit = false;
        for (const f of [0.1, 0.5, 0.9]) { const mx = (a[0] + c[0]) * 0.5, mz = (a[1] + c[1]) * 0.5, ex = (e[0] + d[0]) * 0.5, ez = (e[1] + d[1]) * 0.5; if (blocked(mx + (ex - mx) * f, mz + (ez - mz) * f)) hit = true; }
        slices.push(hit ? null : { a, c, d, e, fb: fb > 0.01 });
      }
    }
    let runStart = -1;
    for (let i = 0; i <= slices.length; i++) {
      const s = slices[i];
      if (s) {
        const { a, c, d, e } = s;
        const lx = e[0] - a[0], lz = e[1] - a[1], ll = Math.hypot(lx, lz), ux = lx / ll, uz = lz / ll;
        b.quad([a[0], 0, a[1]], [c[0], 0, c[1]], [c[0], Y, c[1]], [a[0], Y, a[1]], kerb, seaSide);
        b.quad([a[0], Y, a[1]], [c[0], Y, c[1]], [c[0] + ux * 0.3, Y, c[1] + uz * 0.3], [a[0] + ux * 0.3, Y, a[1] + uz * 0.3], kerb);
        b.quad([a[0] + ux * 0.3, Y, a[1] + uz * 0.3], [c[0] + ux * 0.3, Y, c[1] + uz * 0.3], [d[0] + ux * 0.6, Y - 0.01, d[1] + uz * 0.6], [e[0] + ux * 0.6, Y - 0.01, e[1] + uz * 0.6], deck);
        if (!slices[i - 1]) b.quad([a[0], 0, a[1]], [e[0], 0, e[1]], [e[0], Y, e[1]], [a[0], Y, a[1]], kerb, [a[0] - c[0], 0, a[1] - c[1]]);
        if (!slices[i + 1]) b.quad([c[0], 0, c[1]], [d[0], 0, d[1]], [d[0], Y, d[1]], [c[0], Y, c[1]], kerb, [c[0] - a[0], 0, c[1] - a[1]]);
        if (runStart < 0) runStart = i;
      }
      if (runStart >= 0 && (!s || i - runStart >= 6 || i === slices.length - 1 || s.fb || (slices[i + 1] && slices[i + 1].fb))) {
        const first = slices[runStart], last = slices[s ? i : i - 1];
        const x0 = (first.a[0] + first.e[0]) * 0.5, z0 = (first.a[1] + first.e[1]) * 0.5, x1 = (last.c[0] + last.d[0]) * 0.5, z1 = (last.c[1] + last.d[1]) * 0.5;
        const wdt = Math.hypot(first.e[0] - first.a[0], first.e[1] - first.a[1]);
        col.box({ x: (x0 + x1) * 0.5, y: Y - 0.25, z: (z0 + z1) * 0.5, hx: wdt * 0.5, hy: 0.25, hz: Math.hypot(x1 - x0, z1 - z0) * 0.5 + 0.3, yaw: Math.atan2(x1 - x0, z1 - z0) });
        runStart = -1;
      }
    }
  }

  // ------------------------------------------------------------ decks: Galata Köprüsü, the causeway, piers, jetties
  {
    const CONC = tintOf(L.concrete, 152, 152, 148), WOOD = tintOf(L.concrete, 142, 112, 82);
    const conc = M(L.concrete, { tint: CONC, wet: 0.6 }), wood = M(L.concrete, { tint: WOOD, wet: 0.4 });
    const metal = M(L.concrete, { tint: tintOf(L.concrete, 62, 68, 76), wet: 0.4 });
    for (const d of layout.decks) {
      const c = Math.cos(d.yaw), s = Math.sin(d.yaw);
      const alongX = d.w >= d.d;
      const ux = alongX ? c : s, uz = alongX ? -s : c, hl = (alongX ? d.w : d.d) * 0.5, hw = (alongX ? d.d : d.w) * 0.5;
      const px = -uz, pz = ux;
      const side = d.type === 'bridge' ? conc : wood, top = M(L.concrete, { bias: 2, tint: d.type === 'bridge' ? CONC : WOOD, wet: 0.5 });
      const P = (l, w, y = 0) => [d.x + ux * l + px * w, y, d.z + uz * l + pz * w];
      b.quad(P(-hl, -hw), P(hl, -hw), P(hl, hw), P(-hl, hw), top);
      b.box(d.x, -0.35, d.z, ux, uz, hl, 0.35, hw, side, 'bse');
      col.box({ x: d.x, y: -0.5, z: d.z, hx: hw, hy: 0.5, hz: hl, yaw: Math.atan2(ux, uz) });
      const step = d.type === 'jetty' ? 10 : 16, np = Math.max(1, Math.floor((hl * 2) / step));
      for (let i = 0; i <= np; i++) {
        const l = -hl + 1 + ((hl * 2 - 2) * i) / np;
        for (const w of hw > 3.5 ? [-hw + 1, hw - 1] : [0]) {
          const q = P(l, w); const g = H(q[0], q[2]);
          if (g > -0.8) continue;
          const r = d.type === 'jetty' ? 0.16 : 0.42, y0 = Math.max(g, SEA_BED) - 0.3;
          b.box(q[0], (-0.7 + y0) * 0.5, q[2], ux, uz, r, (-0.7 - y0) * 0.5, r, side, 'se');
        }
      }
      if (d.type === 'jetty') continue;
      // railings where the deck edge faces open water
      const per = [[-hl, -hw, hl, -hw, 0, -1], [hl, -hw, hl, hw, 1, 0], [hl, hw, -hl, hw, 0, 1], [-hl, hw, -hl, -hw, -1, 0]];
      for (const [l0, w0, l1, w1, ol, ow] of per) {
        const len = Math.hypot(l1 - l0, w1 - w0), n = Math.max(1, Math.round(len / 3.2));
        let run = -1;
        for (let i = 0; i <= n; i++) {
          let open = false;
          if (i < n) { const f = (i + 0.5) / n, o = P(l0 + (l1 - l0) * f + ol * 0.9, w0 + (w1 - w0) * f + ow * 0.9); open = layout.isWater(o[0], o[2]); }
          if (open) {
            const q0 = P(l0 + ((l1 - l0) * i) / n - ol * 0.15, w0 + ((w1 - w0) * i) / n - ow * 0.15), q1 = P(l0 + ((l1 - l0) * (i + 1)) / n - ol * 0.15, w0 + ((w1 - w0) * (i + 1)) / n - ow * 0.15);
            const dx = (q1[0] - q0[0]), dz = (q1[2] - q0[2]), sl = Math.hypot(dx, dz), mx = (q0[0] + q1[0]) * 0.5, mz = (q0[2] + q1[2]) * 0.5;
            b.box(mx, 1.02, mz, dx / sl, dz / sl, sl * 0.5, 0.04, 0.045, metal, 'ts');
            b.box(mx, 0.56, mz, dx / sl, dz / sl, sl * 0.5, 0.025, 0.025, metal, 'ts');
            b.box(q0[0], 0.5, q0[2], dx / sl, dz / sl, 0.045, 0.5, 0.045, metal, 'se');
            if (run < 0) run = i;
          }
          if (run >= 0 && (!open || i - run >= 30)) {
            const e = open ? i + 1 : i;
            const q0 = P(l0 + ((l1 - l0) * run) / n - ol * 0.15, w0 + ((w1 - w0) * run) / n - ow * 0.15), q1 = P(l0 + ((l1 - l0) * e) / n - ol * 0.15, w0 + ((w1 - w0) * e) / n - ow * 0.15);
            col.box({ x: (q0[0] + q1[0]) * 0.5, y: 0.6, z: (q0[2] + q1[2]) * 0.5, hx: 0.1, hy: 0.6, hz: Math.hypot(q1[0] - q0[0], q1[2] - q0[2]) * 0.5, yaw: Math.atan2(q1[0] - q0[0], q1[2] - q0[2]) });
            run = -1;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ tunnel portals / barrier
  for (const p of layout.boundary.portals) {
    const node = layout.nodes[p.node], e = layout.edges[node.edges[0]];
    const ox = Math.sin(p.yaw), oz = Math.cos(p.yaw), qx = -oz, qz = ox;
    const a = e.width * 0.5 + e.sidewalk;
    if (p.type === 'barrier') {
      const red = M(L.concrete, { paint: true, bias: 1, tint: [0.7, 0.05, 0.04] }), white = M(L.concrete, { paint: true, bias: 1, tint: [0.9, 0.9, 0.88] });
      const cx = p.x + ox * 1.5, cz = p.z + oz * 1.5, n = 8, w = (a + 1) * 2;
      for (let i = 0; i < n; i++) { const l = -w * 0.5 + (w * (i + 0.5)) / n; b.box(cx + qx * l, 1.0, cz + qz * l, qx, qz, w / n / 2, 0.09, 0.07, i % 2 ? white : red, 'tbs'); }
      const blockM = M(L.concrete, { tint: tintOf(L.concrete, 170, 168, 160), wet: 0.5 });
      for (const sd of [-1, 1]) { b.box(cx + qx * sd * (a + 1.3), 0.6, cz + qz * sd * (a + 1.3), ox, oz, 0.5, 0.6, 0.5, blockM, 'tse'); col.box({ x: cx + qx * sd * (a + 1.3), y: 0.6, z: cz + qz * sd * (a + 1.3), hx: 0.5, hy: 0.6, hz: 0.5, yaw: p.yaw }); }
      for (const l of [-a * 0.5, a * 0.5]) b.box(cx + qx * l + ox * 2.2, 0.45, cz + qz * l + oz * 2.2, qx, qz, 1.6, 0.45, 0.3, blockM, 'tse');
      col.box({ x: cx + ox * 1.1, y: 0.7, z: cz + oz * 1.1, hx: a + 1, hy: 0.7, hz: 1.4, yaw: p.yaw });
      continue;
    }
    const tx = ox > 1e-6 ? (B.maxX - p.x) / ox : ox < -1e-6 ? (B.minX - p.x) / ox : Infinity, tz = oz > 1e-6 ? (B.maxZ - p.z) / oz : oz < -1e-6 ? (B.minZ - p.z) / oz : Infinity;
    const D = Math.min(tx, tz, 60) + 22, HO = 5.6, HT = 7.6, wing = 3.5;
    const wall = M(L.concrete, { tint: tintOf(L.concrete, 158, 156, 148), wet: 0.4 }), dark = M(L.concrete, { tint: [0.1, 0.1, 0.11] }), black = M(L.concrete, { tint: [0.01, 0.01, 0.012] });
    const mx = p.x + ox * D * 0.5, mz = p.z + oz * D * 0.5;
    for (const sd of [-1, 1]) {
      const cx = mx + qx * sd * (a + wing), cz = mz + qz * sd * (a + wing);
      b.box(cx, HT * 0.5, cz, ox, oz, D * 0.5, HT * 0.5, wing, wall, 'tse');
      col.box({ x: cx, y: HT * 0.5, z: cz, hx: wing, hy: HT * 0.5, hz: D * 0.5, yaw: p.yaw });
      const W = (t, y) => [p.x + ox * t + qx * sd * (a - 0.03), y, p.z + oz * t + qz * sd * (a - 0.03)];
      b.quad(W(0.4, 0), W(D - 1, 0), W(D - 1, HO), W(0.4, HO), dark, [-qx * sd, 0, -qz * sd]);
    }
    b.box(mx, (HO + HT) * 0.5, mz, ox, oz, D * 0.5, (HT - HO) * 0.5, a, wall, 'te');
    const F = (t, w, y) => [p.x + ox * t + qx * w, y, p.z + oz * t + qz * w];
    b.quad(F(0.4, -a, HO), F(D - 1, -a, HO), F(D - 1, a, HO), F(0.4, a, HO), dark, [0, -1, 0]);
    b.quad(F(0, -a, HO), F(0.4, -a, HO), F(0.4, a, HO), F(0, a, HO), wall, [0, -1, 0]);
    b.quad(F(D - 1.2, -a, 0), F(D - 1.2, a, 0), F(D - 1.2, a, HO), F(D - 1.2, -a, HO), black, [-ox, 0, -oz]);
    b.quad(F(0, -a, 0.004), F(D - 1.2, -a, 0.004), F(D - 1.2, a, 0.004), F(0, a, 0.004), M(L.asphalt, { tint: [0.55, 0.55, 0.55], wet: 0.2 }));
    col.box({ x: p.x + ox * 9, y: 4, z: p.z + oz * 9, hx: a, hy: 4, hz: 1, yaw: p.yaw });
  }

  // ------------------------------------------------------------ mountain backdrop (all four sides; sinks where the water leaves the map)
  {
    const n2 = (x, z) => Math.sin(x * 0.043 + z * 0.031) * 0.5 + Math.sin(x * 0.071 - z * 0.083 + 2) * 0.3 + Math.sin(x * 0.13 + z * 0.11) * 0.2;
    const height = (x, z) => hillHeight(x, z, B);
    const hm = M(L.grass, { lb: L.rock, bias: 1, tint: tintOf(L.grass, 124, 128, 76), wet: 0.2 });
    const strip = (x0, x1, z0, z1, name) => {
      const nx = Math.max(1, Math.round((x1 - x0) / 40)), nz = Math.max(1, Math.round((z1 - z0) / 40));
      const V = [];
      for (let j = 0; j <= nz; j++) {
        const row = [];
        for (let i = 0; i <= nx; i++) {
          const x = x0 + ((x1 - x0) * i) / nx, z = z0 + ((z1 - z0) * j) / nz, h = height(x, z), e = 6;
          const gx = (height(x + e, z) - height(x - e, z)) / (2 * e), gz = (height(x, z + e) - height(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz);
          const slope = Math.hypot(gx, gz);
          const mix = Math.round(255 * Math.max(0, Math.min(1, sm((h - 28) / 70) * 0.75 + sm((slope - 0.42) / 0.4) * 0.7 + n2(z, x) * 0.18)));
          row.push({ p: [x, h, z], n: [-gx / l, 1 / l, -gz / l], mix });
        }
        V.push(row);
      }
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const v = [V[j][i], V[j][i + 1], V[j + 1][i + 1], V[j + 1][i]];
        if (v[0].p[1] < -5.5 && v[1].p[1] < -5.5 && v[2].p[1] < -5.5 && v[3].p[1] < -5.5) continue;
        b.group = name + Math.floor(((i / nx) * (x1 - x0) + (j / nz) * (z1 - z0)) / 520);
        b.tri(v[0].p, v[1].p, v[2].p, hm, UP, [v[0].mix, v[1].mix, v[2].mix], [v[0].n, v[1].n, v[2].n]);
        b.tri(v[0].p, v[2].p, v[3].p, hm, UP, [v[0].mix, v[2].mix, v[3].mix], [v[0].n, v[2].n, v[3].n]);
      }
      b.group = null;
    };
    const R = 440;
    strip(B.minX - R, B.maxX + R, B.minZ - R, B.minZ, 'hillN');
    strip(B.minX - R, B.maxX + R, B.maxZ, B.maxZ + R, 'hillS');
    strip(B.maxX, B.maxX + R, B.minZ, B.maxZ, 'hillE');
    strip(B.minX - R, B.minX, B.minZ, B.maxZ, 'hillW');
  }

  // ------------------------------------------------------------ colliders: land slabs, shore slabs, beach, islet, world walls
  {
    // solid land: rectangles of inland grid cells (merged per row, then rows with the same span)
    const xs = (i) => B.minX + i * CELL, zs = (j) => B.minZ + j * CELL;
    const open = new Map();                               // "i0:i1" → { j0, j1 }
    const flush = (key, r) => { const [i0, i1] = key.split(':').map(Number); const x0 = xs(i0), x1 = Math.min(B.maxX, xs(i1)), z0 = zs(r.j0), z1 = Math.min(B.maxZ, zs(r.j1)); col.box({ x: (x0 + x1) * 0.5, y: -3, z: (z0 + z1) * 0.5, hx: (x1 - x0) * 0.5 + 0.5, hy: 3, hz: (z1 - z0) * 0.5 + 0.5 }); };
    for (let j = 0; j <= NZ; j++) {
      const runs = new Set();
      if (j < NZ) for (let i = 0; i < NX;) {
        if (landCell[j * NX + i] !== 1) { i++; continue; }
        let k = i; while (k < NX && landCell[j * NX + k] === 1 && k - i < 10) k++;
        runs.add(i + ':' + k); i = k;
      }
      for (const [key, r] of [...open]) if (!runs.has(key)) { flush(key, r); open.delete(key); }
      for (const key of runs) { const r = open.get(key); if (r && j + 1 - r.j0 > 10) { flush(key, r); open.delete(key); } if (open.has(key)) open.get(key).j1 = j + 1; else open.set(key, { j0: j, j1: j + 1 }); }
    }
    // shore slabs: oriented boxes whose seaward face follows the traced waterlines (land on the given side)
    const slabs = [];
    const quayLine = (raw, landRight) => {
      const pts = [raw[0]];                                // resample: ~30 m chords
      for (let i = 1; i < raw.length; i++) { const p = pts[pts.length - 1]; if (Math.hypot(raw[i][0] - p[0], raw[i][1] - p[1]) >= 28 || i === raw.length - 1) pts.push(raw[i]); }
      for (let i = 0; i + 1 < pts.length; i++) {
        let [ax, az] = pts[i]; const [bx, bz] = pts[i + 1];
        let len = Math.hypot(bx - ax, bz - az);
        if (len < 0.5) continue;
        const steps = Math.ceil(len / 32);
        for (let s = 0; s < steps; s++) {
          const x0 = ax + (bx - ax) * s / steps, z0 = az + (bz - az) * s / steps, x1 = ax + (bx - ax) * (s + 1) / steps, z1 = az + (bz - az) * (s + 1) / steps;
          const l = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / l, dz = (z1 - z0) / l;
          const nx = landRight ? -dz : dz, nz = landRight ? dx : -dx;        // towards the land
          const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
          if (smoothAt(mx, mz) || mx < B.minX - 5 || mx > B.maxX + 5 || mz < B.minZ - 5 || mz > B.maxZ + 5) continue;
          if (offshore(mx + nx * 6, mz + nz * 6) > -2 || offshore(mx - nx * 2, mz - nz * 2) < 0.5) continue;    // not a real waterline here
          const T = 17;
          col.box({ x: mx + nx * T, y: -2.5, z: mz + nz * T, hx: T, hy: 2.5, hz: l * 0.5 + 0.8, yaw: Math.atan2(dx, dz) });
          slabs.push({ x: mx + nx * T, z: mz + nz * T, hx: T, hz: l * 0.5 + 0.8, dx, dz });
        }
      }
    };
    quayLine(layout.coast.coastline, false);
    quayLine(layout.coast.euroCoastline, true);
    // gap filler: the ~30 m chords of the shore slabs cut corners (port quay ends, the Haliç head, sharp bends), which
    // left holes where characters / cars fell through to the sea-bed plane at y = −4 although the visual ground is at 0.
    // Every flat dry spot of the shore band that no slab covers gets a thin box (merged into runs along x).
    {
      const G = 40, grid = new Map();
      for (const sb of slabs) {
        const r = Math.hypot(sb.hx, sb.hz);
        for (let gx = Math.floor((sb.x - r) / G); gx <= Math.floor((sb.x + r) / G); gx++) for (let gz = Math.floor((sb.z - r) / G); gz <= Math.floor((sb.z + r) / G); gz++) {
          const k = gx * 8192 + gz; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(sb);
        }
      }
      const covered = (x, z) => {
        const l = grid.get(Math.floor(x / G) * 8192 + Math.floor(z / G));
        if (l) for (const sb of l) { const px = x - sb.x, pz = z - sb.z; if (Math.abs(px * sb.dx + pz * sb.dz) <= sb.hz && Math.abs(px * sb.dz - pz * sb.dx) <= sb.hx) return true; }
        return false;
      };
      const ST = 1.25, half = ST * 0.5;
      // per band cell; with opts.lazyCol(x0, z0, x1, z1, fn(col)) the (costly) sampling runs only when the collider
      // streaming (world/streaming.js) first needs that spot — it was ~half of the terrain build time
      const gapCell = (x0, z0, col) => {
        let open = new Map();                              // "c0:c1" → { r0, r1 }: identical spans in consecutive rows merge
        const emit = (key, o) => { const [c0, c1] = key.split(':').map(Number); const xa = x0 + c0 * ST, xb = x0 + c1 * ST, za = z0 + o.r0 * ST, zb = z0 + o.r1 * ST; col.box({ x: (xa + xb) * 0.5, y: -1.5, z: (za + zb) * 0.5, hx: (xb - xa) * 0.5 + 0.05, hy: 1.5, hz: (zb - za) * 0.5 + 0.05 }); };
        for (let r = 0; r <= CELL / ST; r++) {
          const z = z0 + (r + 0.5) * ST, next = new Map();
          let run = -1;
          if (r < CELL / ST) for (let c = 0; c <= CELL / ST; c++) {
            const x = x0 + (c + 0.5) * ST;
            const need = c < CELL / ST && !smoothAt(x, z) && !covered(x, z) && offshore(x, z) < -half - 0.05 && Math.abs(H(x, z)) < 0.05;   // cheap tests first (offshore dominates the terrain build)
            if (need) { if (run < 0) run = c; continue; }
            if (run >= 0) { const key = run + ':' + c, o = open.get(key); next.set(key, o ? (o.r1 = r + 1, o) : { r0: r, r1: r + 1 }); open.delete(key); run = -1; }
          }
          for (const [key, o] of open) emit(key, o);
          open = next;
        }
      };
      for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
        if (landCell[j * NX + i] !== 2) continue;
        const x0 = B.minX + i * CELL, z0 = B.minZ + j * CELL;
        if (opts.lazyCol) opts.lazyCol(x0, z0, x0 + CELL, z0 + CELL, (c) => gapCell(x0, z0, c)); else gapCell(x0, z0, col);
      }
    }
    // the Moda beach: sloped slabs along the Anatolian waterline
    const SL = 20;
    for (let zc = BEACH_Z0 - 20; zc < BEACH_Z1 + 20; zc += SL) {
      const slope = (coastX(zc + 1) - coastX(zc - 1)) * 0.5, nrm = Math.sqrt(1 + slope * slope);
      const tx = slope / nrm, tz = 1 / nrm, ox = -1 / nrm, oz = slope / nrm;      // tangent, offshore normal
      const cx0 = coastX(zc);
      const prof = (u) => H(cx0 + ox * u, zc + oz * u);
      const piece = (u0, h0, u1, h1) => {
        const du = u1 - u0, dh = h1 - h0, ln = Math.hypot(du, dh);
        const ex = [(ox * du) / ln, dh / ln, (oz * du) / ln], ez = [-tx, 0, -tz];
        const ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
        const um = (u0 + u1) * 0.5, hmid = (h0 + h1) * 0.5, th = 1.5;
        col.box({ x: cx0 + ox * um - ey[0] * th, y: hmid - ey[1] * th, z: zc + oz * um - ey[2] * th, hx: ln * 0.5, hy: th, hz: SL * 0.5 + 2.5, basis: [ex, ey, ez] });
      };
      if (quayFactor(zc, 1) >= 0.5) continue;
      piece(-40, 0, -BEACH_TOP, 0); piece(-BEACH_TOP, 0, 8, prof(8)); piece(8, prof(8), 58, prof(8) + (prof(45) - prof(8)) * (50 / 37));
    }
    // Kız Kulesi islet: stacked discs
    const rz = ISLAND.rz * 0.92, rx = ISLAND.rx * 0.92, bands = 5;
    for (let i = 0; i < bands; i++) {
      const zc = -rz + ((i + 0.5) * 2 * rz) / bands, hx = rx * Math.sqrt(Math.max(0.02, 1 - (zc / rz) * (zc / rz)));
      col.box({ x: ISLAND.x, y: -1, z: ISLAND.z + zc, hx, hy: 1, hz: rz / bands + 0.2 });
      col.box({ x: ISLAND.x, y: -1.45, z: ISLAND.z + zc * 1.15, hx: hx * 1.15 + 1, hy: 1, hz: (rz * 1.15) / bands + 0.2 });
    }
    // its underwater slope (layoutCoast islandHeight: 0 at r ≤ rx − 4, down to the sea bed at rx + 16) as a ring of
    // sloped planks whose tops follow the drawn ground, so a swimmer / wader reaching the islet finds the slope where
    // surfaceY says it is (the sea-bed slab alone lay up to 3.5 m lower: waders sank, swimmers hit the skirt's side)
    {
      const N = 20, rs = [ISLAND.rx - 4.5, ISLAND.rx + 1, ISLAND.rx + 5, ISLAND.rx + 9, ISLAND.rx + 13, ISLAND.rx + 16.5], th = 0.8;
      const prof = (r) => groundAt(ISLAND.x, ISLAND.z + r);
      for (let k = 0; k < N; k++) {
        const a = (k / N) * Math.PI * 2, ox = Math.sin(a), oz = Math.cos(a), tx = oz, tz = -ox;
        for (let s = 0; s < rs.length - 1; s++) {
          const r0 = rs[s], r1 = rs[s + 1], h0 = prof(r0), h1 = prof(r1), dr = r1 - r0, dh = h1 - h0, ln = Math.hypot(dr, dh);
          const ex = [(ox * dr) / ln, dh / ln, (oz * dr) / ln], ez = [tx, 0, tz];
          const ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
          if (ey[1] < 0) { ey[0] = -ey[0]; ey[1] = -ey[1]; ey[2] = -ey[2]; ez[0] = -ez[0]; ez[2] = -ez[2]; }
          const rm = (r0 + r1) * 0.5, hm = (h0 + h1) * 0.5, half = Math.tan(Math.PI / N) * r1 + 0.3;
          col.box({ x: ISLAND.x + ox * rm - ey[0] * th, y: hm - ey[1] * th, z: ISLAND.z + oz * rm - ey[2] * th, hx: ln * 0.5 + 0.15, hy: th, hz: half, basis: [ex, ey, ez] });
        }
      }
    }
    const T = 10, HW = 60, mx = (B.minX + B.maxX) * 0.5, mz = (B.minZ + B.maxZ) * 0.5, hx = (B.maxX - B.minX) * 0.5 + T, hz = (B.maxZ - B.minZ) * 0.5 + T;
    col.box({ x: B.minX - T, y: HW - 10, z: mz, hx: T, hy: HW, hz });
    col.box({ x: B.maxX + T, y: HW - 10, z: mz, hx: T, hy: HW, hz });
    col.box({ x: mx, y: HW - 10, z: B.minZ - T, hx, hy: HW, hz: T });
    col.box({ x: mx, y: HW - 10, z: B.maxZ + T, hx, hy: HW, hz: T });
  }
}
