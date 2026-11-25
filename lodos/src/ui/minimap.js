// Minimap: rotating radar (HUD, top-left) + full map (pause menu) + GPS routes. See ARCHITECTURE.md ("ui").
// createMinimap(game, container) → { update(dt), setVisible(bool), resize(), openFullMap(el), dispose() }
// The city is rendered ONCE into an offscreen "chart" (minimapChart.js) and blitted with a rotation each redraw; redraws are
// throttled to ~30 Hz. Blips come from game.ui.blips.list, police units from game.police.units, static icons from
// game.world.pois, routes from game.world.nav.findPath (minimapRoute.js). Every dependency may be a stub or missing.
// Beyond the contract:
//   closeFullMap()                 called by menus.js when the map screen goes away (also auto-closes when its host leaves the DOM)
//   fullMapOpen (bool)
//   routeDistance                  metres along the GPS route of the first routed blip, −1 when there is none
//   waypoint                       the custom waypoint blip or null;  setWaypoint(x, z, label?) → blip,  clearWaypoint()
//                                  (a ui blip { type: 'objective', route: true, tag: 'waypoint' }; removed on arrival within 14 m)
//   range                          current radar range in metres (player → top edge); widens with speed
import { injectCSS } from './theme.js';
import { isLowEnd } from '../core/config.js';
import { readColors, buildChart, sprite, BLIP_COLOR, BLIP_RANK, POI_STYLE } from './minimapChart.js';
import { createRoutes, resolveTarget } from './minimapRoute.js';
import { createFullMap, FULLMAP_CSS } from './minimapFull.js';

const REDRAW = 1 / 31, RANGE_MIN = 92, RANGE_MAX = 235, ANCHOR_Y = 0.66, WAYPOINT_TAG = 'waypoint', ARRIVE = 14;
const CSS = `.mm-radar { display: block; pointer-events: none; }` + FULLMAP_CSS;

export function createMinimap(game, container) {
  injectCSS('lodos-minimap', CSS);
  const colors = readColors(game.uiRoot);
  const canvas = document.createElement('canvas');
  canvas.className = 'mm-radar';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const routes = createRoutes(game);
  const tp = { x: 0, z: 0 };
  const order = [];

  // ------------------------------------------------------------------ shared state (radar + full map)
  const core = {
    game, colors, routes,
    data: null, decks: null, chart: null, pois: [], districts: [],
    player: { ok: false, x: 0, z: 0, yaw: 0, speed: 0 },
    time: 0,
    ensureWorld, readPlayer, blipColor, policeAt, setWaypoint, clearWaypoint,
    get waypoint() { return findWaypoint(); },
  };
  let worldRetry = 0;

  function ensureWorld() {
    if (core.data) return true;
    const w = game.world;
    if (!w || w.isStub || typeof w.getMinimapData !== 'function') return false;
    let data = null;
    try { data = w.getMinimapData(); } catch (e) { data = null; }
    if (!data || !data.bounds || !(data.bounds.maxX > data.bounds.minX) || !(data.bounds.maxZ > data.bounds.minZ)) return false;
    core.data = data;
    core.decks = w.layout && Array.isArray(w.layout.decks) ? w.layout.decks : null;
    const b = data.bounds, span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const cap = isLowEnd(game.quality) ? (game.quality.name === 'potato' ? 1280 : 1536) : game.isMobile ? 1792 : 2048;
    try { core.chart = buildChart(data, core.decks, Math.min(1, cap / span)); } catch (e) { core.chart = null; console.error('[minimap] chart failed', e); }
    // static icons
    const pois = Array.isArray(w.pois) ? w.pois : [];
    for (const p of pois) {
      const st = p && POI_STYLE[p.type];
      if (st && typeof p.x === 'number' && typeof p.z === 'number') core.pois.push({ x: p.x, z: p.z, type: p.type, label: p.label || st.label, style: st, sprite: sprite('poi:' + st.glyph, colors[st.color]) });
    }
    // district labels at the centroid of their buildings
    const acc = {};
    for (const k of Array.isArray(data.blocks) ? data.blocks : []) {
      if (!k.district) continue;
      const a = acc[k.district] || (acc[k.district] = { x: 0, z: 0, n: 0 });
      a.x += k.x; a.z += k.z; a.n++;
    }
    const names = w.layout && Array.isArray(w.layout.districts) ? w.layout.districts : [];
    for (const d of names) {
      const a = acc[d.id];
      if (a && a.n > 3) core.districts.push({ name: String(d.name).toLocaleUpperCase('tr'), x: a.x / a.n, z: a.z / a.n });
    }
    return true;
  }

  function readPlayer() {
    const p = game.player, s = core.player;
    s.ok = false;
    if (!p || p.isStub) return s;
    const pos = p.position;
    if (!pos || typeof pos.x !== 'number' || pos.x !== pos.x || typeof pos.z !== 'number' || pos.z !== pos.z) return s;
    s.ok = true; s.x = pos.x; s.z = pos.z;
    const v = p.inVehicle && p.vehicle ? p.vehicle : null;
    let yaw = v && typeof v.yaw === 'number' ? v.yaw : p.yaw;
    if (typeof yaw !== 'number' || yaw !== yaw) yaw = s.yaw;
    s.yaw = yaw;
    const vel = (v && v.velocity) || p.velocity;
    let sp = vel && typeof vel.x === 'number' ? Math.hypot(vel.x, vel.z) : v && typeof v.speed === 'number' ? Math.abs(v.speed) : 0;
    if (sp !== sp) sp = 0;
    s.speed = sp;
    return s;
  }

  function blipColor(b) {
    return typeof b.color === 'string' && b.color ? b.color : colors[BLIP_COLOR[b.type]] || colors.sun;
  }

  /** Position of police unit i into out; returns false when it has none. */
  function policeAt(u, out) {
    if (!u || u.alive === false) return false;
    return resolveTarget(u.position ? u : u.vehicle || u.entity || u.character || u, out);
  }

  // ------------------------------------------------------------------ waypoint
  function blipList() { const ui = game.ui; return ui && ui.blips && Array.isArray(ui.blips.list) ? ui.blips.list : null; }
  function findWaypoint() {
    const l = blipList();
    if (l) for (let i = 0; i < l.length; i++) if (l[i] && l[i].tag === WAYPOINT_TAG) return l[i];
    return null;
  }
  function clearWaypoint() { const ui = game.ui; if (ui && ui.blips && typeof ui.blips.clear === 'function') ui.blips.clear(WAYPOINT_TAG); }
  function setWaypoint(x, z, label) {
    const ui = game.ui;
    if (!ui || !ui.blips || typeof ui.blips.add !== 'function' || !(x === x) || !(z === z)) return null;
    clearWaypoint();
    return ui.blips.add({ target: { x, z }, type: 'objective', route: true, tag: WAYPOINT_TAG, label: label || 'İşaret' });
  }

  // ------------------------------------------------------------------ radar
  let W = 0, H = 0, dpr = 1, visible = true, acc = 1, sizeT = 0, range = RANGE_MIN, heading = Math.PI, glass = null;

  function resize() {
    const cw = container.clientWidth, ch = container.clientHeight;
    if (!cw || !ch) { sizeT = 0; return; }
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    if (w !== W || h !== H) {
      W = w; H = h; canvas.width = w; canvas.height = h;
      glass = makeGlass(w, h);
    }
    acc = 1;
    full.resize();
  }

  /** Static glass overlay: edge vignette + faint range ring around the player. */
  function makeGlass(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const r = Math.hypot(w, h) * 0.5;
    const grad = g.createRadialGradient(w / 2, h / 2, r * 0.5, w / 2, h / 2, r);
    grad.addColorStop(0, 'rgba(4, 12, 20, 0)');
    grad.addColorStop(1, 'rgba(7, 8, 11, 0.6)');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(236, 229, 216, 0.12)'; g.lineWidth = Math.max(1, dpr);
    g.beginPath(); g.arc(w / 2, h * ANCHOR_Y, h * 0.3, 0, Math.PI * 2); g.stroke();
    return c;
  }

  function cameraHeading() {
    const cam = game.camera;
    if (cam && cam.matrixWorld && cam.matrixWorld.elements) {
      const e = cam.matrixWorld.elements, fx = -e[8], fz = -e[10];
      if (fx * fx + fz * fz > 1e-4) heading = Math.atan2(fx, fz);
    }
    return heading;
  }

  function sortBlips(list) {
    order.length = 0;
    for (let i = 0; i < list.length; i++) if (list[i]) order.push(list[i]);
    // insertion sort by rank (tiny lists, no allocation)
    for (let i = 1; i < order.length; i++) {
      const b = order[i], rb = BLIP_RANK[b.type] || 0;
      let j = i - 1;
      while (j >= 0 && (BLIP_RANK[order[j].type] || 0) > rb) { order[j + 1] = order[j]; j--; }
      order[j + 1] = b;
    }
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const pl = core.player, chart = core.chart;
    let px = pl.x, pz = pl.z;
    if (!pl.ok) {
      const cam = game.camera;
      if (!chart || !cam || !cam.position || !(cam.position.x === cam.position.x)) return;
      px = cam.position.x; pz = cam.position.z;
    }
    const cx = W * 0.5, cy = H * ANCHOR_Y, k = cy / range;
    const th = cameraHeading() - Math.PI, cs = Math.cos(th), sn = Math.sin(th);
    const a = k * cs, b = k * sn, e = cx - (a * px - b * pz), f = cy - (b * px + a * pz);   // screen = (a·x − b·z + e, b·x + a·z + f)

    if (chart) {
      const rad = Math.hypot(cx, cy) / k + 2, s = chart.scale;
      let sx = Math.floor((px - rad - chart.x0) * s), sy = Math.floor((pz - rad - chart.z0) * s);
      let ex = Math.ceil((px + rad - chart.x0) * s), ey = Math.ceil((pz + rad - chart.z0) * s);
      if (sx < 0) sx = 0; if (sy < 0) sy = 0; if (ex > chart.w) ex = chart.w; if (ey > chart.h) ey = chart.h;
      if (ex > sx && ey > sy) {
        ctx.setTransform(a, b, -b, a, e, f);
        ctx.drawImage(chart.canvas, sx, sy, ex - sx, ey - sy, chart.x0 + sx / s, chart.z0 + sy / s, (ex - sx) / s, (ey - sy) / s);
      }
    }

    // GPS routes
    if (pl.ok && routes.count) {
      ctx.setTransform(a, b, -b, a, e, f);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (let i = 0; i < routes.count; i++) {
        const r = routes.at(i);
        if (!r.valid) continue;
        routes.trace(ctx, r, px, pz);
        ctx.strokeStyle = 'rgba(4, 12, 20, 0.85)'; ctx.lineWidth = (5.2 * dpr) / k; ctx.stroke();
        ctx.strokeStyle = colors.sun; ctx.lineWidth = (3 * dpr) / k; ctx.stroke();
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (glass) ctx.drawImage(glass, 0, 0);
    const css = W / dpr, isz = Math.max(11, Math.min(17, css * 0.125)) * dpr, half = isz * 0.5;

    // static POIs (only while on the radar)
    const pois = core.pois;
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i], x = a * p.x - b * p.z + e, y = b * p.x + a * p.z + f;
      if (x < -half || y < -half || x > W + half || y > H + half) continue;
      ctx.drawImage(p.sprite, x - half * 0.92, y - half * 0.92, isz * 0.92, isz * 0.92);
    }

    // police units + wanted state
    const wanted = game.wanted, level = wanted && typeof wanted.level === 'number' ? wanted.level : 0;
    const flip = ((core.time * 3.2) | 0) & 1;
    const pol = game.police, units = pol && !pol.isStub && Array.isArray(pol.units) ? pol.units : null;
    if (units) {
      const spr = sprite('police', level > 0 && flip ? colors.coral : colors.police);
      for (let i = 0; i < units.length; i++) {
        if (!policeAt(units[i], tp)) continue;
        const x = a * tp.x - b * tp.z + e, y = b * tp.x + a * tp.z + f;
        if (x < -half || y < -half || x > W + half || y > H + half) continue;
        ctx.drawImage(spr, x - half, y - half, isz, isz);
      }
    }

    // blips, clamped to the edge with a direction tick
    const list = blipList();
    if (list && list.length) {
      sortBlips(list);
      const mx = W * 0.5, my = H * 0.5, inset = isz * 0.95;
      for (let i = 0; i < order.length; i++) {
        const bl = order[i];
        if (!resolveTarget(bl.target, tp)) continue;
        let x = a * tp.x - b * tp.z + e, y = b * tp.x + a * tp.z + f;
        const dx = x - mx, dy = y - my;
        const t = Math.min((mx - inset) / Math.max(1e-3, Math.abs(dx)), (my - inset) / Math.max(1e-3, Math.abs(dy)));
        let color = blipColor(bl);
        if (bl.type === 'police' && level > 0 && flip && !bl.color) color = colors.coral;
        let size = isz * (bl.type === 'objective' || bl.type === 'mission' ? 1.12 : bl.type === 'pickup' ? 0.82 : 1);
        if (t < 1) {
          if (bl.type === 'pickup') continue;
          x = mx + dx * t; y = my + dy * t;
          const l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l, r0 = size * 0.5, r1 = size * 0.86, hw = size * 0.26;
          ctx.beginPath();
          ctx.moveTo(x + ux * r1, y + uy * r1);
          ctx.lineTo(x + ux * r0 - uy * hw, y + uy * r0 + ux * hw);
          ctx.lineTo(x + ux * r0 + uy * hw, y + uy * r0 - ux * hw);
          ctx.closePath();
          ctx.lineWidth = 1.6 * dpr; ctx.strokeStyle = 'rgba(4, 12, 20, 0.9)'; ctx.stroke();
          ctx.fillStyle = color; ctx.fill();
          size *= 0.9;
        }
        ctx.drawImage(sprite(BLIP_COLOR[bl.type] ? bl.type : 'objective', color), x - size * 0.5, y - size * 0.5, size, size);
      }
    }

    // player arrow
    if (pl.ok) {
      const al = heading - pl.yaw, ps = isz * 1.2;
      ctx.translate(cx, cy); ctx.rotate(al);
      ctx.drawImage(sprite('player', colors.text), -ps * 0.5, -ps * 0.5, ps, ps);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    // north marker on the frame
    {
      const nx = sn, ny = -cs, mx = W * 0.5, my = H * 0.5, ns = isz * 0.95, inset = ns * 0.58;
      const t = Math.min((mx - inset) / Math.max(1e-3, Math.abs(nx)), (my - inset) / Math.max(1e-3, Math.abs(ny)));
      ctx.drawImage(sprite('north', colors.sun), mx + nx * t - ns * 0.5, my + ny * t - ns * 0.5, ns, ns);
    }

    // wanted flash on the rim
    if (level > 0) {
      ctx.globalAlpha = 0.55 + 0.35 * Math.sin(core.time * 9);
      ctx.strokeStyle = flip ? colors.coral : colors.police;
      ctx.lineWidth = 5 * dpr;
      ctx.strokeRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  function update(dt) {
    const step = dt > 0 && dt < 0.5 ? dt : 1 / 60;
    core.time += step;
    acc += step;
    if (!visible || acc < REDRAW) return;
    const el = acc > 0.25 ? 0.25 : acc;
    acc = 0;
    sizeT -= el;
    if (sizeT <= 0) { sizeT = 1; if (!W || !H) resize(); }
    if (!W || !H) return;
    if (!core.data) { worldRetry -= el; if (worldRetry <= 0) { worldRetry = 1; ensureWorld(); } }
    const pl = readPlayer();
    const want = RANGE_MIN + (RANGE_MAX - RANGE_MIN) * Math.min(1, pl.speed / 42);
    range += (want - range) * Math.min(1, el * (want > range ? 1.6 : 0.7));
    const list = blipList();
    routes.update(el, list, pl.ok, pl.x, pl.z);
    if (pl.ok && list) {
      const wp = findWaypoint();
      if (wp && resolveTarget(wp.target, tp) && Math.hypot(tp.x - pl.x, tp.z - pl.z) < ARRIVE) clearWaypoint();
    }
    draw();
  }

  const full = createFullMap(core);
  const offResize = game.events && typeof game.events.on === 'function' ? game.events.on('resize', () => { sizeT = 0; }) : null;
  ensureWorld();
  resize();

  return {
    update, resize,
    setVisible(v) { visible = !!v; if (visible) acc = 1; },
    openFullMap(el) { full.open(el); },
    closeFullMap() { full.close(); },
    get fullMapOpen() { return full.isOpen; },
    get routeDistance() { return routes.distance; },
    get waypoint() { return findWaypoint(); },
    get range() { return range; },
    setWaypoint, clearWaypoint,
    dispose() {
      full.close();
      if (typeof offResize === 'function') offResize();
      routes.clear();
      canvas.remove();
      core.chart = null; core.data = null; core.pois.length = 0; core.districts.length = 0;
    },
  };
}
