// Self-contained flight HUD for the 'aircraft' system (own DOM element inside #ui-root, z-index 11; the main HUD is
// not touched). Shows airspeed (km/h), altitude above sea level (m), vertical speed, throttle bar, a small attitude
// indicator (artificial horizon) and warnings (stall, map edge, exit hint). Written at most ~15 times per second and
// only when a value changed (no per-frame DOM thrash).
//
//   createFlightHud(game) → { update(plane|null, dt), setWarning(text|null), dispose() }
import { injectTheme, injectCSS } from '../ui/theme.js';

const CSS = `
#flight-hud { position: absolute; z-index: 11; left: 50%; bottom: calc(var(--safe-b, 0px) + 92px); transform: translateX(-50%);
  display: none; align-items: center; gap: 12px; padding: 7px 14px 7px 8px; border-radius: 14px; pointer-events: none;
  background: rgba(7, 19, 31, 0.55); border: 1px solid rgba(150, 215, 230, 0.28); color: #eaf6f7;
  font-family: var(--font-display, sans-serif); font-style: italic; box-shadow: 0 2px 12px rgba(0,0,0,.3); }
#flight-hud.on { display: flex; }
#flight-hud .fh-att { position: relative; width: 58px; height: 58px; border-radius: 50%; overflow: hidden; flex: none;
  border: 2px solid rgba(234, 246, 247, 0.75); background: #6b4a2b; }
#flight-hud .fh-hz { position: absolute; left: -50%; top: -50%; width: 200%; height: 200%; will-change: transform;
  background: linear-gradient(#3d8fd1 0%, #74b7e8 49.6%, #f2f2f2 49.6%, #f2f2f2 50.4%, #8a5a30 50.4%, #6b4a2b 100%); }
#flight-hud .fh-wing { position: absolute; left: 50%; top: 50%; width: 34px; height: 3px; margin: -1.5px 0 0 -17px;
  background: #ffb23e; border-radius: 2px; box-shadow: 0 0 0 1px rgba(0,0,0,.4); }
#flight-hud .fh-wing::after { content: ''; position: absolute; left: 50%; top: -3px; width: 5px; height: 5px; margin-left: -2.5px;
  border-radius: 50%; background: #ffb23e; }
#flight-hud .fh-col { display: flex; flex-direction: column; align-items: flex-end; min-width: 64px; line-height: 1; }
#flight-hud .fh-v { font-size: 25px; font-weight: 800; letter-spacing: .02em; font-variant-numeric: tabular-nums; }
#flight-hud .fh-u { font-size: 10px; letter-spacing: .14em; color: rgba(234,246,247,.66); margin-top: 3px; font-style: normal; }
#flight-hud .fh-vs { font-size: 11px; margin-top: 2px; color: rgba(234,246,247,.8); font-variant-numeric: tabular-nums; font-style: normal; }
#flight-hud .fh-thr { position: relative; width: 12px; height: 54px; border-radius: 6px; background: rgba(255,255,255,.12);
  border: 1px solid rgba(234,246,247,.35); overflow: hidden; flex: none; }
#flight-hud .fh-thr i { position: absolute; left: 0; right: 0; bottom: 0; height: 100%; background: linear-gradient(#ffb23e, #ff7a2e);
  transform-origin: bottom; will-change: transform; }
#flight-hud .fh-tl { font-size: 10px; letter-spacing: .1em; color: rgba(234,246,247,.66); writing-mode: vertical-rl; transform: rotate(180deg); font-style: normal; }
#flight-hud .fh-warn { position: absolute; left: 50%; bottom: 100%; transform: translate(-50%, -8px); white-space: nowrap;
  padding: 4px 12px; border-radius: 999px; font-size: 13px; font-weight: 800; letter-spacing: .12em; display: none;
  background: #d0242e; color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
#flight-hud .fh-warn.on { display: block; }
#flight-hud .fh-warn.soft { background: #ffb23e; color: #0b0d10; }
@media (max-height: 430px) { #flight-hud { bottom: calc(var(--safe-b, 0px) + 74px); padding: 5px 10px 5px 6px; gap: 9px; }
  #flight-hud .fh-att { width: 48px; height: 48px; } #flight-hud .fh-v { font-size: 21px; } #flight-hud .fh-thr { height: 46px; } }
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
      if (v !== st.vs) { st.vs = v; vs.textContent = (v > 0 ? '▲ ' : v < 0 ? '▼ ' : '') + Math.abs(v).toFixed(1) + ' m/s'; }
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
