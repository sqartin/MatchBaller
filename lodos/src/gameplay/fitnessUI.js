// DOM of gameplay/fitness.js: the sprint-stamina bar under the HUD health / armour bars, SA-style stat toasts
// (top-right, under the money) and the "İstatistikler" pause-menu panel (ui/menus.js calls fitness.renderPanel).
//   createFitnessUI(game, fit) → { update(realDt), toast(text, sub?), renderPanel(body), dispose() }
// The stamina bar is a sibling appended into the HUD's top-left column (.lh-tl, after .lh-vitals); it is only shown
// while the sprint energy is not full (fades out ~1 s after it refills). Writes are change-detected (no per-frame DOM
// churn). Panel: bars per body stat + effect line, fighting styles (buttons, data-nav = menu navigation), weapon and
// vehicle skills with the level name (Acemi / Orta / Usta).
import { injectCSS } from '../ui/theme.js';
import { BODY, SKILLS, SKILL_MAX, ORTA_AT, levelOf, levelName, STYLES, STYLE_IDS } from './fitnessData.js';

const CSS = `
.ft-stam { position: relative; height: 4px; margin-top: 3px; background: rgba(8, 10, 13, 0.75); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
  overflow: hidden; opacity: 0; transition: opacity .35s ease; }
.ft-stam.on { opacity: 1; }
.ft-stam b { position: absolute; inset: 0; transform-origin: 0 50%; background: #5fd0c0; transition: background .3s; }
.ft-stam.tired b { background: var(--coral); animation: lh-pulse .5s ease-in-out infinite alternate; }
.ft-toasts { position: absolute; right: calc(var(--edge-r, 16px) + 2px); top: calc(var(--edge-t, 12px) + 7.2em); display: flex; flex-direction: column;
  align-items: flex-end; gap: 4px; pointer-events: none; z-index: 2; }
.ft-toast { background: rgba(11, 13, 17, 0.86); border-left: 3px solid var(--accent); padding: 5px 10px 6px; color: var(--text);
  font: 700 14px/1.15 var(--font-display); letter-spacing: .06em; text-transform: uppercase; text-shadow: 0 1px 2px #000;
  opacity: 0; transform: translateX(10px); transition: opacity .3s ease, transform .3s var(--ease); max-width: 60vw; }
.ft-toast.on { opacity: 1; transform: none; }
.ft-toast small { display: block; color: var(--accent); font-size: 11px; letter-spacing: .12em; margin-top: 2px; }
.ft-panel { display: flex; flex-direction: column; gap: 14px; }
.ft-sec h3 { margin: 0 0 8px; font: 600 13px/1 var(--font-display); letter-spacing: .18em; text-transform: uppercase; color: var(--accent); }
.ft-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px 18px; }
.ft-stat { display: grid; grid-template-columns: 1fr auto; align-items: end; gap: 3px 10px; }
.ft-stat b { font: 600 15px/1.1 var(--font-body); color: var(--text); }
.ft-stat em { font: 700 13px/1 var(--font-display); letter-spacing: .08em; color: var(--muted); font-style: normal; text-transform: uppercase; }
.ft-stat em.l1 { color: #9fd3ff; } .ft-stat em.l2 { color: var(--accent); }
.ft-bar { grid-column: 1 / -1; position: relative; height: 8px; background: rgba(236, 229, 216, 0.08); box-shadow: inset 0 0 0 1px var(--line); }
.ft-bar i { position: absolute; inset: 0; transform-origin: 0 50%; }
.ft-bar s { position: absolute; top: -2px; bottom: -2px; width: 1px; background: rgba(236, 229, 216, 0.35); }
.ft-stat small { grid-column: 1 / -1; color: var(--muted); font-size: 12px; line-height: 1.25; }
.ft-styles { display: flex; flex-wrap: wrap; gap: 6px; }
.ft-style { min-height: 44px; padding: 6px 12px; border-radius: var(--radius); border: 1px solid var(--line); background: rgba(236, 229, 216, 0.05);
  color: var(--text); font: 600 14px/1.15 var(--font-body); text-align: left; cursor: pointer; pointer-events: auto; }
.ft-style small { display: block; color: var(--muted); font-size: 11px; font-weight: 500; max-width: 15em; }
.ft-style.on { border-color: var(--accent); background: rgba(226, 166, 64, 0.16); }
.ft-style.locked { opacity: .45; cursor: default; }
.ft-style:focus-visible, .ft-style.lm-focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.ft-note { color: var(--muted); font-size: 12px; margin-top: 6px; }
`;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function createFitnessUI(game, fit) {
  injectCSS('lodos-fitness-css', CSS);
  let bar = null, fill = null, shown = -1, tired = null, onT = 0, wantOn = false, isOn = false;
  let toasts = null;
  const queue = [];   // { el, t }

  function ensureBar() {
    if (bar && bar.isConnected) return true;
    const tl = game.uiRoot && game.uiRoot.querySelector('.lh-tl');
    const vit = tl && tl.querySelector('.lh-vitals');
    if (!vit) return false;
    bar = el('div', 'ft-stam'); fill = el('b'); bar.appendChild(fill);
    bar.setAttribute('aria-label', 'Dayanıklılık');
    vit.insertAdjacentElement('afterend', bar);
    shown = -1; tired = null; isOn = false;
    return true;
  }
  function ensureToasts() {
    if (toasts && toasts.isConnected) return toasts;
    const host = game.uiRoot && (game.uiRoot.querySelector('#hud-layer') || game.uiRoot);
    if (!host) return null;
    toasts = el('div', 'ft-toasts');
    host.appendChild(toasts);
    return toasts;
  }

  function toast(text, sub) {
    const host = ensureToasts();
    if (!host) return;
    const t = el('div', 'ft-toast', text);
    if (sub) t.appendChild(el('small', null, sub));
    host.appendChild(t);
    requestAnimationFrame(() => t.classList.add('on'));
    queue.push({ el: t, t: 3.4 });
    while (queue.length > 3) { const o = queue.shift(); o.el.remove(); }
  }

  function update(realDt) {
    for (let i = queue.length - 1; i >= 0; i--) {
      const q = queue[i];
      q.t -= realDt;
      if (q.t < 0.35 && q.el.classList.contains('on')) q.el.classList.remove('on');
      if (q.t <= 0) { q.el.remove(); queue.splice(i, 1); }
    }
    if (!ensureBar()) return;
    const e = Math.round(Math.max(0, Math.min(1, fit.energy)) * 100) / 100;
    if (e !== shown) { shown = e; fill.style.transform = `scaleX(${e.toFixed(2)})`; }
    const tr = !!fit.exhausted;
    if (tr !== tired) { tired = tr; bar.classList.toggle('tired', tr); }
    const visible = game.mode === 'play' && !(game.player && game.player.inVehicle);
    if (e < 0.995 || tr) { wantOn = true; onT = 1.2; } else { onT -= realDt; if (onT <= 0) wantOn = false; }
    const on = wantOn && visible;
    if (on !== isOn) { isOn = on; bar.classList.toggle('on', on); }
  }

  // ------------------------------------------------------------------ pause menu panel
  function statRow(label, value, max, color, right, note, cls, marks) {
    const r = el('div', 'ft-stat');
    r.appendChild(el('b', null, label));
    const em = el('em', cls || null, right);
    r.appendChild(em);
    const b = el('div', 'ft-bar');
    const i = el('i'); i.style.background = color; i.style.transform = `scaleX(${Math.max(0, Math.min(1, value / max)).toFixed(3)})`;
    b.appendChild(i);
    if (marks) for (const m of marks) { const s = el('s'); s.style.left = `${(m * 100).toFixed(1)}%`; b.appendChild(s); }
    r.appendChild(b);
    if (note) r.appendChild(el('small', null, note));
    return r;
  }

  function renderPanel(body) {
    const p = el('div', 'ft-panel');
    // body
    const sb = el('section', 'ft-sec');
    sb.appendChild(el('h3', null, 'Vücut'));
    const g = el('div', 'ft-grid');
    const b = fit.body, eff = fit.effects();
    g.appendChild(statRow(BODY.muscle.name, b.muscle, 100, BODY.muscle.color, `%${Math.round(b.muscle)}`,
      `Yumruk gücü +%${Math.round((eff.melee - 1) * 100)} · Can ${Math.round(eff.maxHealth)}`));
    g.appendChild(statRow(BODY.fat.name, b.fat, 100, BODY.fat.color, `%${Math.round(b.fat)}`,
      eff.sprint < 0.995 ? `Fazla kilo: koşu %${Math.round((1 - eff.sprint) * 100)} yavaş, tırmanma ağır` : 'Formdasın: kilo seni yavaşlatmıyor'));
    g.appendChild(statRow(BODY.stamina.name, b.stamina, 100, BODY.stamina.color, `%${Math.round(b.stamina)}`,
      eff.sprintSec >= 999 ? 'Depar süresi: sınırsız' : `Depar süresi ~${Math.round(eff.sprintSec)} sn`));
    sb.appendChild(g);
    const d = fit.dailyLeft();
    sb.appendChild(el('div', 'ft-note', `Bugün spor salonunda kazanabileceğin: kas +${d.muscle.toFixed(1)} · dayanıklılık +${d.stamina.toFixed(1)}. Koşmak, yüzmek ve bisiklet dayanıklılığı artırır; çok yemek yağ yapar.`));
    p.appendChild(sb);
    // fighting styles
    const ss = el('section', 'ft-sec');
    ss.appendChild(el('h3', null, 'Dövüş stili'));
    const row = el('div', 'ft-styles');
    for (const id of STYLE_IDS) {
      const st = STYLES[id], known = fit.knowsStyle(id);
      const btn = el('button', 'ft-style' + (fit.style === id ? ' on' : '') + (known ? '' : ' locked'));
      btn.type = 'button';
      btn.setAttribute('data-nav', '');
      btn.textContent = st.name;
      btn.appendChild(el('small', null, known ? st.desc : 'Spor salonundaki antrenörü yenince öğrenilir.'));
      btn.addEventListener('click', () => {
        if (!known) return;
        fit.setStyle(id);
        for (const o of row.children) o.classList.toggle('on', o === btn);
      });
      row.appendChild(btn);
    }
    ss.appendChild(row);
    p.appendChild(ss);
    // skills
    for (const [title, group] of [['Silah becerileri', 'weapon'], ['Araç ve yüzme becerileri', 'vehicle']]) {
      const s = el('section', 'ft-sec');
      s.appendChild(el('h3', null, title));
      const gg = el('div', 'ft-grid');
      for (const sk of SKILLS) {
        if (sk.group !== group) continue;
        const pts = fit.skill(sk.id), lv = levelOf(pts);
        const col = lv === 2 ? 'var(--accent)' : lv === 1 ? '#7fb8e6' : '#9a958c';
        gg.appendChild(statRow(sk.name, pts, SKILL_MAX, col, levelName(pts), fit.skillNote(sk.id), 'l' + lv, [ORTA_AT / SKILL_MAX]));
      }
      s.appendChild(gg);
      p.appendChild(s);
    }
    body.appendChild(p);
  }

  return {
    update, toast, renderPanel,
    dispose() { if (bar) bar.remove(); if (toasts) toasts.remove(); bar = null; toasts = null; queue.length = 0; },
  };
}
