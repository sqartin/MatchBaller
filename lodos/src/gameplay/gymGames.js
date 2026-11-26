// Gym minigames (San Andreas style) for gameplay/gym.js: rules + the DOM overlay.
//   createGymGames(game) → {
//     choose({ title, text, options: [{ id, label, sub, locked?, why? }], onPick(id), onCancel() })   option card
//     dialog({ title, text, buttons: [{ label, sub?, primary?, onClick }] })                         trainer talk card
//     start(kind 'lift'|'cardio'|'bag', { title, level 0..2, onRep(level) → bool (false = no energy), onTick(dt, run),
//           onEnd(reason 'leave'|'tired'|'drop'|'fell'), hint })
//     update(dt), tap(side 'L'|'R'|'hit'), leave(), active (bool), run (live state, see below), hud(fields), hideHud(),
//     closeCard(), cardOpen, dispose()
//   }
// run = { kind, level, p (lift power / cardio speed 0..1), reps, hits, combo, phase (anim 0..1, cycles), zone [lo, hi],
//         inZone, marker (bag 0..1), time, energy (copied from fitness each frame by gym.js) }
// Rules
//   lift    alternate L / R taps push the bar (power += 0.11 / weight; the same side twice barely counts), gravity
//           pulls it back (0.3 × weight / s). Power 1 = one rep (onRep), then the bar sinks to 0.3. Idle with no power
//           for 6 s = the set is over ('drop'); no energy = 'tired'.
//   cardio  alternate taps raise the pace (decays 0.22 / s); keep it inside the green zone (level picks the zone).
//           onTick(dt, run) gets inZone. Treadmill: under the zone for 4 s (after a 3 s warm-up) = 'fell'.
//   bag     a marker sweeps a bar; tap "Vur" while it is in the centre for a clean hit (combo + 1, faster sweep);
//           off-centre = miss (combo 0). onRep(level) per clean hit.
// Input: touch / mouse buttons on the overlay; keyboard A / ← / Q = left, D / → / E = right, Space / Enter = hit (and
// either side), F / Backspace / X = leave; gamepad LB / RB = left / right, A = hit, B = leave (polled).
// While a card or a minigame is open the input context is 'menu' (touch controls hidden); restored afterwards.
// kind 'spar' (the trainer fight): no pads, keepInput (normal controls), a "Pes et" button; gym.js fills the HUD.
import { injectCSS } from '../ui/theme.js';

const CSS = `
#gym-ui { position: absolute; inset: 0; z-index: 24; pointer-events: none; font-family: var(--font-body); color: var(--text); }
#gym-ui .gy-card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(460px, calc(100% - 32px)); max-height: calc(100% - 24px);
  overflow-y: auto; background: var(--panel); border-top: 3px solid #e0553d; box-shadow: var(--shadow); padding: 14px 16px 12px; pointer-events: auto; }
#gym-ui h3 { margin: 0 0 4px; font: 700 22px/1 var(--font-display); letter-spacing: .06em; text-transform: uppercase; }
#gym-ui p { margin: 0 0 10px; color: var(--muted); font-size: 14px; line-height: 1.35; }
#gym-ui .gy-opts { display: flex; flex-wrap: wrap; gap: 6px; }
#gym-ui .gy-b { flex: 1 1 120px; min-height: 48px; padding: 7px 12px; border-radius: var(--radius); border: 1px solid var(--line); background: rgba(236, 229, 216, 0.06);
  color: var(--text); font: 600 15px/1.15 var(--font-body); text-align: left; cursor: pointer; }
#gym-ui .gy-b small { display: block; color: var(--muted); font-size: 12px; font-weight: 500; margin-top: 2px; }
#gym-ui .gy-b.primary { border-color: var(--accent); background: rgba(226, 166, 64, 0.16); }
#gym-ui .gy-b.locked { opacity: .45; }
#gym-ui .gy-b:active, #gym-ui .gy-b:focus-visible { outline: 2px solid var(--accent); }
#gym-ui .gy-hud { position: absolute; left: 50%; bottom: calc(var(--safe-b, 0px) + 14px); transform: translateX(-50%); width: min(420px, calc(100% - 300px));
  min-width: 230px; background: rgba(11, 13, 17, 0.82); padding: 8px 12px 10px; border-left: 3px solid #e0553d; }
#gym-ui .gy-hud h4 { margin: 0; font: 700 16px/1 var(--font-display); letter-spacing: .1em; text-transform: uppercase; display: flex; justify-content: space-between; gap: 8px; }
#gym-ui .gy-hud h4 span { color: var(--accent); }
#gym-ui .gy-meter { position: relative; height: 16px; margin: 8px 0 5px; background: rgba(236, 229, 216, 0.08); box-shadow: inset 0 0 0 1px var(--line); }
#gym-ui .gy-meter i { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; transform-origin: 0 50%; background: #e0553d; }
#gym-ui .gy-meter u { position: absolute; top: -3px; bottom: -3px; background: rgba(95, 208, 150, 0.32); border: 1px solid rgba(95, 208, 150, 0.9); text-decoration: none; }
#gym-ui .gy-meter b { position: absolute; top: -4px; bottom: -4px; width: 4px; margin-left: -2px; background: #fff; box-shadow: 0 0 6px #fff; }
#gym-ui .gy-row { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted); }
#gym-ui .gy-row em { font-style: normal; color: var(--text); font-weight: 700; }
#gym-ui .gy-en { height: 4px; margin-top: 5px; background: rgba(236, 229, 216, 0.08); }
#gym-ui .gy-en i { display: block; height: 100%; transform-origin: 0 50%; background: #5fd0c0; }
#gym-ui .gy-pad { position: absolute; bottom: calc(var(--safe-b, 0px) + 18px); width: 104px; height: 104px; border-radius: 50%; border: 2px solid rgba(236, 229, 216, 0.5);
  background: rgba(11, 13, 17, 0.55); color: var(--text); font: 700 20px/1 var(--font-display); letter-spacing: .08em; pointer-events: auto; touch-action: none; cursor: pointer; }
#gym-ui .gy-pad.l { left: calc(var(--safe-l, 0px) + 22px); } #gym-ui .gy-pad.r { right: calc(var(--safe-r, 0px) + 22px); }
#gym-ui .gy-pad.hit { width: 128px; height: 128px; }
#gym-ui .gy-pad.on { background: rgba(224, 85, 61, 0.75); border-color: #fff; }
#gym-ui .gy-pad small { display: block; font: 600 11px/1 var(--font-body); letter-spacing: 0; color: var(--muted); margin-top: 4px; }
#gym-ui .gy-leave { position: absolute; top: calc(var(--safe-t, 0px) + 112px); right: calc(var(--safe-r, 0px) + 14px); min-height: 44px; padding: 0 16px; border-radius: var(--radius);
  border: 1px solid rgba(236, 229, 216, 0.4); background: rgba(11, 13, 17, 0.7); color: var(--text); font: 600 14px/1 var(--font-body); pointer-events: auto; cursor: pointer; }
#gym-ui .gy-pop { position: absolute; left: 50%; bottom: calc(var(--safe-b, 0px) + 130px); transform: translateX(-50%); font: 800 22px/1 var(--font-display); color: var(--accent);
  text-shadow: 0 2px 4px #000; opacity: 0; transition: opacity .2s, transform .5s; }
#gym-ui .gy-pop.on { opacity: 1; transform: translate(-50%, -16px); }
`;

const KEYS_L = new Set(['KeyA', 'ArrowLeft', 'KeyQ']), KEYS_R = new Set(['KeyD', 'ArrowRight', 'KeyE']);
const KEYS_HIT = new Set(['Space', 'Enter']), KEYS_LEAVE = new Set(['KeyF', 'Backspace', 'KeyX']);
const ZONES = [[0.3, 0.62], [0.46, 0.76], [0.62, 0.9]];
const WEIGHT = [0.62, 1, 1.42];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function createGymGames(game) {
  injectCSS('lodos-gym-css', CSS);
  const root = el('div'); root.id = 'gym-ui';
  (game.uiRoot || document.body).appendChild(root);
  let card = null, hudEl = null, pads = [], leaveBtn = null, pop = null, popT = 0;
  let cfg = null, prevCtx = null, ctxHeld = false, cardCancel = null;
  const run = { kind: null, level: 0, p: 0, reps: 0, hits: 0, combo: 0, phase: 0, zone: ZONES[0], inZone: false, marker: 0.5, time: 0, energy: 1, last: null, idle: 0, under: 0, sweep: 0 };
  const hudRefs = {};
  const gp = { b: [false, false, false, false, false, false] };

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('gym', 'ui', err); return undefined; } };
  const sfx = (n, v) => safe(() => game.audio.play(n, v !== undefined ? { volume: v } : undefined));
  function holdCtx(on) {
    const inp = game.input;
    if (!inp || inp.isStub) return;
    if (on && !ctxHeld) { ctxHeld = true; prevCtx = inp.context !== 'menu' ? inp.context : 'foot'; safe(() => inp.setContext('menu')); }
    else if (!on && ctxHeld) { ctxHeld = false; safe(() => inp.setContext(prevCtx || 'foot')); }
  }

  // ------------------------------------------------------------------ cards
  function closeCard() { if (card) { card.remove(); card = null; } cardCancel = null; if (!run.kind || (cfg && cfg.keepInput)) holdCtx(false); }
  function makeCard(title, text) {
    closeCard();
    card = el('div', 'gy-card');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', title);
    card.appendChild(el('h3', null, title));
    if (text) card.appendChild(el('p', null, text));
    root.appendChild(card);
    holdCtx(true);
    return card;
  }
  function button(parent, label, sub, cls, onClick) {
    const b = el('button', 'gy-b' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    if (sub) b.appendChild(el('small', null, sub));
    b.addEventListener('click', (e) => { e.stopPropagation(); sfx('ui_click', 0.7); safe(onClick); });
    parent.appendChild(b);
    return b;
  }
  function choose(o) {
    const c = makeCard(o.title, o.text);
    const row = el('div', 'gy-opts');
    cardCancel = o.onCancel || null;
    for (const op of o.options) button(row, op.label, op.locked ? op.why || 'Kilitli' : op.sub, op.locked ? 'locked' : '', () => { if (op.locked) { sfx('ui_back'); return; } closeCard(); o.onPick(op.id); });
    c.appendChild(row);
    const row2 = el('div', 'gy-opts'); row2.style.marginTop = '6px';
    button(row2, 'Vazgeç', null, '', () => { closeCard(); if (o.onCancel) o.onCancel(); });
    c.appendChild(row2);
    const first = c.querySelector('.gy-b:not(.locked)'); if (first) setTimeout(() => safe(() => first.focus({ preventScroll: true })), 0);
  }
  function dialog(o) {
    const c = makeCard(o.title, o.text);
    cardCancel = o.onCancel || null;
    const row = el('div', 'gy-opts');
    for (const b of o.buttons) button(row, b.label, b.sub, b.primary ? 'primary' : b.locked ? 'locked' : '', () => { if (b.locked) { sfx('ui_back'); return; } closeCard(); if (b.onClick) b.onClick(); });
    c.appendChild(row);
    const first = c.querySelector('.gy-b.primary') || c.querySelector('.gy-b'); if (first) setTimeout(() => safe(() => first.focus({ preventScroll: true })), 0);
  }

  // ------------------------------------------------------------------ minigame HUD
  function buildHud(kind, title, hint) {
    hideHud();
    hudEl = el('div', 'gy-hud');
    const h4 = el('h4'); h4.appendChild(document.createTextNode(title)); hudRefs.count = el('span', null, ''); h4.appendChild(hudRefs.count);
    hudEl.appendChild(h4);
    const m = el('div', 'gy-meter'); hudRefs.fill = el('i'); hudRefs.zone = el('u'); hudRefs.mark = el('b');
    m.append(hudRefs.fill, hudRefs.zone, hudRefs.mark);
    hudEl.appendChild(m);
    const row = el('div', 'gy-row'); hudRefs.left = el('span'); hudRefs.right = el('span'); row.append(hudRefs.left, hudRefs.right);
    hudEl.appendChild(row);
    const en = el('div', 'gy-en'); hudRefs.en = el('i'); en.appendChild(hudRefs.en); hudEl.appendChild(en);
    if (hint) { const p = el('div', 'gy-row', hint); p.style.marginTop = '4px'; hudEl.appendChild(p); }
    root.appendChild(hudEl);
    pads = [];
    const pad = (cls, label, sub, side) => {
      const b = el('button', 'gy-pad ' + cls, label);
      b.type = 'button';
      if (sub) b.appendChild(el('small', null, sub));
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); tap(side); });
      root.appendChild(b); pads.push(b);
      return b;
    };
    if (kind === 'bag') { pad('r hit', 'VUR', 'Boşluk', 'hit'); }
    else if (kind !== 'spar') { pad('l', 'SOL', 'A / ←', 'L'); pad('r', 'SAĞ', 'D / →', 'R'); }
    leaveBtn = el('button', 'gy-leave', kind === 'spar' ? 'Pes et' : 'Bırak  (F)');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', (e) => { e.stopPropagation(); leave(); });
    root.appendChild(leaveBtn);
    pop = el('div', 'gy-pop', ''); root.appendChild(pop);
    hudRefs.last = { fill: -1, zone: '', mark: -1, count: '', left: '', right: '', en: -1 };
  }
  function hideHud() {
    if (hudEl) hudEl.remove(); hudEl = null;
    for (const p of pads) p.remove(); pads = [];
    if (leaveBtn) leaveBtn.remove(); leaveBtn = null;
    if (pop) pop.remove(); pop = null;
  }
  function popText(t) { if (!pop) return; pop.textContent = t; pop.classList.remove('on'); void pop.offsetWidth; pop.classList.add('on'); popT = 0.7; }
  function hud(f) {
    if (!hudEl) return;
    const L = hudRefs.last;
    if (f.fill !== undefined) { const v = Math.round(f.fill * 100) / 100; if (v !== L.fill) { L.fill = v; hudRefs.fill.style.transform = `scaleX(${v})`; } }
    if (f.zone !== undefined) { const k = f.zone ? `${f.zone[0]}|${f.zone[1]}` : ''; if (k !== L.zone) { L.zone = k; hudRefs.zone.style.display = f.zone ? '' : 'none'; if (f.zone) { hudRefs.zone.style.left = `${f.zone[0] * 100}%`; hudRefs.zone.style.width = `${(f.zone[1] - f.zone[0]) * 100}%`; } } }
    if (f.mark !== undefined) { const v = f.mark === null ? -1 : Math.round(f.mark * 200) / 200; if (v !== L.mark) { L.mark = v; hudRefs.mark.style.display = v < 0 ? 'none' : ''; if (v >= 0) hudRefs.mark.style.left = `${v * 100}%`; } }
    for (const k of ['count', 'left', 'right']) if (f[k] !== undefined && f[k] !== L[k]) { L[k] = f[k]; hudRefs[k].textContent = f[k]; }
    if (f.en !== undefined) { const v = Math.round(f.en * 100) / 100; if (v !== L.en) { L.en = v; hudRefs.en.style.transform = `scaleX(${v})`; } }
  }

  // ------------------------------------------------------------------ rules
  function start(kind, o) {
    closeCard();
    cfg = o || {};
    run.kind = kind; run.level = Math.max(0, Math.min(2, cfg.level | 0)); run.p = kind === 'cardio' ? 0.2 : 0; run.reps = 0; run.hits = 0; run.combo = 0;
    run.phase = 0; run.zone = ZONES[run.level]; run.inZone = false; run.marker = 0.5; run.time = 0; run.last = null; run.idle = 0; run.under = 0; run.sweep = 0;
    if (!cfg.keepInput) holdCtx(true);
    buildHud(kind, cfg.title || 'Antrenman', cfg.hint || (kind === 'bag' ? 'İşaret ortadayken vur.' : kind === 'cardio' ? 'Sırayla SOL / SAĞ bas, tempoyu yeşil bölgede tut.' : 'Sırayla SOL / SAĞ basarak ağırlığı kaldır.'));
    hud({ zone: kind === 'cardio' ? run.zone : kind === 'bag' ? [0.36, 0.64] : null, mark: kind === 'bag' ? 0.5 : null });
  }
  function end(reason) {
    if (!run.kind) return;
    const k = run.kind;
    run.kind = null;
    hideHud();
    holdCtx(false);
    const c = cfg; cfg = null;
    if (c && c.onEnd) safe(() => c.onEnd(reason, k));
  }
  function leave() { if (run.kind) end('leave'); else if (card) { const cb = cardCancel; closeCard(); if (cb) safe(cb); } }

  function tap(side) {
    if (!run.kind || game.paused) return;
    const r = run;
    for (const p of pads) if ((side === 'L' && p.classList.contains('l')) || (side === 'R' && p.classList.contains('r') && !p.classList.contains('hit')) || (side === 'hit' && p.classList.contains('hit'))) { p.classList.add('on'); setTimeout(() => p.classList.remove('on'), 90); }
    if (r.kind === 'lift') {
      const w = WEIGHT[r.level];
      r.p = Math.min(1.05, r.p + (side !== r.last ? 0.11 / w : 0.025));
      r.last = side;
    } else if (r.kind === 'cardio') {
      r.p = Math.min(1, r.p + (side !== r.last ? 0.065 : 0.015));
      r.last = side;
    } else if (r.kind === 'bag') {
      const good = Math.abs(r.marker - 0.5) < 0.14;
      if (good) {
        r.hits++; r.combo++;
        popText(r.combo > 2 ? `KOMBO ×${r.combo}` : 'İYİ!');
        const ok = cfg && cfg.onRep ? cfg.onRep(r.level, true) !== false : true;
        if (!ok) { end('tired'); return; }
      } else { r.combo = 0; popText('KAÇTI'); if (cfg && cfg.onRep) cfg.onRep(r.level, false); }
    }
  }

  function pollPad() {
    let pads0 = null;
    try { pads0 = navigator.getGamepads ? navigator.getGamepads() : null; } catch (e) { pads0 = null; }
    const g = pads0 && (pads0[0] || pads0[1]);
    if (!g || !g.buttons) return;
    const map = [[4, 'L'], [5, 'R'], [0, 'hit'], [1, 'leave']];
    for (let i = 0; i < map.length; i++) {
      const [bi, act] = map[i];
      const down = !!(g.buttons[bi] && g.buttons[bi].pressed);
      if (down && !gp.b[i]) { if (act === 'leave') leave(); else if (act === 'hit' && run.kind !== 'bag') tap(run.last === 'L' ? 'R' : 'L'); else tap(act); }
      gp.b[i] = down;
    }
  }

  function update(dt) {
    if (popT > 0) { popT -= dt; if (popT <= 0 && pop) pop.classList.remove('on'); }
    if (!run.kind) return;
    pollPad();
    const r = run;
    r.time += dt;
    if (r.kind === 'lift') {
      const w = WEIGHT[r.level];
      r.p = Math.max(0, r.p - 0.3 * w * dt);
      if (r.p >= 1) {
        r.reps++; r.p = 0.3;
        popText(`+1 TEKRAR`);
        const ok = cfg && cfg.onRep ? cfg.onRep(r.level) !== false : true;
        if (!ok) { end('tired'); return; }
      }
      r.idle = r.p < 0.03 ? r.idle + dt : 0;
      if (r.idle > 6) { end('drop'); return; }
      r.phase = r.p;
      hud({ fill: Math.min(1, r.p), count: `${r.reps} tekrar`, left: ['Hafif', 'Orta', 'Ağır'][r.level], right: `Enerji %${Math.round(r.energy * 100)}`, en: r.energy });
    } else if (r.kind === 'cardio') {
      r.p = Math.max(0, r.p - 0.22 * dt);
      r.inZone = r.p >= r.zone[0] && r.p <= r.zone[1];
      r.phase = (r.phase + dt * (0.5 + 2.1 * r.p)) % 1;
      if (cfg && cfg.onTick) { const ok = cfg.onTick(dt, r); if (ok === false) { end('tired'); return; } }
      if (cfg && cfg.fall && r.time > 3) { r.under = r.p < r.zone[0] ? r.under + dt : 0; if (r.under > 4) { end('fell'); return; } }
      hud({ fill: r.p, count: `${Math.floor(r.time)} sn`, left: r.inZone ? 'Tempo iyi' : r.p < r.zone[0] ? 'Hızlan!' : 'Çok hızlı', right: `Enerji %${Math.round(r.energy * 100)}`, en: r.energy });
    } else if (r.kind === 'spar') {
      if (cfg && cfg.onTick && cfg.onTick(dt, r) === false) { end('done'); return; }
    } else if (r.kind === 'bag') {
      r.sweep += dt * (1.6 + 0.18 * Math.min(10, r.combo) + 0.4 * r.level);
      r.marker = 0.5 + 0.5 * Math.sin(r.sweep);
      r.phase = (r.phase + dt) % 1;
      hud({ mark: r.marker, fill: 0, count: `${r.hits} isabet`, left: r.combo > 1 ? `Kombo ×${r.combo}` : '', right: `Enerji %${Math.round(r.energy * 100)}`, en: r.energy });
    }
  }

  function onKey(e) {
    if ((!run.kind && !card) || game.paused || e.repeat) return;
    const c = e.code;
    if (run.kind === 'spar') return;          // the fight uses the normal controls (the "Pes et" button leaves)
    if (KEYS_LEAVE.has(c)) { e.preventDefault(); leave(); return; }
    if (!run.kind) return;
    if (run.kind === 'bag') { if (KEYS_HIT.has(c) || KEYS_L.has(c) || KEYS_R.has(c)) { e.preventDefault(); tap('hit'); } return; }
    if (KEYS_L.has(c)) { e.preventDefault(); tap('L'); } else if (KEYS_R.has(c)) { e.preventDefault(); tap('R'); }
    else if (KEYS_HIT.has(c)) { e.preventDefault(); tap(run.last === 'L' ? 'R' : 'L'); }
  }
  window.addEventListener('keydown', onKey);

  return {
    choose, dialog, start, update, tap, leave, hud, hideHud, closeCard,
    end,
    get active() { return !!run.kind; },
    get cardOpen() { return !!card; },
    get card() { return card; },
    run,
    dispose() { window.removeEventListener('keydown', onKey); end('leave'); closeCard(); holdCtx(false); root.remove(); },
  };
}
