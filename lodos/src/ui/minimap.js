// Minimap: rotating radar (HUD, top-left) + full map (pause menu) + GPS routes. See ARCHITECTURE.md ("ui").
// createMinimap(game, container) → { update(dt), setVisible(bool), resize(), openFullMap(el), dispose() }
// The city is rendered ONCE into an offscreen "chart" (minimapChart.js) and blitted with a rotation each redraw; redraws are
// throttled to 24 Hz (15 Hz on potato / low; unchanged views are skipped). Blips come from game.ui.blips.list, police units from game.police.units, static icons from
// game.world.pois, routes from game.world.nav.findPath (minimapRoute.js). Every dependency may be a stub or missing.
// Places (shops, hospital, police, garage, safehouse, ferry, races, mission starts …) are round icon badges from
// minimapIcons.js — on the radar icons only, no text; activity blips that sit on a place are not drawn twice, and
// mission-start blips (tag 'mission-start') become 'mission' badges with the title's initial.
// Beyond the contract:
//   closeFullMap()                 called by menus.js when the map screen goes away (also auto-closes when its host leaves the DOM)
//   fullMapOpen (bool)
//   routeDistance                  metres along the GPS route of the first routed blip, −1 when there is none
//   waypoint                       the custom waypoint blip or null;  setWaypoint(x, z, label?) → blip,  clearWaypoint()
//                                  (a ui blip { type: 'objective', route: true, tag: 'waypoint' }; removed on arrival within 14 m)
//   range                          current radar range in metres (player → top edge); widens with speed
//   expandMap(bool?) / toggleMap()  the in-game ENLARGED map (minimapFull.js overlay mode) over the running game; it does
//   mapExpanded (bool)             not pause. Opened by tapping / clicking the radar or the N key; closed the same way or
//                                  by its ✕ button. Lives in #hud-layer under the touch layer: touches reach it through
//                                  game.input.touch.addZone (radar + overlay buttons before the on-screen controls; the
//                                  map surface after the move-stick zone, so the stick keeps working), mouse directly.
//   bigMap                         the overlay's full-map instance (harness / tests)
//   fullMap                        the pause-menu full-map instance (harness / tests)
import { injectCSS } from './theme.js';
import { isLowEnd } from '../core/config.js';
import { readColors, buildChartJob, sprite, BLIP_COLOR, BLIP_RANK } from './minimapChart.js';
import { PLACE, placeKind, badge, countSprite, initial, createClusterer } from './minimapIcons.js';
import { createRoutes, resolveTarget } from './minimapRoute.js';
import { createFullMap, FULLMAP_CSS } from './minimapFull.js';

const REDRAW = 1 / 24, REDRAW_LOW = 1 / 15, RANGE_MIN = 92, RANGE_MAX = 235, ANCHOR_Y = 0.66, WAYPOINT_TAG = 'waypoint', ARRIVE = 14;
const CSS = `.mm-radar { display: block; pointer-events: none; }
.mm-radar-host { pointer-events: auto; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }` + FULLMAP_CSS;
const TAP_SLOP = 16, TAP_MAX_MS = 600, RADAR_PAD = 14, REDRAW_BEHIND = 1 / 10, ANIM_MS = 280;

export function createMinimap(game, container) {
  injectCSS('lodos-minimap', CSS);
  const colors = readColors(game.uiRoot);
  const canvas = document.createElement('canvas');
  canvas.className = 'mm-radar';
  container.appendChild(canvas);
  container.classList.add('mm-radar-host');
  container.setAttribute('role', 'button');
  container.setAttribute('aria-label', 'Haritayı büyüt');
  const ctx = canvas.getContext('2d');
  const routes = createRoutes(game);
  const tp = { x: 0, z: 0 };
  const order = [];
  const dyn = [];
  const clus = createClusterer(96);

  // ------------------------------------------------------------------ shared state (radar + full map)
  const core = {
    game, colors, routes,
    data: null, decks: null, chart: null, pois: [], districts: [],
    isPlaceBlip, missionStarts,
    player: { ok: false, x: 0, z: 0, yaw: 0, speed: 0 },
    time: 0,
    ensureWorld, readPlayer, blipColor, policeAt, setWaypoint, clearWaypoint,
    get waypoint() { return findWaypoint(); },
  };
  let worldRetry = 0;

  let chartJob = null;
  function pumpChart(deadline) {
    const job = chartJob;
    if (!job) return;
    let ok = false;
    try {
      const left = deadline && typeof deadline.timeRemaining === 'function' && !deadline.didTimeout ? deadline.timeRemaining() : 0;
      ok = job.step(Math.max(2, Math.min(isLowEnd(game.quality) ? 4 : 8, left)));
    } catch (e) { chartJob = null; console.error('[minimap] chart failed', e); return; }
    if (ok) { chartJob = null; if (core.data) { core.chart = job.chart; acc = 1; sinceDraw = 1; } return; }
    schedulePump();
  }
  function schedulePump() {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(pumpChart, { timeout: 120 });
    else setTimeout(pumpChart, 16);
  }
  function startChart(job) { chartJob = job; core.chart = null; schedulePump(); }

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
    // perf (wave 3): the chart is built in slices from idle callbacks (≤ 4 ms each) instead of one block at boot; the
    // radar draws without it (blips, routes) until it is done
    try { startChart(buildChartJob(data, core.decks, Math.min(1, cap / span))); } catch (e) { core.chart = null; console.error('[minimap] chart failed', e); }
    // static places (badge icons), highest priority first
    const pois = Array.isArray(w.pois) ? w.pois : [];
    for (const p of pois) {
      const kind = placeKind(p);
      if (kind && typeof p.x === 'number' && p.x === p.x && typeof p.z === 'number' && p.z === p.z) {
        const st = PLACE[kind];
        core.pois.push({ x: p.x, z: p.z, type: p.type, kind, label: p.label || st.label, prio: st.prio, sprite: badge(kind) });
      }
    }
    core.pois.sort((p, q) => q.prio - p.prio);
    // district labels at the centroid of their buildings, biggest districts first
    const acc = {};
    for (const k of Array.isArray(data.blocks) ? data.blocks : []) {
      if (!k.district) continue;
      const a = acc[k.district] || (acc[k.district] = { x: 0, z: 0, n: 0 });
      a.x += k.x; a.z += k.z; a.n++;
    }
    const names = w.layout && Array.isArray(w.layout.districts) ? w.layout.districts : [];
    for (const d of names) {
      const a = acc[d.id];
      if (a && a.n > 3) core.districts.push({ name: String(d.name).toLocaleUpperCase('tr'), x: a.x / a.n, z: a.z / a.n, n: a.n });
    }
    core.districts.sort((p, q) => q.n - p.n);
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

  /** Blips the place badges already show: mission starts, and activity blips that sit on a map place (shops, garage …). */
  const placeBlip = new WeakMap();
  function isPlaceBlip(b) {
    if (!b || typeof b !== 'object') return false;
    if (b.tag === 'mission-start') return true;
    if (b.tag !== 'activity') return false;
    let v = placeBlip.get(b);
    if (v === undefined) {
      v = false;
      if (core.data && resolveTarget(b.target, tp)) {
        for (const p of core.pois) if (Math.abs(p.x - tp.x) < 24 && Math.abs(p.z - tp.z) < 24) { v = true; break; }
        placeBlip.set(b, v);
      }
    }
    return v;
  }
  /** Mission-start blips (shown as 'mission' badges) into out (reused array); returns out. */
  function missionStarts(out) {
    out.length = 0;
    const l = blipList();
    if (l) for (let i = 0; i < l.length; i++) { const b = l[i]; if (b && b.tag === 'mission-start') out.push(b); }
    return out;
  }
  const mBadges = new WeakMap();
  function missionBadge(b) {
    let e = mBadges.get(b);
    if (!e) { e = { label: null, spr: null }; mBadges.set(b, e); }
    if (e.label !== b.label || !e.spr) { e.label = b.label; e.spr = badge('mission', initial(b.label)); }
    return e.spr;
  }
  core.missionBadge = missionBadge;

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
  let sinceDraw = 1;
  const last = { x: NaN, z: NaN, h: NaN, r: NaN };

  function resize() {
    const cw = container.clientWidth, ch = container.clientHeight;
    if (!cw || !ch) { sizeT = 0; return; }
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    if (w !== W || h !== H) {
      W = w; H = h; canvas.width = w; canvas.height = h;
      glass = makeGlass(w, h);
    }
    acc = 1; sinceDraw = 1;
    full.resize();
    big.resize();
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

    // places: round badges (icons only, no text), mission starts first, overlapping ones merged into one badge
    const bsz = Math.max(17, Math.min(22, css * 0.15)) * dpr, bh = bsz * 0.5;
    clus.reset(bsz * 0.8);
    const ms = missionStarts(dyn);
    for (let i = 0; i < ms.length; i++) {
      if (!resolveTarget(ms[i].target, tp)) continue;
      const x = a * tp.x - b * tp.z + e, y = b * tp.x + a * tp.z + f;
      if (x < -bh || y < -bh || x > W + bh || y > H + bh) continue;
      clus.add(x, y, ms[i], 'mission');
    }
    const pois = core.pois;
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i], x = a * p.x - b * p.z + e, y = b * p.x + a * p.z + f;
      if (x < -bh || y < -bh || x > W + bh || y > H + bh) continue;
      clus.add(x, y, p, p.kind);
    }
    for (let i = 0; i < clus.n; i++) {
      const r = clus.ref[i], spr = clus.kind[i] === 'mission' ? missionBadge(r) : r.sprite;
      ctx.drawImage(spr, clus.x[i] - bh, clus.y[i] - bh, bsz, bsz);
      if (clus.count[i] > 1) { const cs = bsz * 0.5; ctx.drawImage(countSprite(clus.count[i]), clus.x[i] + bh - cs * 0.62, clus.y[i] - bh - cs * 0.38, cs, cs); }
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
        const start = bl.tag === 'mission-start';
        if (!start && isPlaceBlip(bl)) continue;
        if (!resolveTarget(bl.target, tp)) continue;
        let x = a * tp.x - b * tp.z + e, y = b * tp.x + a * tp.z + f;
        const dx = x - mx, dy = y - my;
        const t = Math.min((mx - inset) / Math.max(1e-3, Math.abs(dx)), (my - inset) / Math.max(1e-3, Math.abs(dy)));
        if ((start || bl.badge) && t >= 1) continue;          // on the radar: drawn as a badge above (badge blips: off-radar ones are not pinned to the edge)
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
        if (start) ctx.drawImage(missionBadge(bl), x - size * 0.5, y - size * 0.5, size, size);
        else if (bl.badge && PLACE[bl.badge]) ctx.drawImage(badge(bl.badge), x - size * 0.5, y - size * 0.5, size, size);      // blip.badge: a place icon (races / stadium)
        else ctx.drawImage(sprite(BLIP_COLOR[bl.type] ? bl.type : 'objective', color), x - size * 0.5, y - size * 0.5, size, size);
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
    if (visible && big.isOpen) big.tick(dt);
    if (!touchHooked) hookTouch(step);
    // Perf (wave 3): 15 Hz on the low-end presets (24 Hz otherwise); a radar that would look the same (player,
    // heading and range unchanged, no routes) is redrawn at most every 0.5 s (moving blips)
    const lowEnd = isLowEnd(game.quality);
    if (!visible || acc < (expanded ? REDRAW_BEHIND : lowEnd ? REDRAW_LOW : REDRAW)) return;
    const el = acc > 0.25 ? 0.25 : acc;
    acc = 0;
    sinceDraw += el;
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
    const hd = cameraHeading();
    if (sinceDraw < 0.5 && !routes.count && Math.abs(pl.x - last.x) + Math.abs(pl.z - last.z) < 0.15 && Math.abs(hd - last.h) < 0.004 && Math.abs(range - last.r) < 0.3) return;
    last.x = pl.x; last.z = pl.z; last.h = hd; last.r = range; sinceDraw = 0;
    draw();
  }

  const full = createFullMap(core);
  const offResize = game.events && typeof game.events.on === 'function' ? game.events.on('resize', () => { sizeT = 0; big.resize(); }) : null;

  // ------------------------------------------------------------------ enlarged in-game map
  const hudLayer = (container.closest && container.closest('#hud-layer')) || game.uiRoot || container.parentElement;
  const bigEl = document.createElement('div');
  bigEl.className = 'mm-big';
  hudLayer.insertBefore(bigEl, hudLayer.firstChild);
  const big = createFullMap(core, { overlay: true, onClose: () => expandMap(false) });
  let expanded = false, closeTimer = 0, touchHooked = false, touchT = 0, offZones = null;
  const reduceMQ = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  function rectIn(el) {   // layout box (ignores the running transform), client coordinates
    const L = hudLayer.getBoundingClientRect();
    return { left: L.left + el.offsetLeft, top: L.top + el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
  }
  function radarTransform() {
    const r = container.getBoundingClientRect(), o = rectIn(bigEl);
    if (!r.width || !o.width || !o.height) return '';
    return `translate(${(r.left - o.left).toFixed(1)}px, ${(r.top - o.top).toFixed(1)}px) scale(${(r.width / o.width).toFixed(4)}, ${(r.height / o.height).toFixed(4)})`;
  }
  function finishClose() {
    closeTimer = 0;
    if (expanded) return;
    big.close();
    bigEl.classList.remove('on');
    bigEl.style.transform = ''; bigEl.style.opacity = '';
  }
  function expandMap(v) {
    const want = v === undefined ? !expanded : !!v;
    if (want === expanded) return expanded;
    expanded = want;
    const reduce = !!(reduceMQ && reduceMQ.matches);
    container.setAttribute('aria-label', want ? 'Haritayı küçült' : 'Haritayı büyüt');
    if (want) {
      if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
      const wasOpen = big.isOpen;
      bigEl.classList.add('on');
      if (!wasOpen) {
        bigEl.style.transition = 'none';
        bigEl.style.transform = reduce ? '' : radarTransform();
        bigEl.style.opacity = reduce ? '0' : '0.35';
        big.open(bigEl);
        void bigEl.offsetWidth;          // commit the start state
        bigEl.style.transition = '';
      }
      bigEl.style.transform = ''; bigEl.style.opacity = '';
      sound('ui_click');
    } else {
      if (!big.isOpen) { finishClose(); return expanded; }
      bigEl.style.transform = reduce ? '' : radarTransform();
      bigEl.style.opacity = '0';
      closeTimer = setTimeout(finishClose, reduce ? 140 : ANIM_MS);
      sound('ui_back');
    }
    acc = 1;
    return expanded;
  }
  function sound(name) { try { const au = game.audio; if (au && typeof au.play === 'function') au.play(name); } catch (err) { /* optional */ } }

  // radar tap: mouse and touches that reach it directly (the touch layer is hidden) …
  const tapD = { id: -1, x: 0, y: 0, t: 0, kind: 0, btn: null };
  function radarDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    tapD.id = e.pointerId; tapD.x = e.clientX; tapD.y = e.clientY; tapD.t = performance.now(); tapD.kind = 1;
    try { container.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  }
  function radarUp(e) {
    e.stopPropagation();
    if (e.pointerId !== tapD.id) return;
    tapD.id = -1;
    if (e.type === 'pointerup' && isTap(e.clientX, e.clientY)) expandMap();
  }
  function isTap(x, y) { return Math.abs(x - tapD.x) + Math.abs(y - tapD.y) < TAP_SLOP && performance.now() - tapD.t < TAP_MAX_MS; }
  container.addEventListener('pointerdown', radarDown);
  container.addEventListener('pointerup', radarUp);
  container.addEventListener('pointercancel', radarUp);

  // … and touches routed by the touch layer, which sits above the HUD
  function radarHit(x, y) {
    const r = container.getBoundingClientRect();
    return r.width > 0 && x >= r.left - RADAR_PAD && x <= r.right + RADAR_PAD && y >= r.top - RADAR_PAD && y <= r.bottom + RADAR_PAD;
  }
  const zoneTop = {
    high: true,
    hit(x, y) { return visible && ((expanded && big.isOpen && !!big.buttonAt(x, y)) || radarHit(x, y)); },
    down(id, x, y) {
      tapD.id = id; tapD.x = x; tapD.y = y; tapD.t = performance.now();
      tapD.btn = expanded && big.isOpen ? big.buttonAt(x, y) : null; tapD.kind = tapD.btn ? 2 : 1;
    },
    move() {},
    up(id, x, y, cancelled) {
      if (id !== tapD.id) return;
      tapD.id = -1;
      if (cancelled) return;
      if (tapD.kind === 2) { if (tapD.btn && big.buttonAt(x, y) === tapD.btn) big.press(tapD.btn); }
      else if (isTap(x, y)) expandMap();
      tapD.btn = null;
    },
  };
  const zoneMap = {
    high: false,
    hit(x, y) { return visible && expanded && big.isOpen && big.contains(x, y); },
    down(id, x, y) { big.pointer.down(id, x, y); },
    move(id, x, y) { big.pointer.move(id, x, y); },
    up(id, x, y, cancelled) { big.pointer.up(id, x, y, cancelled); },
  };
  function hookTouch(step) {
    touchT -= step;
    if (touchT > 0) return;
    touchT = 1;
    const inp = game.input, t = inp && !inp.isStub ? inp.touch : null;
    if (!t || typeof t.addZone !== 'function') return;
    touchHooked = true;
    const a = t.addZone(zoneTop), b = t.addZone(zoneMap);
    offZones = () => { if (typeof a === 'function') a(); if (typeof b === 'function') b(); };
  }

  function onKey(e) {
    if (e.code !== 'KeyN' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target, tag = tg && tg.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (tg && tg.isContentEditable)) return;
    if (!visible || game.mode !== 'play' || game.paused) return;
    expandMap();
  }
  window.addEventListener('keydown', onKey);

  ensureWorld();
  resize();

  return {
    update, resize,
    setVisible(v) { visible = !!v; if (visible) { acc = 1; sinceDraw = 1; } bigEl.style.visibility = visible ? '' : 'hidden'; },
    expandMap, toggleMap() { return expandMap(); },
    get mapExpanded() { return expanded; },
    get bigMap() { return big; },
    get fullMap() { return full; },
    openFullMap(el) { full.open(el); },
    closeFullMap() { full.close(); },
    get fullMapOpen() { return full.isOpen; },
    get routeDistance() { return routes.distance; },
    get waypoint() { return findWaypoint(); },
    get range() { return range; },
    setWaypoint, clearWaypoint,
    dispose() {
      full.close();
      expanded = false;
      if (closeTimer) clearTimeout(closeTimer);
      big.close(); bigEl.remove();
      if (offZones) offZones();
      window.removeEventListener('keydown', onKey);
      container.removeEventListener('pointerdown', radarDown);
      container.removeEventListener('pointerup', radarUp);
      container.removeEventListener('pointercancel', radarUp);
      container.classList.remove('mm-radar-host');
      if (typeof offResize === 'function') offResize();
      routes.clear();
      canvas.remove();
      chartJob = null; core.chart = null; core.data = null; core.pois.length = 0; core.districts.length = 0;
    },
  };
}
