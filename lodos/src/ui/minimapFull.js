// Minimap helper: the full map shown inside the pause menu. createFullMap(core[, opts]) → { open(el), close(), resize(), isOpen, … }
// North-up, drag to pan, pinch / wheel / buttons to zoom, tap to set or clear the custom waypoint (tapping a place badge
// routes to that place; tapping a merged badge with a count zooms in on it).
// Places are round icon badges (minimapIcons.js); overlapping badges merge into the most important one + a count.
// NO names at overview zoom: place / blip names fade in between labelZoom[0] and [1] (0.5 → 0.75 px/m; the overlay
// uses lower values because it cannot zoom that far) and every label goes through a collision pass (blips > places >
// landmarks; district names: a few of the biggest at wide / mid zoom, only where they hit nothing). "Yerler" legend. Two stacked canvases: the base (city; redrawn only when the view changes — blitted from the
// chart at low zoom, drawn as vectors when zoomed in) and the overlay (labels, icons, route, blips, player; ~12 Hz).
// Runs its own requestAnimationFrame loop while open because the HUD does not update the minimap behind a menu; it
// stops and removes every listener on close() or as soon as its host element leaves the document.
// Overlay mode (createFullMap(core, { overlay: true, onClose })) is the in-game ENLARGED map that minimap.js shows over
// the running game: no rAF loop of its own (minimap.js calls tick(dt), redraws are capped at 30 Hz), a translucent
// base, the city always blitted from the pre-rendered chart (zoom is capped near the chart's resolution), auto-follows
// the player until the user pans (the recenter button resumes following), ✕ calls onClose, no legend. Extra API for
// routing touches that arrive through the touch layer (ui/touch.js addZone):
//   tick(dt) · pointer.down/move/up(id, clientX, clientY[, cancelled]) · buttonAt(clientX, clientY) → button | null ·
//   press(button) · contains(clientX, clientY) · follow (bool) · surface (the root element, null when closed)
// Harness helpers: zoom · fitZoom · labelZoom → [k0, k1] · view(zoom[, x, z]) · labelsShown · badgesShown ·
//   debug = true → labelRects() (CSS-px boxes of the labels + district names drawn last redraw)
import { FONT_DISPLAY, FONT_BODY } from './theme.js';
import { drawCity, sprite, BLIP_COLOR, BLIP_RANK } from './minimapChart.js';
import { PLACE, PLACE_ORDER, badge, countSprite, createClusterer, createLabeler, textWidth } from './minimapIcons.js';
import { resolveTarget } from './minimapRoute.js';

export const FULLMAP_CSS = `
.mm-full { position: absolute; inset: 0; overflow: hidden; touch-action: none; pointer-events: auto; cursor: grab; font-family: var(--font-body); }
.mm-full.drag { cursor: grabbing; }
.mm-full canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.mm-ctl { position: absolute; right: 8px; top: 8px; display: flex; flex-direction: column; gap: 6px; }
.mm-ctl button, .mm-leg-btn { width: 40px; height: 40px; padding: 0; border: 1px solid var(--line); border-radius: 2px; background: rgba(11, 13, 17, 0.86); color: var(--text);
  font: 600 22px/1 var(--font-display); display: flex; align-items: center; justify-content: center; cursor: pointer; touch-action: manipulation; }
.mm-ctl button:active, .mm-leg-btn:active { background: rgba(226, 166, 64, 0.3); }
.mm-ctl svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; }
.mm-leg-btn { position: absolute; left: 8px; bottom: 8px; width: auto; padding: 0 12px; height: 36px; font-size: 15px; letter-spacing: .08em; text-transform: uppercase; }
.mm-leg-btn.on { color: var(--sun); border-color: var(--sun); }
.mm-legend { position: absolute; left: 8px; bottom: 50px; width: min(calc(100% - 64px), 440px); max-height: calc(100% - 66px); overflow: hidden; display: none;
  grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); gap: 4px 12px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 2px;
  background: rgba(11, 13, 17, 0.9); font-size: 12.5px; color: var(--text); pointer-events: none; }
.mm-legend.on { display: grid; }
.mm-legend span { display: flex; align-items: center; gap: 7px; white-space: nowrap; min-width: 0; }
.mm-legend img { width: 22px; height: 22px; flex: none; }
.mm-info { position: absolute; left: 8px; top: 8px; max-width: calc(100% - 64px); padding: 5px 10px; border: 1px solid var(--line); border-radius: 2px; background: rgba(11, 13, 17, 0.86);
  font: 600 14px/1.25 var(--font-display); letter-spacing: .06em; color: var(--muted); pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mm-info b { color: var(--sun); font-weight: 600; }
.mm-big { position: absolute; display: none; z-index: 0; pointer-events: none; overflow: hidden; border-radius: var(--radius, 2px);
  top: var(--edge-t); bottom: var(--edge-b); left: calc(var(--edge-l) + var(--map) + 12px); right: calc(var(--edge-r) + var(--map) + 12px);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(236, 229, 216, 0.16), 0 10px 40px rgba(0, 0, 0, 0.45);
  transform-origin: 0 0; transition: transform .26s cubic-bezier(.2, .8, .2, 1), opacity .22s ease; }
.mm-big.on { display: block; }
@media (orientation: portrait) {
  .mm-big { left: var(--edge-l); right: var(--edge-r); top: calc(var(--edge-t) + var(--map) + 12px); bottom: var(--edge-b); }
}
@media (prefers-reduced-motion: reduce) { .mm-big { transition: opacity .12s linear; } }
.mm-full.mm-ov { cursor: crosshair; }
.mm-full.mm-ov.drag { cursor: grabbing; }
.mm-ov .mm-ctl { left: 8px; right: auto; flex-direction: row; }
.mm-ov .mm-ctl button { width: 44px; height: 44px; background: rgba(11, 13, 17, 0.8); }
.mm-ov .mm-ctl button.mm-x { color: var(--sun); border-color: rgba(226, 166, 64, 0.6); font-size: 24px; }
.mm-ov .mm-ctl button.lost { color: var(--sun); border-color: var(--sun); }
.mm-ov .mm-info { left: 292px; top: 15px; font-size: 13px; background: rgba(11, 13, 17, 0.72); max-width: calc(100% - 300px); }
.mm-ov .mm-ctl .mm-leg-btn { position: static; width: auto; height: 44px; padding: 0 10px; font-size: 15px; }
.mm-ov .mm-legend { left: 8px; top: 60px; bottom: auto; }
@media (orientation: portrait) { .mm-ov .mm-info { left: 8px; top: 60px; max-width: calc(100% - 16px); } .mm-ov .mm-legend { top: 96px; } }
.mm-hint { position: absolute; right: 8px; bottom: 8px; padding: 3px 8px; border-radius: 2px; background: rgba(11, 13, 17, 0.72); color: var(--muted);
  font: 600 12px/1.2 var(--font-display); letter-spacing: .06em; pointer-events: none; }
`;

const TAP_MOVE = 9, TAP_MS = 450, ZOOM_MAX = 3.2, OVERLAY_DT = 1 / 12, OV_DT = 1 / 30, SEARCH_R = 75, MAX_BLIPS = 64;
// place names fade in between these zooms (CSS px per metre); below LABEL_K0 the map shows icons only
const LABEL_K0 = 0.5, LABEL_K1 = 0.75;
const DASH = [7, 5], NO_DASH = [];
const byRank = (p, q) => (BLIP_RANK[p.type] || 0) - (BLIP_RANK[q.type] || 0);

function formatDistance(m) {
  if (!(m >= 0)) return '';
  if (m < 950) return Math.round(m / 10) * 10 + ' m';
  return (m / 1000).toFixed(1).replace('.', ',') + ' km';
}

export function createFullMap(core, opts) {
  const { game, colors, routes } = core;
  const OV = !!(opts && opts.overlay);
  const onCloseReq = opts && typeof opts.onClose === 'function' ? opts.onClose : null;
  let follow = true, ovAcc = 0, sizeDirty = false, meBtn = null, lostShown = false;
  const tp = { x: 0, z: 0 };
  const order = [];
  const pointers = new Map();
  let host = null, root = null, base = null, over = null, bctx = null, octx = null, info = null, legend = null, legBtn = null;
  let W = 0, H = 0, dpr = 1, cx = 0, cz = 0, k = 0.5, kFit = 0.2, raf = 0, last = 0, overT = 0, baseDirty = true, infoText = null;
  let tapId = -1, tapX = 0, tapY = 0, tapT = 0, tapOk = false, pinchD = 0, pinchK = 0, t = 0, labelsShown = 0;

  // ------------------------------------------------------------------ view
  function bounds() { return core.data ? core.data.bounds : null; }
  /** Overlay: never zoom far past the chart's own resolution (it is always blitted, never re-drawn as vectors). */
  function zMax() { return OV && core.chart ? Math.max(kFit * 2, (core.chart.scale * 1.8) / dpr) : ZOOM_MAX; }
  function clampView() {
    const b = bounds();
    if (!b) return;
    k = Math.max(kFit * 0.92, Math.min(zMax(), k));
    const hw = W / (2 * k), hh = H / (2 * k), mx = (b.minX + b.maxX) / 2, mz = (b.minZ + b.maxZ) / 2;
    cx = b.maxX - b.minX <= hw * 2 ? mx : Math.max(b.minX + hw, Math.min(b.maxX - hw, cx));
    cz = b.maxZ - b.minZ <= hh * 2 ? mz : Math.max(b.minZ + hh, Math.min(b.maxZ - hh, cz));
    baseDirty = true; overT = 0;
  }
  function zoomAt(f, sx, sy) {
    if (OV && follow) { sx = W / 2; sy = H / 2; }
    const wx = cx + (sx - W / 2) / k, wz = cz + (sy - H / 2) / k;
    k = Math.max(kFit * 0.92, Math.min(zMax(), k * f));
    cx = wx - (sx - W / 2) / k; cz = wz - (sy - H / 2) / k;
    clampView();
  }
  function centreOnPlayer() {
    const p = core.readPlayer();
    if (p.ok) { cx = p.x; cz = p.z; }
    clampView();
  }
  function resize() {
    if (!root) return;
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return;
    const first = !W;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === W && h === H && base.width === Math.round(w * dpr)) return;
    W = w; H = h;
    for (const c of [base, over]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const b = bounds();
    if (b) {
      kFit = Math.min(W / (b.maxX - b.minX), H / (b.maxZ - b.minZ));
      if (first && OV) { k = Math.max(kFit, Math.min(zMax(), Math.max(W, H) / 1100)); centreOnPlayer(); }
      else if (first) { k = Math.max(kFit, Math.min(0.55, Math.max(kFit * 2.2, W / (b.maxX - b.minX), H / (b.maxZ - b.minZ)))); centreOnPlayer(); }
    }
    uiDirty = true;
    clampView();
  }

  // ------------------------------------------------------------------ drawing
  function drawBase() {
    baseDirty = false;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, base.width, base.height);
    const data = core.data;
    if (!data) return;
    const s = k * dpr, chart = core.chart;
    bctx.fillStyle = OV ? 'rgba(8, 11, 15, 0.45)' : '#0b0e12';
    bctx.fillRect(0, 0, base.width, base.height);
    bctx.setTransform(s, 0, 0, s, base.width / 2 - cx * s, base.height / 2 - cz * s);
    if (chart && (OV || s <= chart.scale * 1.2)) {
      // blit only the visible part of the chart
      const cs = chart.scale, hw = base.width / (2 * s), hh = base.height / (2 * s);
      let sx = Math.floor((cx - hw - chart.x0) * cs), sy = Math.floor((cz - hh - chart.z0) * cs);
      let ex = Math.ceil((cx + hw - chart.x0) * cs), ey = Math.ceil((cz + hh - chart.z0) * cs);
      if (sx < 0) sx = 0; if (sy < 0) sy = 0; if (ex > chart.w) ex = chart.w; if (ey > chart.h) ey = chart.h;
      if (ex > sx && ey > sy) {
        bctx.imageSmoothingQuality = OV ? 'low' : 'high';
        if (OV) bctx.globalAlpha = 0.84;
        bctx.drawImage(chart.canvas, sx, sy, ex - sx, ey - sy, chart.x0 + sx / cs, chart.z0 + sy / cs, (ex - sx) / cs, (ey - sy) / cs);
        bctx.globalAlpha = 1;
      }
    } else {
      const b = data.bounds;
      bctx.save();
      bctx.beginPath(); bctx.rect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); bctx.clip();
      drawCity(bctx, data, core.decks, 1 / s, true);
      bctx.restore();
    }
  }

  // ------------------------------------------------------------------ labels: zoom-faded, collision-checked
  const clus = createClusterer(160), L = createLabeler(400), LD = createLabeler(48), dyn = [];
  const bx = new Float32Array(MAX_BLIPS), by = new Float32Array(MAX_BLIPS), bs = new Float32Array(MAX_BLIPS);
  const LMAX = 96, lw = new Float32Array(LMAX), lh = new Float32Array(LMAX), lx = new Float32Array(LMAX), ly = new Float32Array(LMAX), la = new Float32Array(LMAX), lt = new Array(LMAX).fill(null), lt2 = new Array(LMAX).fill(null), lc = new Array(LMAX).fill(null);
  let ln = 0, labSize = 12, labKey = 12, debug = false;
  const districtRects = [];
  const smooth = (a, b, v) => { const x = Math.max(0, Math.min(1, (v - a) / (b - a))); return x * x * (3 - 2 * x); };
  /** Zoom (CSS px per metre) where place names start / finish fading in. The overlay never zooms past zMax(). */
  function labelZoom(out) {
    const z = zMax();
    out[0] = Math.min(LABEL_K0, z * 0.62); out[1] = Math.min(LABEL_K1, z * 0.9);
    return out;
  }
  const lz = [0, 0];
  const uiR = new Float32Array(6 * 4);
  let uiN = 0, uiDirty = true;
  /** Device-px boxes of the DOM controls over the canvas (info line, buttons, hint): labels keep clear of them. */
  function measureUi() {
    uiDirty = false; uiN = 0;
    if (!root) return;
    const els = root.querySelectorAll('.mm-info, .mm-ctl, .mm-leg-btn, .mm-hint');
    for (let i = 0; i < els.length && uiN < 6; i++) {
      const el = els[i];
      if (el.offsetParent === null || !el.offsetWidth) continue;
      const j = uiN++ * 4;
      uiR[j] = (el.offsetLeft - 4) * dpr; uiR[j + 1] = (el.offsetTop - 4) * dpr; uiR[j + 2] = (el.offsetWidth + 8) * dpr; uiR[j + 3] = (el.offsetHeight + 8) * dpr;
    }
  }
  /** Try to place a label next to an icon at (x, y) (device px, icon half-size h): right, left, above, below. */
  function placeLabel(text, x, y, h, color, alpha) {
    if (ln >= LMAX || alpha < 0.04) return false;
    const w = textWidth(octx, labKey, text) + 4 * dpr, th = labSize * dpr * 1.25, g = 3 * dpr;
    let px = 0, py = 0, ok = false;
    for (let i = 0; i < 4 && !ok; i++) {
      if (i === 0) { px = x + h + g; py = y - th / 2; }
      else if (i === 1) { px = x - h - g - w; py = y - th / 2; }
      else if (i === 2) { px = x - w / 2; py = y - h - g - th; }
      else { px = x - w / 2; py = y + h + g; }
      ok = px >= 0 && py >= 0 && px + w <= over.width && py + th <= over.height && L.free(px, py, w, th);
    }
    if (!ok) return false;
    L.take(px, py, w, th); LD.take(px, py, w, th);
    lw[ln] = w; lh[ln] = th; lx[ln] = px + 2 * dpr; ly[ln] = py + th / 2; la[ln] = alpha; lt[ln] = text; lc[ln] = color; ln++;
    return true;
  }

  function drawOverlay() {
    const c = octx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, over.width, over.height);
    if (!core.data) return;
    const s = k * dpr, ox = over.width / 2 - cx * s, oz = over.height / 2 - cz * s, OW = over.width, OH = over.height;
    c.textBaseline = 'middle'; c.lineJoin = 'round';
    const small = W < 520;
    const isz = (small ? 17 : 20) * dpr, half = isz / 2;
    const bsz = (small ? 24 : 26) * dpr, bh = bsz / 2;
    labelZoom(lz);
    const aPlace = smooth(lz[0], lz[1], k), aBlip = smooth(lz[0] * 0.75, lz[1] * 0.8, k);
    labSize = small ? 12 : 12.5; labKey = labSize * dpr;
    L.reset(); LD.reset(); ln = 0;
    if (uiDirty) measureUi();
    for (let i = 0; i < uiN; i++) { const j = i * 4; L.take(uiR[j], uiR[j + 1], uiR[j + 2], uiR[j + 3]); LD.take(uiR[j], uiR[j + 1], uiR[j + 2], uiR[j + 3]); }

    // ---- 1. places → clusters (mission starts first, then by priority)
    clus.reset(bsz * 0.9);
    const ms = core.missionStarts(dyn);
    for (let i = 0; i < ms.length; i++) {
      if (!resolveTarget(ms[i].target, tp)) continue;
      const x = tp.x * s + ox, y = tp.z * s + oz;
      if (x < -bh || y < -bh || x > OW + bh || y > OH + bh) continue;
      clus.add(x, y, ms[i], 'mission');
    }
    for (const p of core.pois) {
      const x = p.x * s + ox, y = p.z * s + oz;
      if (x < -bh || y < -bh || x > OW + bh || y > OH + bh) continue;
      clus.add(x, y, p, p.kind);
    }
    for (let i = 0; i < clus.n; i++) { L.take(clus.x[i] - bh, clus.y[i] - bh, bsz, bsz); LD.take(clus.x[i] - bh, clus.y[i] - bh, bsz, bsz); }

    // ---- 2. blips (not the ones a place badge already shows), sorted by rank
    const ui = game.ui, list = ui && ui.blips && Array.isArray(ui.blips.list) ? ui.blips.list : null;
    order.length = 0;
    if (list) {
      for (let i = 0; i < list.length && order.length < MAX_BLIPS; i++) { const bl = list[i]; if (bl && !core.isPlaceBlip(bl)) order.push(bl); }
      order.sort(byRank);
    }
    for (let i = 0; i < order.length; i++) {
      const bl = order[i];
      bs[i] = 0;
      if (!resolveTarget(bl.target, tp)) continue;
      const x = tp.x * s + ox, y = tp.z * s + oz;
      if (x < -isz || y < -isz || x > OW + isz || y > OH + isz) continue;
      const kind = BLIP_COLOR[bl.type] ? bl.type : 'objective';
      bx[i] = x; by[i] = y; bs[i] = isz * (kind === 'objective' || kind === 'mission' ? 1.15 : kind === 'pickup' ? 0.8 : 0.95);
      L.take(x - bs[i] / 2, y - bs[i] / 2, bs[i], bs[i]); LD.take(x - bs[i] / 2, y - bs[i] / 2, bs[i], bs[i]);
    }
    const pl = core.player;
    if (pl.ok) { const x = pl.x * s + ox, y = pl.z * s + oz, ps = isz * 1.25; L.take(x - ps / 2, y - ps / 2, ps, ps); }

    // ---- 3. label placement by priority: blips (highest rank first), places, landmarks
    c.font = `600 ${labSize * dpr}px ${FONT_BODY}`;
    if (aBlip > 0.04) {
      for (let i = order.length - 1; i >= 0; i--) {
        const bl = order[i];
        if (!(bs[i] > 0) || !bl.label || (bl.type === 'pickup' && aPlace < 0.5)) continue;
        placeLabel(String(bl.label), bx[i], by[i], bs[i] / 2, core.blipColor(bl), aBlip);
      }
    }
    if (aPlace > 0.04) {
      for (let i = 0; i < clus.n; i++) {
        if (clus.count[i] > 1) continue;
        const r = clus.ref[i];
        placeLabel(clus.kind[i] === 'mission' ? String(r.label || 'Görev') : r.label, clus.x[i], clus.y[i], bh, clus.kind[i] === 'mission' ? colors.mission : colors.text, aPlace);
      }
    }
    const aLm = smooth(Math.max(lz[1], 0.95), Math.max(lz[1], 0.95) + 0.35, k);
    if (aLm > 0.04) {
      const lms = Array.isArray(core.data.landmarks) ? core.data.landmarks : [];
      let prev = '';
      for (const l of lms) {
        if (!l.name || l.name === prev || l.type === 'billboard' || l.type === 'gate' || l.type === 'oil_tank' || l.type === 'crane') continue;
        prev = l.name;
        const x = l.x * s + ox, y = l.z * s + oz;
        if (x < 0 || y < 0 || x > OW || y > OH) continue;
        placeLabel(l.name, x, y, 6 * dpr, 'rgba(232, 186, 100, 0.95)', aLm * 0.95);
      }
    }

    // ---- 4. district names (under everything): a few big ones at mid zoom, none that collide
    {
      const wide = k < kFit * 1.4, maxN = wide ? 4 : k < lz[1] ? 8 : 99;
      const ds = Math.max(11, Math.min(24, 26 * k + 8)) * dpr, sp = ds * 0.2;
      c.font = `600 ${ds}px ${FONT_DISPLAY}`;
      c.textAlign = 'center';
      const hasLS = 'letterSpacing' in c;
      if (hasLS) c.letterSpacing = `${sp}px`;
      const alpha = 0.66 - 0.24 * aPlace;
      if (debug) districtRects.length = 0;
      let shown = 0;
      for (let i = 0; i < core.districts.length && shown < maxN; i++) {
        const d = core.districts[i];
        const x = d.x * s + ox, y = d.z * s + oz;
        const w = textWidth(c, 100000 + ds, d.name) + (hasLS ? 0 : d.name.length * sp) + 8 * dpr, h = ds * 1.3;
        if (x - w / 2 < 0 || x + w / 2 > OW || y - h / 2 < 0 || y + h / 2 > OH) continue;
        if (!LD.free(x - w / 2, y - h / 2, w, h)) continue;
        LD.take(x - w / 2, y - h / 2, w, h);
        if (debug) districtRects.push({ x: (x - w / 2) / dpr, y: (y - h / 2) / dpr, w: w / dpr, h: h / dpr, text: d.name, district: true });
        shown++;
        c.globalAlpha = alpha;
        c.lineWidth = 3 * dpr; c.strokeStyle = 'rgba(4, 12, 20, 0.7)'; c.strokeText(d.name, x, y);
        c.fillStyle = 'rgba(236, 229, 216, 0.95)'; c.fillText(d.name, x, y);
      }
      c.globalAlpha = 1;
      if (hasLS) c.letterSpacing = '0px';
      c.textAlign = 'left';
    }

    // ---- 5. routes
    if (pl.ok && routes.count) {
      c.setTransform(s, 0, 0, s, ox, oz);
      c.lineCap = 'round';
      for (let i = 0; i < routes.count; i++) {
        const r = routes.at(i);
        if (!r.valid) continue;
        routes.trace(c, r, pl.x, pl.z);
        c.strokeStyle = 'rgba(4, 12, 20, 0.85)'; c.lineWidth = (6 * dpr) / s; c.stroke();
        c.strokeStyle = colors.sun; c.lineWidth = (3.4 * dpr) / s; c.stroke();
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    // ---- 6. place badges (+ count pill on merged ones)
    for (let i = 0; i < clus.n; i++) {
      const r = clus.ref[i], spr = clus.kind[i] === 'mission' ? core.missionBadge(r) : r.sprite;
      c.drawImage(spr, clus.x[i] - bh, clus.y[i] - bh, bsz, bsz);
      if (clus.count[i] > 1) { const q = bsz * 0.56; c.drawImage(countSprite(clus.count[i]), clus.x[i] + bh - q * 0.62, clus.y[i] - bh - q * 0.38, q, q); }
    }

    // ---- 7. police
    const wanted = game.wanted, level = wanted && typeof wanted.level === 'number' ? wanted.level : 0;
    const flip = ((t * 3.2) | 0) & 1;
    const pol = game.police, units = pol && !pol.isStub && Array.isArray(pol.units) ? pol.units : null;
    const lk = level > 0 && wanted.state === 'search' ? wanted.lastKnownPosition : null;
    if (lk && typeof lk.x === 'number' && lk.x === lk.x && typeof lk.z === 'number') {
      const x = lk.x * s + ox, y = lk.z * s + oz, r = Math.max(14 * dpr, SEARCH_R * s);
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = 'rgba(77, 141, 255, 0.16)'; c.fill();
      c.globalAlpha = 0.55 + 0.35 * Math.sin(t * 5);
      DASH[0] = 7 * dpr; DASH[1] = 5 * dpr; c.setLineDash(DASH); c.strokeStyle = colors.police; c.lineWidth = 2 * dpr; c.stroke(); c.setLineDash(NO_DASH);
      c.globalAlpha = 1;
    }
    if (units) {
      const spr = sprite('police', level > 0 && flip ? colors.coral : colors.police);
      for (let i = 0; i < units.length; i++) {
        if (!core.policeAt(units[i], tp)) continue;
        c.drawImage(spr, tp.x * s + ox - half * 0.85, tp.z * s + oz - half * 0.85, isz * 0.85, isz * 0.85);
      }
    }

    // ---- 8. blips
    for (let i = 0; i < order.length; i++) {
      if (!(bs[i] > 0)) continue;
      const bl = order[i], x = bx[i], y = by[i], size = bs[i];
      const color = core.blipColor(bl), kind = BLIP_COLOR[bl.type] ? bl.type : 'objective';
      if (bl.tag === 'waypoint') {
        const ph = (t * 1.1) % 1;
        c.beginPath(); c.arc(x, y, size * (0.55 + ph * 0.9), 0, Math.PI * 2);
        c.strokeStyle = color; c.globalAlpha = 0.75 * (1 - ph); c.lineWidth = 2 * dpr; c.stroke(); c.globalAlpha = 1;
      }
      c.drawImage(bl.badge && PLACE[bl.badge] ? badge(bl.badge) : sprite(kind, color), x - size / 2, y - size / 2, size, size);
    }

    // ---- 9. player
    if (pl.ok) {
      const x = pl.x * s + ox, y = pl.z * s + oz, ps = isz * 1.25, ph = (t * 0.8) % 1;
      c.beginPath(); c.arc(x, y, ps * (0.5 + ph * 0.8), 0, Math.PI * 2);
      c.strokeStyle = colors.sea; c.globalAlpha = 0.7 * (1 - ph); c.lineWidth = 2 * dpr; c.stroke(); c.globalAlpha = 1;
      c.translate(x, y); c.rotate(Math.PI - pl.yaw);
      c.drawImage(sprite('player', colors.text), -ps / 2, -ps / 2, ps, ps);
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    // ---- 10. labels on top
    c.font = `600 ${labSize * dpr}px ${FONT_BODY}`;
    c.textAlign = 'left'; c.lineWidth = 3.2 * dpr; c.strokeStyle = 'rgba(4, 12, 20, 0.9)';
    for (let i = 0; i < ln; i++) {
      c.globalAlpha = la[i];
      c.strokeText(lt[i], lx[i], ly[i]);
      c.fillStyle = lc[i]; c.fillText(lt[i], lx[i], ly[i]);
      lt2[i] = lt[i]; lt[i] = null; lc[i] = null;
    }
    c.globalAlpha = 1;
    labelsShown = ln;

    // info line
    const wp = core.waypoint, dist = routes.distance;
    const text = wp ? `<b>${escapeHtml(String(wp.label || 'İşaret'))}</b>${dist >= 0 ? ' · ' + formatDistance(dist) : ''} · kaldırmak için işarete dokun`
      : dist >= 0 ? `Rota · <b>${formatDistance(dist)}</b>` : 'İşaret koymak için haritaya dokun';
    if (text !== infoText) { infoText = text; info.innerHTML = text; uiDirty = true; }
  }
  function escapeHtml(s) { return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

  function frame(now) {
    raf = 0;
    if (!root) return;
    if (!host || !host.isConnected) { close(); return; }
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now; t += dt; overT -= dt;
    if (!core.data) core.ensureWorld();
    if (root.clientWidth !== W || root.clientHeight !== H) resize();
    if (W && H) {
      if (baseDirty) drawBase();
      if (overT <= 0) {
        overT = OVERLAY_DT;
        const p = core.readPlayer();
        const ui = game.ui;
        routes.update(OVERLAY_DT, ui && ui.blips ? ui.blips.list : null, p.ok, p.x, p.z);
        drawOverlay();
      }
    }
    raf = requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ input
  // Pointer logic works on (id, clientX, clientY) so the same code serves DOM events and touches routed by ui/touch.js.
  function local(x, y, out) { const r = root.getBoundingClientRect(); out.x = x - r.left; out.y = y - r.top; return out; }
  const lp = { x: 0, y: 0 };
  let pinchMx = 0, pinchMy = 0;
  function setFollow(v) {
    follow = !!v;
    if (meBtn && lostShown !== !follow) { lostShown = !follow; meBtn.classList.toggle('lost', lostShown); }
  }
  function pDown(id, x, y) {
    if (!root) return;
    local(x, y, lp);
    pointers.set(id, { x: lp.x, y: lp.y });
    if (pointers.size === 1) { tapId = id; tapX = lp.x; tapY = lp.y; tapT = performance.now(); tapOk = true; root.classList.add('drag'); }
    else { tapOk = false; pinchD = 0; }
  }
  function pMove(id, x, y) {
    const p = pointers.get(id);
    if (!p || !root) return;
    local(x, y, lp);
    if (pointers.size === 1) {
      if (Math.abs(lp.x - tapX) + Math.abs(lp.y - tapY) > TAP_MOVE) tapOk = false;
      if (OV && tapOk) return;                  // a resting finger does not break auto-follow
      if (OV) setFollow(false);
      cx -= (lp.x - p.x) / k; cz -= (lp.y - p.y) / k;
      p.x = lp.x; p.y = lp.y;
      clampView();
    } else {
      p.x = lp.x; p.y = lp.y;
      let a = null, b = null;
      for (const q of pointers.values()) { if (!a) a = q; else if (!b) b = q; }
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pinchD > 0 && d > 4) {
        const wx = cx + (pinchMx - W / 2) / k, wz = cz + (pinchMy - H / 2) / k;   // world point under the previous midpoint
        k = Math.max(kFit * 0.92, Math.min(zMax(), pinchK * (d / pinchD)));
        if (OV) setFollow(false);
        cx = wx - (mx - W / 2) / k; cz = wz - (my - H / 2) / k;
        clampView();
      } else if (d > 4) { pinchD = d; pinchK = k; }
      pinchMx = mx; pinchMy = my;
    }
  }
  function pUp(id, cancelled) {
    if (!pointers.has(id)) return;
    pointers.delete(id);
    pinchD = 0;
    if (pointers.size === 0 && root) root.classList.remove('drag');
    if (!cancelled && tapOk && id === tapId && performance.now() - tapT < TAP_MS) tap(tapX, tapY);
    tapOk = false;
  }
  function onDown(e) {
    if (e.target !== over) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { over.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ }
    pDown(e.pointerId, e.clientX, e.clientY);
    e.preventDefault();
    if (OV) e.stopPropagation();
  }
  function onMove(e) {
    if (!pointers.has(e.pointerId)) return;
    pMove(e.pointerId, e.clientX, e.clientY);
    e.preventDefault();
  }
  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    try { over.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
    pUp(e.pointerId, e.type !== 'pointerup');
  }
  function sound(name) { try { const a = game.audio; if (a && typeof a.play === 'function') a.play(name); } catch (err) { /* optional */ } }
  function tap(sx, sy) {
    if (!core.data) return;
    const wx = cx + (sx - W / 2) / k, wz = cz + (sy - H / 2) / k, b = core.data.bounds;
    const wp = core.waypoint, reach = 20 / k;
    if (wp && resolveTarget(wp.target, tp) && Math.hypot(tp.x - wx, tp.z - wz) < reach) { core.clearWaypoint(); sound('ui_back'); overT = 0; return; }
    if (wx < b.minX || wx > b.maxX || wz < b.minZ || wz > b.maxZ) return;
    // a badge as last drawn: a merged one zooms in on it, a single one routes to that place
    const px = sx * dpr, py = sy * dpr, hit = (W < 520 ? 15 : 16) * dpr;
    let bi = -1, bd = hit * hit;
    for (let i = 0; i < clus.n; i++) { const dx = clus.x[i] - px, dy = clus.y[i] - py, d = dx * dx + dy * dy; if (d < bd) { bd = d; bi = i; } }
    if (bi >= 0 && clus.count[bi] > 1 && k < zMax() * 0.98) { zoomAt(2.2, sx, sy); sound('ui_click'); return; }
    if (bi >= 0) {
      const r = clus.ref[bi], isMission = clus.kind[bi] === 'mission';
      if (isMission) { if (resolveTarget(r.target, tp)) core.setWaypoint(tp.x, tp.z, String(r.label || 'Görev')); }
      else core.setWaypoint(r.x, r.z, r.label);
    } else core.setWaypoint(wx, wz);
    sound('ui_click');
    overT = 0;
  }
  function onWheel(e) {
    local(e.clientX, e.clientY, lp);
    zoomAt(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022), lp.x, lp.y);
    e.preventDefault();
  }
  function press(btn) {
    if (!btn || !root) return;
    const a = btn.getAttribute('data-a');
    if (a === 'close') { sound('ui_back'); if (onCloseReq) onCloseReq(); return; }
    if (a === 'in') zoomAt(1.5, W / 2, H / 2);
    else if (a === 'out') zoomAt(1 / 1.5, W / 2, H / 2);
    else if (a === 'me') { setFollow(true); centreOnPlayer(); }
    else if (a === 'legend') { const on = !legend.classList.contains('on'); legend.classList.toggle('on', on); legBtn.classList.toggle('on', on); }
    ovAcc = OV_DT;
    sound('ui_click');
  }
  function onClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (btn) { press(btn); if (OV) e.stopPropagation(); }
  }
  function stop(e) { e.stopPropagation(); }
  /** The control button under a client point (touches routed by ui/touch.js), with a few px of slack. */
  function buttonAt(x, y) {
    if (!root) return null;
    const list = root.querySelectorAll('button');
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.offsetParent === null) continue;
      const r = b.getBoundingClientRect();
      if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6) return b;
    }
    return null;
  }
  function contains(x, y) {
    if (!root) return false;
    const r = root.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
  /** Overlay mode: called by minimap.js every game frame; redraws at most at 30 Hz. */
  function tick(dt) {
    if (!root || !OV) return;
    if (!host || !host.isConnected) { close(); return; }
    const step = dt > 0 && dt < 0.5 ? dt : 1 / 60;
    t += step; ovAcc += step;
    if (ovAcc < OV_DT) return;
    const el = ovAcc > 0.25 ? 0.25 : ovAcc;
    ovAcc = 0;
    if (sizeDirty) { sizeDirty = false; resize(); }
    if (!W || !H || !core.data) return;
    const p = core.readPlayer();
    if (follow && p.ok && (Math.abs(p.x - cx) > 0.02 || Math.abs(p.z - cz) > 0.02)) { cx = p.x; cz = p.z; clampView(); }
    overT -= el;
    if (baseDirty || overT <= 0) {
      if (baseDirty) drawBase();
      overT = OVERLAY_DT;
      drawOverlay();
    }
  }
  const onResize = () => { if (root) { if (OV) sizeDirty = true; else resize(); } };

  // ------------------------------------------------------------------ lifecycle
  function open(el) {
    close();
    if (!el) return;
    host = el;
    root = document.createElement('div');
    root.className = OV ? 'mm-full mm-ov' : 'mm-full';
    root.innerHTML = OV ? `<canvas></canvas><canvas></canvas><div class="mm-info"></div>
<div class="mm-ctl"><button type="button" class="mm-x" data-a="close" aria-label="Haritayı küçült">✕</button>
<button type="button" data-a="me" aria-label="Konumuma odaklan"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg></button>
<button type="button" data-a="in" aria-label="Yakınlaştır">+</button><button type="button" data-a="out" aria-label="Uzaklaştır">−</button>
<button type="button" class="mm-leg-btn" data-a="legend">Yerler</button></div>
<div class="mm-legend" aria-label="Yerler"></div>${game.isTouch ? '' : '<div class="mm-hint">N · küçült</div>'}`
      : `<canvas></canvas><canvas></canvas><div class="mm-info"></div>
<div class="mm-ctl"><button type="button" data-a="in" aria-label="Yakınlaştır">+</button><button type="button" data-a="out" aria-label="Uzaklaştır">−</button>
<button type="button" data-a="me" aria-label="Konumuma git"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg></button></div>
<div class="mm-legend" aria-label="Yerler"></div><button type="button" class="mm-leg-btn" data-a="legend">Yerler</button>`;
    [base, over] = root.querySelectorAll('canvas');
    bctx = base.getContext('2d', { alpha: OV }); octx = over.getContext('2d');
    meBtn = root.querySelector('[data-a="me"]'); lostShown = false; follow = true; ovAcc = OV_DT; sizeDirty = false;
    info = root.querySelector('.mm-info'); legend = root.querySelector('.mm-legend'); legBtn = root.querySelector('.mm-leg-btn');
    infoText = null; uiDirty = true;
    core.ensureWorld();
    if (!core.data) { base.style.display = 'none'; root.querySelector('.mm-ctl').style.display = 'none'; legBtn.style.display = 'none'; info.style.display = 'none'; }
    for (const kind of PLACE_ORDER) {
      if (!(kind === 'mission' ? core.missionStarts(dyn).length : core.pois.some((p) => p.kind === kind))) continue;
      const span = document.createElement('span'), img = document.createElement('img');
      img.alt = ''; img.src = badge(kind).toDataURL();
      span.append(img, document.createTextNode(PLACE[kind].label));
      legend.appendChild(span);
    }
    dyn.length = 0;
    if (!legend.childElementCount) legBtn.style.display = 'none';
    host.appendChild(root);
    over.addEventListener('pointerdown', onDown);
    over.addEventListener('pointermove', onMove);
    over.addEventListener('pointerup', onUp);
    over.addEventListener('pointercancel', onUp);
    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('click', onClick);
    if (OV) { root.addEventListener('pointerdown', stop); root.addEventListener('pointerup', stop); }
    window.addEventListener('resize', onResize);
    W = 0; H = 0; t = 0; overT = 0; baseDirty = true;
    resize();
    if (!OV && W > 620 && H > 300 && legend.childElementCount) { legend.classList.add('on'); legBtn.classList.add('on'); }
    if (OV) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function close() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (!root) return;
    over.removeEventListener('pointerdown', onDown);
    over.removeEventListener('pointermove', onMove);
    over.removeEventListener('pointerup', onUp);
    over.removeEventListener('pointercancel', onUp);
    root.removeEventListener('wheel', onWheel);
    root.removeEventListener('click', onClick);
    root.removeEventListener('pointerdown', stop); root.removeEventListener('pointerup', stop);
    window.removeEventListener('resize', onResize);
    pointers.clear();
    root.remove();
    base.width = base.height = over.width = over.height = 0;   // release the backing stores right away
    root = host = base = over = bctx = octx = info = legend = legBtn = meBtn = null;
    W = H = 0;
  }

  return {
    open, close, tick, press, buttonAt, contains,
    resize() { if (root) { sizeDirty = true; if (!OV) resize(); } },
    pointer: { down: pDown, move: pMove, up(id, x, y, cancelled) { pUp(id, !!cancelled); } },
    get isOpen() { return !!root; },
    get follow() { return follow; },
    get surface() { return root; },
    get zoom() { return k; },
    /** Harness: label fade zooms [start, full], the labels drawn last redraw, badges (clusters) drawn last redraw. */
    get labelZoom() { return labelZoom([0, 0]); },
    get labelsShown() { return labelsShown; },
    /** Harness: CSS-px boxes of the place / blip labels and district names drawn last redraw (allocates). */
    set debug(v) { debug = !!v; },
    labelRects() {
      const out = [];
      for (let i = 0; i < labelsShown; i++) out.push({ x: (lx[i] - 2 * dpr) / dpr, y: (ly[i] - lh[i] / 2) / dpr, w: lw[i] / dpr, h: lh[i] / dpr, text: lt2[i] });
      return out.concat(districtRects);
    },
    get badgesShown() { return clus.n; },
    /** Set the view: zoom (CSS px per metre, clamped) and optionally the centre (world x, z; stops overlay follow). */
    view(z, x, zz) {
      if (!root) return;
      if (typeof z === 'number' && z > 0) k = z;
      if (typeof x === 'number' && typeof zz === 'number') { cx = x; cz = zz; if (OV) setFollow(false); }
      clampView(); overT = 0; ovAcc = OV_DT;
    },
    get fitZoom() { return kFit; },
  };
}
