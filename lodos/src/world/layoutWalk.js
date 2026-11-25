// Derived street furniture data of the Istanbul map: the pedestrian (sidewalk) graph, parking spots, traffic-signal
// plans and city blocks. Used only by world/layout.js (its header documents the resulting schema).
import { round2, pointInRect } from './layoutGeom.js';
import { inlandX, euroInlandX } from './layoutCoast.js';
import { PARKING_WIDTH, ROUNDABOUT } from './layoutRoads.js';
import { PROMENADES } from './layoutCity.js';

const TAU = Math.PI * 2;

/** Rays leaving a node, sorted by atan2(dz, dx): [{ edge, ux, uz, ang }]. */
function raysOf(node, edges) {
  const rays = node.edges.map((id) => {
    const e = edges[id], out = e.a === node.id ? 1 : -1;
    return { edge: e, ux: e.dirX * out, uz: e.dirZ * out, ang: Math.atan2(e.dirZ * out, e.dirX * out) };
  });
  return rays.sort((p, q) => p.ang - q.ang || p.edge.id - q.edge.id);
}

/**
 * Pedestrian graph. One walk node per street corner (the wedge between two neighbouring roads of a junction),
 * sidewalk edges along both sides of every road that has a sidewalk, crossings over each arm of a junction,
 * the seaside promenade, pier decks and paths into squares / parks.
 */
export function buildWalkGraph({ nodes, edges, areas, decks, buildings = [] }) {
  const BC = 48, bhash = new Map();
  for (const b of buildings) { const k = Math.floor(b.x / BC) * 4096 + Math.floor(b.z / BC); let l = bhash.get(k); if (!l) bhash.set(k, (l = [])); l.push(b); }
  const blocked = (ax, az, bx, bz) => {
    for (let k = 1; k < 8; k++) {
      const x = ax + (bx - ax) * k / 8, z = az + (bz - az) * k / 8, cx = Math.floor(x / BC), cz = Math.floor(z / BC);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = bhash.get((cx + i) * 4096 + cz + j); if (l) for (const b of l) if (pointInRect(x, z, b, 0.3)) return true; }
    }
    return false;
  };
  const wn = [], we = [];
  const addNode = (x, z, kind, road) => { wn.push({ id: wn.length, x: round2(x), z: round2(z), kind, road, edges: [] }); return wn.length - 1; };
  const addEdge = (a, b, kind, road, width) => {
    const A = wn[a], B = wn[b];
    if (a === b || A.edges.some((id) => (we[id].a === a ? we[id].b : we[id].a) === b)) return;
    const e = { id: we.length, a, b, ax: A.x, az: A.z, bx: B.x, bz: B.z, length: round2(Math.hypot(B.x - A.x, B.z - A.z)), kind, road, width };
    we.push(e); A.edges.push(e.id); B.edges.push(e.id);
  };
  const walkOffset = (e) => e.width * 0.5 + (e.sidewalk > 0 ? e.sidewalk * 0.5 : 0.8);

  // corners[nodeId][i] = walk node in the wedge between sorted ray i and ray i + 1 (or -1)
  const corners = [], rayIndex = [];
  for (const n of nodes) {
    const rays = raysOf(n, edges), list = [], index = new Map();
    rays.forEach((r, i) => index.set(r.edge.id, i));
    if (rays.length === 1) {
      const r = rays[0], o = walkOffset(r.edge);
      if (r.edge.sidewalk > 0) { list.push(addNode(n.x - r.uz * o, n.z + r.ux * o, 'corner', n.id), addNode(n.x + r.uz * o, n.z - r.ux * o, 'corner', n.id)); }
      else list.push(-1, -1);
    } else {
      for (let i = 0; i < rays.length; i++) {
        const u = rays[i], v = rays[(i + 1) % rays.length];
        if (!(u.edge.sidewalk > 0 || v.edge.sidewalk > 0)) { list.push(-1); continue; }
        const o1 = walkOffset(u.edge), o2 = walkOffset(v.edge);
        let phi = v.ang - u.ang; if (phi <= 0) phi += TAU;
        const sin = Math.sin(phi);
        let px, pz;
        if (phi < Math.PI && sin > 0.3) {
          const s = (o2 + o1 * Math.cos(phi)) / sin;
          px = n.x - u.uz * o1 + u.ux * s; pz = n.z + u.ux * o1 + u.uz * s;
        } else {
          // straight-through or reflex wedge: mitre along the bisector of the two side normals
          let bx = -u.uz + v.uz, bz = u.ux - v.ux;
          const l = Math.hypot(bx, bz);
          if (l < 1e-6) { bx = -u.uz; bz = u.ux; } else { bx /= l; bz /= l; }
          const cos = Math.max(0.55, bx * -u.uz + bz * u.ux);
          const m = Math.max(o1, o2) / cos;
          px = n.x + bx * m; pz = n.z + bz * m;
        }
        // no pavement on the island side of the roundabout ring
        if (n.kind === 'roundabout' && Math.hypot(px - ROUNDABOUT.x, pz - ROUNDABOUT.z) < ROUNDABOUT.radius) { list.push(-1); continue; }
        list.push(addNode(px, pz, 'corner', n.id));
      }
    }
    corners.push(list); rayIndex.push(index);
  }
  // sidewalks along the roads. Where a corner is shared with a wider road it lies off this road's own pavement line:
  // a joint node brings the path back onto it just outside the junction.
  const nodeClear = nodes.map((n) => n.edges.reduce((m, id) => Math.max(m, edges[id].width * 0.5 + edges[id].sidewalk), 0));
  const side = (e, ca, cb, sign) => {
    if (ca < 0 || cb < 0) return;
    const o = walkOffset(e) * sign;
    let from = ca, to = cb;
    const lateral = (w) => (wn[w].x - e.ax) * -e.dirZ + (wn[w].z - e.az) * e.dirX;
    if (Math.abs(lateral(ca) - o) > 1) {
      const s = Math.min(nodeClear[e.a] + 1, e.length * 0.4);
      from = addNode(e.ax + e.dirX * s - e.dirZ * o, e.az + e.dirZ * s + e.dirX * o, 'corner', e.a);
      addEdge(ca, from, 'sidewalk', e.id, e.sidewalk);
    }
    if (Math.abs(lateral(cb) - o) > 1) {
      const s = e.length - Math.min(nodeClear[e.b] + 1, e.length * 0.4);
      to = addNode(e.ax + e.dirX * s - e.dirZ * o, e.az + e.dirZ * s + e.dirX * o, 'corner', e.b);
      addEdge(to, cb, 'sidewalk', e.id, e.sidewalk);
    }
    addEdge(from, to, 'sidewalk', e.id, e.sidewalk);
  };
  for (const e of edges) {
    if (!(e.sidewalk > 0)) continue;
    const ia = rayIndex[e.a].get(e.id), ib = rayIndex[e.b].get(e.id);
    const ca = corners[e.a], cb = corners[e.b], na = ca.length, nb = cb.length;
    // right side of a→b: wedge after the ray at a, wedge before the ray at b
    const rightA = ca[ia], leftA = ca[(ia + na - 1) % na], leftB = cb[ib], rightB = cb[(ib + nb - 1) % nb];
    side(e, rightA, rightB, 1);
    side(e, leftA, leftB, -1);
  }
  // crossings over every arm of a junction; the kerb around dead ends
  for (const n of nodes) {
    const rays = raysOf(n, edges), list = corners[n.id];
    if (rays.length === 1) { if (list[0] >= 0 && n.end !== 'tunnel') addEdge(list[0], list[1], 'path', -1, 2); continue; }
    if (rays.length < 3) continue;
    for (let i = 0; i < rays.length; i++) {
      const a = list[(i + rays.length - 1) % rays.length], b = list[i];
      if (a >= 0 && b >= 0) addEdge(a, b, 'crossing', rays[i].edge.id, 3);
    }
  }
  // helpers for the free-standing parts
  const nearest = (x, z, maxDist, kind) => {
    let best = -1, bd = maxDist * maxDist;
    for (const w of wn) { if (kind && w.kind !== kind) continue; const d = (w.x - x) * (w.x - x) + (w.z - z) * (w.z - z); if (d < bd) { bd = d; best = w.id; } }
    return best;
  };
  // seaside promenades (both shores), tied to the shore roads' seaward sidewalks
  const prom = [];
  for (const [side, z0, z1, w] of PROMENADES) {
    const X = side === 'an' ? inlandX : euroInlandX, mid = w * 0.55;
    let prev = -1;
    for (let z = z0 + 8; z <= z1 - 8; z += 40) {
      const id = addNode(X(z, mid), z, 'promenade', -1);
      if (prev >= 0) addEdge(prev, id, 'promenade', -1, 8);
      prev = id; prom.push(id);
    }
  }
  for (const id of prom) { const c = nearest(wn[id].x, wn[id].z, 30, 'corner'); if (c >= 0 && !blocked(wn[id].x, wn[id].z, wn[c].x, wn[c].z)) addEdge(id, c, 'path', -1, 4); }
  // pier decks: a node at each end of the deck axis, joined to the nearest promenade / corner node and the head
  const pierEnd = (deck, s) => [deck.x + Math.sin(deck.yaw) * deck.d * s, deck.z + Math.cos(deck.yaw) * deck.d * s];
  for (const deck of decks) {
    if (deck.type !== 'pier' || !/_pier$/.test(deck.id)) continue;
    const far = pierEnd(deck, 0.42), nearP = pierEnd(deck, -0.42);
    const f = addNode(far[0], far[1], 'pier', -1), land = addNode(nearP[0], nearP[1], 'pier', -1);
    addEdge(land, f, 'path', -1, 6);
    const head = decks.find((d) => d.id === deck.id.replace(/_pier$/, '_head'));
    if (head) addEdge(f, addNode(head.x + Math.cos(head.yaw) * 12, head.z - Math.sin(head.yaw) * 12, 'pier', -1), 'path', -1, 6);
    let best = -1, bd = 60;
    for (const w of wn) { if (w.kind !== 'promenade' && w.kind !== 'corner') continue; const d = Math.hypot(w.x - wn[land].x, w.z - wn[land].z); if (d < bd) { bd = d; best = w.id; } }
    if (best >= 0) addEdge(land, best, 'path', -1, 6);
  }
  // squares and parks: a centre node with paths to the surrounding corners
  for (const a of areas) {
    if (!(a.type === 'plaza' || a.type === 'park') || a.id === 'roundabout' || a.fill) continue;
    const c = addNode(a.x + (a.type === 'plaza' && a.shape === 'rect' ? 9 : 0), a.z, a.type, -1);
    const r = a.shape === 'rect' ? Math.hypot(a.w, a.d) * 0.5 + 16 : a.radius + 26;
    const near = [];                                   // the 4 nearest corners (ties by id)
    for (const w of wn) {
      if (w.kind !== 'corner') continue;
      const d = Math.hypot(w.x - a.x, w.z - a.z);
      if (near.length === 4 && d >= near[3].d) continue;
      let k = near.length < 4 ? near.length : 3;
      near[k] = { w, d };
      while (k > 0 && near[k - 1].d > near[k].d) { const t = near[k - 1]; near[k - 1] = near[k]; near[k] = t; k--; }
    }
    for (let i = 0; i < near.length; i++) near[i] = near[i].w;
    near.forEach((w, i) => { if ((i < 2 || Math.hypot(w.x - a.x, w.z - a.z) < r) && !blocked(wn[c].x, wn[c].z, w.x, w.z)) addEdge(c, w.id, 'path', -1, 4); });
  }
  // keep the components of both sides
  const comp = new Int32Array(wn.length).fill(-1); const sizes = [];
  for (let s = 0; s < wn.length; s++) {
    if (comp[s] >= 0) continue;
    let count = 0; const stack = [s]; comp[s] = sizes.length;
    while (stack.length) { const k = stack.pop(); count++; for (const id of wn[k].edges) { const o = we[id].a === k ? we[id].b : we[id].a; if (comp[o] < 0) { comp[o] = sizes.length; stack.push(o); } } }
    sizes.push(count);
  }
  const keepComp = sizes.map((n) => n >= 30);              // one graph per side of the strait; tiny islands are dropped
  const remap = new Int32Array(wn.length).fill(-1); const outN = [], outE = [];
  for (const w of wn) if (keepComp[comp[w.id]]) { remap[w.id] = outN.length; outN.push({ ...w, id: outN.length, edges: [] }); }
  for (const e of we) {
    if (remap[e.a] < 0) continue;
    const ne = { ...e, id: outE.length, a: remap[e.a], b: remap[e.b] };
    outN[ne.a].edges.push(ne.id); outN[ne.b].edges.push(ne.id); outE.push(ne);
  }
  let dropped = 0; sizes.forEach((n) => { if (n < 30 && n >= 3) dropped += n; });       // single stray corners are harmless
  return { nodes: outN, edges: outE, dropped };
}

/** Kerb-side spots on roads with a parking strip (in short runs) and marked bays in the parking lots. */
export function buildParking({ edges, nodes, areas, rng }) {
  const spots = [];
  const add = (x, z, yaw, kind, edge, area) => spots.push({ id: spots.length, x: round2(x), z: round2(z), yaw: Math.round(yaw * 10000) / 10000, kind, edge, area });
  for (const e of edges) {
    if (e.parking === 'none') continue;
    const off = e.width * 0.5 - PARKING_WIDTH * 0.5;
    for (const side of [1, -1]) {
      if (!(e.parking === 'both' || (e.parking === 'right') === (side === 1))) continue;
      const s0 = nodes[e.a].radius + 9, s1 = e.length - nodes[e.b].radius - 9;
      let run = 0;
      for (let s = s0; s + 5.6 <= s1; s += 6.2) {
        if (run <= 0) { run = rng.chance(0.2) ? rng.int(2, 5) : -rng.int(2, 5); }
        if (run > 0) { add(e.ax + e.dirX * (s + 2.8) - e.dirZ * side * off, e.az + e.dirZ * (s + 2.8) + e.dirX * side * off, Math.atan2(e.dirX * side, e.dirZ * side), 'kerb', e.id, null); run--; if (run === 0) run = -1; }
        else { run++; }
      }
    }
  }
  for (const a of areas) {
    if (a.type === 'truck_park' && a.kind === 'tir' && a.w >= 24 && a.d >= 20 && rng.chance(0.6)) {   // fill truck parks: a few reserved truck bays
      const n = Math.min(4, Math.floor((a.w - 6) / 4.6)), x0 = -(n - 1) * 2.3;
      for (let i = 0; i < n; i++) { add(a.x + x0 + i * 4.6, a.z - a.d / 2 + 5.2, 0, 'lot', -1, a.id); spots[spots.length - 1].vehicle = 'truck'; }
      continue;
    }
    if (a.type !== 'parking' || a.kind === 'akaryakit') continue;
    const big = a.kind === 'otopark';                                 // neighbourhood car parks of the fill: up to 4 bay rows
    if (a.fill && (a.w < (big ? 20 : 30) || a.d < 18)) continue;     // small neighbourhood lots: no painted bays
    const c = Math.cos(a.yaw), s = Math.sin(a.yaw);
    const cols = Math.min(a.fill ? (big ? 16 : 12) : 999, Math.floor((a.w - 8) / 2.7)), x0 = -(cols - 1) * 1.35;
    // double rows of bays separated by 6.4 m aisles, laid out across the depth
    let row = 0;
    for (let lz = -a.d * 0.5 + 3.6; lz + 2.6 <= a.d * 0.5 - 1; row++) {
      for (let i = 0; i < cols; i++) {
        const lx = x0 + i * 2.7;
        add(a.x + lx * c + lz * s, a.z - lx * s + lz * c, a.yaw + (row % 2 ? Math.PI : 0), 'lot', -1, a.id);
      }
      lz += row % 2 ? 5.4 : 5.2 + 6.4;
      if (a.fill && (!big || row >= 3)) break;                           // neighbourhood lots: one row of bays (car parks ≤ 4)
    }
  }
  return spots;
}

/**
 * Two-phase signal plans. Group 0 = the arms aligned with the junction's main road, group 1 = the cross arms.
 * Timeline within a cycle (seconds, after adding `offset`): g0 green · yellow · all red · g1 green · yellow · all red.
 */
export function buildSignals({ nodes, edges }) {
  const signals = [];
  for (const n of nodes) {
    if (n.kind !== 'junction' || n.edges.length < 3) { n.signal = false; continue; }
    const list = n.edges.map((id) => edges[id]);
    const major = list.filter((e) => e.rank >= 4).length;
    const driveable = list.filter((e) => e.kind !== 'alley' && e.kind !== 'service').length;
    n.signal = major >= 2 && driveable >= 3 && new Set(list.map((e) => e.name)).size >= 2;
    if (!n.signal) continue;
    const main = list.slice().sort((p, q) => q.rank - p.rank || q.width - p.width || p.id - q.id)[0];
    const groups = {};
    for (const e of list) groups[e.id] = Math.abs(e.dirX * main.dirX + e.dirZ * main.dirZ) > 0.8 ? 0 : 1;
    if (!list.some((e) => groups[e.id] === 1)) { n.signal = false; continue; }
    const big = main.kind === 'expressway' || list.length > 3 && major >= 4;
    const green = big ? [20, 14] : [16, 10], yellow = 3, allRed = 1.5;
    signals.push({ node: n.id, cycle: green[0] + green[1] + 2 * (yellow + allRed), offset: round2(((n.x * 0.031 + n.z * 0.017) % 1 + 1) % 1 * 30), green, yellow, allRed, groups });
  }
  return signals;
}

/** City blocks = inner faces of the planar road graph (polygons along road centre lines, spurs removed). */
export function traceBlocks({ nodes, edges, districtAt }) {
  const rays = nodes.map((n) => raysOf(n, edges));
  const pos = nodes.map((n, i) => { const m = new Map(); rays[i].forEach((r, k) => m.set(r.edge.id, k)); return m; });
  const seen = new Uint8Array(edges.length * 2);
  const blocks = [];
  for (let h = 0; h < edges.length * 2; h++) {
    if (seen[h]) continue;
    const loop = []; let cur = h, guard = 0;
    while (!seen[cur] && guard++ < 4000) {
      seen[cur] = 1;
      const e = edges[cur >> 1], from = cur & 1 ? e.b : e.a, to = cur & 1 ? e.a : e.b;
      loop.push(from);
      const list = rays[to], k = pos[to].get(e.id), next = list[(k + list.length - 1) % list.length].edge;
      cur = next.id * 2 + (next.a === to ? 0 : 1);
    }
    // strip out-and-back spurs (dead-end roads inside the block)
    for (let changed = true; changed && loop.length > 2;) {
      changed = false;
      for (let i = 0; i < loop.length; i++) {
        const p = loop[(i + loop.length - 1) % loop.length], q = loop[(i + 1) % loop.length];
        if (p === q) { const j = (i + 1) % loop.length; if (j > i) loop.splice(i, 2); else { loop.splice(i, 1); loop.splice(0, 1); } changed = true; break; }
      }
    }
    if (loop.length < 3) continue;
    let area = 0, cx = 0, cz = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = nodes[loop[i]], q = nodes[loop[(i + 1) % loop.length]], w = p.x * q.z - q.x * p.z;
      area += w; cx += (p.x + q.x) * w; cz += (p.z + q.z) * w;
    }
    area *= 0.5;
    if (area < 300) continue;         // the outer face has the opposite winding
    cx /= 6 * area; cz /= 6 * area;
    blocks.push({ id: blocks.length, nodes: loop, points: loop.map((id) => [nodes[id].x, nodes[id].z]), x: round2(cx), z: round2(cz), area: Math.round(area), district: districtAt(cx, cz).id });
  }
  return blocks;
}
