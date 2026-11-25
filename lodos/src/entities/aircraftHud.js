// Self-contained flight HUD for the 'aircraft' system (own DOM element inside #ui-root, z-index 11; the main HUD is
// not touched). Shows airspeed (km/h), altitude above sea level (m), vertical speed, throttle bar, a small attitude
// indicator (artificial horizon) and warnings (stall, map edge, exit hint). Written at most ~15 times per second and
// only when a value changed (no per-frame DOM thrash).
//
//   createFlightHud(game) → { update(plane|null, dt), setWarning(text|null), dispose() }
import { injectTheme, injectCSS } from '../ui/theme.js';

const CSS = `
#flight-hud { position: absolute; z-index: 11; left: 50%; top: calc(var(--safe-t, 0px) + 58px); transform: translateX(-50%);
  display: none; align-items: center; gap: 14px; padding: 7px 14px 7px 8px; border-radius: var(--radius, 2px); pointer-events: none;
  background: rgba(8, 10, 13, 0.78); border-top: 2px solid var(--accent, #e2a640); color: var(--text, #ece5d8);
  font-family: var(--font-display, sans-serif); }
#flight-hud.on { display: flex; }
#flight-hud .fh-att { position: relative; width: 56px; height: 56px; border-radius: 50%; overflow: hidden; flex: none;
  border: 1.5px solid var(--text, #ece5d8); background: #2a2219; }
#flight-hud .fh-hz { position: absolute; left: -50%; top: -50%; width: 200%; height: 200%; will-change: transform;
  background: linear-gradient(#2f4458 0%, #2f4458 49.4%, var(--text, #ece5d8) 49.4%, var(--text, #ece5d8) 50.6%, #3a2e22 50.6%, #3a2e22 100%); }
#flight-hud .fh-wing { position: absolute; left: 50%; top: 50%; width: 32px; height: 2px; margin: -1px 0 0 -16px; background: var(--accent, #e2a640); }
#flight-hud .fh-wing::after { content: ''; position: absolute; left: 50%; top: -2px; width: 6px; height: 6px; margin-left: -3px; background: var(--accent, #e2a640); }
#flight-hud .fh-col { display: flex; flex-direction: column; align-items: flex-end; min-width: 62px; line-height: 1; }
#flight-hud .fh-v { font-size: 26px; font-weight: 700; letter-spacing: .02em; font-variant-numeric: tabular-nums; }
#flight-hud .fh-u { font-size: 10px; font-weight: 600; letter-spacing: .16em; color: var(--muted, #9a958c); margin-top: 4px; }
#flight-hud .fh-vs { font-size: 11px; margin-top: 3px; color: var(--muted, #9a958c); font-variant-numeric: tabular-nums; }
#flight-hud .fh-thr { position: relative; width: 8px; height: 52px; background: rgba(236, 229, 216, 0.1);
  border: 1px solid rgba(236, 229, 216, 0.34); overflow: hidden; flex: none; }
#flight-hud .fh-thr i { position: absolute; left: 0; right: 0; bottom: 0; height: 100%; background: var(--accent, #e2a640);
  transform-origin: bottom; will-change: transform; }
#flight-hud .fh-tl { font-size: 10px; font-weight: 600; letter-spacing: .16em; color: var(--muted, #9a958c); writing-mode: vertical-rl; transform: rotate(180deg); margin-left: -8px; }
#flight-hud .fh-warn { position: absolute; left: 50%; top: 100%; transform: translate(-50%, 8px); white-space: nowrap;
  padding: 5px 12px 4px; border-radius: var(--radius, 2px); font-size: 13px; font-weight: 700; letter-spacing: .14em; display: none;
  background: var(--coral, #e0464b); color: #fff; }
#flight-hud .fh-warn.on { display: block; }
#flight-hud .fh-warn.soft { background: var(--accent, #e2a640); color: var(--accent-ink, #120d04); }
@media (max-height: 430px) { #flight-hud { top: calc(var(--safe-t, 0px) + 46px); padding: 5px 10px 5px 6px; gap: 10px; }
  #flight-hud .fh-att { width: 46px; height: 46px; } #flight-hud .fh-v { font-size: 21px; } #flight-hud .fh-thr { height: 44px; } }
@media (orientation: portrait) { #flight-hud { top: calc(var(--safe-t, 0px) + var(--pad, 10px) + var(--map, 100px) + 22px); padding: 5px 10px 5px 6px; gap: 10px; }
  #flight-hud .fh-att { width: 44px; height: 44px; } #flight-hud .fh-v { font-size: 21px; } #flight-hud .fh-thr { height: 42px; } }
`;

export function createFlightHud(game) {
  let root = null, hz = null, spd = null, alt = null, vs = null, thr = null, warn = null;
  const st = { on: false, spd: -1, alt: -9999, vs: -999, thr: -1, att: '', warn: '', warnCls: '' };
  let acc = 0;

  function build() {
    if (root || !game.uiRoot || typeof document === 'undefined') return;
    injectTheme();
    injectCSS('lodos-flighthud', CSS);
    root = document.createElement('div');
    root.id = 'flight-hud';
    root.lang = 'tr';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = '<div class="fh-warn"></div><div class="fh-att"><div class="fh-hz"></div><div class="fh-wing"></div></div>' +
      '<div class="fh-col"><span class="fh-v" data-k="spd">0</span><span class="fh-u">KM/SA</span></div>' +
      '<div class="fh-col"><span class="fh-v" data-k="alt">0</span><span class="fh-u">İRTİFA M</span><span class="fh-vs">0 m/s</span></div>' +
      '<div class="fh-thr"><i></i></div><span class="fh-tl">GAZ</span>';
    game.uiRoot.appendChild(root);
    hz = root.querySelector('.fh-hz'); spd = root.querySelector('[data-k="spd"]'); alt = root.querySelector('[data-k="alt"]');
    vs = root.querySelector('.fh-vs'); thr = root.querySelector('.fh-thr i'); warn = root.querySelector('.fh-warn');
  }

  let warnText = null, warnSoft = false;
  const api = {
    get element() { return root; },
    setWarning(text, soft = false) { warnText = text || null; warnSoft = !!soft; },
    update(plane, dt) {
      const show = !!plane && game.mode === 'play' && !game.paused && !(game.input && game.input.context === 'menu');
      if (show && !root) build();
      if (!root) return;
      if (show !== st.on) { st.on = show; root.classList.toggle('on', show); acc = 1; }
      if (!show) return;
      acc += dt;
      if (acc < 0.066) return;
      acc = 0;
      const k = Math.round(plane.airspeed * 3.6);
      if (k !== st.spd) { st.spd = k; spd.textContent = String(k); }
      const a = Math.round(plane.position.y);
      if (a !== st.alt) { st.alt = a; alt.textContent = String(a); }
      const v = Math.round(plane.vs * 2) / 2;
      if (v !== st.vs) { st.vs = v; vs.textContent = (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' m/s'; }
      const t = Math.round(plane.controls.throttle * 50) / 50;
      if (t !== st.thr) { st.thr = t; thr.style.transform = `scaleY(${t.toFixed(2)})`; }
      // horizon: rotate opposite to the bank, shift with the pitch (≈ 1 px per 0.75°)
      const bank = plane.bank, pitch = plane.pitchAngle;
      const att = (-bank * 57.3).toFixed(0) + ',' + (pitch * 76).toFixed(0);
      if (att !== st.att) { st.att = att; hz.style.transform = `rotate(${(-bank * 57.3).toFixed(1)}deg) translateY(${(pitch * 76).toFixed(1)}px)`; }
      const w = warnText || '', wc = warnSoft ? 'soft' : '';
      if (w !== st.warn || wc !== st.warnCls) {
        st.warn = w; st.warnCls = wc;
        warn.textContent = w;
        warn.className = 'fh-warn' + (w ? ' on' : '') + (wc ? ' ' + wc : '');
      }
    },
    dispose() {
      if (root) root.remove();
      root = null;
      const s = typeof document !== 'undefined' && document.getElementById('lodos-flighthud');
      if (s) s.remove();
    },
  };
  return api;
}
