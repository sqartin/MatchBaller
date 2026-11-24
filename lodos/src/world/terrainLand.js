// Land generation for terrain.js: blended ground grid (district surfaces), beach / quay shore mesh from the coast
// model, Fener Adası, sea bed, crisp area surfaces (plazas, lots, quays, parks), the raised seaside promenade, decks
// (causeway, piers, jetties) with piles and railings, tunnel portals / the port barrier, the mountain backdrop and
// all non-road colliders (land slab, beach slope, island, decks, railings, portals, world walls).
//
// API: buildLand(layout, b /* builder */, col /* colliders */, { promenadeY })
import { M } from './terrainBuild.js';
import { LAYER as L, tintOf } from './terrainMaterial.js';
import { createCoastQueries, coastX, offshore, inlandX, quayFactor, ISLAND, BEACH_WIDTH, BEACH_TOP, SEA_BED } from './layoutCoast.js';
import { distSqToSeg } from './layoutGeom.js';

const UP = [0, 1, 0];
const SEAM_X = -500;                 // shore mesh west of this line, regular grid east of it
const CELL = 20;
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
  const B = layout.bounds, Y = opts.promenadeY;
  const pure = createCoastQueries([]);               // ground without decks
  const H = (x, z) => pure.heightAt(x, z);
  const DEFAULT = { merkez: L.sidewalk, eski_carsi: L.sidewalk, liman: L.asphalt, sanayi: L.dirt, yamaclar: L.grass, kordon: L.grass };
  const gType = (x, z) => (z > 700 && x > -620 ? L.grass : DEFAULT[layout.districtAt(x, z).id]);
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

  // ------------------------------------------------------------ inland ground grid
  {
    const xs = [], zs = [];
    for (let x = SEAM_X; x < B.maxX - 0.01; x += CELL) xs.push(x); xs.push(B.maxX);
    for (let z = B.minZ; z < B.maxZ - 0.01; z += CELL) zs.push(z); zs.push(B.maxZ);
    const types = zs.map((z) => xs.map((x) => gType(x, z)));
    for (let j = 0; j + 1 < zs.length; j++) {
      let run = -1;
      for (let i = 0; i + 1 < xs.length; i++) {
        const t = [types[j][i], types[j][i + 1], types[j + 1][i + 1], types[j + 1][i]];
        const same = t[0] === t[1] && t[1] === t[2] && t[2] === t[3];
        const nextSame = same && i + 2 < xs.length && types[j][i + 2] === t[0] && types[j + 1][i + 2] === t[0] && Math.floor(xs[i + 1] / 200) === Math.floor(xs[i] / 200);
        if (same) {
          if (run < 0) run = i;
          if (!nextSame) { b.quad([xs[run], 0, zs[j]], [xs[i + 1], 0, zs[j]], [xs[i + 1], 0, zs[j + 1]], [xs[run], 0, zs[j + 1]], gm(t[0], t[0])); run = -1; }
          continue;
        }
        const p = [[xs[i], 0, zs[j]], [xs[i + 1], 0, zs[j]], [xs[i + 1], 0, zs[j + 1]], [xs[i], 0, zs[j + 1]]];
        gtri(p, t, null, 0, 1, 2); gtri(p, t, null, 0, 2, 3);
      }
    }
  }

  // ------------------------------------------------------------ shore (beach, quay walls, shallow sea bed)
  {
    const US = [-46, -30, -22, -14, -7, -2, -0.05, 0.05, 3, 8, 14, 22, 32, 45, 62];
    const rows = [];
    for (let z = B.minZ; z <= B.maxZ + 0.01; z += 10) {
      const q = quayFactor(z), xe = inlandX(z, 46), row = [];
      const steps = Math.max(1, Math.ceil((SEAM_X - xe) / 45));
      for (let s = 0; s < steps; s++) row.push(SEAM_X + ((xe - SEAM_X) * s) / steps);
      for (const u of US) row.push(inlandX(z, -u));
      rows.push(row.map((x, idx) => {
        const h = H(x, z), u = idx >= steps ? US[idx - steps] : -100;
        let t;
        if (q >= 0.5) t = u > -0.2 ? L.concrete : gType(x, z);
        else t = u > -BEACH_WIDTH - 0.01 ? L.sand : gType(x, z);
        return { p: [x, h, z], t, n: normalAt(x, z, h) };
      }));
    }
    for (let j = 0; j + 1 < rows.length; j++) {
      const r0 = rows[j], r1 = rows[j + 1];
      // rows may have a different number of inland columns: zip from the seaward end
      const n0 = r0.length, n1 = r1.length, n = Math.min(n0, n1);
      for (let k = 1; k < n; k++) {
        const a = r0[n0 - k], bb = r0[n0 - k - 1], c = r1[n1 - k - 1], d = r1[n1 - k];
        const p = [bb.p, a.p, d.p, c.p], t = [bb.t, a.t, d.t, c.t], nn = [bb.n, a.n, d.n, c.n];
        gtri(p, t, nn, 0, 1, 2); gtri(p, t, nn, 0, 2, 3);
      }
      // leftover inland columns of the longer row fan onto the first vertex of the shorter one
      const long = n0 > n1 ? r0 : r1, short = n0 > n1 ? r1 : r0;
      for (let k = 0; k + 1 <= long.length - n; k++) {
        const p = [long[k].p, long[k + 1].p, short[0].p], t = [long[k].t, long[k + 1].t, short[0].t];
        gtri(p, t, null, 0, 1, 2);
      }
    }
    b.group = 'seabed';
    b.quad([B.minX - 900, SEA_BED - 0.02, B.minZ - 700], [SEAM_X + 60, SEA_BED - 0.02, B.minZ - 700], [SEAM_X + 60, SEA_BED - 0.02, B.maxZ + 700], [B.minX - 900, SEA_BED - 0.02, B.maxZ + 700], gm(L.sand, L.sand));
    b.group = null;
  }

  // ------------------------------------------------------------ Fener Adası
  {
    const E = [0, 0.45, 0.8, 0.9, 1.0, 1.1, 1.26, 1.52], N = 32;
    const ring = (e) => { const o = []; for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, x = ISLAND.x + Math.cos(a) * ISLAND.rx * e, z = ISLAND.z + Math.sin(a) * ISLAND.rz * e, h = H(x, z); o.push({ p: [x, h, z], t: e < 0.86 ? L.grass : e < 0.95 ? L.sand : L.rock, n: normalAt(x, z, h) }); } return o; };
    let prev = ring(E[1]);
    b.fan([ISLAND.x, 0, ISLAND.z], prev.map((v) => v.p), gm(L.grass, L.grass), true);
    for (let r = 2; r < E.length; r++) {
      const cur = ring(E[r]);
      for (let i = 0; i < N; i++) {
        const i1 = (i + 1) % N, v = [prev[i], prev[i1], cur[i1], cur[i]];
        const p = v.map((q) => q.p), t = v.map((q) => q.t), n = v.map((q) => q.n);
        gtri(p, t, n, 0, 1, 2); gtri(p, t, n, 0, 2, 3);
      }
      prev = cur;
    }
    const rz = ISLAND.rz * 0.9, rx = ISLAND.rx * 0.9, bands = 7;
    for (let i = 0; i < bands; i++) {
      const zc = -rz + ((i + 0.5) * 2 * rz) / bands, hx = rx * Math.sqrt(Math.max(0.02, 1 - (zc / rz) * (zc / rz)));
      col.box({ x: ISLAND.x, y: -1, z: ISLAND.z + zc, hx, hy: 1, hz: rz / bands + 0.2 });
      col.box({ x: ISLAND.x, y: -1.45, z: ISLAND.z + zc * 1.12, hx: hx * 1.12 + 1, hy: 1, hz: (rz * 1.12) / bands + 0.2 });
    }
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
    park: U(L.grass, tintOf(L.grass, 78, 120, 50), 0.3), garden: U(L.grass, tintOf(L.grass, 84, 122, 56), 0.3), scrapyard: U(L.dirt, tintOf(L.dirt, 98, 86, 76), 0.3), tank_farm: U(L.asphalt_worn, tintOf(L.asphalt_worn, 112, 108, 102), 0.5),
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
      if (s.kind !== 'lot') continue;
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = fz, rz = -fx;
      for (const sd of [-1, 1]) {
        const cx = s.x + rx * sd * 1.35, cz = s.z + rz * sd * 1.35;
        const P = (l, w) => [cx + fx * l + rx * w, 0.012, cz + fz * l + rz * w];
        b.quad(P(-2.6, -0.05), P(2.6, -0.05), P(2.6, 0.05), P(-2.6, 0.05), wp);
      }
    }
  }

  // ------------------------------------------------------------ promenade (raised, cut where roads cross it)
  const prom = layout.areas.find((a) => a.id === 'promenade');
  if (prom) {
    const pts = prom.points, n = pts.length, half = n >> 1;
    const near = layout.edges.filter((e) => Math.min(e.ax, e.bx) < -430 && e.kind !== 'boulevard');
    const blocked = (x, z) => {
      for (const e of near) { const r = e.width * 0.5 + e.sidewalk + 0.4; if (distSqToSeg(x, z, e.ax, e.az, e.bx, e.bz) < r * r) return true; }
      return false;
    };
    const deck = M(L.plaza, { tint: tintOf(L.plaza, 180, 166, 146), wet: 0.6 }), kerb = M(L.concrete, { tint: tintOf(L.concrete, 176, 174, 168), wet: 0.5 });
    const slices = [];
    for (let i = 0; i + 1 < half; i++) {
      const s0 = pts[i], s1 = pts[i + 1], l0 = pts[n - 1 - i], l1 = pts[n - 2 - i];
      for (let k = 0; k < 4; k++) {
        const f0 = k / 4, f1 = (k + 1) / 4, mix = (p, q, f) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
        const a = mix(s0, s1, f0), c = mix(s0, s1, f1), d = mix(l0, l1, f1), e = mix(l0, l1, f0);
        let hit = false;
        for (const f of [0.1, 0.5, 0.9]) { const mx = (a[0] + c[0]) * 0.5, mz = (a[1] + c[1]) * 0.5, ex = (e[0] + d[0]) * 0.5, ez = (e[1] + d[1]) * 0.5; if (blocked(mx + (ex - mx) * f, mz + (ez - mz) * f)) hit = true; }
        slices.push(hit ? null : { a, c, d, e });
      }
    }
    let runStart = -1;
    for (let i = 0; i <= slices.length; i++) {
      const s = slices[i];
      if (s) {
        const { a, c, d, e } = s;
        const lx = e[0] - a[0], lz = e[1] - a[1], ll = Math.hypot(lx, lz), ux = lx / ll, uz = lz / ll;
        b.quad([a[0], 0, a[1]], [c[0], 0, c[1]], [c[0], Y, c[1]], [a[0], Y, a[1]], kerb, [-1, 0, 0]);
        b.quad([a[0], Y, a[1]], [c[0], Y, c[1]], [c[0] + ux * 0.3, Y, c[1] + uz * 0.3], [a[0] + ux * 0.3, Y, a[1] + uz * 0.3], kerb);
        b.quad([a[0] + ux * 0.3, Y, a[1] + uz * 0.3], [c[0] + ux * 0.3, Y, c[1] + uz * 0.3], [d[0] + ux * 0.6, Y - 0.01, d[1] + uz * 0.6], [e[0] + ux * 0.6, Y - 0.01, e[1] + uz * 0.6], deck);
        if (!slices[i - 1]) b.quad([a[0], 0, a[1]], [e[0], 0, e[1]], [e[0], Y, e[1]], [a[0], Y, a[1]], kerb, [0, 0, -1]);
        if (!slices[i + 1]) b.quad([c[0], 0, c[1]], [d[0], 0, d[1]], [d[0], Y, d[1]], [c[0], Y, c[1]], kerb, [0, 0, 1]);
        if (runStart < 0) runStart = i;
      }
      if (runStart >= 0 && (!s || i - runStart >= 6 || i === slices.length - 1)) {
        const first = slices[runStart], last = slices[s ? i : i - 1];
        const x0 = (first.a[0] + first.e[0]) * 0.5, z0 = (first.a[1] + first.e[1]) * 0.5, x1 = (last.c[0] + last.d[0]) * 0.5, z1 = (last.c[1] + last.d[1]) * 0.5;
        const wdt = Math.hypot(first.e[0] - first.a[0], first.e[1] - first.a[1]);
        col.box({ x: (x0 + x1) * 0.5, y: Y - 0.25, z: (z0 + z1) * 0.5, hx: wdt * 0.5, hy: 0.25, hz: Math.hypot(x1 - x0, z1 - z0) * 0.5 + 0.3, yaw: Math.atan2(x1 - x0, z1 - z0) });
        runStart = -1;
      }
    }
  }

  // ------------------------------------------------------------ decks: causeway, piers, jetties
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

  // ------------------------------------------------------------ mountain backdrop
  {
    const n1 = (x, z) => Math.sin(x * 0.0061 + 1.3) * Math.cos(z * 0.0053 - 0.4) * 0.5 + Math.sin((x + z) * 0.0127) * 0.3 + Math.sin(x * 0.021 - z * 0.017) * 0.2;
    const n2 = (x, z) => Math.sin(x * 0.043 + z * 0.031) * 0.5 + Math.sin(x * 0.071 - z * 0.083 + 2) * 0.3 + Math.sin(x * 0.13 + z * 0.11) * 0.2;
    const height = (x, z) => {
      const dx = Math.max(x - B.maxX, 0), dz = Math.max(B.minZ - z, z - B.maxZ, 0), d = Math.hypot(dx, dz);
      if (d <= 0) return 0;
      let h = 7 * sm(d / 16) + (100 + 60 * n1(x, z)) * Math.pow(sm((d - 6) / 430), 1.15) + 16 * sm(d / 140) * n2(x, z);
      const zc = z < 0 ? B.minZ : B.maxZ, cxw = coastX(zc);
      const tp = sm((x - (cxw - 330)) / 300);
      h = h * tp - (1 - tp) * 6;
      return h;
    };
    const hm = [M(L.grass, { lb: L.rock, bias: 1, tint: tintOf(L.grass, 124, 128, 76), wet: 0.2 }), M(L.dirt, { lb: L.rock, bias: 1, tint: [1.05, 1.0, 0.9], wet: 0.2 })];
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
        const m = hm[0];
        b.tri(v[0].p, v[1].p, v[2].p, m, UP, [v[0].mix, v[1].mix, v[2].mix], [v[0].n, v[1].n, v[2].n]);
        b.tri(v[0].p, v[2].p, v[3].p, m, UP, [v[0].mix, v[2].mix, v[3].mix], [v[0].n, v[2].n, v[3].n]);
      }
      b.group = null;
    };
    const xwN = coastX(B.minZ) - 340, xwS = coastX(B.maxZ) - 340;
    strip(xwN, B.maxX + 440, B.minZ - 440, B.minZ, 'hillN');
    strip(xwS, B.maxX + 440, B.maxZ, B.maxZ + 440, 'hillS');
    strip(B.maxX, B.maxX + 440, B.minZ, B.maxZ, 'hillE');
  }

  // ------------------------------------------------------------ colliders: land slab, shore, world walls
  {
    col.box({ x: 9710, y: -50, z: 0, hx: 10290, hy: 50, hz: 20000 });          // everything east of x = -580
    const SL = 30;
    for (let z0 = B.minZ - SL; z0 < B.maxZ + SL; z0 += SL) {
      const zc = z0 + SL * 0.5, slope = (coastX(zc + 1) - coastX(zc - 1)) * 0.5, nrm = Math.sqrt(1 + slope * slope);
      const tx = slope / nrm, tz = 1 / nrm, ox = -1 / nrm, oz = slope / nrm;      // tangent, offshore normal
      const cx0 = coastX(zc), q = quayFactor(zc);
      const piece = (u0, h0, u1, h1) => {
        const du = u1 - u0, dh = h1 - h0, ln = Math.hypot(du, dh);
        const ex = [(ox * du) / ln, dh / ln, (oz * du) / ln], ez = [-tx, 0, -tz];
        const ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
        const um = (u0 + u1) * 0.5, hm = (h0 + h1) * 0.5, th = 1.5;
        col.box({ x: cx0 + ox * um - ey[0] * th, y: hm - ey[1] * th, z: zc + oz * um - ey[2] * th, hx: ln * 0.5, hy: th, hz: SL * 0.5 + 2.5, basis: [ex, ey, ez] });
      };
      const prof = (u) => H(cx0 + ox * u, zc + oz * u);
      if (q >= 0.5) piece(-300, 0, 0, 0);
      else { piece(-300, 0, -BEACH_TOP, 0); piece(-BEACH_TOP, 0, 8, prof(8)); piece(8, prof(8), 58, prof(8) + (prof(45) - prof(8)) * (50 / 37)); }
    }
    const T = 10, HW = 60, mx = (B.minX + B.maxX) * 0.5, mz = (B.minZ + B.maxZ) * 0.5, hx = (B.maxX - B.minX) * 0.5 + T, hz = (B.maxZ - B.minZ) * 0.5 + T;
    col.box({ x: B.minX - T, y: HW - 10, z: mz, hx: T, hy: HW, hz });
    col.box({ x: B.maxX + T, y: HW - 10, z: mz, hx: T, hy: HW, hz });
    col.box({ x: mx, y: HW - 10, z: B.minZ - T, hx, hy: HW, hz: T });
    col.box({ x: mx, y: HW - 10, z: B.maxZ + T, hx, hy: HW, hz: T });
  }
}
