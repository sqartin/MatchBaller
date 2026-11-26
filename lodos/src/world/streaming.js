// streaming — keeps only what is near the player / camera built: render meshes (terrain chunks, building near / mid
// chunks) and static physics colliders are streamed in and out by distance with hysteresis, time-sliced (a per-frame
// budget of build work, game.quality-dependent, ~2–3 ms), nearest first. Far areas stay visible through the always-
// resident building far shells / HLOD proxies (core/lod.js), landmarks and the mountain backdrop.
// Created by world/world.js as world.streaming; the builders (terrain.js, buildings.js, landmarks.js) register layers
// and colliders during their init().
//
// Layers: addLayer({ name, items, rIn, rOut, view?=true, load(item) → iterator|void, unload(item), need? })
//   items     [{ x0, z0, x1, z1, ... }] (the layer adds .st 0 out · 1 loading · 2 in, .d last distance)
//   rIn/rOut  metres (number or () → number); an item loads when the distance from a focus to its rect < rIn and is
//             dropped beyond rOut (hysteresis). view layers follow the camera + player (+ pins), others the player
//             (+ pins + far awake dynamic bodies, see colliders).
//   load      may return an iterator: each next() is one slice of work (the budget is checked between slices).
//   need      radius used by ready() (default min(rIn, 200)).
// Colliders (streaming.colliders): static boxes / cylinders registered as descriptors in 64 m cells and turned into
//   physics bodies only while a cell is within ~260 m of the player (dropped beyond ~330 m). Awake dynamic bodies far
//   from the player (mission cars, ragdolls …) pull the cells around them in too, so nothing falls through the world.
//     add({ box: [hx, hy, hz] | cyl: [r, h], x, y, z (centre), yaw?, quaternion?, material?, group?, mask?, entity? })
//     add({ hf: { data, es, px, pz }, x, y, z (centre), r (radius) })   static heightfield (terrainOffroad.js)
//     addLazy(x0, z0, x1, z1, fn(add))   descriptors produced on first need (fn is called once, add like above)
//     stats via streaming.stats.colliders / .bodies
// API
//   ready(x, z, { radius?, timeout?=6 }) → Promise<bool>   resolves once colliders, terrain and nearby buildings at (x, z)
//                                     are built (work runs at a raised budget meanwhile, also while paused); the spot
//                                     stays pinned for 12 s (wall clock) so it does not stream out before the player arrives.
//                                     Teleport callers: fade out → await world.streaming.ready(x, z) → teleport → fade in.
//   pin(x, z, seconds) / loadNow(x, z, radius)      keep a spot loaded / build a spot synchronously (all layers)
//   enabled, setEnabled(bool)        false = load everything once and stop streaming (tools / A-B tests)
//   stats { ms, maxMs, frameMaxMs (last 2 s), jobs, layers: { name: { items, loaded } }, colliders, bodies, cells,
//           teleports, budgetMs }
// A focus that jumps > 60 m between fixed steps (teleport without ready()) loads the colliders around it at once
// (before the physics step) and raises the budget for the meshes for a moment.
import { makeHeightfieldBody } from './terrainOffroad.js';

const CCELL = 64;

export function createStreaming(game, world) {
  const layers = [];
  const pins = [];                // { x, z, until }
  const requests = [];            // { x, z, r, resolve, until }
  const foci = new Float64Array(64 * 2);
  let nView = 0, nBody = 0;       // foci[0..nView) view foci, then body foci appended (body foci are a subset)
  const bodyF = new Float64Array(64 * 3);   // x, z, radius for body (collider) foci
  let nBodyF = 0;
  let scanT = 0, lastFx = 1e9, lastFz = 1e9, lastCx = 1e9, lastCz = 1e9, curJob = null, curItem = null, curLayer = null, burst = 0;
  let lastPx = NaN, lastPz = NaN, frameMs = 0, winT = 0, winMax = 0;
  const stats = { ms: 0, maxMs: 0, frameMaxMs: 0, jobs: 0, layers: {}, colliders: 0, bodies: 0, cells: 0, cellsLoaded: 0, teleports: 0, budgetMs: 2, enabled: true };

  const num = (v) => (typeof v === 'function' ? v() : v);
  const rectDist = (it, x, z) => {
    const dx = x < it.x0 ? it.x0 - x : x > it.x1 ? x - it.x1 : 0, dz = z < it.z0 ? it.z0 - z : z > it.z1 ? z - it.z1 : 0;
    return Math.sqrt(dx * dx + dz * dz);
  };
  function budget() {
    const q = game.quality || {};
    const base = q.name === 'potato' ? 1.5 : q.name === 'low' ? 2 : q.name === 'ultra' || q.name === 'high' ? 3 : 2.5;
    return requests.length ? 16 : burst > 0 ? Math.max(base, 8) : base;
  }

  // ------------------------------------------------------------------------------------------- foci
  function player() { const p = game.player; return p && !p.isStub && p.position && Number.isFinite(p.position.x) ? p.position : null; }
  function gatherFoci() {
    const cam = game.camera.position, pl = player();
    let n = 0;
    foci[n++] = cam.x; foci[n++] = cam.z;
    if (pl) { foci[n++] = pl.x; foci[n++] = pl.z; }
    const now = performance.now() / 1000;
    for (let i = 0; i < requests.length && n < foci.length; i++) { foci[n++] = requests[i].x; foci[n++] = requests[i].z; }   // requests first
    for (let i = pins.length - 1; i >= 0; i--) {
      const p = pins[i];
      if (p.until < now) { pins.splice(i, 1); continue; }
      if (n < foci.length) { foci[n++] = p.x; foci[n++] = p.z; }
    }
    nView = n;
    // body foci: the player (or the camera without a player), pins / requests, far awake dynamic bodies (small radius)
    nBodyF = 0;
    const R = colliders.rIn;
    const bx = pl ? pl.x : cam.x, bz = pl ? pl.z : cam.z;
    bodyF[0] = bx; bodyF[1] = bz; bodyF[2] = R; nBodyF = 1;
    for (let i = (pl ? 4 : 2); i < n && nBodyF < 60; i += 2) { const k = nBodyF++ * 3; bodyF[k] = foci[i]; bodyF[k + 1] = foci[i + 1]; bodyF[k + 2] = R; }
    const ph = game.physics;
    if (ph && !ph.isStub && ph.world) {
      const bodies = ph.world.bodies;
      for (let i = 0; i < bodies.length && nBodyF < 64; i++) {
        const b = bodies[i];
        if (b.type !== 1 || b.sleepState === 2) continue;          // DYNAMIC and not SLEEPING
        const p = b.position, dx = p.x - bx, dz = p.z - bz;
        if (dx * dx + dz * dz < (R - 40) * (R - 40)) continue;
        const k = nBodyF++ * 3; bodyF[k] = p.x; bodyF[k + 1] = p.z; bodyF[k + 2] = 48;
      }
    }
    nBody = nBodyF;
  }
  function viewDist(it) {
    let d = Infinity;
    for (let i = 0; i < nView; i += 2) { const v = rectDist(it, foci[i], foci[i + 1]); if (v < d) d = v; }
    return d;
  }
  /** Distance minus the focus radius (≤ 0 = inside some body focus' radius). */
  function bodyDist(it, rScale) {
    let d = Infinity;
    for (let i = 0; i < nBodyF; i++) { const k = i * 3, v = rectDist(it, bodyF[k], bodyF[k + 1]) - bodyF[k + 2] * rScale; if (v < d) d = v; }
    return d;
  }

  // ------------------------------------------------------------------------------------------- layers
  function addLayer(o) {
    const L = { name: o.name, items: o.items || [], rIn: o.rIn, rOut: o.rOut, view: o.view !== false, load: o.load, unload: o.unload, need: o.need, want: [], loaded: 0, prio: o.prio || 1 };
    for (const it of L.items) { it.st = 0; it.d = Infinity; }
    layers.push(L);
    stats.layers[L.name] = { items: L.items.length, loaded: 0 };
    scanT = 0;
    return L;
  }
  function distOf(L, it) { return L.view ? viewDist(it) : bodyDist(it, 1) + num(L.rIn); }
  function doUnload(L, it) {
    if (curItem === it) { curJob = null; curItem = null; curLayer = null; }
    if (it.st === 2) L.loaded--;
    it.st = 0;
    try { L.unload(it); } catch (err) { game._report('streaming', L.name + '.unload', err); }
  }
  function scan() {
    for (const L of layers) {
      const rIn = num(L.rIn), rOut = num(L.rOut);
      L.want.length = 0;
      const items = L.items;
      for (let i = 0; i < items.length; i++) {
        const it = items[i], d = distOf(L, it);
        it.d = d;
        if (it.st === 0) { if (d < rIn || !api.enabled) L.want.push(it); }
        else if (d > rOut && api.enabled) doUnload(L, it);
      }
      L.want.sort((a, b) => b.d - a.d);          // nearest last (pop)
      stats.layers[L.name].loaded = L.loaded;
    }
  }
  function startNext() {
    let best = null, bl = null, bd = Infinity;
    for (const L of layers) {
      while (L.want.length && L.want[L.want.length - 1].st !== 0) L.want.pop();
      const it = L.want[L.want.length - 1];
      if (!it) continue;
      const d = it.d / L.prio;
      if (d < bd) { bd = d; best = it; bl = L; }
    }
    if (!best) return false;
    bl.want.pop();
    best.st = 1;
    let r;
    try { r = bl.load(best); } catch (err) { game._report('streaming', bl.name + '.load', err); r = null; }
    if (r && typeof r.next === 'function') { curJob = r; curItem = best; curLayer = bl; }
    else { best.st = 2; bl.loaded++; }
    stats.jobs++;
    return true;
  }
  /** Run build work for up to `ms` milliseconds. */
  function work(ms) {
    const t0 = performance.now();
    let n = 0;
    while (performance.now() - t0 < ms) {
      if (!curJob && !startNext()) break;
      if (curJob) {
        let done = true;
        try { done = curJob.next().done; } catch (err) { game._report('streaming', curLayer.name + '.load', err); done = true; }
        if (done) { if (curItem.st === 1) { curItem.st = 2; curLayer.loaded++; } curJob = null; curItem = null; curLayer = null; }
      }
      if (++n > 100000) break;
    }
    return performance.now() - t0;
  }
  function finishItem(L, it) {
    if (it.st === 2) return;
    if (it.st === 1 && curItem === it) {
      try { while (!curJob.next().done) { /* drain */ } } catch (err) { game._report('streaming', L.name + '.load', err); }
      curJob = null; curItem = null; curLayer = null; it.st = 2; L.loaded++; return;
    }
    it.st = 1;
    let r;
    try { r = L.load(it); if (r && typeof r.next === 'function') while (!r.next().done) { /* drain */ } } catch (err) { game._report('streaming', L.name + '.load', err); }
    it.st = 2; L.loaded++;
  }

  // ------------------------------------------------------------------------------------------- colliders
  const cmap = new Map();
  const cellList = [];
  const ckey = (ix, iz) => ix * 100003 + iz;
  function cellAt(x, z) {
    const ix = Math.floor(x / CCELL), iz = Math.floor(z / CCELL), k = ckey(ix, iz);
    let c = cmap.get(k);
    if (!c) {
      c = { x0: ix * CCELL, z0: iz * CCELL, x1: (ix + 1) * CCELL, z1: (iz + 1) * CCELL, descs: [], lazy: null, bodies: null, st: 0, d: Infinity };
      cmap.set(k, c); cellList.push(c);              // (cellList is the colliders layer's item list)
      c.st = 0; if (colliders.layer) stats.layers.colliders.items = cellList.length;
      stats.cells = cellList.length;
    }
    return c;
  }
  function grow(c, d) {
    const r = d.box ? Math.hypot(d.box[0], d.box[2]) : d.cyl ? d.cyl[0] : d.r;
    if (d.x - r < c.x0) c.x0 = d.x - r; if (d.x + r > c.x1) c.x1 = d.x + r;
    if (d.z - r < c.z0) c.z0 = d.z - r; if (d.z + r > c.z1) c.z1 = d.z + r;
  }
  function makeBody(d) {
    const ph = game.physics;
    if (d.hf) return makeHeightfieldBody(ph, d);
    if (d.box) {
      const o = { position: [d.x, d.y, d.z], halfExtents: d.box, yaw: d.yaw || 0, quaternion: d.quaternion, material: d.material, group: d.group, mask: d.mask, entity: d.entity };
      return ph.addStaticBox(o);
    }
    return ph.addStaticCylinder({ position: [d.x, d.y, d.z], radius: d.cyl[0], height: d.cyl[1], material: d.material, group: d.group, mask: d.mask, entity: d.entity });
  }
  function* loadCell(c) {
    const ph = game.physics;
    if (!ph || ph.isStub) return;
    if (c.lazy) {
      const fns = c.lazy; c.lazy = null;
      for (const f of fns) { try { f.fn((d) => { if (valid(d)) { c.descs.push(d); stats.colliders++; } }); } catch (err) { game._report('streaming', 'colliders.lazy', err); } }
    }
    c.bodies = [];
    for (let i = 0; i < c.descs.length; i++) {
      c.bodies.push(makeBody(c.descs[i])); stats.bodies++;
      if ((i & 15) === 15) yield;
    }
  }
  function unloadCell(c) {
    const ph = game.physics;
    if (c.bodies) { for (const b of c.bodies) ph.removeBody(b); stats.bodies -= c.bodies.length; }
    c.bodies = null;
  }
  const valid = (d) => d && Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.z) && ((d.box && d.box.every((v) => v > 0)) || (d.cyl && d.cyl[0] > 0 && d.cyl[1] > 0) || (d.hf && d.hf.data && d.hf.data.length > 1 && d.r > 0));
  const colliders = {
    rIn: 260, rOut: 330, layer: null,
    /** Register one static collider (see header). Returns the descriptor. */
    add(d) {
      if (!valid(d)) return null;
      const c = cellAt(d.x, d.z);
      c.descs.push(d); grow(c, d); stats.colliders++;
      if (c.st === 2 && c.bodies) { c.bodies.push(makeBody(d)); stats.bodies++; }   // (a cell half-way through its load picks it up)
      return d;
    },
    addLazy(x0, z0, x1, z1, fn) {
      const c = cellAt((x0 + x1) / 2, (z0 + z1) / 2);
      if (c.st !== 0) {                            // already in: produce now
        try { fn((d) => colliders.add(d)); } catch (err) { game._report('streaming', 'colliders.lazy', err); }
        return;
      }
      (c.lazy || (c.lazy = [])).push({ fn });
      if (x0 < c.x0) c.x0 = x0; if (x1 > c.x1) c.x1 = x1; if (z0 < c.z0) c.z0 = z0; if (z1 > c.z1) c.z1 = z1;
    },
    /** Is the collider cell at (x, z) built? */
    loadedAt(x, z) { const c = cmap.get(ckey(Math.floor(x / CCELL), Math.floor(z / CCELL))); return !c || c.st === 2; },
  };
  colliders.layer = addLayer({ name: 'colliders', items: cellList, view: false, rIn: () => colliders.rIn, rOut: () => colliders.rOut, load: loadCell, unload: unloadCell, need: 120, prio: 3 });

  /** Build the colliders around (x, z) right now (before a physics step that would let something fall through). */
  function collidersNow(x, z, r) {
    const L = colliders.layer;
    for (let i = 0; i < cellList.length; i++) {
      const c = cellList[i];
      if (c.st !== 2 && rectDist(c, x, z) < r) finishItem(L, c);
    }
  }
  function loadNow(x, z, r) {
    for (const L of layers) {
      const rr = Math.min(r, num(L.rIn));
      for (let i = 0; i < L.items.length; i++) { const it = L.items[i]; if (it.st !== 2 && rectDist(it, x, z) < rr) finishItem(L, it); }
      stats.layers[L.name].loaded = L.loaded;
    }
  }
  function satisfied(q) {
    for (const L of layers) {
      const r = Math.min(q.r || Infinity, num(L.rIn) - 1, L.need !== undefined ? num(L.need) : 200);
      for (let i = 0; i < L.items.length; i++) { const it = L.items[i]; if (it.st !== 2 && rectDist(it, q.x, q.z) < r) return false; }
    }
    return true;
  }

  // ------------------------------------------------------------------------------------------- frame
  function frame() {
    const t0 = performance.now();
    if (!layers.length) return;
    const cam = game.camera.position, pl = player();
    const fx = pl ? pl.x : cam.x, fz = pl ? pl.z : cam.z;
    scanT -= game.time.realDt || 0.016;
    // perf (wave 3): foci (incl. the walk over every physics body for far awake ones) are only needed by scan();
    // rescans after 10 m of player / 12 m of camera travel (was 6 / 8 m; the layers' rIn → rOut hysteresis is ≥ 60 m)
    const moved = (fx - lastFx) * (fx - lastFx) + (fz - lastFz) * (fz - lastFz) > 100 || (cam.x - lastCx) * (cam.x - lastCx) + (cam.z - lastCz) * (cam.z - lastCz) > 144;
    if (moved || scanT <= 0 || requests.length) {
      gatherFoci();
      scan(); scanT = 0.5; lastFx = fx; lastFz = fz; lastCx = cam.x; lastCz = cam.z;
    }
    stats.budgetMs = budget();
    work(stats.budgetMs);
    if (burst > 0) burst--;
    // ready() requests
    if (requests.length) {
      const now = performance.now() / 1000;          // wall clock: also runs out while the game loop is stopped
      for (let i = requests.length - 1; i >= 0; i--) {
        const q = requests[i];
        let ok = satisfied(q);
        if (!ok && now > q.until) { loadNow(q.x, q.z, 140); ok = true; }
        if (ok) { requests.splice(i, 1); pin(q.x, q.z, 12); try { q.resolve(true); } catch (e) { /* none */ } }
      }
    }
    frameMs = performance.now() - t0;
    stats.ms = frameMs;
    if (frameMs > stats.maxMs) stats.maxMs = frameMs;
    winT += game.time.realDt || 0.016;
    if (frameMs > winMax) winMax = frameMs;
    if (winT > 2) { stats.frameMaxMs = winMax; winMax = 0; winT = 0; }
  }
  /** Before every physics step: a focus that jumped (teleport) gets its colliders now. */
  function guard() {
    const pl = player();
    if (!pl) return;
    const dx = pl.x - lastPx, dz = pl.z - lastPz;
    if (!(dx * dx + dz * dz < 3600)) {
      if (lastPx === lastPx) stats.teleports++;
      if (!colliders.loadedAt(pl.x, pl.z) || lastPx !== lastPx) { collidersNow(pl.x, pl.z, 90); burst = 90; scanT = 0; }
    }
    lastPx = pl.x; lastPz = pl.z;
  }
  function pin(x, z, seconds = 12) { if (pins.length > 24) pins.shift(); pins.push({ x, z, until: performance.now() / 1000 + seconds }); scanT = 0; }

  const api = {
    name: 'streaming', stats, colliders, enabled: true,
    addLayer, loadNow, pin, frame, guard,
    get layers() { return layers; },
    ready(x, z, o = {}) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return Promise.resolve(false);
      return new Promise((resolve) => {
        const q = { x, z, r: o.radius || 0, resolve, until: performance.now() / 1000 + (o.timeout || 6) };
        if (!layers.length || satisfied(q)) { pin(x, z, 12); resolve(true); return; }
        requests.push(q); scanT = 0;
        // also make progress while nothing calls frame() (game not started / harness between advances)
        const kick = () => { if (requests.indexOf(q) < 0) return; frame(); setTimeout(kick, 30); };
        setTimeout(kick, 30);
      });
    },
    setEnabled(on) {
      api.enabled = !!on; stats.enabled = api.enabled;
      if (!api.enabled) { gatherFoci(); scan(); for (const L of layers) for (const it of L.items) finishItem(L, it); }
      scanT = 0;
    },
    /** Start area, synchronously (loading screen): every layer around the given points. */
    preload(points, r) { gatherFoci(); for (const p of points) loadNow(p.x, p.z, r); lastPx = NaN; },
    dispose() {
      for (const L of layers) for (const it of L.items) if (it.st !== 0) doUnload(L, it);
      layers.length = 0; requests.length = 0; pins.length = 0;
    },
  };
  return api;
}
