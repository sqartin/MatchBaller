// Road network of Lodos Körfezi: the authored street plan (named polylines) and the planar-graph builder that
// turns it into nodes + straight edges. Used only by world/layout.js (see its header for the resulting schema).
//
// Authoring model: every road is a polyline with a class. The builder cuts all polylines at their mutual
// intersections, trims overshooting tails (trim0 / trim1), then cleans up generated "local" grids: no acute
// junctions, no stubby edges, random block merges in the old town, dangling ends pruned.
import { segIntersect, round2 } from './layoutGeom.js';
import { coastX, inlandX, KORDON_OFFSET, PALM_OFFSET } from './layoutCoast.js';

/** Defaults per road kind. width is kerb to kerb and always equals 2·lanes·laneWidth + median + parking strips + 2·shoulder (one-way: lanes·laneWidth). */
export const ROAD_KINDS = Object.freeze({
  expressway: { lanes: 3, laneWidth: 3.5, median: 3, shoulder: 1, sidewalk: 0, parking: 'none', speedLimit: 33.3, oneWay: false, rank: 5 },
  boulevard: { lanes: 2, laneWidth: 3.3, median: 4, shoulder: 0, sidewalk: 4, parking: 'none', speedLimit: 16.7, oneWay: false, rank: 4 },
  avenue: { lanes: 2, laneWidth: 3.3, median: 1.6, shoulder: 0, sidewalk: 3.5, parking: 'none', speedLimit: 16.7, oneWay: false, rank: 4 },
  street: { lanes: 1, laneWidth: 3.3, median: 0, shoulder: 0, sidewalk: 2.5, parking: 'both', speedLimit: 13.9, oneWay: false, rank: 2 },
  alley: { lanes: 1, laneWidth: 3.8, median: 0, shoulder: 0, sidewalk: 1.4, parking: 'none', speedLimit: 6.9, oneWay: true, rank: 1 },
  bridge: { lanes: 1, laneWidth: 3.5, median: 0, shoulder: 0, sidewalk: 2, parking: 'none', speedLimit: 13.9, oneWay: false, rank: 3 },
  service: { lanes: 1, laneWidth: 4, median: 0, shoulder: 0, sidewalk: 0, parking: 'none', speedLimit: 11.1, oneWay: false, rank: 2 },
});
export const PARKING_WIDTH = 2.2;

const OLD = { laneWidth: 3.1, parking: 'none', sidewalk: 1.8, speedLimit: 8.3, local: true, old: true };
const HILL = { laneWidth: 3.3, parking: 'none', sidewalk: 1.5, speedLimit: 13.9 };
const TRUCK = { lanes: 2, laneWidth: 3.75, speedLimit: 13.9 };

/** z stations shared by Kordon Bulvarı and Palmiye Sokağı: every cross street meets both exactly at a vertex. */
function shoreStations(zMax) {
  const key = [-330, -230, -130, -40, 60, 150, 265, 380, 480, 580, 650].filter((z) => z <= zMax);
  const out = [];
  for (let i = 0; i < key.length - 1; i++) {
    const n = Math.ceil((key[i + 1] - key[i]) / 50);
    for (let k = 0; k < n; k++) out.push(key[i] + ((key[i + 1] - key[i]) * k) / n);
  }
  out.push(key[key.length - 1]);
  return out;
}
export const kordonX = (z) => inlandX(z, KORDON_OFFSET);
export const palmiyeX = (z) => inlandX(z, PALM_OFFSET);

/** Seaward unit normal of the coast at z. */
export function seaNormal(z) {
  const m = (coastX(z + 1) - coastX(z - 1)) * 0.5;
  const l = Math.sqrt(1 + m * m);
  return [-1 / l, m / l];
}

export const FERRY_Z = 380;
export const FERRIS_Z = -180;
export const ROUNDABOUT = Object.freeze({ x: -80, z: 150, radius: 24, name: 'Lodos Meydanı' });
export const CLOCK_SQUARE = Object.freeze({ x0: -330, x1: -262, z0: 320, z1: 380 });

/** The authored plan. rng adds the small irregularities of the old town. */
function authorRoads(rng) {
  const roads = [];
  const R = (name, kind, pts, opts = {}) => { roads.push({ name, kind, pts, ...opts }); };
  const K = kordonX, P = palmiyeX;

  // ---- expressway: southern tunnel → 1 km straight → sweeping curve west → port
  const ring = [[250, 756], [250, -250]];
  for (let i = 1; i <= 8; i++) { const a = (i / 8) * Math.PI * 0.5; ring.push([20 + 230 * Math.cos(a), -250 - 230 * Math.sin(a)]); }
  ring.push([-330, -480]);
  R('Çevre Yolu', 'expressway', ring, { end0: 'tunnel' });

  // ---- shore
  R('Kordon Bulvarı', 'boulevard', shoreStations(650).map((z) => [K(z), z]));
  R('Palmiye Sokağı', 'street', shoreStations(580).map((z) => [P(z), z]), { parking: 'right' });
  R('Fener Köprüsü', 'bridge', [[K(60), 60], [-858, 60]], { end1: 'culdesac' });
  const fn = seaNormal(FERRY_Z);
  R('İskele Yolu', 'service', [[K(FERRY_Z), FERRY_Z], [K(FERRY_Z) + fn[0] * 168, FERRY_Z + fn[1] * 168]], { sidewalk: 2.5, end1: 'pier', speedLimit: 8.3 });

  // ---- avenues
  R('İstasyon Caddesi', 'avenue', [[K(-330), -330], [820, -330]], {
    sections: [{ when: (x) => x > 236, name: 'Demirciler Caddesi', kind: 'street' }],
  });
  R('Körfez Caddesi', 'avenue', [[K(-130), -130], [904, -130]], { end1: 'tunnel' });
  R('Çarşı Caddesi', 'avenue', [[K(150), 150], [-80, 150]]);
  R('Park Caddesi', 'street', [[-80, 150], [160, 150]], { parking: 'right' });
  R('Fener Caddesi', 'avenue', [[K(580), 580], [250, 580]]);
  R('Poyraz Caddesi', 'avenue', [[-80, -600], [-80, 680]]);
  R('Meltem Caddesi', 'avenue', [[-330, -330], [-330, 150]]);
  R('Gümrük Caddesi', 'avenue', [[-330, -330], [-330, -700]]);
  R('İmbat Caddesi', 'avenue', [[-80, 150], [250, 480]]);
  R('Sanayi Caddesi', 'avenue', [[560, -756], [560, 30]], { end0: 'tunnel' });

  // ---- Liman (port): wide truck roads
  R('Liman Yolu', 'service', [[-330, -480], [-660, -480]], TRUCK);
  R('Rıhtım Yolu', 'service', [[K(-330), -330], [-660, -400], [-660, -722]], { ...TRUCK, end1: 'barrier' });
  R('Ambar Yolu', 'service', [[-660, -700], [-330, -700]]);
  R('Konteyner Yolu', 'service', [[-660, -600], [-330, -600]]);
  R('Depo Yolu', 'service', [[-500, -330], [-500, -700]]);

  // ---- Merkez (downtown grid)
  const M = { local: true };
  R('Akasya Sokağı', 'street', [[-440, -330], [-440, -130]], M);
  R('Çınar Sokağı', 'street', [[-205, -330], [-205, 150]], M);
  R('Ihlamur Sokağı', 'street', [[40, -330], [40, 150]], M);
  R('Defne Sokağı', 'street', [[160, -330], [160, 150]], { ...M, parking: 'right' });
  R('Banka Sokağı', 'street', [[K(-230), -230], [160, -230]], M);
  R('Borsa Sokağı', 'street', [[K(-40), -40], [160, -40]], M);
  R('Köprü Sokağı', 'street', [[K(60), 60], [160, 60]], M);
  R('Stadyum Sokağı', 'street', [[150, 380], [150, 580]]);
  R('Marina Yolu', 'street', [[K(650), 650], [-650, 682], [-80, 680]], { parking: 'right' });

  // ---- Eski Çarşı (old town): tight, slightly crooked grid; three lines are one-way alleys
  const tilt = () => rng.range(-5, 5);
  const ALLEY = { local: true, old: true };
  R('İskele Caddesi', 'street', [[K(380), 380], [-80, 380]], { laneWidth: 3.2, parking: 'none', sidewalk: 2.4, speedLimit: 11.1 });
  R('Kumsal Sokağı', 'street', [[K(265), 265], [P(265), 265], [-70, 265 + tilt()]], { ...OLD, trim1: true });
  R('Yakamoz Sokağı', 'street', [[K(480), 480], [P(480), 480], [-70, 480 + tilt()]], { ...OLD, trim1: true });
  R('Bakırcılar Sokağı', 'street', [[-452, 208 + tilt()], [-132, 208 + tilt()]], { ...OLD, trim0: true, trim1: true });
  R('Saat Sokağı', 'street', [[-452, 320], [-132, 320]], { ...OLD, trim0: true, trim1: true });
  R('Kalaycı Geçidi', 'alley', [[-515, 430 + tilt()], [-132, 430 + tilt()]], { ...ALLEY, trim0: true, trim1: true });
  R('Sabuncu Sokağı', 'street', [[-515, 530 + tilt()], [-132, 530 + tilt()]], { ...OLD, trim0: true, trim1: true });
  R('Hancı Sokağı', 'street', [[-505 + tilt(), 370], [-505 + tilt(), 590]], { ...OLD, trim0: true, trim1: true });
  R('Zeytin Sokağı', 'street', [[-442 + tilt(), 198], [-442 + tilt(), 540]], { ...OLD, trim0: true, trim1: true });
  R('Çömlekçi Geçidi', 'alley', [[-386 + tilt(), 198], [-386 + tilt(), 690]], { ...ALLEY, trim0: true, trim1: true });
  R('Kule Sokağı', 'street', [[-330, 150], [-330, 540]], { ...OLD, trim1: true });
  R('Meydan Sokağı', 'street', [[-262, 198], [-262, 590]], { ...OLD, trim0: true, trim1: true });
  R('Sahaf Sokağı', 'street', [[-205, 150], [-205, 540]], { ...OLD, trim1: true });
  R('Bedesten Geçidi', 'alley', [[-142 + tilt(), 690], [-142 + tilt(), 198]], { ...ALLEY, trim0: true, trim1: true });

  // ---- Sanayi (industry)
  R('Otogar Caddesi', 'street', [[-330, -600], [820, -600]], { parking: 'right' });
  R('Dökümcüler Sokağı', 'street', [[400, -600], [400, -130]]);
  R('Tornacılar Sokağı', 'street', [[720, -600], [720, -30]]);
  R('Kaynakçılar Sokağı', 'street', [[820, -600], [820, -130]], { parking: 'right' });
  R('Kalıpçılar Sokağı', 'street', [[400, -470], [820, -470]]);
  R('Marangozlar Sokağı', 'street', [[340, -30], [720, -30]]);
  R('Hurdalık Yolu', 'service', [[160, -600], [160, -705]], { end1: 'culdesac' });
  R('Tank Yolu', 'service', [[720, -600], [720, -705]], { end1: 'culdesac' });

  // ---- Yamaçlar (hillside): curvy two-lane roads
  R('Yamaç Yolu', 'street', [[250, 480], [330, 470], [405, 435], [465, 380], [510, 310], [545, 235], [565, 150], [560, 30]], HILL);
  R('Zeytinlik Yolu', 'street', [[250, 580], [340, 600], [430, 640], [520, 650], [610, 620], [680, 560], [730, 480], [760, 400], [770, 310], [740, 230], [670, 170], [565, 150]], HILL);
  R('Fıstık Sokağı', 'street', [[510, 310], [430, 270], [360, 200], [340, 120], [340, -130]], HILL);
  R('Begonvil Sokağı', 'street', [[465, 380], [540, 440], [600, 520], [610, 620]], HILL);
  R('Mimoza Sokağı', 'street', [[545, 235], [640, 290], [700, 350], [760, 400]], HILL);
  R('Seyir Yolu', 'street', [[680, 560], [750, 600], [810, 650], [852, 692]], { ...HILL, end1: 'culdesac' });
  R('Baron Yolu', 'service', [[770, 310], [830, 330], [862, 384]], { end1: 'culdesac', speedLimit: 8.3 });
  return roads;
}

function resolveProps(road, mx, mz) {
  let name = road.name, kind = road.kind, over = road;
  if (road.sections) for (const s of road.sections) if (s.when(mx, mz)) { name = s.name || name; kind = s.kind || kind; over = { ...road, ...s, lanes: s.lanes, laneWidth: s.laneWidth, median: s.median, sidewalk: s.sidewalk, parking: s.parking, speedLimit: s.speedLimit }; }
  const d = ROAD_KINDS[kind];
  const pick = (k) => (over[k] !== undefined ? over[k] : d[k]);
  const lanes = pick('lanes'), laneWidth = pick('laneWidth'), median = pick('median'), oneWay = pick('oneWay'), parking = pick('parking');
  const strips = parking === 'both' ? 2 : parking === 'none' ? 0 : 1;
  const width = (oneWay ? lanes : lanes * 2) * laneWidth + median + strips * PARKING_WIDTH + 2 * d.shoulder;
  return { name, kind, lanes, laneWidth, median, oneWay, parking, sidewalk: pick('sidewalk'), speedLimit: pick('speedLimit'), width: round2(width), rank: d.rank };
}

/**
 * Builds the graph. Returns { nodes, edges, warnings } with working structures:
 *   node { x, z, edges: number[] (indices into edges), end: string|null }
 *   edge { a, b, road (authored road object), props (resolved class values), alive }
 */
export function buildRoadGraph(rng) {
  const roads = authorRoads(rng);
  const warnings = [];
  const nodes = [];
  const findNode = (x, z, r) => {
    let best = -1, bd = r * r;
    for (let i = 0; i < nodes.length; i++) { const dx = nodes[i].x - x, dz = nodes[i].z - z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = i; } }
    return best;
  };
  const nodeAt = (x, z, r) => {
    let i = findNode(x, z, r);
    if (i < 0) { i = nodes.length; nodes.push({ x, z, edges: [], end: null, uses: 0 }); }
    return i;
  };

  // 1. vertices become nodes; 2. pairwise intersections become cuts
  const cuts = roads.map((road) => road.pts.map((p, i) => ({ p: i, node: nodeAt(p[0], p[1], 2.5) })));
  const segs = [];
  roads.forEach((road, r) => { for (let i = 0; i < road.pts.length - 1; i++) segs.push({ r, i, ax: road.pts[i][0], az: road.pts[i][1], bx: road.pts[i + 1][0], bz: road.pts[i + 1][1] }); });
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    for (let j = i + 1; j < segs.length; j++) {
      const q = segs[j];
      if (s.r === q.r) continue;
      if (Math.max(s.ax, s.bx) < Math.min(q.ax, q.bx) - 2 || Math.max(q.ax, q.bx) < Math.min(s.ax, s.bx) - 2) continue;
      if (Math.max(s.az, s.bz) < Math.min(q.az, q.bz) - 2 || Math.max(q.az, q.bz) < Math.min(s.az, s.bz) - 2) continue;
      const hit = segIntersect(s.ax, s.az, s.bx, s.bz, q.ax, q.az, q.bx, q.bz, 1.5);
      if (!hit) continue;
      // keep the through road straight: take the point from the segment that is cut in its interior
      const interiorS = hit.t > 1e-6 && hit.t < 1 - 1e-6;
      const x = interiorS ? s.ax + (s.bx - s.ax) * hit.t : q.ax + (q.bx - q.ax) * hit.u;
      const z = interiorS ? s.az + (s.bz - s.az) * hit.t : q.az + (q.bz - q.az) * hit.u;
      const n = nodeAt(x, z, 2.5);
      cuts[s.r].push({ p: s.i + hit.t, node: n, cross: true });
      cuts[q.r].push({ p: q.i + hit.u, node: n, cross: true });
    }
  }

  // 3. order cuts along each road, trim overshoot, emit edges
  const edges = [];
  roads.forEach((road, r) => {
    const list = cuts[r].sort((a, b) => a.p - b.p);
    const seq = [];
    for (const c of list) if (!seq.length || seq[seq.length - 1].node !== c.node) seq.push(c);
    // a vertex that coincides with a crossing counts as a crossing
    const crossNodes = new Set(list.filter((c) => c.cross).map((c) => c.node));
    let i0 = 0, i1 = seq.length - 1;
    if (road.trim0) { while (i0 < i1 && !crossNodes.has(seq[i0].node)) i0++; }
    if (road.trim1) { while (i1 > i0 && !crossNodes.has(seq[i1].node)) i1--; }
    if ((road.trim0 || road.trim1) && i1 - i0 < 1) { warnings.push(`road "${road.name}" trimmed away`); return; }
    const ids = [];
    for (let i = i0; i <= i1; i++) ids.push(seq[i].node);
    for (let i = 0; i < ids.length - 1; i++) {
      const a = nodes[ids[i]], b = nodes[ids[i + 1]];
      const props = resolveProps(road, (a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
      const e = { a: ids[i], b: ids[i + 1], road, props, alive: true };
      a.edges.push(edges.length); b.edges.push(edges.length); edges.push(e);
    }
    if (road.end0) nodes[ids[0]].end = road.end0;
    if (road.end1) nodes[ids[ids.length - 1]].end = road.end1;
  });

  // ---- cleanup helpers
  const deg = (n) => nodes[n].edges.length;
  const other = (e, n) => (edges[e].a === n ? edges[e].b : edges[e].a);
  const len = (e) => Math.hypot(nodes[edges[e].a].x - nodes[edges[e].b].x, nodes[edges[e].a].z - nodes[edges[e].b].z);
  const removeEdge = (e) => {
    const ed = edges[e]; if (!ed.alive) return;
    ed.alive = false;
    nodes[ed.a].edges.splice(nodes[ed.a].edges.indexOf(e), 1);
    nodes[ed.b].edges.splice(nodes[ed.b].edges.indexOf(e), 1);
  };
  const dirFrom = (e, n) => { const o = nodes[other(e, n)], c = nodes[n]; const l = Math.hypot(o.x - c.x, o.z - c.z) || 1; return [(o.x - c.x) / l, (o.z - c.z) / l]; };
  const isLocal = (e) => !!edges[e].road.local;
  const isRoundabout = (n) => Math.hypot(nodes[n].x - ROUNDABOUT.x, nodes[n].z - ROUNDABOUT.z) < 3;
  const connected = () => {
    let start = -1, total = 0;
    for (let i = 0; i < nodes.length; i++) if (nodes[i].edges.length) { total++; if (start < 0) start = i; }
    const seen = new Uint8Array(nodes.length); const stack = [start]; seen[start] = 1; let count = 0;
    while (stack.length) { const n = stack.pop(); count++; for (const e of nodes[n].edges) { const o = other(e, n); if (!seen[o]) { seen[o] = 1; stack.push(o); } } }
    return count === total;
  };

  // 4. local grid hygiene: stubby links and acute junctions
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let e = 0; e < edges.length; e++) {
      if (!edges[e].alive || !isLocal(e)) continue;
      if (len(e) < 26 && deg(edges[e].a) >= 3 && deg(edges[e].b) >= 3) { removeEdge(e); changed = true; }
    }
    for (let n = 0; n < nodes.length; n++) {
      const list = nodes[n].edges;
      if (list.length < 2 || isRoundabout(n)) continue;
      let hit = -1;
      for (let i = 0; i < list.length && hit < 0; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const d1 = dirFrom(list[i], n), d2 = dirFrom(list[j], n);
          if (d1[0] * d2[0] + d1[1] * d2[1] < 0.82) continue; // wider than ~35°
          const li = isLocal(list[i]), lj = isLocal(list[j]);
          if (!li && !lj) { if (pass === 0) warnings.push(`acute junction at ${Math.round(nodes[n].x)},${Math.round(nodes[n].z)} (${edges[list[i]].props.name} / ${edges[list[j]].props.name})`); continue; }
          hit = li && lj ? (len(list[i]) < len(list[j]) ? list[i] : list[j]) : (li ? list[i] : list[j]);
          break;
        }
      }
      if (hit >= 0) { removeEdge(hit); changed = true; }
    }
    if (!changed) break;
  }

  // 5. old town: merge a few blocks at random (keeps every node at degree ≥ 2 and the graph connected)
  const sq = CLOCK_SQUARE;
  const nearSquare = (e) => {
    const a = nodes[edges[e].a], b = nodes[edges[e].b], mx = (a.x + b.x) * 0.5, mz = (a.z + b.z) * 0.5;
    return mx > sq.x0 - 8 && mx < sq.x1 + 8 && mz > sq.z0 - 8 && mz < sq.z1 + 8;
  };
  const candidates = [];
  for (let e = 0; e < edges.length; e++) if (edges[e].alive && edges[e].road.old && !nearSquare(e)) candidates.push(e);
  rng.shuffle(candidates);
  let merges = Math.round(candidates.length * 0.14);
  for (const e of candidates) {
    if (merges <= 0) break;
    const ed = edges[e];
    if (deg(ed.a) < 3 || deg(ed.b) < 3) continue;
    removeEdge(e);
    if (connected()) merges--; else { ed.alive = true; nodes[ed.a].edges.push(e); nodes[ed.b].edges.push(e); }
  }

  // 6. prune dangling local tails
  for (let again = true; again;) {
    again = false;
    for (let n = 0; n < nodes.length; n++) {
      if (deg(n) !== 1 || nodes[n].end) continue;
      const e = nodes[n].edges[0];
      if (isLocal(e)) { removeEdge(e); again = true; }
    }
  }

  // 7. dissolve needless degree-2 nodes: collinear continuations and gentle bends that sit right next to a junction
  const sameRoad = (e1, e2) => edges[e1].road === edges[e2].road && edges[e1].props.name === edges[e2].props.name && edges[e1].props.kind === edges[e2].props.kind;
  for (let again = true; again;) {
    again = false;
    for (let n = 0; n < nodes.length; n++) {
      if (deg(n) !== 2 || nodes[n].end) continue;
      const [e1, e2] = nodes[n].edges;
      if (!sameRoad(e1, e2)) continue;
      const d1 = dirFrom(e1, n), d2 = dirFrom(e2, n);
      const cos = -(d1[0] * d2[0] + d1[1] * d2[1]);            // 1 = perfectly straight
      const o1 = other(e1, n), o2 = other(e2, n);
      const nearJunction = (deg(o1) >= 3 && len(e1) < 20) || (deg(o2) >= 3 && len(e2) < 20);
      if (!(cos > 0.9995 || (nearJunction && cos > 0.96))) continue;
      if (o1 === o2 || nodes[o1].edges.some((e) => other(e, o1) === o2)) continue;
      // keep the authored direction: first = the edge that ends at n
      const first = edges[e1].b === n ? e1 : e2, second = first === e1 ? e2 : e1;
      if (edges[first].b !== n || edges[second].a !== n) continue;
      const from = edges[first].a, to = edges[second].b;
      removeEdge(first); removeEdge(second);
      const e = { a: from, b: to, road: edges[first].road, props: edges[first].props, alive: true };
      nodes[from].edges.push(edges.length); nodes[to].edges.push(edges.length); edges.push(e);
      again = true;
    }
  }
  if (!connected()) warnings.push('road graph is not connected');
  return { nodes, edges, roads, warnings };
}
