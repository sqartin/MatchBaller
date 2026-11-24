// Minimap helper: GPS routes for blips with route: true. createRoutes(game) → routes
//   update(dt, blips, ok, px, pz)   keeps one route per routed blip: A* over game.world.nav.findPath, recomputed when the
//                                   player strays (> 28 m off the line), when player/target moved and ~2 s passed
//                                   (staggered: at most one search per call), trimmed to the player's progress in between.
//   count, at(i) → route { blip, path [{x,z}], idx, qx, qz, tx, tz, distance, valid }      (draw: player → q → path[idx+1..] → t)
//   distance → metres along the first valid route (−1 when there is none);   trace(ctx, r, px, pz) builds the path;   clear()
const RECALC = 2.0, STRAY = 28, MAX_ROUTES = 4;

export function resolveTarget(t, out) {
  if (!t) return false;
  const p = t.position && typeof t.position === 'object' ? t.position : t;
  const x = p.x, z = p.z;
  if (typeof x !== 'number' || typeof z !== 'number' || x !== x || z !== z) return false;
  out.x = x; out.z = z;
  return true;
}

export function createRoutes(game) {
  const list = [];
  const tmp = { x: 0, z: 0 }, from = { x: 0, z: 0 }, to = { x: 0, z: 0 };
  let tick = 0, distance = -1;

  function find(blip) { for (let i = 0; i < list.length; i++) if (list[i].blip === blip) return list[i]; return null; }

  function compute(r, px, pz) {
    r.timer = RECALC; r.px = px; r.pz = pz; r.cx = r.tx; r.cz = r.tz; r.idx = 0;
    let path = null;
    try {
      const w = game.world, nav = w && !w.isStub ? w.nav : null;
      if (nav && typeof nav.findPath === 'function') { from.x = px; from.z = pz; to.x = r.tx; to.z = r.tz; path = nav.findPath(from, to); }
    } catch (e) { path = null; }
    if (!Array.isArray(path) || path.length < 1) { r.path = null; r.valid = false; return; }
    const n = path.length;
    if (!r.rest || r.rest.length < n) r.rest = new Float32Array(Math.max(64, n * 2));
    r.rest[n - 1] = 0;
    for (let i = n - 2; i >= 0; i--) r.rest[i] = r.rest[i + 1] + Math.hypot(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z);
    r.path = path; r.valid = true;
  }

  /** Projects the player onto the next few segments; returns the offset from the line. */
  function progress(r, px, pz) {
    const path = r.path, n = path.length;
    let best = Infinity, bi = r.idx, bx = path[r.idx].x, bz = path[r.idx].z;
    const end = Math.min(n - 1, r.idx + 6);
    for (let i = r.idx; i < end; i++) {
      const a = path[i], b = path[i + 1], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
      let t = l2 > 1e-6 ? ((px - a.x) * dx + (pz - a.z) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = a.x + dx * t, qz = a.z + dz * t, d = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
      if (d < best) { best = d; bi = i; bx = qx; bz = qz; }
    }
    if (n === 1) best = (px - bx) * (px - bx) + (pz - bz) * (pz - bz);
    r.idx = bi; r.qx = bx; r.qz = bz;
    const off = Math.sqrt(best), last = path[n - 1];
    const seg = bi < n - 1 ? Math.hypot(path[bi + 1].x - bx, path[bi + 1].z - bz) + r.rest[bi + 1] : 0;
    r.distance = off + seg + Math.hypot(r.tx - last.x, r.tz - last.z);
    return off;
  }

  function update(dt, blips, ok, px, pz) {
    tick++;
    distance = -1;
    if (ok && Array.isArray(blips)) {
      let budget = 1;
      for (let i = 0; i < blips.length; i++) {
        const b = blips[i];
        if (!b || b.route !== true || !resolveTarget(b.target, tmp)) continue;
        let r = find(b);
        if (!r) {
          if (list.length >= MAX_ROUTES) continue;
          r = { blip: b, path: null, rest: null, idx: 0, qx: 0, qz: 0, tx: 0, tz: 0, cx: 0, cz: 0, px: 0, pz: 0, distance: -1, valid: false, timer: 0, seen: 0, fresh: true };
          list.push(r);
        }
        r.seen = tick; r.tx = tmp.x; r.tz = tmp.z;
        r.timer -= dt;
        let off = 0;
        if (r.valid) off = progress(r, px, pz);
        else r.distance = Math.hypot(r.tx - px, r.tz - pz);
        const targetMoved = Math.abs(r.tx - r.cx) + Math.abs(r.tz - r.cz) > 3;
        const playerMoved = Math.abs(px - r.px) + Math.abs(pz - r.pz) > 4;
        const due = r.fresh || (targetMoved && r.timer < RECALC - 0.4) || (off > STRAY && r.timer < RECALC - 0.5) || (r.timer <= 0 && (playerMoved || targetMoved));
        if (due && budget > 0) {
          budget--; r.fresh = false;
          compute(r, px, pz);
          if (r.valid) progress(r, px, pz); else r.distance = Math.hypot(r.tx - px, r.tz - pz);
        }
        if (distance < 0 && r.valid) distance = r.distance;
      }
    }
    for (let i = list.length - 1; i >= 0; i--) if (list[i].seen !== tick) list.splice(i, 1);
  }

  function trace(ctx, r, px, pz) {
    const path = r.path;
    ctx.beginPath();
    ctx.moveTo(px, pz);
    ctx.lineTo(r.qx, r.qz);
    for (let i = r.idx + 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].z);
    ctx.lineTo(r.tx, r.tz);
  }

  return {
    update, trace,
    get count() { return list.length; },
    at: (i) => list[i],
    get distance() { return distance; },
    clear() { list.length = 0; distance = -1; },
  };
}
