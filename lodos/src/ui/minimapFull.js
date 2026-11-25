// Minimap helper: the full map shown inside the pause menu. createFullMap(core) → { open(el), close(), resize(), isOpen }
// North-up, drag to pan, pinch / wheel / buttons to zoom, tap to set or clear the custom waypoint (tapping a place icon
// routes to that place). Two stacked canvases: the base (city; redrawn only when the view changes — blitted from the
// chart at low zoom, drawn as vectors when zoomed in) and the overlay (labels, icons, route, blips, player; ~12 Hz).
// Runs its own requestAnimationFrame loop while open because the HUD does not update the minimap behind a menu; it
// stops and removes every listener on close() or as soon as its host element leaves the document.
import { FONT_DISPLAY, FONT_BODY } from './theme.js';
import { drawCity, sprite, BLIP_COLOR, BLIP_RANK, POI_STYLE, POI_ORDER } from './minimapChart.js';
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
.mm-legend { position: absolute; left: 8px; bottom: 50px; max-width: min(64%, 300px); display: none; grid-template-columns: 1fr 1fr; gap: 5px 14px; padding: 9px 11px;
  border: 1px solid var(--line); border-radius: 2px; background: rgba(11, 13, 17, 0.9); font-size: 12.5px; color: var(--text); pointer-events: none; }
.mm-legend.on { display: grid; }
.mm-legend span { display: flex; align-items: center; gap: 7px; white-space: nowrap; }
.mm-legend img { width: 17px; height: 17px; flex: none; }
.mm-info { position: absolute; left: 8px; top: 8px; max-width: calc(100% - 64px); padding: 5px 10px; border: 1px solid var(--line); border-radius: 2px; background: rgba(11, 13, 17, 0.86);
  font: 600 14px/1.25 var(--font-display); letter-spacing: .06em; color: var(--muted); pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mm-info b { color: var(--sun); font-weight: 600; }
`;

const TAP_MOVE = 9, TAP_MS = 450, ZOOM_MAX = 3.2, OVERLAY_DT = 1 / 12;

function formatDistance(m) {
  if (!(m >= 0)) return '';
  if (m < 950) return Math.round(m / 10) * 10 + ' m';
  return (m / 1000).toFixed(1).replace('.', ',') + ' km';
}

export function createFullMap(core) {
  const { game, colors, routes } = core;
  const tp = { x: 0, z: 0 };
  const order = [];
  const pointers = new Map();
  let host = null, root = null, base = null, over = null, bctx = null, octx = null, info = null, legend = null, legBtn = null;
  let W = 0, H = 0, dpr = 1, cx = 0, cz = 0, k = 0.5, kFit = 0.2, raf = 0, last = 0, overT = 0, baseDirty = true, infoText = null;
  let tapId = -1, tapX = 0, tapY = 0, tapT = 0, tapOk = false, pinchD = 0, pinchK = 0, t = 0;

  // ------------------------------------------------------------------ view
  function bounds() { return core.data ? core.data.bounds : null; }
  function clampView() {
    const b = bounds();
    if (!b) return;
    k = Math.max(kFit * 0.92, Math.min(ZOOM_MAX, k));
    const hw = W / (2 * k), hh = H / (2 * k), mx = (b.minX + b.maxX) / 2, mz = (b.minZ + b.maxZ) / 2;
    cx = b.maxX - b.minX <= hw * 2 ? mx : Math.max(b.minX + hw, Math.min(b.maxX - hw, cx));
    cz = b.maxZ - b.minZ <= hh * 2 ? mz : Math.max(b.minZ + hh, Math.min(b.maxZ - hh, cz));
    baseDirty = true; overT = 0;
  }
  function zoomAt(f, sx, sy) {
    const wx = cx + (sx - W / 2) / k, wz = cz + (sy - H / 2) / k;
    k = Math.max(kFit * 0.92, Math.min(ZOOM_MAX, k * f));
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
      if (first) { k = Math.max(kFit, Math.min(0.55, Math.max(kFit * 2.2, W / (b.maxX - b.minX), H / (b.maxZ - b.minZ)))); centreOnPlayer(); }
    }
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
    bctx.fillStyle = '#0b0e12';
    bctx.fillRect(0, 0, base.width, base.height);
    bctx.setTransform(s, 0, 0, s, base.width / 2 - cx * s, base.height / 2 - cz * s);
    if (chart && s <= chart.scale * 1.2) {
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(chart.canvas, chart.x0, chart.z0, chart.w / chart.scale, chart.h / chart.scale);
    } else {
      const b = data.bounds;
      bctx.save();
      bctx.beginPath(); bctx.rect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); bctx.clip();
      drawCity(bctx, data, core.decks, 1 / s, true);
      bctx.restore();
    }
  }

  function label(text, x, y, color, size, align) {
    octx.font = `600 ${size * dpr}px ${FONT_BODY}`;
    octx.textAlign = align || 'left';
    octx.lineWidth = 3.2 * dpr; octx.strokeStyle = 'rgba(4, 12, 20, 0.9)';
    octx.strokeText(text, x, y);
    octx.fillStyle = color;
    octx.fillText(text, x, y);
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

    // district names
    c.textAlign = 'center';
    const ds = Math.max(11, Math.min(26, 30 * k + 7)) * dpr;
    c.font = `600 ${ds}px ${FONT_DISPLAY}`;
    if ('letterSpacing' in c) c.letterSpacing = `${ds * 0.22}px`;
    for (const d of core.districts) {
      const x = d.x * s + ox, y = d.z * s + oz;
      c.lineWidth = 3 * dpr; c.strokeStyle = 'rgba(4, 12, 20, 0.55)'; c.strokeText(d.name, x, y);
      c.fillStyle = 'rgba(236, 229, 216, 0.62)'; c.fillText(d.name, x, y);
    }
    if ('letterSpacing' in c) c.letterSpacing = '0px';

    // landmark names when zoomed in
    if (k > 1.0) {
      const lms = Array.isArray(core.data.landmarks) ? core.data.landmarks : [];
      let prev = '';
      for (const l of lms) {
        if (!l.name || l.name === prev || l.type === 'billboard' || l.type === 'gate' || l.type === 'oil_tank') continue;
        prev = l.name;
        const x = l.x * s + ox, y = l.z * s + oz;
        if (x < 0 || y < 0 || x > OW || y > OH) continue;
        label(l.name, x, y - 13 * dpr, 'rgba(232, 186, 100, 0.95)', 11, 'center');
      }
    }

    // routes
    const pl = core.player;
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

    // static places
    const showPoiLabels = k > 0.85;
    for (const p of core.pois) {
      const x = p.x * s + ox, y = p.z * s + oz;
      if (x < -half || y < -half || x > OW + half || y > OH + half) continue;
      const z = p.type === 'race' ? 0.82 : 1;
      c.drawImage(p.sprite, x - half * z, y - half * z, isz * z, isz * z);
      if (showPoiLabels) label(p.label, x + half + 3 * dpr, y, colors.text, 11.5);
    }

    // police
    const wanted = game.wanted, level = wanted && typeof wanted.level === 'number' ? wanted.level : 0;
    const flip = ((t * 3.2) | 0) & 1;
    const pol = game.police, units = pol && !pol.isStub && Array.isArray(pol.units) ? pol.units : null;
    if (units) {
      const spr = sprite('police', level > 0 && flip ? colors.coral : colors.police);
      for (let i = 0; i < units.length; i++) {
        if (!core.policeAt(units[i], tp)) continue;
        c.drawImage(spr, tp.x * s + ox - half * 0.85, tp.z * s + oz - half * 0.85, isz * 0.85, isz * 0.85);
      }
    }

    // blips with labels
    const ui = game.ui, list = ui && ui.blips && Array.isArray(ui.blips.list) ? ui.blips.list : null;
    if (list) {
      order.length = 0;
      for (let i = 0; i < list.length; i++) if (list[i]) order.push(list[i]);
      order.sort((p, q) => (BLIP_RANK[p.type] || 0) - (BLIP_RANK[q.type] || 0));
      for (const bl of order) {
        if (!resolveTarget(bl.target, tp)) continue;
        const x = tp.x * s + ox, y = tp.z * s + oz;
        if (x < -isz || y < -isz || x > OW + isz || y > OH + isz) continue;
        const color = core.blipColor(bl), kind = BLIP_COLOR[bl.type] ? bl.type : 'objective';
        let size = isz * (kind === 'objective' || kind === 'mission' ? 1.15 : kind === 'pickup' ? 0.8 : 0.95);
        if (bl.tag === 'waypoint') {
          const ph = (t * 1.1) % 1;
          c.beginPath(); c.arc(x, y, size * (0.55 + ph * 0.9), 0, Math.PI * 2);
          c.strokeStyle = color; c.globalAlpha = 0.75 * (1 - ph); c.lineWidth = 2 * dpr; c.stroke(); c.globalAlpha = 1;
        }
        c.drawImage(sprite(kind, color), x - size / 2, y - size / 2, size, size);
        if (bl.label && (kind !== 'pickup' || k > 0.8)) label(String(bl.label), x + size / 2 + 3 * dpr, y, color, 12.5);
      }
    }

    // player
    if (pl.ok) {
      const x = pl.x * s + ox, y = pl.z * s + oz, ps = isz * 1.25, ph = (t * 0.8) % 1;
      c.beginPath(); c.arc(x, y, ps * (0.5 + ph * 0.8), 0, Math.PI * 2);
      c.strokeStyle = colors.sea; c.globalAlpha = 0.7 * (1 - ph); c.lineWidth = 2 * dpr; c.stroke(); c.globalAlpha = 1;
      c.translate(x, y); c.rotate(Math.PI - pl.yaw);
      c.drawImage(sprite('player', colors.text), -ps / 2, -ps / 2, ps, ps);
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    // info line
    const wp = core.waypoint, dist = routes.distance;
    const text = wp ? `<b>${escapeHtml(String(wp.label || 'İşaret'))}</b>${dist >= 0 ? ' · ' + formatDistance(dist) : ''} · kaldırmak için işarete dokun`
      : dist >= 0 ? `Rota · <b>${formatDistance(dist)}</b>` : 'İşaret koymak için haritaya dokun';
    if (text !== infoText) { infoText = text; info.innerHTML = text; }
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
  function local(e, out) { const r = root.getBoundingClientRect(); out.x = e.clientX - r.left; out.y = e.clientY - r.top; return out; }
  const lp = { x: 0, y: 0 };
  function onDown(e) {
    if (e.target !== over) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    local(e, lp);
    pointers.set(e.pointerId, { x: lp.x, y: lp.y });
    try { over.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ }
    if (pointers.size === 1) { tapId = e.pointerId; tapX = lp.x; tapY = lp.y; tapT = performance.now(); tapOk = true; root.classList.add('drag'); }
    else { tapOk = false; pinchD = 0; }
    e.preventDefault();
  }
  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    local(e, lp);
    if (pointers.size === 1) {
      cx -= (lp.x - p.x) / k; cz -= (lp.y - p.y) / k;
      p.x = lp.x; p.y = lp.y;
      if (Math.abs(lp.x - tapX) + Math.abs(lp.y - tapY) > TAP_MOVE) tapOk = false;
      clampView();
    } else {
      p.x = lp.x; p.y = lp.y;
      let a = null, b = null;
      for (const q of pointers.values()) { if (!a) a = q; else if (!b) b = q; }
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pinchD > 0 && d > 4) {
        const wx = cx + (pinchMx - W / 2) / k, wz = cz + (pinchMy - H / 2) / k;   // world point under the previous midpoint
        k = Math.max(kFit * 0.92, Math.min(ZOOM_MAX, pinchK * (d / pinchD)));
        cx = wx - (mx - W / 2) / k; cz = wz - (my - H / 2) / k;
        clampView();
      } else if (d > 4) { pinchD = d; pinchK = k; }
      pinchMx = mx; pinchMy = my;
    }
    e.preventDefault();
  }
  let pinchMx = 0, pinchMy = 0;
  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    try { over.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
    pinchD = 0;
    if (pointers.size === 0) root.classList.remove('drag');
    if (e.type === 'pointerup' && tapOk && e.pointerId === tapId && performance.now() - tapT < TAP_MS) tap(tapX, tapY);
    tapOk = false;
  }
  function sound(name) { try { const a = game.audio; if (a && typeof a.play === 'function') a.play(name); } catch (err) { /* optional */ } }
  function tap(sx, sy) {
    if (!core.data) return;
    const wx = cx + (sx - W / 2) / k, wz = cz + (sy - H / 2) / k, b = core.data.bounds;
    const wp = core.waypoint, reach = 20 / k;
    if (wp && resolveTarget(wp.target, tp) && Math.hypot(tp.x - wx, tp.z - wz) < reach) { core.clearWaypoint(); sound('ui_back'); overT = 0; return; }
    if (wx < b.minX || wx > b.maxX || wz < b.minZ || wz > b.maxZ) return;
    let best = null, bd = 18 / k;
    for (const p of core.pois) { const d = Math.hypot(p.x - wx, p.z - wz); if (d < bd) { bd = d; best = p; } }
    if (best) core.setWaypoint(best.x, best.z, best.label); else core.setWaypoint(wx, wz);
    sound('ui_click');
    overT = 0;
  }
  function onWheel(e) {
    local(e, lp);
    zoomAt(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022), lp.x, lp.y);
    e.preventDefault();
  }
  function onClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    const a = btn.getAttribute('data-a');
    if (a === 'in') zoomAt(1.5, W / 2, H / 2);
    else if (a === 'out') zoomAt(1 / 1.5, W / 2, H / 2);
    else if (a === 'me') centreOnPlayer();
    else if (a === 'legend') { const on = !legend.classList.contains('on'); legend.classList.toggle('on', on); legBtn.classList.toggle('on', on); }
    sound('ui_click');
  }
  const onResize = () => { if (root) resize(); };

  // ------------------------------------------------------------------ lifecycle
  function open(el) {
    close();
    if (!el) return;
    host = el;
    root = document.createElement('div');
    root.className = 'mm-full';
    root.innerHTML = `<canvas></canvas><canvas></canvas><div class="mm-info"></div>
<div class="mm-ctl"><button type="button" data-a="in" aria-label="Yakınlaştır">+</button><button type="button" data-a="out" aria-label="Uzaklaştır">−</button>
<button type="button" data-a="me" aria-label="Konumuma git"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg></button></div>
<div class="mm-legend"></div><button type="button" class="mm-leg-btn" data-a="legend">Yerler</button>`;
    [base, over] = root.querySelectorAll('canvas');
    bctx = base.getContext('2d', { alpha: false }); octx = over.getContext('2d');
    info = root.querySelector('.mm-info'); legend = root.querySelector('.mm-legend'); legBtn = root.querySelector('.mm-leg-btn');
    infoText = null;
    core.ensureWorld();
    if (!core.data) { base.style.display = 'none'; root.querySelector('.mm-ctl').style.display = 'none'; legBtn.style.display = 'none'; info.style.display = 'none'; }
    for (const type of POI_ORDER) {
      const st = POI_STYLE[type];
      if (!core.pois.some((p) => p.type === type)) continue;
      const span = document.createElement('span'), img = document.createElement('img');
      img.alt = ''; img.src = sprite('poi:' + st.glyph, colors[st.color]).toDataURL();
      span.append(img, document.createTextNode(st.label));
      legend.appendChild(span);
    }
    if (!legend.childElementCount) legBtn.style.display = 'none';
    host.appendChild(root);
    over.addEventListener('pointerdown', onDown);
    over.addEventListener('pointermove', onMove);
    over.addEventListener('pointerup', onUp);
    over.addEventListener('pointercancel', onUp);
    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('click', onClick);
    window.addEventListener('resize', onResize);
    W = 0; H = 0; t = 0; overT = 0; baseDirty = true;
    resize();
    if (W > 620 && H > 300 && legend.childElementCount) { legend.classList.add('on'); legBtn.classList.add('on'); }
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
    window.removeEventListener('resize', onResize);
    pointers.clear();
    root.remove();
    base.width = base.height = over.width = over.height = 0;   // release the backing stores right away
    root = host = base = over = bctx = octx = info = legend = legBtn = null;
    W = H = 0;
  }

  return { open, close, resize, get isOpen() { return !!root; } };
}
