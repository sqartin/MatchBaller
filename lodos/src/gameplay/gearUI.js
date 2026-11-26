// gearUI — the DOM side of gameplay/gear.js (parachute, jetpack, bicycles). Lives in #hud-layer, HUD art direction
// (ui/theme.js tokens: dark plates, bone hairlines, one brass accent, 2 px corners).
//   altimeter       right edge, under the money / wanted block: "İRTİFA" + metres above the ground + vertical speed arrow + a ladder bar.
//                   setAlt(metres | null, vy)
//   action plates   held / tapped controls: 'open' (PARAŞÜT AÇ), 'up' / 'down' (jetpack), 'pedal' (tap-to-pedal), 'hop'
//                   setButtons(ids[] | null) shows exactly these plates (null / [] = none); held(id), pressed(id)
//                   (edge, true for one frame — call frame() once per frame after reading). Touch: received through
//                   input.touch.addZone (high), so they work under the touch layer next to the stick and the buttons;
//                   mouse: pointer events on the plates. Keyboard: Space / Ctrl / X / Shift are read by gear.js itself.
//   hint            setHint(text | null) small key hint line under the plates (desktop only)
//   dispose()
import { injectTheme, injectCSS } from '../ui/theme.js';

const CSS = `
#gear-ui { position: absolute; inset: 0; pointer-events: none; font-family: var(--font-display); color: var(--text); z-index: 3; }
#gear-ui .gu-alt { position: absolute; right: calc(var(--safe-r) + var(--pad) + 6px); top: calc(var(--safe-t) + var(--pad) + 9.2em); display: none;
  min-width: 5.6em; padding: .35em .55em .4em; white-space: nowrap; background: rgba(8,10,13,.72); box-shadow: 0 0 0 1px var(--line); border-radius: var(--radius); text-align: right; }
#gear-ui .gu-alt.on { display: block; }
#gear-ui .gu-alt i { display: block; font-style: normal; font-size: .7em; letter-spacing: .2em; color: var(--muted); font-weight: 600; }
#gear-ui .gu-alt b { display: block; font-size: 1.6em; font-weight: 700; line-height: 1; letter-spacing: .02em; font-variant-numeric: tabular-nums; }
#gear-ui .gu-alt b small { font-size: .5em; color: var(--muted); margin-left: .15em; font-weight: 600; }
#gear-ui .gu-alt em { display: block; font-style: normal; font-size: .82em; font-weight: 600; color: var(--accent); letter-spacing: .06em; margin-top: .2em; font-variant-numeric: tabular-nums; }
#gear-ui .gu-alt em.down { color: var(--text); }
#gear-ui .gu-alt em.warn { color: var(--coral); }
#gear-ui .gu-lad { position: absolute; left: .55em; top: .55em; bottom: .55em; width: 4px; background: rgba(236,229,216,.12); }
#gear-ui .gu-lad u { position: absolute; left: -2px; width: 8px; height: 2px; background: var(--accent); bottom: 0; text-decoration: none; }
#gear-ui .gu-btns { position: absolute; display: none; gap: 10px; align-items: flex-end; }
#gear-ui .gu-btns.on { display: flex; }
#gear-ui .gu-b { pointer-events: auto; cursor: pointer; display: none; flex-direction: column; align-items: center; justify-content: center;
  width: 4.6em; height: 4.6em; border-radius: 50%; background: rgba(9,11,14,.7); box-shadow: 0 0 0 1.5px rgba(236,229,216,.62), 0 2px 6px rgba(0,0,0,.35);
  color: var(--text); font-weight: 700; font-size: 1em; letter-spacing: .08em; text-transform: uppercase; touch-action: none; transition: transform .08s ease-out, background-color .08s; }
#gear-ui .gu-b.vis { display: flex; }
#gear-ui .gu-b span { font-size: .72em; line-height: 1.05; text-align: center; }
#gear-ui .gu-b svg { width: 42%; height: 42%; margin-bottom: .1em; }
#gear-ui .gu-b.pri { width: 6.2em; height: 6.2em; box-shadow: 0 0 0 2px var(--accent), 0 0 18px rgba(226,166,64,.35); color: var(--accent); }
#gear-ui .gu-b.pri span { font-size: .8em; }
#gear-ui .gu-b.down { background: var(--accent); color: var(--accent-ink); transform: scale(.94); }
#gear-ui .gu-hint { position: absolute; left: 50%; bottom: calc(var(--safe-b) + 6.2em); transform: translateX(-50%); display: none; white-space: nowrap;
  font-size: .9em; letter-spacing: .1em; font-weight: 600; text-transform: uppercase; text-shadow: 0 1px 3px rgba(0,0,0,.8); }
#gear-ui .gu-hint.on { display: block; }
#gear-ui .gu-hint kbd { font: inherit; color: var(--accent-ink); background: var(--accent); padding: .05em .4em; border-radius: var(--radius); margin: 0 .3em 0 .9em; }
@keyframes gu-pulse { 0%, 100% { box-shadow: 0 0 0 2px var(--accent), 0 0 10px rgba(226,166,64,.25); } 50% { box-shadow: 0 0 0 3px var(--accent), 0 0 26px rgba(226,166,64,.6); } }
#gear-ui .gu-b.pulse { animation: gu-pulse .9s ease-in-out infinite; }
`;

const ICON = {
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 11c2-5 16-5 18 0"/><path d="M3 11l9 9 9-9M8 10.2l4 9.8 4-9.8"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14l6-6 6 6"/><path d="M6 19l6-6 6 6" opacity=".45"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10l6 6 6-6"/><path d="M6 5l6 6 6-6" opacity=".45"/></svg>',
  pedal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 12l5-6M12 12l-5 6M15 5h4M5 19h4"/></svg>',
  hop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="16" r="3.2"/><circle cx="18" cy="16" r="3.2"/><path d="M6 16l4-6h5l3 6M12 4v3M9.5 6.5L12 4l2.5 2.5"/></svg>',
};
const LABEL = { open: 'Paraşüt<br>aç', up: 'Yukarı', down: 'Aşağı', pedal: 'Pedal', hop: 'Zıpla' };
const IDS = ['open', 'up', 'down', 'pedal', 'hop'];

export function createGearUI(game) {
  if (typeof document === 'undefined' || !game.uiRoot) return null;
  injectTheme();
  injectCSS('lodos-gear-ui', CSS);
  const host = game.uiRoot.querySelector('#hud-layer') || game.uiRoot;
  const root = document.createElement('div');
  root.id = 'gear-ui';
  root.innerHTML = `<div class="gu-alt"><div class="gu-lad"><u></u></div><i>İRTİFA</i><b>0<small>m</small></b><em></em></div>
    <div class="gu-btns">${IDS.map((id) => `<div class="gu-b${id === 'open' ? ' pri' : ''}" data-id="${id}">${ICON[id]}<span>${LABEL[id]}</span></div>`).join('')}</div>
    <div class="gu-hint"></div>`;
  host.appendChild(root);
  const alt = root.querySelector('.gu-alt'), altB = alt.querySelector('b'), altE = alt.querySelector('em'), lad = alt.querySelector('u');
  const btns = root.querySelector('.gu-btns'), hint = root.querySelector('.gu-hint');
  const el = {}, held = {}, edge = {}, owners = {};
  for (const id of IDS) { el[id] = root.querySelector(`[data-id="${id}"]`); held[id] = 0; edge[id] = false; }
  let shown = '', shownRef = null, altOn = false, altM = -1, vyV = -1e9, vyCls = '', hintTxt = null, ladY = -1;
  let lw = -1, lh = -1, lcx = -1, lcy = -1, lkb = -1;

  const press = (id, on) => {
    if (!el[id]) return;
    if (on) { if (!held[id]) edge[id] = true; held[id]++; el[id].classList.add('down'); try { game.input.vibrate(8); } catch (e) { /* optional */ } }
    else { held[id] = Math.max(0, held[id] - 1); if (!held[id]) el[id].classList.remove('down'); }
  };
  // mouse / pen
  const onDown = (e) => { const b = e.target.closest('.gu-b'); if (!b) return; e.preventDefault(); e.stopPropagation(); press(b.dataset.id, true); owners['p' + e.pointerId] = b.dataset.id; };
  const onUp = (e) => { const id = owners['p' + e.pointerId]; if (id) { delete owners['p' + e.pointerId]; press(id, false); } };
  root.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
  // touch (through the touch layer)
  const hitId = (cx, cy) => {
    if (!shown) return null;
    for (const id of IDS) {
      const b = el[id];
      if (!b.classList.contains('vis')) continue;
      const r = b.getBoundingClientRect(), pad = 8;
      if (cx >= r.left - pad && cx <= r.right + pad && cy >= r.top - pad && cy <= r.bottom + pad) return id;
    }
    return null;
  };
  const zone = {
    high: true,
    hit: (cx, cy) => !!hitId(cx, cy),
    down(pid, cx, cy) { const id = hitId(cx, cy); if (id) { owners['t' + pid] = id; press(id, true); } },
    move() {},
    up(pid) { const id = owners['t' + pid]; if (id) { delete owners['t' + pid]; press(id, false); } },
  };
  let removeZone = null;
  const tryZone = () => { const t = game.input && game.input.touch; if (!removeZone && t && typeof t.addZone === 'function') removeZone = t.addZone(zone); };

  function place() {
    const t = game.input && game.input.touch, L = t && t.layout;
    const touch = !!(game.input && game.input.scheme === 'touch' && L && L.cluster && L.cluster.w > 0);
    const kb = touch ? 0 : 1;
    if (kb === lkb && (kb || (L.width === lw && L.height === lh && L.cluster.x === lcx && L.cluster.y === lcy))) return;
    lkb = kb;
    if (touch) { lw = L.width; lh = L.height; lcx = L.cluster.x; lcy = L.cluster.y; }
    if (touch) {
      // left of the right-hand button cluster, bottom-aligned with it
      btns.style.left = ''; btns.style.top = '';
      btns.style.right = Math.round(L.width - L.cluster.x + 14) + 'px';
      btns.style.bottom = Math.round(Math.max(12, L.height - (L.cluster.y + L.cluster.h))) + 'px';
      btns.style.flexDirection = 'row';
    } else {
      btns.style.right = 'calc(var(--safe-r) + var(--pad) + 7.5em)'; btns.style.bottom = 'calc(var(--safe-b) + var(--pad) + 1em)';
      btns.style.flexDirection = 'row';
    }
  }

  return {
    root,
    setAlt(m, vy) {
      const on = typeof m === 'number' && m === m;
      if (on !== altOn) { altOn = on; alt.classList.toggle('on', on); }
      if (!on) return;
      const mm = Math.max(0, Math.round(m));
      if (mm !== altM) { altM = mm; altB.firstChild.nodeValue = String(mm); }
      const v = Math.round(Math.abs(vy || 0)), sv = v < 1 ? 0 : vy < 0 ? -v : v;
      if (sv !== vyV) { vyV = sv; altE.textContent = sv === 0 ? '— 0 m/sn' : (sv < 0 ? '▼ ' : '▲ ') + v + ' m/sn'; }
      const c = vy < -30 && m < 120 ? 'warn' : vy < 0 ? 'down' : '';
      if (c !== vyCls) { vyCls = c; altE.className = c; }
      const ly = Math.round(Math.min(1, Math.max(0, m / 600)) * 100);
      if (ly !== ladY) { ladY = ly; lad.style.bottom = ly + '%'; }
    },
    setButtons(ids) {
      if (ids === shownRef) { if (shown) place(); return; }
      shownRef = ids || null;
      const k = ids && ids.length ? ids.join(',') : '';
      if (k === shown) { if (k) place(); return; }
      shown = k;
      tryZone();
      for (const id of IDS) {
        const v = !!ids && ids.indexOf(id) >= 0;
        el[id].classList.toggle('vis', v);
        if (!v && held[id]) { held[id] = 0; el[id].classList.remove('down'); }
      }
      el.open.classList.toggle('pulse', !!ids && ids.indexOf('open') >= 0);
      btns.classList.toggle('on', !!k);
      lkb = -1;
      if (k) place();
    },
    setHint(text) {
      const touch = game.input && game.input.scheme === 'touch';
      const t = touch ? null : text || null;
      if (t === hintTxt) return;
      hintTxt = t;
      hint.classList.toggle('on', !!t);
      if (t) hint.innerHTML = t;
    },
    held: (id) => held[id] > 0,
    pressed: (id) => !!edge[id],
    frame() { for (const id of IDS) edge[id] = false; },
    dispose() {
      if (removeZone) removeZone();
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      root.remove();
    },
  };
}
