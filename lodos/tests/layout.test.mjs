// City layout + navigation checks (plain node script):  node tests/layout.test.mjs
// Exits with code 1 when any check fails; prints counts and timings.
import { generateLayout, layoutHash, corridorHalf, signalStateOf } from '../src/world/layout.js';
import { createNav } from '../src/world/nav.js';
import { obbOverlap, circleObbOverlap, pointInRect, pointInPoly } from '../src/world/layoutGeom.js';
import { coastX, euroX, offshore } from '../src/world/layoutCoast.js';
import { ROUNDABOUT, BRIDGE, BRIDGES } from '../src/world/layoutSites.js';
import { RNG } from '../src/core/rng.js';
import { WORLD_SEED } from '../src/core/config.js';

let failed = 0;
const check = (ok, msg) => { if (ok) console.log('  ok   ' + msg); else { failed++; console.log('  FAIL ' + msg); } };
const section = (t) => console.log('\n' + t);

// ---------------------------------------------------------------- generation
section('generation');
generateLayout();                                   // warm-up (JIT)
const times = [];
let layout = null;
for (let i = 0; i < 5; i++) { const t = performance.now(); layout = generateLayout(); times.push(performance.now() - t); }
times.sort((a, b) => a - b);
const second = generateLayout(WORLD_SEED);
check(layoutHash(layout) === layoutHash(second) && JSON.stringify(layout) === JSON.stringify(second, null, 0).replace(/"generationMs":[\d.]+/, `"generationMs":${layout.stats.generationMs}`), `same seed → identical data (hash ${layoutHash(layout)})`);
check(times[0] < 520, `generation takes ${times[0].toFixed(1)} ms best of 5 (< 520 ms for the 51.1 km² square map with ~10k buildings; median ${times[2].toFixed(1)}, max ${times[4].toFixed(1)})`);
check(layout.warnings.length === 0, `self-validation clean${layout.warnings.length ? ': ' + layout.warnings.join(' | ') : ''}`);
for (const seed of [1, 7, 424242]) {
  const other = generateLayout(seed);
  check(other.warnings.length === 0 && layoutHash(other) !== layoutHash(layout), `seed ${seed}: valid and different (${other.stats.buildings} buildings${other.warnings.length ? '; ' + other.warnings.join(' | ') : ''})`);
}
const { nodes, edges, buildings, pois, parkingSpots, signals, walk } = layout;
console.log('  counts', JSON.stringify(layout.stats));
const kinds = {}; for (const e of edges) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
console.log('  edges by kind', JSON.stringify(kinds));
const styles = {}; for (const b of buildings) styles[b.style] = (styles[b.style] || 0) + 1;
console.log('  buildings by style', JSON.stringify(styles));
check(buildings.length >= 1500 && buildings.length <= 12000, `${buildings.length} buildings (1500–12000; the square map adds sea, forest and villages; the vacant-lot fill packs mahalle rows, ≤ 3.8 × the generated ones)`);
check(parkingSpots.length >= 150, `${parkingSpots.length} parking spots (≥ 150)`);

// ---------------------------------------------------------------- road graph
section('road graph');
check(nodes.every((n, i) => n.id === i) && edges.every((e, i) => e.id === i), 'ids are indices');
check(edges.every((e) => nodes[e.a].edges.includes(e.id) && nodes[e.b].edges.includes(e.id) && Math.abs(Math.hypot(e.bx - e.ax, e.bz - e.az) - e.length) < 0.02 && e.length > 6 && e.ya === nodes[e.a].y && e.yb === nodes[e.b].y), 'edges consistent with their nodes (incl. ya / yb), none shorter than 6 m');
check(edges.every((e) => e.oneWay ? Math.abs(e.width - e.lanes * e.laneWidth) < 0.01 : e.width >= 2 * e.lanes * e.laneWidth + e.median - 0.01), 'road widths hold their lanes');
const reach = (start, reverse) => {
  const seen = new Uint8Array(nodes.length); const stack = [start]; seen[start] = 1; let count = 0;
  while (stack.length) { const n = stack.pop(); count++; for (const id of nodes[n].edges) { const e = edges[id]; if (e.oneWay && (e.a === n) === reverse) continue; const o = e.a === n ? e.b : e.a; if (!seen[o]) { seen[o] = 1; stack.push(o); } } }
  return count;
};
const nav = createNav(layout);
const startNode = nav.nearestNode(layout.poi('ferry_pier').x, layout.poi('ferry_pier').z).id;
check(reach(startNode, false) === nodes.length && reach(startNode, true) === nodes.length, `all ${nodes.length} nodes reachable from and to ferry_pier with one-way streets respected (strongly connected)`);
let acute = 0;
for (const n of nodes) for (let i = 0; i < n.edges.length; i++) for (let j = i + 1; j < n.edges.length; j++) {
  const d = (e) => { const s = e.a === n.id ? 1 : -1; return [e.dirX * s, e.dirZ * s]; };
  const p = d(edges[n.edges[i]]), q = d(edges[n.edges[j]]);
  if (p[0] * q[0] + p[1] * q[1] > 0.82) acute++;
}
check(acute === 0, `no junction arms closer than 35° (${acute})`);
let longest = 0; { // longest straight run of one road
  for (const e of edges) { let len = e.length, n = e.b, cur = e; for (let guard = 0; guard < 100; guard++) { const nx = nodes[n].edges.map((id) => edges[id]).find((o) => o !== cur && o.name === cur.name && Math.abs(o.dirX * cur.dirX + o.dirZ * cur.dirZ) > 0.9995); if (!nx) break; len += nx.length; n = nx.a === n ? nx.b : nx.a; cur = nx; } longest = Math.max(longest, len); }
}
check(longest >= 600, `longest straight ${Math.round(longest)} m (≥ 600)`);
check(kinds.expressway > 0 && kinds.avenue > 0 && kinds.boulevard > 0 && kinds.street > 0 && kinds.alley > 0 && kinds.bridge > 0 && nodes.some((n) => n.kind === 'roundabout'), 'road hierarchy complete (expressway, avenues, boulevard, streets, one-way alleys, bridge, roundabout)');
const sideOf = (x, z) => layout.districtAt(x, z).side;
const BNAMES = new Set(BRIDGES.map((b) => b.name));
const crossing = edges.filter((e) => sideOf(e.ax, e.az) !== sideOf(e.bx, e.bz));
check(crossing.length > 0 && crossing.every((e) => BNAMES.has(e.name)) && BRIDGES.every((b) => crossing.some((e) => e.name === b.name)), `the only road links between the two sides are the two suspension bridges (${[...BNAMES].join(', ')})`);
{ // the ring: both bridges lie on one loop of expressway (each link road alone keeps them connected)
  const mid = (b) => nav.nearestNode(b.xm, b.z).id;
  const reachX = (from, to, skip) => { const seen = new Set([from]), st = [from]; while (st.length) { const n = st.pop(); if (n === to) return true; for (const id of nodes[n].edges) { const e = edges[id]; if (e.kind !== 'expressway' || e.name === skip) continue; const o = e.a === n ? e.b : e.a; if (!seen.has(o)) { seen.add(o); st.push(o); } } } return false; };
  const [b1, b2] = layout.bridges;
  check(reachX(mid(b1), mid(b2), 'Hasdal Bağlantı Yolu') && reachX(mid(b1), mid(b2), 'Kavacık Bağlantı Yolu'), 'expressway ring: Çevre Yolu → Boğaz Köprüsü → Kavacık link → Fatih Sultan Mehmet Köprüsü → Hasdal link forms a loop');
}
let wet = 0; for (const e of edges) for (let k = 0; k <= 4; k++) if (layout.isWater(e.ax + (e.bx - e.ax) * k / 4, e.az + (e.bz - e.az) * k / 4)) wet++;
check(wet === 0, `no road sample point in open water (${wet})`);

// ---------------------------------------------------------------- buildings
section('buildings');
let roadHits = 0, pairHits = 0, wetB = 0, outside = 0;
const axis = (b) => [Math.cos(b.yaw), -Math.sin(b.yaw)];
for (const b of buildings) {
  const [ux, uz] = axis(b);
  for (const e of edges) {
    if (obbOverlap(b.x, b.z, ux, uz, b.w / 2, b.d / 2, (e.ax + e.bx) / 2, (e.az + e.bz) / 2, e.dirX, e.dirZ, e.length / 2, corridorHalf(e))) roadHits++;
    else if (circleObbOverlap(e.ax, e.az, corridorHalf(e), b.x, b.z, ux, uz, b.w / 2, b.d / 2) || circleObbOverlap(e.bx, e.bz, corridorHalf(e), b.x, b.z, ux, uz, b.w / 2, b.d / 2)) roadHits++;
  }
  for (const [sx, sz] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const x = b.x + sx * b.w / 2 * ux + sz * b.d / 2 * uz, z = b.z + sx * b.w / 2 * uz - sz * b.d / 2 * ux;
    if (layout.isWater(x, z) || layout.heightAt(x, z) !== 0) wetB++;
    if (x < layout.bounds.minX || x > layout.bounds.maxX || z < layout.bounds.minZ || z > layout.bounds.maxZ) outside++;
  }
}
for (let i = 0; i < buildings.length; i++) for (let j = i + 1; j < buildings.length; j++) {
  const a = buildings[i], b = buildings[j];
  if (Math.abs(a.x - b.x) > 120 || Math.abs(a.z - b.z) > 120) continue;
  const [ux, uz] = axis(a), [vx, vz] = axis(b);
  if (obbOverlap(a.x, a.z, ux, uz, a.w / 2, a.d / 2, b.x, b.z, vx, vz, b.w / 2, b.d / 2, -0.02)) pairHits++;
}
check(roadHits === 0, `no building touches a road corridor (${roadHits})`);
check(pairHits === 0, `no two buildings overlap (${pairHits})`);
check(wetB === 0 && outside === 0, `no building on the beach, in the sea or outside the bounds (${wetB}, ${outside})`);
check(buildings.every((b) => layout.districtAt(b.x, b.z).id === b.district && b.height > 2 && b.floors >= 1 && b.w >= 8 && b.d >= 8), 'building records sane');
const towers = buildings.filter((b) => b.style === 'tower');
check(towers.length >= 20 && towers.every((b) => b.height >= 40 && b.height <= 140 && b.district === 'merkez' && ['levent', 'atasehir'].includes(layout.districtAt(b.x, b.z).key)) && towers.some((b) => layout.districtAt(b.x, b.z).key === 'atasehir'), `${towers.length} towers, 40–140 m, all in Levent / Ataşehir (tallest ${Math.max(...towers.map((b) => b.height))} m)`);
check(buildings.filter((b) => b.district === 'eski_carsi').every((b) => b.floors >= 2 && b.floors <= 4), 'old town is 2–4 storeys');
let lmHits = 0; for (const l of layout.landmarks) for (const b of buildings) { const [ux, uz] = axis(b); if (circleObbOverlap(l.x, l.z, l.radius, b.x, b.z, ux, uz, b.w / 2, b.d / 2)) lmHits++; }
check(lmHits === 0, `no building inside a landmark footprint (${lmHits})`);

// ---------------------------------------------------------------- POIs + routing
section('POIs and routing');
const need = ['ferry_pier', 'garage', 'safehouse', 'hospital', 'police_station', 'gun_shop', 'respray', 'marina_workshop', 'baron_villa', 'port_gate', 'warehouse_13', 'container_yard',
  'hospital_2', 'gun_shop_2', 'burger_shop_1', 'burger_shop_2', 'burger_shop_3', 'clothing_store_1', 'clothing_store_2',
  'lighthouse', 'clock_square', 'scrapyard', 'stadium_or_terminal', 'beach_club', 'viewpoint', 'expressway_start', 'expressway_end',
  ...Array.from({ length: 12 }, (_, i) => `package_${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `race_${i + 1}`)];
check(need.every((n) => layout.poi(n)), `all ${need.length} required POIs exist (${pois.length} total)`);
check(pois.every((p) => p.label && !layout.isWater(p.x, p.z) && layout.districtAt(p.x, p.z).id === p.district && !buildings.some((b) => pointInRect(p.x, p.z, b))), 'POIs are labelled, dry and outside buildings');
check(pois.filter((p) => p.edge >= 0).every((p) => { const e = edges[p.edge]; return layout.isRoad(p.x, p.z) && Math.abs(Math.abs(Math.sin(p.yaw) * e.dirX + Math.cos(p.yaw) * e.dirZ) - 1) < 1e-3; }), 'driving POIs sit on the carriageway with yaw along the road');
check(['garage', 'safehouse', 'hospital', 'hospital_2', 'police_station', 'gun_shop', 'gun_shop_2', 'burger_shop_1', 'burger_shop_2', 'burger_shop_3', 'clothing_store_1', 'clothing_store_2', 'respray', 'marina_workshop', 'baron_villa', 'warehouse_13', 'beach_club'].every((n) => layout.poi(n).building >= 0 && buildings[layout.poi(n).building].poi === n), 'place POIs own a building');
{ const sides = {}; for (const p of pois) if (p.type !== 'package') sides[sideOf(p.x, p.z)] = (sides[sideOf(p.x, p.z)] || 0) + 1; check(sides.avrupa >= 12 && sides.anadolu >= 12, `POIs on both sides of the strait ${JSON.stringify(sides)}`); }
let pairs = 0, bad = 0, worst = 0; const tA = performance.now();
for (const a of pois) for (const b of pois) {
  if (a === b) continue;
  const path = nav.findPath(a, b); pairs++;
  if (path.length < 2) { bad++; continue; }
  const len = nav.pathLength(path), direct = Math.hypot(path[0].x - path[path.length - 1].x, path[0].z - path[path.length - 1].z);
  if (len < direct - 0.01 || !path.every((p) => p.x === p.x && p.z === p.z)) bad++;
  worst = Math.max(worst, len);
}
const tPath = (performance.now() - tA) / pairs * 1000;
check(bad === 0, `findPath works between all ${pairs} POI pairs (${tPath.toFixed(0)} µs/path, longest route ${Math.round(worst)} m)`);
{ // routes follow the graph and never drive against a one-way street
  const rng = new RNG(5); let wrong = 0, offRoad = 0;
  for (let i = 0; i < 300; i++) {
    const B = layout.bounds, rp = () => ({ x: rng.range(B.minX + 50, B.maxX - 50), z: rng.range(B.minZ + 50, B.maxZ - 50) });
    const path = nav.findPath(rp(), rp());
    for (let k = 1; k < path.length; k++) {
      const mx = (path[k].x + path[k - 1].x) / 2, mz = (path[k].z + path[k - 1].z) / 2, hit = nav.nearestRoad(mx, mz);
      if (hit.dist > 0.5) offRoad++;
      else if (hit.edge.oneWay && (path[k].x - path[k - 1].x) * hit.edge.dirX + (path[k].z - path[k - 1].z) * hit.edge.dirZ < -0.01) wrong++;
    }
  }
  check(wrong === 0 && offRoad === 0, `300 random routes stay on road centre lines and obey one-way streets (${offRoad} off road, ${wrong} wrong way)`);
}

// ---------------------------------------------------------------- nav queries
section('nav queries');
{
  const B = layout.bounds, rng = new RNG(99), pts = []; for (let i = 0; i < 2000; i++) pts.push([rng.range(B.minX + 40, B.maxX - 40), rng.range(B.minZ + 40, B.maxZ - 40)]);
  let mism = 0, maxD = 0;
  for (const [x, z] of pts) {
    const hit = nav.nearestRoad(x, z);
    let bd = Infinity; for (const e of edges) { const l2 = e.length * e.length; let t = ((x - e.ax) * (e.bx - e.ax) + (z - e.az) * (e.bz - e.az)) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; bd = Math.min(bd, Math.hypot(e.ax + (e.bx - e.ax) * t - x, e.az + (e.bz - e.az) * t - z)); }
    if (!hit || Math.abs(hit.dist - bd) > 0.02 || !(hit.t >= 0 && hit.t <= 1)) mism++;
    maxD = Math.max(maxD, bd);
  }
  for (let r = 0; r < 20; r++) for (const [x, z] of pts) nav.nearestRoad(x, z);
  const t = performance.now(); for (let r = 0; r < 50; r++) for (const [x, z] of pts) nav.nearestRoad(x, z);
  const us = (performance.now() - t) / (50 * pts.length) * 1000;
  check(mism === 0, `nearestRoad equals brute force for 2000 random points (farthest ${Math.round(maxD)} m) — ${us.toFixed(2)} µs/op`);
  check(nav.nearestRoad(0, 0, 0.001) === null || nav.nearestRoad(0, 0, 0.001).dist <= 0.001, 'nearestRoad honours maxDist');
  let nodeBad = 0; for (const [x, z] of pts.slice(0, 500)) { let bd = Infinity, bi = -1; for (const n of nodes) { const d = Math.hypot(n.x - x, n.z - z); if (d < bd) { bd = d; bi = n.id; } } if (Math.abs(Math.hypot(nav.nearestNode(x, z).x - x, nav.nearestNode(x, z).z - z) - bd) > 1e-6) nodeBad++; }
  check(nodeBad === 0, 'nearestNode equals brute force');
}
{
  const out = { x: 0, z: 0, yaw: 0 }; let bad2 = 0;
  for (const e of edges) for (const dir of [1, -1]) for (let lane = 0; lane < nav.laneCount(e, dir); lane++) {
    nav.laneCenter(e, dir, lane, 0.5, out);
    const side = (out.x - (e.ax + e.bx) / 2) * -e.dirZ * dir + (out.z - (e.az + e.bz) / 2) * e.dirX * dir;      // + = right of travel
    if (!layout.isRoad(out.x, out.z) && !layout.isWater(out.x, out.z)) bad2++;
    if (!e.oneWay && side <= 0) bad2++;
    if (Math.abs(Math.sin(out.yaw) - e.dirX * dir) > 1e-6) bad2++;
  }
  check(bad2 === 0, 'every lane centre lies on its carriageway, right of the centre line, heading along the travel direction');
  check(edges.filter((e) => e.oneWay).every((e) => nav.laneCount(e, -1) === 0 && nav.laneCount(e, 1) === e.lanes), 'laneCount is 0 against one-way streets');
  let exitsBad = 0, turns = {};
  for (const n of nodes) for (const id of n.edges) {
    const from = edges[id]; if (from.oneWay && from.b !== n.id) continue;
    const list = nav.nextEdges(n.id, id);
    if (n.kind !== 'end' && list.filter((x) => x.turn !== 'uturn').length === 0) exitsBad++;
    for (const x of list) { turns[x.turn] = (turns[x.turn] || 0) + 1; if (x.edge.oneWay && x.dirSign < 0) exitsBad++; if ((x.dirSign > 0 ? x.edge.a : x.edge.b) !== n.id) exitsBad++; }
  }
  check(exitsBad === 0, `nextEdges always offers a legal exit (${JSON.stringify(turns)})`);
  const rb = nodes.find((n) => n.kind === 'roundabout');
  const ringIn = rb.edges.map((id) => edges[id]).find((e) => e.ring && e.b === rb.id);
  check(nav.nextEdges(rb.id, ringIn.id).every((x) => x.turn !== 'uturn') && edges.filter((e) => e.ring).every((e) => (e.ax - ROUNDABOUT.x) * e.dirZ - (e.az - ROUNDABOUT.z) * e.dirX < 0), 'roundabout ring is one-way with the island on the left');
}
{
  const rng = new RNG(3); let lane = 0, walkN = 0, badS = 0;
  const centre = { x: -560, z: -200 };
  for (let i = 0; i < 500; i++) {
    const p = nav.randomLanePoint(centre, 60, 220, rng);
    if (p) { lane++; const d = Math.hypot(p.x - centre.x, p.z - centre.z); if (d < 60 || d > 220 || !layout.isRoad(p.x, p.z) || nav.laneCount(p.edge, p.dirSign) <= p.lane) badS++; }
    const w = nav.randomSidewalkPoint(centre, 20, 150, rng);
    if (w) { walkN++; const d = Math.hypot(w.x - centre.x, w.z - centre.z); if (d < 20 || d > 150 || layout.isRoad(w.x, w.z) || !walk.nodes[w.node]) badS++; }
  }
  check(lane > 400 && walkN > 400 && badS === 0, `spawn helpers: ${lane}/500 lane points, ${walkN}/500 sidewalk points, all valid`);
  check(nav.randomLanePoint({ x: -20, z: 100 }, 5, 30, rng) === null, 'randomLanePoint returns null far out at sea');
}
check(parkingSpots.every((p) => !layout.isWater(p.x, p.z) && !buildings.some((b) => pointInRect(p.x, p.z, b, 0.5)) && (p.kind === 'kerb' ? layout.isRoad(p.x, p.z) : !layout.isRoad(p.x, p.z))), 'parking spots: kerb spots on the carriageway edge, lot spots off the road, none inside buildings');
{
  const near = nav.parkingNear(-560, -200, 150).length; let brute = 0; for (const p of parkingSpots) if (Math.hypot(p.x + 560, p.z + 200) <= 150) brute++;
  check(near === brute && near > 0, `parkingNear matches brute force (${near} spots within 150 m of the centre)`);
}

// ---------------------------------------------------------------- signals
section('signals');
{
  let conflict = 0, noGreen = 0;
  for (const s of signals) {
    const ids = Object.keys(s.groups).map(Number); let g0 = 0, g1 = 0;
    for (let t = 0; t < s.cycle; t += 0.25) {
      const states = ids.map((id) => nav.signalState(s.node, id, t));
      const open = new Set(ids.filter((_, i) => states[i] !== 'red').map((id) => s.groups[id]));
      if (open.size > 1) conflict++;
      if (open.has(0)) g0++; if (open.has(1)) g1++;
      if (nav.signalState(s.node, ids[0], t) !== signalStateOf(s, ids[0], t + s.cycle * 3)) conflict++;
    }
    if (!g0 || !g1 || !ids.some((id) => s.groups[id] === 0) || !ids.some((id) => s.groups[id] === 1)) noGreen++;
    if (!nodes[s.node].signal) conflict++;
  }
  check(conflict === 0 && noGreen === 0, `${signals.length} signal plans: both phases get green, never at the same time, periodic`);
  check(nav.signalState(nodes.find((n) => !n.signal).id, 0, 12) === 'green', 'unsignalled junctions read green');
}

// ---------------------------------------------------------------- pedestrians
section('pedestrian graph');
{
  const comp = new Int32Array(walk.nodes.length).fill(-1); const compSide = [];
  for (let s0 = 0; s0 < walk.nodes.length; s0++) {
    if (comp[s0] >= 0) continue;
    const id = compSide.length, stack = [s0]; comp[s0] = id; compSide.push(sideOf(walk.nodes[s0].x, walk.nodes[s0].z));
    while (stack.length) { const n = stack.pop(); for (const o of nav.walkNeighbors(n)) if (comp[o] < 0) { comp[o] = id; stack.push(o); } }
  }
  check(compSide.length === 2 && compSide[0] !== compSide[1] && walk.nodes.every((w) => compSide[comp[w.id]] === sideOf(w.x, w.z)), `sidewalk graph: one connected graph per side (${walk.nodes.length} nodes, ${walk.edges.length} edges, ${compSide.length} components)`);
  check(walk.edges.every((e) => { for (let k = 0; k <= 8; k++) { const x = e.ax + (e.bx - e.ax) * k / 8, z = e.az + (e.bz - e.az) * k / 8; for (const br of layout.bridges) if (x > br.ax && x < br.bx && Math.abs(z - br.z) < br.half + 1) return false; } return true; }), 'no walkway passes under the elevated bridges / ramps');
  let inRoad = 0, inBuilding = 0, wetW = 0, long = 0;
  for (const e of walk.edges) {
    if (e.length > 400) long++;
    for (let k = 1; k < 8; k++) {
      const x = e.ax + (e.bx - e.ax) * k / 8, z = e.az + (e.bz - e.az) * k / 8;
      if (layout.isWater(x, z)) wetW++;
      if (e.kind === 'sidewalk' && layout.isRoad(x, z)) inRoad++;
      if (e.kind !== 'crossing' && buildings.some((b) => pointInRect(x, z, b))) inBuilding++;
    }
  }
  check(wetW === 0 && inBuilding === 0, `walk edges stay dry and outside buildings (${wetW}, ${inBuilding})`);
  check(inRoad === 0, `sidewalk edges stay off the carriageway (${inRoad} sample points on asphalt)`);
  const p = nav.walkPath(layout.poi('ferry_pier'), layout.poi('viewpoint'));
  check(p.length > 5, `walkPath ferry_pier → viewpoint: ${p.length} points, ${Math.round(nav.pathLength(p))} m`);
  const kindsW = {}; for (const e of walk.edges) kindsW[e.kind] = (kindsW[e.kind] || 0) + 1;
  console.log('  walk edges by kind', JSON.stringify(kindsW));
}

// ---------------------------------------------------------------- terrain
section('coast and terrain');
{
  const onDeck = (x, z) => layout.decks.some((d) => pointInRect(x, z, d, 0.6));
  let jump = 0, maxStep = 0;
  for (let z = 612; z <= 672; z += 6) {                                            // the Moda beach (Anatolian shore)
    const x0 = coastX(z); let prev = layout.heightAt(x0 + 80, z);
    for (let d = 80; d >= -120; d -= 0.5) {
      if (onDeck(x0 + d, z)) { prev = null; continue; }
      const h = layout.heightAt(x0 + d, z);
      if (prev !== null) { const step = Math.abs(h - prev); maxStep = Math.max(maxStep, step); if (step > 0.12) jump++; }
      prev = h;
    }
  }
  check(jump === 0, `Moda beach profile continuous (largest step over 0.5 m: ${maxStep.toFixed(3)} m)`);
  const zb = 640, x0 = coastX(zb), n = Math.hypot(1, (coastX(zb + 1) - coastX(zb - 1)) / 2);
  check(Math.abs(layout.heightAt(x0, zb) + 0.5) < 0.02 && Math.abs(layout.heightAt(x0 - 45 * n, zb) + 3) < 0.08 && layout.heightAt(x0 - 150, zb) <= -4 && layout.heightAt(x0 + 40, zb) === 0, 'beach: waterline at −0.5, −3 at 45 m offshore, sea bed −4 and deeper, flat inland');
  check(layout.heightAt(coastX(-100) + 1, -100) === 0 && layout.heightAt(coastX(-100) - 1, -100) === -4 && layout.heightAt(euroX(-100) - 1, -100) === 0 && layout.heightAt(euroX(-100) + 1, -100) === -4, 'quay walls (rıhtım) on both shores of the strait');
  let wrong = 0; const rng = new RNG(11), BB = layout.bounds;
  for (let i = 0; i < 4000; i++) {
    const x = rng.range(BB.minX + 10, BB.maxX - 10), z = rng.range(BB.minZ + 10, BB.maxZ - 10), u = offshore(x, z), w = layout.isWater(x, z), depth = layout.waterDepthAt(x, z);
    if (w !== depth > 0) wrong++;
    if (w && layout.surfaceAt(x, z) !== 'water') wrong++;
    if (u < -2 && w) wrong++;                                                       // inland is never water
    if (u > 2 && !w && layout.heightAt(x, z) < -0.5) wrong++;                     // at sea: water unless islet / deck / bridge
    if (w && Math.abs(depth - (-0.5 - layout.heightAt(x, z))) > 1e-9) wrong++;
    if (!layout.relief.inside(x, z) && layout.isSea(x, z) !== (layout.groundAt(x, z) < -0.5)) wrong++;   // (the off-road relief dips are dry land)
  }
  check(wrong === 0, 'isWater / waterDepthAt / surfaceAt / isSea agree with the coastline for 4000 random points');
  const c = layout.coast.coastline, ce = layout.coast.euroCoastline;
  const inB = (x, z) => x > BB.minX && x < BB.maxX && z > BB.minZ && z < BB.maxZ;
  check(c.length > 200 && c.every(([x, z]) => Math.abs(offshore(x, z)) < 2.5) && c.some(([x, z]) => z > 900 && x > 1200), `Anatolian coastline polyline (strait bank + Marmara coast to Bostancı, ${c.length} points) follows the waterline`);
  check(c.filter(([x, z]) => inB(x, z) && !layout.bridges.some((br) => x > br.ax && x < br.bx && Math.abs(z - br.z) < br.half + 4)).every(([x, z]) => {
    const e = 1, gx = offshore(x + e, z) - offshore(x - e, z), gz = offshore(x, z + e) - offshore(x, z - e), l = Math.hypot(gx, gz) || 1, nx = gx / l * 4, nz = gz / l * 4;
    return (onDeck(x + nx, z + nz) || layout.isWater(x + nx, z + nz)) && !layout.isWater(x - nx, z - nz);
  }), 'Anatolian coastline separates water from land');
  check(ce.length > 50 && ce.every(([x, z]) => Math.abs(offshore(x, z)) < 2.5), `European coastline polyline (incl. Haliç and Marmara, ${ce.length} points) follows the waterline`);
  const surf = {}; for (let i = 0; i < 20000; i++) { const s = layout.surfaceAt(rng.range(BB.minX + 10, BB.maxX - 10), rng.range(BB.minZ + 10, BB.maxZ - 10)); surf[s] = (surf[s] || 0) + 1; }
  check(['asphalt', 'sidewalk', 'grass', 'sand', 'dirt', 'water'].every((s) => surf[s] > 0) && Object.keys(surf).length === 6, `surfaceAt covers exactly the six surfaces ${JSON.stringify(surf)}`);
  check(layout.heightAt(NaN, 0) === 0 && layout.isWater(NaN, NaN) === false && layout.districtAt(1e9, 1e9).id.length > 0 && nav.nearestRoad(NaN, 0) === null, 'NaN / far inputs are harmless');
  const lh = layout.poi('lighthouse'), fp = layout.poi('ferry_pier'), cw = layout.decks.find((d) => d.id === 'causeway'), gb = layout.decks.find((d) => d.id === 'galata_bridge');
  check(layout.heightAt(lh.x, lh.z) === 0 && layout.heightAt(fp.x, fp.z) === 0 && layout.heightAt(cw.x, cw.z) === 0 && layout.isWater(cw.x, cw.z + 12) && layout.heightAt(gb.x, gb.z) === 0 && layout.isWater(gb.x + 15, gb.z), 'Kız Kulesi causeway, Galata Köprüsü and the ferry pier are drivable at y = 0 above the water');
  const mm = layout.getMinimapData();
  check(mm.roads.length === edges.length && mm.blocks.length === buildings.length && mm.water.length === 1 && mm.landmarks.length === layout.landmarks.filter((l) => l.type !== 'pylon' && l.type !== 'wind_turbine').length && mm === layout.getMinimapData(), 'getMinimapData shape');
  const ids = new Set(['merkez', 'eski_carsi', 'kordon', 'liman', 'sanayi', 'yamaclar']); const used = new Set(buildings.map((b) => b.district));
  check([...ids].every((d) => used.has(d)), 'all six district types have buildings');
  const keys = new Set(buildings.map((b) => layout.districtAt(b.x, b.z).key));
  check(layout.districts.every((d) => keys.has(d.id) && ids.has(d.type)) && layout.districts.length >= 14, `${layout.districts.length} named districts, each with buildings`);
}

// ---------------------------------------------------------------- the two suspension bridges
section('Boğaz Köprüsü + Fatih Sultan Mehmet Köprüsü');
{
  check(layout.bridges.length === 2 && layout.bridges.every((br, i) => Math.abs(br.ax - BRIDGES[i].footW) < 0.01 && br.towers.length === 2 && br.name === BRIDGES[i].name) && Math.abs(layout.bridges[0].ax - BRIDGE.footW) < 0.01 && layout.landmarks.filter((l) => l.type === 'bridge_tower').length === 4 && layout.landmarks.filter((l) => l.type === 'bridge_anchor').length === 4, 'two bridge records + 4 tower and 4 anchorage landmarks');
  for (const br of layout.bridges) {
    const el = edges.filter((e) => (e.ya > 0 || e.yb > 0) && Math.abs(e.az - br.z) < 1);
    const mid = layout.heightAt(br.xm, br.z), grade = Math.max(...el.map((e) => Math.abs(e.yb - e.ya) / e.length));
    check(Math.abs(mid - 27) < 0.01 && !layout.isWater(br.xm, br.z) && layout.isWater(br.xm, br.z + br.half + 3) && layout.surfaceAt(br.xm, br.z) === 'asphalt', `${br.name}: deck 27 m above the strait at mid-span, dry on the deck, water beside it`);
    check(el.length > 20 && grade <= 0.06 && el.every((e) => e.kind === 'expressway' && nodes[e.a].edges.length === 2 && nodes[e.b].edges.length === 2 || nodes[e.a].y === 0 || nodes[e.b].y === 0), `${br.name}: ${el.length} elevated edges, max grade ${(grade * 100).toFixed(2)} % (≤ 6 %), bends only`);
    let err = 0;
    for (const e of el) for (let k = 0; k <= 10; k++) { const t = k / 10, x = e.ax + (e.bx - e.ax) * t, z = e.az + (e.bz - e.az) * t; err = Math.max(err, Math.abs(layout.heightAt(x, z) - (e.ya + (e.yb - e.ya) * t))); }
    check(err < 0.01, `${br.name}: heightAt follows the deck profile exactly (max error ${err.toFixed(4)} m)`);
    const out = { x: 0, y: 0, z: 0, yaw: 0 }; let lerr = 0;
    for (const e of el) for (const dir of [1, -1]) for (let lane = 0; lane < nav.laneCount(e, dir); lane++) { nav.laneCenter(e, dir, lane, 0.3, out); lerr = Math.max(lerr, Math.abs(out.y - layout.heightAt(out.x, out.z))); }
    check(lerr < 0.01, `${br.name}: nav.laneCenter returns the deck height on every bridge lane (max error ${lerr.toFixed(4)} m)`);
  }
  const over = (p, br) => p.some((q) => Math.abs(q.z - br.z) < 15 && q.x > br.mainSpan[0] && q.x < br.mainSpan[1]);
  const [b1, b2] = layout.bridges;
  const p = nav.findPath(layout.poi('ferry_pier'), layout.poi('garage'));
  check(p.length > 2 && over(p, b1), `ferry_pier → garage routes over the Boğaz Köprüsü (${Math.round(nav.pathLength(p))} m)`);
  const q = nav.findPath(layout.poi('hospital_3'), layout.poi('police_station_2'));
  check(q.length > 2 && over(q, b2) && !over(q, b1), `hospital_3 (Sarıyer) → police_station_2 (Kandilli) routes over the Fatih Sultan Mehmet Köprüsü (${Math.round(nav.pathLength(q))} m)`);
}

// ---------------------------------------------------------------- the enlarged map
section('enlarged map');
{
  const B = layout.bounds, area = (B.maxX - B.minX) * (B.maxZ - B.minZ) / 1e6;
  check(B.maxX - B.minX === B.maxZ - B.minZ && area >= 40 && area <= 52 && B.minX === -3800 && B.maxX === 3350 && B.minZ <= -1400 && B.maxZ >= 1100, `square playable area ${area.toFixed(2)} km² (${(B.maxX - B.minX)} × ${(B.maxZ - B.minZ)} m, contains the 7150 × 2500 m third map)`);
  const forts = layout.landmarks.filter((l) => l.type === 'fortress');
  check(forts.length === 2 && forts.some((f) => f.name === 'Rumeli Hisarı' && sideOf(f.x, f.z) === 'avrupa') && forts.some((f) => f.name === 'Anadolu Hisarı' && sideOf(f.x, f.z) === 'anadolu') && forts.every((f) => !layout.isWater(f.x, f.z)), 'Rumeli Hisarı (Avrupa) and Anadolu Hisarı (Anadolu) stand on dry land');
  check(layout.landmarks.some((l) => l.type === 'lighthouse' && l.name === 'Fenerbahçe Feneri' && !layout.isWater(l.x, l.z)), 'Fenerbahçe Feneri on the point');
  const isl = layout.coast.adalar;
  const islOk = isl.length === 3 && isl.every((pts) => { const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length; return !layout.isWater(cx, cz) && layout.districtAt(cx, cz).key === 'adalar' && nodes.every((n) => Math.hypot(n.x - cx, n.z - cz) > 120); });
  check(islOk && buildings.some((b) => layout.districtAt(b.x, b.z).key === 'adalar'), `${isl.length} Adalar islands offshore: dry, with houses, no road reaches them`);
  const named = (n) => edges.filter((e) => e.name === n).reduce((s, e) => s + e.length, 0);
  check(named('Caddebostan Sahil Yolu') > 700 && named('Kennedy Caddesi') > 1100 && named('Kuzey Otoyolu') > 900 && named('Hisarüstü Yolu') > 500 && named('Kandilli Yolu') > 800, `long drives: Caddebostan Sahil Yolu ${Math.round(named('Caddebostan Sahil Yolu'))} m, Kennedy Caddesi ${Math.round(named('Kennedy Caddesi'))} m, Kuzey Otoyolu ${Math.round(named('Kuzey Otoyolu'))} m, Hisarüstü Yolu ${Math.round(named('Hisarüstü Yolu'))} m, Kandilli Yolu ${Math.round(named('Kandilli Yolu'))} m`);
  const woods = layout.areas.filter((a) => a.type === 'woods');
  check(woods.length >= 6 && woods.filter((a) => a.reserved).length >= 6 && woods.filter((a) => a.reserved).every((a) => buildings.every((b) => !(a.shape === 'rect' ? pointInRect(b.x, b.z, a) : Math.hypot(b.x - a.x, b.z - a.z) < a.radius))), `${woods.length} woods areas, all free of buildings`);
}

// ---------------------------------------------------------------- the third enlargement: airport, military zone, no vacant lots
section('Lodos Havalimanı + Poyraz Askeri Bölgesi + vacant lots');
{
  const ap = layout.airports && layout.airports[0], rw = ap && ap.runway;
  check(!!rw && rw.length >= 1200 && rw.width === 45 && Math.abs(Math.hypot(rw.bx - rw.ax, rw.bz - rw.az) - rw.length) < 0.01 && Math.abs(Math.sin(rw.heading) - rw.dirX) < 1e-3 && rw.thresholds.length === 2 && rw.thresholds.map((t) => t.number).join('/') === '09/27' && rw.approachLights.length >= 10,
    `runway ${rw && rw.name}: ${rw && rw.length} m × ${rw && rw.width} m, heading ${rw && rw.headingDeg}°, ${rw && rw.approachLights.length} approach lights`);
  let rwBad = 0;
  for (let s2 = 0; s2 <= rw.length; s2 += 10) for (const o of [-rw.width / 2 - 60, 0, rw.width / 2 + 60]) {
    const x = rw.ax + rw.dirX * s2 - rw.dirZ * o, z = rw.az + rw.dirZ * s2 + rw.dirX * o;
    if (layout.isWater(x, z) || layout.heightAt(x, z) !== 0 || nav.nearestRoad(x, z).dist < 30 || buildings.some((b) => pointInRect(x, z, b, 3))) rwBad++;
  }
  check(rwBad === 0 && layout.surfaceAt((rw.ax + rw.bx) / 2, rw.az) === 'asphalt', `runway + 60 m strip: dry, flat, no road or building (${rwBad})`);
  const inFence = (x, z) => pointInPoly(x, z, ap.fence);
  check(ap.gates.length >= 4 && ap.parkingSpots.length >= 6 && ap.parkingSpots.every((p) => inFence(p.x, p.z) && pointInRect(p.x, p.z, ap.apron, 1)) && ap.terminal.building >= 0 && buildings[ap.terminal.building].poi === 'airport_terminal' && ap.hangars.every((h) => h.building >= 0), `airport: ${ap.gates.length} gates, ${ap.parkingSpots.length} aircraft stands on the apron, terminal + ${ap.hangars.length} hangars`);
  check(edges.every((e) => [0, 0.5, 1].every((t) => !inFence(e.ax + (e.bx - e.ax) * t, e.az + (e.bz - e.az) * t))) && nodes.some((n) => n.end === 'barrier' && Math.hypot(n.x - ap.gate.x, n.z - ap.gate.z) < 15), 'no public road inside the airport fence; Kargo Yolu ends at a barrier by the gate');
  const fb = layout.militaryBases && layout.militaryBases[0];
  const inBase = (x, z) => pointInPoly(x, z, fb.polygon);
  check(!!fb && fb.polygon.length >= 4 && fb.gate.width > 6 && fb.spawnPoints.length >= 8 && fb.spawnPoints.every((p) => inBase(p.x, p.z)) && inBase(fb.helipad.x, fb.helipad.z) && fb.motorPool.slots.length === 3 && fb.motorPool.slots.every((p) => inBase(p.x, p.z)) && fb.towers.length >= 5 && inBase(fb.crate.x, fb.crate.z) && fb.signs.length >= 10 && fb.signText.includes('GİRİLMEZ'),
    `military base: ${fb.polygon.length}-gon fence, gate ${fb.gate.width} m, ${fb.spawnPoints.length} spawn points, ${fb.towers.length} towers, ${fb.signs.length} warning signs`);
  const baseB = buildings.filter((b) => inBase(b.x, b.z));
  check(baseB.length >= 8 && baseB.every((b) => fb.buildings.includes(b.id)) && edges.every((e) => [0, 0.5, 1].every((t) => !inBase(e.ax + (e.bx - e.ax) * t, e.az + (e.bz - e.az) * t))) && layout.areas.some((a) => a.type === 'military' && a.id === fb.area), `${baseB.length} base buildings; no road inside the fence; 'military' area polygon`);
  const pg = layout.poi('military_gate'), pt = layout.poi('airport_terminal'), prs = layout.poi('airport_runway_start'), ph = layout.poi('airport_hangar');
  check(pg && pt && prs && ph && Math.abs(prs.yaw - rw.heading) < 1e-3 && !inBase(pg.x, pg.z) && Math.hypot(pg.x - fb.gate.x, pg.z - fb.gate.z) < 80 && buildings[ph.building].poi === 'airport_hangar', 'POIs airport_terminal, airport_runway_start (yaw along the runway), airport_hangar, military_gate');
  for (const [a, b] of [['ferry_pier', 'airport_terminal'], ['ferry_pier', 'military_gate'], ['airport_terminal', 'military_gate']]) {
    const p = nav.findPath(layout.poi(a), layout.poi(b));
    check(p.length > 2, `${a} → ${b}: ${Math.round(nav.pathLength(p))} m by road`);
  }
  for (const n of ['airport_terminal', 'military_gate']) {
    const p = nav.findPath(layout.poi(n), layout.poi('expressway_start')), exp = p.some((q) => edges[nav.nearestRoad(q.x, q.z).edge.id].kind === 'expressway');
    check(exp, `${n} reaches the expressway network`);
  }
  // vacant lots: sample dry land of the paved district types; nothing may stay bare grey (> 22 m from any building,
  // road, area or landmark)
  const rng = new RNG(21), B = layout.bounds; let bare = 0, tested = 0;
  const near = (x, z, r) => buildings.some((b) => Math.abs(b.x - x) < r + b.w + b.d && Math.abs(b.z - z) < r + b.w + b.d && pointInRect(x, z, b, r));
  const covered = (x, z) => layout.areas.some((a) => (a.shape === 'rect' ? pointInRect(x, z, a, 4) : a.shape === 'circle' ? Math.hypot(x - a.x, z - a.z) < a.radius + 4 : a.type === 'military' && pointInPoly(x, z, a.points)));
  for (let i = 0; i < 3000; i++) {
    const x = rng.range(B.minX + 30, B.maxX - 30), z = rng.range(B.minZ + 30, B.maxZ - 30), d = layout.districtAt(x, z);
    if (!['merkez', 'eski_carsi'].includes(d.id) || offshore(x, z) > -60) continue;
    tested++;
    if (nav.nearestRoad(x, z).dist < 26 || covered(x, z) || near(x, z, 11) || layout.landmarks.some((l) => Math.hypot(l.x - x, l.z - z) < l.radius + 8)) continue;
    bare++;
  }
  check(bare <= tested * 0.01, `vacant lots filled: ${bare} of ${tested} sampled points of the paved districts are bare (≤ 1 %); ${layout.stats.fillAreas} fill areas`);
  let fillHits = 0;
  for (const a of layout.areas) if (a.fill) {
    if (buildings.some((b) => Math.abs(b.x - a.x) < 80 && Math.abs(b.z - a.z) < 80 && obbOverlap(a.x, a.z, 1, 0, a.w / 2, a.d / 2, b.x, b.z, Math.cos(b.yaw), -Math.sin(b.yaw), b.w / 2, b.d / 2))) fillHits++;
    else if (layout.isRoad(a.x, a.z) || layout.isWater(a.x, a.z)) fillHits++;
  }
  check(fillHits === 0, `fill areas stay off buildings, roads and water (${fillHits})`);
  // wave 3 fill: district recipes (kinds), new landmarks, building budget, outskirts covered
  const fills = layout.areas.filter((a) => a.fill), kinds = new Set(fills.map((a) => a.kind));
  check(fills.every((a) => a.kind) && kinds.size >= 18, `fill areas carry a kind (${kinds.size} kinds: ${[...kinds].join(', ')})`);
  const small = layout.landmarks.filter((l) => l.type === 'mosque' && l.small), turb = layout.landmarks.filter((l) => l.type === 'wind_turbine'), pyl = layout.landmarks.filter((l) => l.type === 'pylon');
  let lmBad = 0;
  for (const l of [...small, ...turb, ...pyl, ...layout.landmarks.filter((q) => q.type === 'billboard' && +q.id.split('_')[1] > 4)]) {   // (billboard_1…4: authored)
    if (layout.isWater(l.x, l.z) || nav.nearestRoad(l.x, l.z, 200) && nav.nearestRoad(l.x, l.z, 200).dist < (l.type === 'mosque' ? l.radius : l.radius + 4)) lmBad++;
    else if (buildings.some((b) => Math.abs(b.x - l.x) < 90 && Math.abs(b.z - l.z) < 90 && circleObbOverlap(l.x, l.z, l.radius, b.x, b.z, Math.cos(b.yaw), -Math.sin(b.yaw), b.w / 2, b.d / 2))) lmBad++;
  }
  const spaced = small.every((m) => layout.landmarks.every((o) => o === m || o.type !== 'mosque' || Math.hypot(o.x - m.x, o.z - m.z) >= 330));
  check(small.length >= 6 && spaced && turb.length >= 6 && pyl.length >= 10 && lmBad === 0,
    `${small.length} neighbourhood mosques (≥ 330 m apart), ${turb.length} wind turbines, ${pyl.length} pylons, ${layout.landmarks.filter((q) => q.type === 'billboard').length} billboards — off roads, water and buildings (${lmBad})`);
  let oBare = 0, oTested = 0;
  for (let i = 0; i < 3000; i++) {
    const x = rng.range(B.minX + 30, B.maxX - 30), z = rng.range(B.minZ + 30, B.maxZ - 30), d = layout.districtAt(x, z);
    if (d.id !== 'yamaclar' || offshore(x, z) > -80) continue;
    oTested++;
    if (nav.nearestRoad(x, z).dist < 30 || covered(x, z) || near(x, z, 15) || layout.landmarks.some((l) => Math.hypot(l.x - x, l.z - z) < l.radius + 10)) continue;
    oBare++;
  }
  check(oBare <= oTested * 0.03, `outskirts filled: ${oBare} of ${oTested} sampled points of the yamaçlar are bare (≤ 3 %)`);
  // density report
  const land = {}, cnt = {};
  for (let z = B.minZ + 10; z < B.maxZ; z += 20) for (let x = B.minX + 10; x < B.maxX; x += 20) if (!layout.isWater(x, z)) { const k = layout.districtAt(x, z).key; land[k] = (land[k] || 0) + 400; }
  for (const b of buildings) { const k = layout.districtAt(b.x, b.z).key; cnt[k] = (cnt[k] || 0) + 1; }
  console.log('  density (buildings / km² of land):', Object.keys(land).sort((a, b) => (cnt[b] || 0) / land[b] - (cnt[a] || 0) / land[a]).map((k) => `${k} ${Math.round((cnt[k] || 0) / land[k] * 1e6)}`).join(', '));
}

// ---------------------------------------------------------------- the fourth enlargement: square map + outskirts shops
section('square map: northern Boğaz, Black Sea, Büyükada, Pendik / Tuzla, outskirts shops');
{
  const B = layout.bounds, key = (x, z) => layout.districtAt(x, z).key;
  check(layout.isWater(0, B.minZ + 100) && layout.isWater(-3000, B.minZ + 100) && layout.isWater(3000, B.minZ + 100) && layout.isWater(0, -2400) && layout.isWater(0, B.maxZ - 100) && layout.isWater(-2000, 2500),
    'the Black Sea along the north edge, the strait up to it, the open Marmara in the south');
  const fen = ['Rumeli Feneri', 'Anadolu Feneri'].map((n) => layout.landmarks.find((l) => l.name === n));
  check(fen.every((l) => l && !layout.isWater(l.x, l.z)) && sideOf(fen[0].x, fen[0].z) === 'avrupa' && sideOf(fen[1].x, fen[1].z) === 'anadolu', 'Rumeli Feneri and Anadolu Feneri stand on the capes at the Black Sea mouth');
  const newKeys = ['tarabya', 'buyukdere', 'rumelikavagi', 'belgrad', 'kilyos', 'beykoz', 'anadolukavagi', 'polonezkoy', 'riva', 'pendik', 'tuzla', 'buyukada'];
  const per = {}; for (const b of buildings) { const k = key(b.x, b.z); per[k] = (per[k] || 0) + 1; }
  check(newKeys.every((k) => per[k] > 0), `new districts have buildings ${JSON.stringify(Object.fromEntries(newKeys.map((k) => [k, per[k] || 0])))}`);
  const edgesOut = layout.boundary.portals.map((p) => (p.x < B.minX + 20 ? 'W' : p.x > B.maxX - 20 ? 'E' : p.z > B.maxZ - 20 ? 'S' : p.z < B.minZ + 20 ? 'N' : '?'));
  check(!edgesOut.includes('?') || layout.boundary.portals.filter((p, i) => edgesOut[i] === '?').every((p) => p.type === 'barrier'), `tunnel portals sit on the map edges (${edgesOut.join('')})`);
  const named = (n) => edges.filter((e) => e.name === n).reduce((s2, e) => s2 + e.length, 0);
  check(named('Kilyos Sahil Yolu') > 1500 && named('Şile Yolu') > 300 && named('Pendik Sahil Yolu') > 800 && named('Tarabya Caddesi') > 400 && named('Büyükada Çevre Yolu') > 1000,
    `new drives: Kilyos Sahil Yolu ${Math.round(named('Kilyos Sahil Yolu'))} m, Şile Yolu ${Math.round(named('Şile Yolu'))} m, Pendik Sahil Yolu ${Math.round(named('Pendik Sahil Yolu'))} m, Tarabya Caddesi ${Math.round(named('Tarabya Caddesi'))} m, Büyükada Çevre Yolu ${Math.round(named('Büyükada Çevre Yolu'))} m`);
  const isle = nav.nearestNode(1900, 1500 - 175), toIsle = nav.findPath(layout.poi('ferry_pier'), { x: isle.x, z: isle.z });
  const deck = layout.decks.find((d) => d.id === 'buyukada_bridge');
  check(key(isle.x, isle.z) === 'buyukada' && toIsle.length > 2 && !!deck && layout.heightAt(deck.x, deck.z) === 0 && layout.isWater(deck.x + deck.w / 2 + 4, deck.z), `Büyükada: reached over the low Büyükada Köprüsü (${Math.round(nav.pathLength(toIsle))} m from ferry_pier)`);
  for (const [a, b2] of [['ferry_pier', 'clothing_store_6'], ['ferry_pier', 'burger_shop_8'], ['burger_shop_4', 'burger_shop_8']]) {
    const p = nav.findPath(layout.poi(a), layout.poi(b2)); check(p.length > 2, `${a} → ${b2}: ${Math.round(nav.pathLength(p))} m by road`);
  }
  // outskirts shops: name prefix (activitiesShops), Turkish label with the district, own a building whose FRONT faces the
  // kerb POI across a clear sidewalk (shopDoor puts the walk-in door there)
  const SHOPS = { burger_shop_4: 'kagithane', clothing_store_3: 'kagithane', police_station_3: 'kagithane', gun_shop_3: 'eyup', clothing_store_4: 'zeytinburnu', burger_shop_5: 'bakirkoy',
    hospital_4: 'bakirkoy', gun_shop_4: 'umraniye', hospital_5: 'umraniye', burger_shop_6: 'atasehir', police_station_4: 'atasehir', clothing_store_5: 'maltepe', burger_shop_7: 'kartal',
    gun_shop_5: 'kartal', burger_shop_8: 'pendik', clothing_store_6: 'buyukdere' };
  const badShops = [];
  for (const [n, k] of Object.entries(SHOPS)) {
    const p = layout.poi(n), b = p && buildings[p.building];
    const dname = layout.districts.find((d) => d.id === k).name.split(' ')[0];
    if (!p || !b || b.poi !== n || key(p.x, p.z) !== k || !p.label.includes(dname)) { badShops.push(n + ':record'); continue; }
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), Fx = b.x + fx * b.d / 2, Fz = b.z + fz * b.d / 2, vx = p.x - Fx, vz = p.z - Fz;
    const along = vx * fx + vz * fz, lat = Math.abs(vx * fz - vz * fx);
    if (along < 2 || along > 25 || lat > b.w / 2 - 1.5) { badShops.push(n + ':facing'); continue; }
    for (let k2 = 1; k2 < 8; k2++) { const x = Fx + vx * k2 / 8, z = Fz + vz * k2 / 8; if (layout.isWater(x, z) || buildings.some((o) => o !== b && pointInRect(x, z, o, 0.2))) { badShops.push(n + ':blocked'); break; } }
  }
  check(badShops.length === 0, `${Object.keys(SHOPS).length} outskirts shops (burger, clothes, gun, hospital, police) face their street with a clear door${badShops.length ? ': ' + badShops.join(', ') : ''}`);
}

// ---------------------------------------------------------------- Belgrad Ormanı: OFF-ROAD PARKURU, Parkur Yolu, trails
section('Belgrad Ormanı: off-road park (relief heightfield), Parkur Yolu, trailhead, forest trails');
{
  const nav = createNav(layout), M = layout.offroad, Rl = layout.relief, { edges, buildings } = layout;
  check(!!M && !!Rl && M.nx * M.nz === Rl.heights.length && (M.x1 - M.x0) / M.step === M.nx - 1 && layout.districtAt(M.x0 + 300, M.z0 + 300).key === 'belgrad', `relief record ${M && (M.x1 - M.x0)} × ${M && (M.z1 - M.z0)} m, ${M && M.step} m grid, in Belgrad Ormanı`);
  check(M.minY >= 0 && M.maxY > 8 && M.maxY < 25, `relief from ${M.minY} to ${M.maxY} m (never below y = 0: no sea plane in the dips; real hills)`);
  // continuity at the rect border (flat land outside is y = 0), steepness (characters climb ≤ 42°, cars ≤ ~30°)
  let edgeMax = 0, slopeMax = 0, nonFinite = 0;
  for (let t = 0; t <= 1; t += 0.01) for (const [x, z] of [[M.x0 + 0.01, M.z0 + t * (M.z1 - M.z0)], [M.x1 - 0.01, M.z0 + t * (M.z1 - M.z0)], [M.x0 + t * (M.x1 - M.x0), M.z0 + 0.01], [M.x0 + t * (M.x1 - M.x0), M.z1 - 0.01]]) edgeMax = Math.max(edgeMax, Math.abs(layout.heightAt(x, z)));
  for (let x = M.x0 + 1; x < M.x1 - 1; x += 3.3) for (let z = M.z0 + 1; z < M.z1 - 1; z += 3.7) { const h = layout.heightAt(x, z); if (!Number.isFinite(h)) nonFinite++; slopeMax = Math.max(slopeMax, Rl.slopeAt(x, z)); }
  check(edgeMax < 0.02 && nonFinite === 0, `relief meets the flat forest floor at its border (max |y| ${edgeMax.toFixed(3)} m)`);
  check(slopeMax < 0.62, `relief max slope ${(Math.atan(slopeMax) * 180 / Math.PI).toFixed(1)}° (walkable, drivable)`);
  // heightAt = the two triangles of each grid cell (same as the mesh / cannon heightfield): linear along the diagonal
  let triErr = 0;
  for (let k = 0; k < 400; k++) {
    const i = 1 + (k * 37) % (M.nx - 3), j = 1 + (k * 53) % (M.nz - 3), x = M.x0 + i * M.step, z = M.z0 + j * M.step, f = (k % 9 + 0.5) / 10;
    const h0 = Rl.heights[j * M.nx + i], h1 = Rl.heights[(j + 1) * M.nx + i + 1];
    triErr = Math.max(triErr, Math.abs(layout.heightAt(x + f * M.step, z + f * M.step) - (h0 + (h1 - h0) * f)), Math.abs(layout.heightAt(x, z) - h0));
  }
  check(triErr < 1e-4, `heightAt interpolates the grid triangles (diagonal error ${triErr.toExponential(1)})`);
  check(buildings.every((b) => !Rl.inside(b.x, b.z)) && layout.surfaceAt(M.x0 + 300, M.z0 + 300) !== 'water' && !layout.isWater(M.x0 + 300, M.z0 + 300), 'no buildings / water in the off-road park');
  // Parkur Yolu: unpaved, joined to the network, never offered to traffic
  const track = edges.filter((e) => e.unpaved);
  const mid = track.length ? track[0] : null;
  check(track.length >= 1 && track.every((e) => e.kind === 'service' && e.name === 'Parkur Yolu') && mid && layout.surfaceAt((mid.ax + mid.bx) / 2, (mid.az + mid.bz) / 2) === 'dirt' && layout.isRoad((mid.ax + mid.bx) / 2, (mid.az + mid.bz) / 2),
    `Parkur Yolu: ${track.length} unpaved service edge(s), surface dirt, isRoad`);
  let offered = 0;
  for (const n of layout.nodes) for (const id of [-1, ...n.edges]) for (const x of nav.nextEdges(n.id, id)) if (x.edge.unpaved && x.edge.id !== id) offered++;
  let lanes = 0; const rr = new RNG(5);
  for (let i = 0; i < 400; i++) { const p = nav.randomLanePoint({ x: -2400, z: -1930 }, 0, 260, rr); if (p && p.edge.unpaved) lanes++; }
  check(offered === 0 && lanes === 0, `traffic never routes / spawns onto the unpaved track (${offered} exits, ${lanes} lane points)`);
  const th = M.trailhead, toPark = nav.findPath(layout.poi('ferry_pier'), { x: th.x + th.w / 2 + 2, z: th.z });
  const end = toPark[toPark.length - 1];
  check(toPark.length > 1 && Math.hypot(end.x - (th.x + th.w / 2), end.z - th.z) < 15, `GPS route ferry_pier → trailhead over Parkur Yolu (${Math.round(nav.pathLength(toPark))} m)`);
  const spots = layout.parkingSpots.filter((s) => s.vehicle && s.area === 'trailhead_belgrad');
  check(spots.length >= 4 && spots.every((s) => (s.vehicle === 'suv' || s.vehicle === 'pickup') && layout.heightAt(s.x, s.z) === 0 && !layout.isRoad(s.x, s.z) && layout.surfaceAt(s.x, s.z) === 'dirt' && Math.abs(s.x - th.x) < th.w / 2 && Math.abs(s.z - th.z) < th.d / 2),
    `trailhead car park: ${spots.length} reserved SUV / pickup spots on flat dirt`);
  check(M.signs.length >= 2 && M.signs.every((s) => !layout.isRoad(s.x, s.z) && nav.nearestRoad(s.x, s.z, 60) && nav.nearestRoad(s.x, s.z, 60).dist < 60), `${M.signs.length} "OFF-ROAD PARKURU" signs beside the track`);
  // walking trails stay dry, off buildings
  let tBad = 0, tLen = 0;
  for (const pts of layout.forest.trails) for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; tLen += Math.hypot(bx - ax, bz - az);
    for (let k = 0; k <= 10; k++) { const x = ax + (bx - ax) * k / 10, z = az + (bz - az) * k / 10; if (layout.isWater(x, z) || buildings.some((b) => pointInRect(x, z, b, 1))) tBad++; }
  }
  check(tBad === 0 && tLen > 3000, `${layout.forest.trails.length} forest trails, ${Math.round(tLen)} m, dry and clear of buildings (${tBad})`);
}

console.log(failed ? `\n${failed} CHECK(S) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
