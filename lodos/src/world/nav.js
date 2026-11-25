// Navigation over the city layout: createNav(layout) → nav. Road graph queries, lanes, A* routing, the pedestrian
// graph, spawn helpers, traffic signals and parking lookups. Pure data + maths (no three.js); uniform spatial grids
// are built once in createNav and every per-frame query is allocation-free.
//
// API (all coordinates in world metres, yaw as in layout.js: yaw 0 faces +Z, forward = (sin yaw, cos yaw))
//   nodes, edges                          the layout's road arrays (ids are indices); node(id), edge(id)
//   nearestNode(x, z) → node
//   nearestRoad(x, z, maxDist = ∞) → { edge, t, x, z, dist, yaw, dirSign } | null          REUSED result object
//       closest point on any road centre line: t = 0..1 from edge.a to edge.b; dirSign = travel direction of the
//       carriageway the query point is on (+1 = a→b; always +1 on one-way roads); yaw = heading of that direction.
//   findPath(from {x,z}, to {x,z}) → [{ x, z }]       A* along road centre lines, one-way streets respected. First point =
//       projection of `from` onto its road, last = projection of `to`; [] when unreachable. Allocates the result only.
//   pathLength(path) → metres
//   laneCount(edge, dirSign) → lanes available in that direction (0 against a one-way street)
//   laneCenter(edge, dirSign, laneIndex, t, out) → out { x, y, z, yaw }   t is ALWAYS measured a→b (0..1), whatever dirSign;
//       lane 0 = next to the centre line / median (one-way: leftmost); yaw = travel heading; y = road surface height
//       (edge.ya → edge.yb; > 0 on the elevated Boğaz Köprüsü and its ramps, equal to layout.heightAt there).
//   nextEdges(nodeId, fromEdgeId) → REUSED array of REUSED records { edge, dirSign, node (far node id), turn, angle }
//       legal exits when arriving at nodeId over fromEdgeId (pass −1 to list every exit). turn: 'straight'|'left'|'right'|'uturn'
//       ('uturn' = back onto fromEdgeId, only listed for two-way roads); angle = signed turn in radians (+ = right).
//       Unpaved edges (edge.unpaved: the Parkur Yolu forest track) are never offered as exits (only as the u-turn back),
//       so traffic / AI cruising never drive in; findPath (GPS) still routes over them.
//   randomLanePoint(near {x,z}, minDist, maxDist, rng) → { edge, dirSign, lane, t, x, y, z, yaw } | null    REUSED object
//       (never on an unpaved edge)
//   randomSidewalkPoint(near {x,z}, minDist, maxDist, rng) → { x, z, yaw, node (nearest walk node id) } | null     REUSED object
//   walkNodes, walkEdges; nearestWalkNode(x, z) → walk node; walkNeighbors(walkNodeId) → REUSED array of walk node ids;
//   walkPath(from {x,z}, to {x,z}) → [{ x, z }]       A* over the pedestrian graph (starts / ends at the nearest walk nodes)
//   signalState(nodeId, edgeId, time) → 'green'|'yellow'|'red'    for traffic ARRIVING at nodeId over edgeId ('green' when unsignalled)
//   signalOf(nodeId) → signal plan | null
//   parkingNear(x, z, radius) → REUSED array of layout.parkingSpots entries
//   rng arguments are core/rng.js RNG instances (next()).
import { buildSegmentGrid, buildPointGrid, segParam } from './layoutGeom.js';
import { signalStateOf } from './layout.js';

/** Binary min-heap of ints keyed by a Float64Array (A* open list). */
function createHeap(capacity, key) {
  const heap = new Int32Array(capacity);
  let size = 0;
  return {
    clear() { size = 0; },
    get size() { return size; },
    push(v) {
      if (size >= heap.length) return;
      let i = size++;
      while (i > 0) { const p = (i - 1) >> 1; if (key[heap[p]] <= key[v]) break; heap[i] = heap[p]; i = p; }
      heap[i] = v;
    },
    pop() {
      const top = heap[0], last = heap[--size];
      let i = 0;
      for (;;) {
        let c = i * 2 + 1; if (c >= size) break;
        if (c + 1 < size && key[heap[c + 1]] < key[heap[c]]) c++;
        if (key[last] <= key[heap[c]]) break;
        heap[i] = heap[c]; i = c;
      }
      heap[i] = last;
      return top;
    },
  };
}

/** Nearest item of a grid (segments or points) by expanding rings of cells. dist2(itemIndex) → squared distance. */
function ringSearch(grid, x, z, maxDist, dist2) {
  const { cell, nx, nz, minX, minZ, maxX, maxZ, cellStart, cells } = grid;
  const fx = (x - minX) / cell, fz = (z - minZ) / cell;
  const cx = fx < 0 ? 0 : fx >= nx ? nx - 1 : Math.floor(fx), cz = fz < 0 ? 0 : fz >= nz ? nz - 1 : Math.floor(fz);
  const ox = x < minX ? minX - x : x > maxX ? x - maxX : 0, oz = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0;
  const outside = Math.hypot(ox, oz);
  let best = -1, bd = maxDist * maxDist;
  const kMax = Math.max(nx, nz);
  for (let k = 0; k <= kMax; k++) {
    const x0 = cx - k, x1 = cx + k, z0 = cz - k, z1 = cz + k;
    for (let gz = z0; gz <= z1; gz++) {
      if (gz < 0 || gz >= nz) continue;
      const edgeRow = gz === z0 || gz === z1;
      for (let gx = x0; gx <= x1; gx += edgeRow ? 1 : (x1 - x0) || 1) {
        if (gx < 0 || gx >= nx) continue;
        const c = gz * nx + gx;
        for (let i = cellStart[c]; i < cellStart[c + 1]; i++) { const d = dist2(cells[i]); if (d < bd) { bd = d; best = cells[i]; } }
      }
    }
    const reach = k * cell - outside;         // everything closer than this has been seen
    if (reach > 0 && (bd <= reach * reach || reach > maxDist)) break;
  }
  return best;
}

export function createNav(layout) {
  const { nodes, edges, parkingSpots, signals } = layout;
  const walkNodes = layout.walk.nodes, walkEdges = layout.walk.edges;
  const edgeGrid = buildSegmentGrid(edges, 50);
  const nodeGrid = buildPointGrid(nodes, 80);
  const walkGrid = buildSegmentGrid(walkEdges, 40);
  const walkNodeGrid = buildPointGrid(walkNodes, 50);
  const parkGrid = buildPointGrid(parkingSpots, 40);
  const signalByNode = new Array(nodes.length).fill(null);
  for (const s of signals) signalByNode[s.node] = s;

  // ---- nearest queries
  let qx = 0, qz = 0;
  const edgeDist2 = (i) => {
    const e = edges[i], t = segParam(qx, qz, e.ax, e.az, e.bx, e.bz);
    const dx = e.ax + (e.bx - e.ax) * t - qx, dz = e.az + (e.bz - e.az) * t - qz;
    return dx * dx + dz * dz;
  };
  const nodeDist2 = (i) => (nodes[i].x - qx) * (nodes[i].x - qx) + (nodes[i].z - qz) * (nodes[i].z - qz);
  const walkEdgeDist2 = (i) => {
    const e = walkEdges[i], t = segParam(qx, qz, e.ax, e.az, e.bx, e.bz);
    const dx = e.ax + (e.bx - e.ax) * t - qx, dz = e.az + (e.bz - e.az) * t - qz;
    return dx * dx + dz * dz;
  };
  const walkNodeDist2 = (i) => (walkNodes[i].x - qx) * (walkNodes[i].x - qx) + (walkNodes[i].z - qz) * (walkNodes[i].z - qz);

  const road = { edge: null, t: 0, x: 0, z: 0, dist: 0, yaw: 0, dirSign: 1 };
  function nearestRoad(x, z, maxDist = Infinity) {
    if (!(x === x) || !(z === z)) return null;
    qx = x; qz = z;
    const i = ringSearch(edgeGrid, x, z, maxDist, edgeDist2);
    if (i < 0) return null;
    const e = edges[i], t = segParam(x, z, e.ax, e.az, e.bx, e.bz);
    road.edge = e; road.t = t;
    road.x = e.ax + (e.bx - e.ax) * t; road.z = e.az + (e.bz - e.az) * t;
    road.dist = Math.hypot(road.x - x, road.z - z);
    const right = (x - road.x) * -e.dirZ + (z - road.z) * e.dirX;
    road.dirSign = e.oneWay || right >= 0 ? 1 : -1;
    road.yaw = Math.atan2(e.dirX * road.dirSign, e.dirZ * road.dirSign);
    return road;
  }
  function nearestNode(x, z) {
    qx = x; qz = z;
    return nodes[ringSearch(nodeGrid, x, z, Infinity, nodeDist2)];
  }
  function nearestWalkNode(x, z) {
    qx = x; qz = z;
    return walkNodes[ringSearch(walkNodeGrid, x, z, Infinity, walkNodeDist2)];
  }

  // ---- lanes
  const laneCount = (edge, dirSign) => (edge.oneWay && dirSign < 0 ? 0 : edge.lanes);
  function laneCenter(edge, dirSign, laneIndex, t, out) {
    const s = dirSign < 0 ? -1 : 1;
    const off = edge.oneWay ? (laneIndex + 0.5 - edge.lanes * 0.5) * edge.laneWidth : edge.median * 0.5 + (laneIndex + 0.5) * edge.laneWidth;
    out.x = edge.ax + (edge.bx - edge.ax) * t - edge.dirZ * s * off;
    out.z = edge.az + (edge.bz - edge.az) * t + edge.dirX * s * off;
    out.yaw = Math.atan2(edge.dirX * s, edge.dirZ * s);
    out.y = (edge.ya || 0) + ((edge.yb || 0) - (edge.ya || 0)) * t;
    return out;
  }

  // ---- junction exits
  const exits = [], exitPool = [];
  function nextEdges(nodeId, fromEdgeId) {
    exits.length = 0;
    const n = nodes[nodeId]; if (!n) return exits;
    const from = fromEdgeId >= 0 ? edges[fromEdgeId] : null;
    let inX = 0, inZ = 0;
    if (from) { const s = from.b === nodeId ? 1 : -1; inX = from.dirX * s; inZ = from.dirZ * s; }
    for (let i = 0; i < n.edges.length; i++) {
      const e = edges[n.edges[i]], sign = e.a === nodeId ? 1 : -1;
      if (e.oneWay && sign < 0) continue;
      if (e.unpaved && e !== from) continue;              // unpaved tracks (Parkur Yolu): no traffic / AI cruising into them
      let rec = exitPool[exits.length]; if (!rec) rec = exitPool[exits.length] = { edge: null, dirSign: 1, node: 0, turn: 'straight', angle: 0 };
      const ox = e.dirX * sign, oz = e.dirZ * sign;
      rec.edge = e; rec.dirSign = sign; rec.node = sign > 0 ? e.b : e.a;
      if (!from) { rec.angle = 0; rec.turn = 'straight'; }
      else if (e === from) { rec.angle = Math.PI; rec.turn = 'uturn'; }
      else {
        rec.angle = Math.atan2(inX * oz - inZ * ox, inX * ox + inZ * oz);
        const a = Math.abs(rec.angle);
        rec.turn = a < 0.61 ? 'straight' : a > 2.75 ? 'uturn' : rec.angle > 0 ? 'right' : 'left';
      }
      exits.push(rec);
    }
    return exits;
  }

  // ---- A* (shared scratch for the road and the walk graph)
  const maxN = Math.max(nodes.length, walkNodes.length);
  const g = new Float64Array(maxN), f = new Float64Array(maxN), came = new Int32Array(maxN), mark = new Int32Array(maxN), closed = new Int32Array(maxN);
  const heap = createHeap(2 * Math.max(edges.length, walkEdges.length) + 8, f);      // one entry per relaxation at most
  let generation = 0;
  const point = (x, z) => ({ x, z });

  function findPath(from, to) {
    const a = nearestRoad(from.x, from.z); if (!a) return [];
    const ea = a.edge, ta = a.t, sx = a.x, sz = a.z;
    const b = nearestRoad(to.x, to.z);
    const eb = b.edge, tb = b.t, tx = b.x, tz = b.z;
    if (ea === eb && (!ea.oneWay || tb >= ta)) return [point(sx, sz), point(tx, tz)];
    generation++; heap.clear();
    const seed = (id, cost) => {
      if (mark[id] === generation && g[id] <= cost) return;
      mark[id] = generation; g[id] = cost; came[id] = -1;
      f[id] = cost + Math.hypot(nodes[id].x - tx, nodes[id].z - tz); heap.push(id);
    };
    seed(ea.b, (1 - ta) * ea.length);
    if (!ea.oneWay) seed(ea.a, ta * ea.length);
    let best = Infinity, bestNode = -1;
    while (heap.size) {
      const n = heap.pop();
      if (closed[n] === generation) continue;
      closed[n] = generation;
      if (f[n] >= best) break;
      // leaving the graph onto the target edge
      if (n === eb.a) { const c = g[n] + tb * eb.length; if (c < best) { best = c; bestNode = n; } }
      if (n === eb.b && !eb.oneWay) { const c = g[n] + (1 - tb) * eb.length; if (c < best) { best = c; bestNode = n; } }
      const list = nodes[n].edges;
      for (let i = 0; i < list.length; i++) {
        const e = edges[list[i]];
        if (e.oneWay && e.a !== n) continue;
        const o = e.a === n ? e.b : e.a, c = g[n] + e.length;
        if (mark[o] === generation && g[o] <= c) continue;
        mark[o] = generation; g[o] = c; came[o] = n;
        f[o] = c + Math.hypot(nodes[o].x - tx, nodes[o].z - tz); heap.push(o);
      }
    }
    if (bestNode < 0) return [];
    const path = [point(tx, tz)];
    for (let n = bestNode; n >= 0; n = came[n]) path.push(point(nodes[n].x, nodes[n].z));
    path.push(point(sx, sz));
    return path.reverse();
  }
  function pathLength(path) {
    let len = 0;
    for (let i = 1; i < path.length; i++) len += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    return len;
  }

  // ---- pedestrians
  const neighbours = [];
  function walkNeighbors(id) {
    neighbours.length = 0;
    const n = walkNodes[id]; if (!n) return neighbours;
    for (let i = 0; i < n.edges.length; i++) { const e = walkEdges[n.edges[i]]; neighbours.push(e.a === id ? e.b : e.a); }
    return neighbours;
  }
  function walkPath(from, to) {
    const s = nearestWalkNode(from.x, from.z), t = nearestWalkNode(to.x, to.z);
    if (!s || !t) return [];
    generation++; heap.clear();
    mark[s.id] = generation; g[s.id] = 0; came[s.id] = -1; f[s.id] = Math.hypot(s.x - t.x, s.z - t.z); heap.push(s.id);
    let found = false;
    while (heap.size) {
      const n = heap.pop();
      if (closed[n] === generation) continue;
      closed[n] = generation;
      if (n === t.id) { found = true; break; }
      const list = walkNodes[n].edges;
      for (let i = 0; i < list.length; i++) {
        const e = walkEdges[list[i]], o = e.a === n ? e.b : e.a;
        const c = g[n] + e.length * (e.kind === 'crossing' ? 1.4 : 1);       // prefer staying on the pavement
        if (mark[o] === generation && g[o] <= c) continue;
        mark[o] = generation; g[o] = c; came[o] = n;
        f[o] = c + Math.hypot(walkNodes[o].x - t.x, walkNodes[o].z - t.z); heap.push(o);
      }
    }
    if (!found) return [];
    const path = [];
    for (let n = t.id; n >= 0; n = came[n]) path.push(point(walkNodes[n].x, walkNodes[n].z));
    return path.reverse();
  }

  // ---- spawn helpers
  const lanePoint = { edge: null, dirSign: 1, lane: 0, t: 0, x: 0, y: 0, z: 0, yaw: 0 };
  function randomLanePoint(near, minDist, maxDist, rng) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const ang = rng.next() * Math.PI * 2, r = Math.sqrt(minDist * minDist + (maxDist * maxDist - minDist * minDist) * rng.next());
      const hit = nearestRoad(near.x + Math.cos(ang) * r, near.z + Math.sin(ang) * r, 40);
      if (!hit) continue;
      if (hit.edge.unpaved) continue;                   // no traffic / police spawns on unpaved tracks
      const e = hit.edge, dirSign = e.oneWay ? 1 : rng.next() < 0.5 ? 1 : -1, lane = Math.floor(rng.next() * e.lanes);
      // stay clear of the junction boxes at both ends
      const m = Math.min(0.5, (nodes[e.a].radius + 6) / e.length);
      const t = hit.t < m ? m : hit.t > 1 - m ? 1 - m : hit.t;
      laneCenter(e, dirSign, lane, t, lanePoint);
      const d = Math.hypot(lanePoint.x - near.x, lanePoint.z - near.z);
      if (d < minDist || d > maxDist) continue;
      lanePoint.edge = e; lanePoint.dirSign = dirSign; lanePoint.lane = lane; lanePoint.t = t;
      return lanePoint;
    }
    return null;
  }
  const walkPoint = { x: 0, z: 0, yaw: 0, node: 0 };
  function randomSidewalkPoint(near, minDist, maxDist, rng) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const ang = rng.next() * Math.PI * 2, r = Math.sqrt(minDist * minDist + (maxDist * maxDist - minDist * minDist) * rng.next());
      qx = near.x + Math.cos(ang) * r; qz = near.z + Math.sin(ang) * r;
      const i = ringSearch(walkGrid, qx, qz, 40, walkEdgeDist2);
      if (i < 0) continue;
      const e = walkEdges[i]; if (e.kind === 'crossing' || e.length < 0.5) continue;
      const t = segParam(qx, qz, e.ax, e.az, e.bx, e.bz);
      const x = e.ax + (e.bx - e.ax) * t, z = e.az + (e.bz - e.az) * t;
      const d = Math.hypot(x - near.x, z - near.z);
      if (d < minDist || d > maxDist) continue;
      const s = rng.next() < 0.5 ? 1 : -1;
      walkPoint.x = x; walkPoint.z = z; walkPoint.yaw = Math.atan2((e.bx - e.ax) * s, (e.bz - e.az) * s); walkPoint.node = t < 0.5 ? e.a : e.b;
      return walkPoint;
    }
    return null;
  }

  // ---- signals + parking
  function signalState(nodeId, edgeId, time) {
    const s = signalByNode[nodeId];
    return s ? signalStateOf(s, edgeId, time) : 'green';
  }
  const spots = [];
  function parkingNear(x, z, radius) {
    spots.length = 0;
    const gr = parkGrid, r2 = radius * radius;
    const x0 = Math.max(0, Math.floor((x - radius - gr.minX) / gr.cell)), x1 = Math.min(gr.nx - 1, Math.floor((x + radius - gr.minX) / gr.cell));
    const z0 = Math.max(0, Math.floor((z - radius - gr.minZ) / gr.cell)), z1 = Math.min(gr.nz - 1, Math.floor((z + radius - gr.minZ) / gr.cell));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const c = cz * gr.nx + cx;
      for (let i = gr.cellStart[c]; i < gr.cellStart[c + 1]; i++) {
        const p = parkingSpots[gr.cells[i]], dx = p.x - x, dz = p.z - z;
        if (dx * dx + dz * dz <= r2) spots.push(p);
      }
    }
    return spots;
  }

  return {
    nodes, edges, walkNodes, walkEdges,
    node: (id) => nodes[id] || null, edge: (id) => edges[id] || null,
    nearestNode, nearestRoad, findPath, pathLength, laneCenter, laneCount, nextEdges,
    randomLanePoint, randomSidewalkPoint, nearestWalkNode, walkNeighbors, walkPath,
    signalState, signalOf: (nodeId) => signalByNode[nodeId] || null, parkingNear,
  };
}
