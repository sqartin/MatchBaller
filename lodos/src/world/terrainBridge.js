// The elevated expressway for terrain.js: the Boğaz Köprüsü deck and its two ramps (every road edge with ya / yb > 0).
// Per edge: sloped asphalt deck with lane markings, a concrete median barrier, parapets with a steel rail, deck fascia
// and soffit; solid retaining-wall embankments where the deck is low, column pairs + cap beams where it is high over
// land, and fences at ground level that close the space under the viaduct. Colliders: one sloped box per edge (thick
// on the embankment, a slab elsewhere), sloped parapet / median barriers, columns, ground fences.
// The suspension towers, cables and hangers are built by landmarks.js.
//
// API: buildBridge(layout, b /* builder */, col /* colliders */) → { edges } (count of elevated edges)
import { M } from './terrainBuild.js';
import { LAYER as L, tintOf } from './terrainMaterial.js';
import { groundAt, SEA_LEVEL } from './layoutCoast.js';

const MARK_Y = 0.014, EMBANK = 7, DECK_T = 1.7;

export function buildBridge(layout, b, col) {
  const edges = layout.edges.filter((e) => e.ya > 0 || e.yb > 0);
  if (!edges.length) return { edges: 0 };
  const asphalt = M(L.asphalt, { wet: 1, tint: [0.92, 0.92, 0.95] });
  const conc = M(L.concrete, { wet: 0.5, tint: tintOf(L.concrete, 168, 166, 160) });
  const stone = M(L.rock, { wet: 0.5, tint: tintOf(L.rock, 150, 140, 122) });
  const steel = M(L.concrete, { wet: 0.4, tint: tintOf(L.concrete, 96, 104, 112) });
  const rail = M(L.concrete, { wet: 0.3, tint: tintOf(L.concrete, 70, 76, 84) });
  const fenceM = M(L.concrete, { wet: 0.3, tint: tintOf(L.concrete, 84, 98, 88) });
  const paint = (t) => M(L.asphalt, { bias: 0, paint: true, tint: t, wet: 0.6 });
  const WHITE = paint([0.86, 0.86, 0.83]), YELLOW = paint([0.92, 0.66, 0.1]);
  const physicsBox = (cx, cy, cz, e, hl, hy, hw, lat = 0) => {
    // sloped box along edge e: centre of its TOP face at (cx, cy, cz) shifted `lat` sideways
    const len3 = Math.hypot(e.length, e.yb - e.ya), ex = [(e.dirX * e.length) / len3, (e.yb - e.ya) / len3, (e.dirZ * e.length) / len3];
    const ez = [-e.dirZ, 0, e.dirX], ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
    col.box({ x: cx + ez[0] * lat - ey[0] * hy, y: cy - ey[1] * hy, z: cz + ez[2] * lat - ey[2] * hy, hx: hl, hy, hz: hw, basis: [ex, ey, ez] });
  };

  for (const e of edges) {
    const h = e.width * 0.5, px = -e.dirZ, pz = e.dirX, Lg = e.length;
    const yAt = (s) => e.ya + (e.yb - e.ya) * (s / Lg);
    const P = (s, lat, dy = 0) => [e.ax + e.dirX * s + px * lat, yAt(s) + dy, e.az + e.dirZ * s + pz * lat];
    const strip = (s0, s1, l0, l1, dy, m) => b.quad(P(s0, l0, dy), P(s1, l0, dy), P(s1, l1, dy), P(s0, l1, dy), m);
    const side = (s0, s1, lat, y0, y1, m, out) => b.quad(P(s0, lat, y0), P(s1, lat, y0), P(s1, lat, y1), P(s0, lat, y1), m, [px * out, 0, pz * out]);
    const sideAbs = (s0, s1, lat, top, m, out) => { const a = P(s0, lat), c = P(s1, lat); b.quad([a[0], 0, a[2]], [c[0], 0, c[2]], [c[0], c[1] + top, c[2]], [a[0], a[1] + top, a[2]], m, [px * out, 0, pz * out]); };
    const yMax = Math.max(e.ya, e.yb), mid = P(Lg * 0.5, 0), gMid = groundAt(mid[0], mid[2]), overLand = gMid > SEA_LEVEL;
    const pieces = Math.max(1, Math.ceil(Lg / 50));
    for (let i = 0; i < pieces; i++) {
      const s0 = (Lg * i) / pieces, s1 = (Lg * (i + 1)) / pieces;
      // carriageway + the deck edge beyond the parapets
      strip(s0, s1, -h, h, 0, asphalt);
      for (const sd of [1, -1]) {
        strip(s0, s1, sd * h, sd * (h + 0.75), 0, conc);
        // parapet (0.85 m concrete) and a steel rail on posts
        side(s0, s1, sd * h, 0, 0.85, conc, -sd);
        strip(s0, s1, sd * h, sd * (h + 0.4), 0.85, conc);
        side(s0, s1, sd * (h + 0.4), 0, 0.85, conc, sd);
        b.quad(P(s0, sd * (h + 0.2), 1.25), P(s1, sd * (h + 0.2), 1.25), P(s1, sd * (h + 0.2), 1.35), P(s0, sd * (h + 0.2), 1.35), rail, [px * sd, 0, pz * sd]);
        if (yMax >= EMBANK || !overLand) {
          side(s0, s1, sd * (h + 0.75), -DECK_T, 0, overLand ? conc : steel, sd);                 // fascia
        }
      }
      if (yMax >= EMBANK || !overLand) b.quad(P(s0, h + 0.75, -DECK_T), P(s1, h + 0.75, -DECK_T), P(s1, -h - 0.75, -DECK_T), P(s0, -h - 0.75, -DECK_T), overLand ? conc : steel, [0, -1, 0]);
      else for (const sd of [1, -1]) sideAbs(s0, s1, sd * (h + 0.75), 0, stone, sd);           // embankment retaining walls
      // median barrier (New Jersey profile, simplified)
      const mh = e.median * 0.5;
      strip(s0, s1, -mh, mh, 0.08, conc);
      for (const sd of [1, -1]) { side(s0, s1, sd * 0.32, 0, 0.82, conc, sd); }
      strip(s0, s1, -0.32, 0.32, 0.82, conc);
      // markings
      const line = (lat, w, m) => strip(s0, s1, lat - w * 0.5, lat + w * 0.5, MARK_Y, m);
      for (const sd of [1, -1]) {
        line(sd * (mh + 0.3), 0.12, YELLOW);
        line(sd * (h - 0.9), 0.14, WHITE);
        for (let k = 1; k < e.lanes; k++) {
          const lat = sd * (mh + k * e.laneWidth);
          for (let s = s0 + 1.5; s + 3 <= s1; s += 9) b.quad(P(s, lat - 0.06, MARK_Y), P(s + 3, lat - 0.06, MARK_Y), P(s + 3, lat + 0.06, MARK_Y), P(s, lat + 0.06, MARK_Y), WHITE);
        }
      }
    }
    // colliders: the deck, parapets, median barrier
    const c = P(Lg * 0.5, 0), hl = Math.hypot(Lg, e.yb - e.ya) * 0.5 + 0.25;
    const thick = yMax < EMBANK && overLand ? yMax * 0.5 + 1.2 : 0.6;
    physicsBox(c[0], c[1], c[2], e, hl, thick, h + 0.75);
    for (const sd of [1, -1]) physicsBox(c[0], c[1] + 1.25, c[2], e, hl, 0.62, 0.22, sd * (h + 0.2));
    physicsBox(c[0], c[1] + 0.85, c[2], e, hl, 0.43, 0.32);

    // under the viaduct over land: column pairs + cap beam at the far node, fences at ground level
    if (overLand && yMax >= EMBANK) {
      const s = Lg, top = P(s, 0, -DECK_T);
      if (groundAt(top[0], top[2]) > SEA_LEVEL && top[1] > 2) {
        for (const sd of [1, -1]) {
          const q = P(s, sd * (h - 3.2));
          b.box(q[0], (top[1]) * 0.5, q[2], e.dirX, e.dirZ, 0.9, top[1] * 0.5, 0.9, conc, 'se');
          col.box({ x: q[0], y: top[1] * 0.5, z: q[2], hx: 0.9, hy: top[1] * 0.5, hz: 0.9, yaw: e.yaw });
        }
        b.box(top[0], top[1] - 0.6, top[2], e.dirX, e.dirZ, 1.1, 0.6, h + 0.4, conc, 'tbse');
      }
      for (const sd of [1, -1]) {
        const lat = sd * (h + 1.4), a = P(0, lat);
        // only where the ground is dry (the fence stops at the quay edge)
        let s0 = 0, s1 = Lg;
        while (s0 < Lg && groundAt(a[0] + e.dirX * s0, a[2] + e.dirZ * s0) <= SEA_LEVEL) s0 += 2;
        while (s1 > s0 && groundAt(a[0] + e.dirX * s1, a[2] + e.dirZ * s1) <= SEA_LEVEL) s1 -= 2;
        if (s1 - s0 < 2) continue;
        const x0 = a[0] + e.dirX * s0, z0 = a[2] + e.dirZ * s0, x1 = a[0] + e.dirX * s1, z1 = a[2] + e.dirZ * s1, ln = s1 - s0;
        b.box((x0 + x1) * 0.5, 0.3, (z0 + z1) * 0.5, e.dirX, e.dirZ, ln * 0.5, 0.3, 0.12, conc, 'tse');
        b.box((x0 + x1) * 0.5, 1.85, (z0 + z1) * 0.5, e.dirX, e.dirZ, ln * 0.5, 0.05, 0.05, fenceM, 'tbs');
        for (let t = 0; t <= ln; t += 3) b.box(x0 + e.dirX * t, 1.2, z0 + e.dirZ * t, e.dirX, e.dirZ, 0.05, 0.6, 0.05, fenceM, 's');
        b.quad([x0, 0.6, z0], [x1, 0.6, z1], [x1, 1.8, z1], [x0, 1.8, z0], fenceM, [px * sd, 0, pz * sd]);
        col.box({ x: (x0 + x1) * 0.5, y: 1, z: (z0 + z1) * 0.5, hx: 0.15, hy: 1, hz: ln * 0.5 + 0.2, yaw: e.yaw });
      }
    }
  }
  // the abutment where the embankment meets the open viaduct: a wall across the corridor at ground level
  for (const e of edges) {
    const yLo = Math.min(e.ya, e.yb), yHi = Math.max(e.ya, e.yb);
    if (!(yLo < EMBANK && yHi >= EMBANK)) continue;
    const s = e.ya >= EMBANK ? 0 : e.length, y = e.ya >= EMBANK ? e.ya : e.yb, h = e.width * 0.5 + 0.75;
    const x = e.ax + e.dirX * s, z = e.az + e.dirZ * s;
    if (groundAt(x, z) <= SEA_LEVEL) continue;
    b.box(x, y * 0.5 - DECK_T * 0.5, z, -e.dirZ, e.dirX, h, (y - DECK_T) * 0.5, 0.6, stone, 'se');
    col.box({ x, y: (y - DECK_T) * 0.5, z, hx: h, hy: Math.max(0.5, (y - DECK_T) * 0.5), hz: 0.6, yaw: e.yaw });
  }
  return { edges: edges.length };
}
