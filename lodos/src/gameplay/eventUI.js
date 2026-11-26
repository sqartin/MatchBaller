// eventUI — the DOM side of jobs / races / stadium (one instance, shared: game.eventUI is NOT set; jobs.js creates it
// and the others reach it through game.jobs.ui). Lives in #hud-layer, styled with the HUD tokens (ui/theme.js,
// ui/hudStyles.js): brass key block + bone caption plates, 2 px corners, no glass.
//   action plate   claim(owner, { text, sub?, icon? 'job'|'flag'|'stop'|'ticket', prio?, onPress }) / release(owner)
//                  one contextual "event key" plate (keyboard J or 2, tap on touch); the highest prio claim shows.
//   nitro plate    setNitro(fraction 0..1 | null, onPress)  (keyboard N / tap)
//   race panel     race({ place, total, lap, laps, time, best, label }) / race(null)          top-left, beside the radar
//   results card   results({ kicker, title, place, rows: [{ pos, name, time, you, dnf }], lines: [[k, v]], prize, record })
//                  → Promise (resolves after `seconds` or on tap / Enter / J); resultsOpen, closeResults()
//                  pilotClose()  the mission test pilot's shortcut (missions.debug.autopilot): closes the card only once
//                  it has been up for PILOT_SHOW s of game time, so a test polling resultsOpen (or taking a screenshot)
//                  sees it — the pilot pushes every 0.2 s, a coarser poll would miss the card and wait out its timeout
//   picker         pick({ title, sub, items: [{ id, name, desc, meta, disabled }] }) → Promise<id|null>     (1–9 / tap, Esc = null)
//   isPicking, dispose()
import { injectCSS } from '../ui/theme.js';

const PILOT_SHOW = 4;        // s of game time the results card stays up under the test pilot (pilotClose)

const CSS = `
#hud-layer .ev-act { position: absolute; right: var(--edge-r); top: calc(var(--edge-t) + 8.2em); display: none; align-items: stretch;
  height: 2.6em; min-width: 9em; max-width: 19em; pointer-events: auto; cursor: pointer; background: var(--plate, rgba(8,10,13,.78));
  box-shadow: 0 0 0 1.5px var(--accent), 0 4px 14px rgba(0,0,0,.4); border-radius: var(--radius); overflow: hidden; touch-action: manipulation;
  font-family: var(--font-display); animation: ev-in .22s var(--ease) both; }
#hud-layer .ev-act.on { display: flex; }
#hud-layer .ev-act:active { transform: scale(.96); }
#hud-layer .ev-act .ev-k { flex: none; width: 2.6em; display: flex; align-items: center; justify-content: center; background: var(--accent);
  color: var(--accent-ink); font-weight: 800; font-size: 1em; letter-spacing: .02em; }
#hud-layer .ev-act .ev-k svg { width: 58%; height: 58%; }
#hud-layer .ev-act .ev-t { display: flex; flex-direction: column; justify-content: center; padding: 0 .9em 0 .75em; min-width: 0; }
#hud-layer .ev-act .ev-t b { font-weight: 700; font-size: 1.06em; letter-spacing: .09em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.1; }
#hud-layer .ev-act .ev-t i { font-style: normal; font-weight: 600; font-size: .74em; letter-spacing: .12em; color: var(--accent); text-transform: uppercase; white-space: nowrap; line-height: 1.2; }
#hud-layer .ev-act .ev-t i:empty { display: none; }
#ui-root.is-touch #hud-layer .ev-act { right: calc(var(--edge-r) + 64px); top: calc(var(--edge-t) + 6.5em); height: 2.9em; }
#ui-root.is-touch #hud-layer .ev-act .ev-k { width: 2.9em; }
#hud-layer .ev-nitro { position: absolute; right: var(--edge-r); top: calc(var(--edge-t) + 11.4em); width: 3.4em; height: 3.4em; display: none;
  pointer-events: auto; cursor: pointer; border-radius: 50%; background: var(--plate, rgba(8,10,13,.78)); box-shadow: 0 0 0 1.5px var(--sea);
  color: var(--sea); font: 800 .78em/1 var(--font-display); letter-spacing: .08em; align-items: center; justify-content: center; overflow: hidden; touch-action: manipulation; }
#hud-layer .ev-nitro.on { display: flex; }
#hud-layer .ev-nitro b { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(63,201,187,.28); transform-origin: 50% 100%; }
#hud-layer .ev-nitro span { position: relative; }
#hud-layer .ev-nitro.full { box-shadow: 0 0 0 2px var(--sea), 0 0 14px rgba(63,201,187,.5); }
#ui-root.is-touch #hud-layer .ev-nitro { right: calc(var(--edge-r) + 64px); top: calc(var(--edge-t) + 10.2em); width: 4em; height: 4em; }

#hud-layer .ev-race { position: absolute; top: var(--edge-t); left: calc(var(--edge-l) + var(--map) + 1.1em); display: none; flex-direction: column;
  gap: .15em; text-shadow: var(--tshadow); font-family: var(--font-display); pointer-events: none; }
#hud-layer .ev-race.on { display: flex; }
#hud-layer .ev-race .ev-pos { display: flex; align-items: baseline; gap: .12em; line-height: .9; }
#hud-layer .ev-race .ev-pos b { font-size: 3.1em; font-weight: 800; font-variant-numeric: tabular-nums; }
#hud-layer .ev-race .ev-pos span { font-size: 1.3em; font-weight: 700; color: var(--muted); }
#hud-layer .ev-race .ev-row { display: flex; gap: .6em; align-items: baseline; font-variant-numeric: tabular-nums; }
#hud-layer .ev-race .ev-row i { font-style: normal; font-size: .74em; font-weight: 600; letter-spacing: .14em; color: var(--accent); text-transform: uppercase; }
#hud-layer .ev-race .ev-row em { font-style: normal; font-size: 1.12em; font-weight: 700; }
#hud-layer .ev-race .ev-lab { font-size: .76em; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--text); opacity: .8; }
#hud-layer .ev-race.first .ev-pos b { color: var(--accent); }

#hud-layer .ev-res, #hud-layer .ev-pick { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; pointer-events: auto;
  background: radial-gradient(ellipse at 50% 50%, rgba(7,8,11,.55), rgba(7,8,11,.82)); z-index: 5; }
#hud-layer .ev-res.on, #hud-layer .ev-pick.on { display: flex; animation: ev-fade .3s ease both; }
#hud-layer .ev-card { width: min(92vw, 30em); max-height: 92%; overflow: hidden; display: flex; flex-direction: column; background: var(--panel-solid, #0f1217);
  box-shadow: inset 0 3px 0 var(--accent), 0 18px 50px rgba(0,0,0,.6); border-radius: var(--radius); padding: 1.1em 1.3em 1em; font-family: var(--font-display);
  animation: ev-up .35s var(--ease) both; }
#hud-layer .ev-card .ev-kick { font-size: .76em; font-weight: 600; letter-spacing: .2em; text-transform: uppercase; color: var(--accent); }
#hud-layer .ev-card h2 { margin: .1em 0 .35em; font-size: 1.9em; font-weight: 800; letter-spacing: .03em; text-transform: uppercase; line-height: 1; }
#hud-layer .ev-res .ev-big { display: flex; align-items: baseline; gap: .4em; margin-bottom: .45em; }
#hud-layer .ev-res .ev-big b { font-size: 3.4em; font-weight: 800; line-height: .85; color: var(--accent); }
#hud-layer .ev-res .ev-big span { font-size: 1.2em; font-weight: 700; letter-spacing: .12em; }
#hud-layer .ev-res .ev-big.lost b { color: var(--text); }
#hud-layer .ev-res table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: .98em; }
#hud-layer .ev-res td { padding: .22em .3em; border-top: 1px solid var(--line); white-space: nowrap; }
#hud-layer .ev-res td:first-child { width: 2em; color: var(--muted); font-weight: 700; }
#hud-layer .ev-res td:last-child { text-align: right; color: var(--muted); }
#hud-layer .ev-res tr.you td { color: var(--text); background: rgba(226,166,64,.12); }
#hud-layer .ev-res tr.you td:nth-child(2) { color: var(--accent); font-weight: 700; }
#hud-layer .ev-res .ev-lines { display: grid; grid-template-columns: 1fr auto; gap: .2em 1em; margin-top: .6em; font-size: .92em; }
#hud-layer .ev-res .ev-lines span { color: var(--muted); letter-spacing: .06em; text-transform: uppercase; font-size: .86em; }
#hud-layer .ev-res .ev-lines b { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
#hud-layer .ev-res .ev-foot { display: flex; justify-content: space-between; align-items: center; margin-top: .8em; gap: 1em; }
#hud-layer .ev-res .ev-prize { font-size: 1.7em; font-weight: 800; color: var(--money); font-variant-numeric: tabular-nums; }
#hud-layer .ev-res .ev-rec { padding: .2em .55em; background: var(--accent); color: var(--accent-ink); font-weight: 800; letter-spacing: .14em; font-size: .78em; }
#hud-layer .ev-res .ev-rec:empty { display: none; }
#hud-layer .ev-res .ev-tap { margin-top: .7em; font-size: .7em; letter-spacing: .18em; color: var(--muted); text-transform: uppercase; text-align: center; }
#hud-layer .ev-pick .ev-sub { color: var(--muted); font-family: var(--font-body); font-size: .9em; margin-bottom: .7em; line-height: 1.35; }
#hud-layer .ev-pick ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .45em; overflow-y: auto; }
#hud-layer .ev-pick li { display: flex; align-items: center; gap: .8em; padding: .55em .7em; background: rgba(236,229,216,.05); box-shadow: inset 0 0 0 1px var(--line); cursor: pointer; }
#hud-layer .ev-pick li:hover, #hud-layer .ev-pick li:active { box-shadow: inset 0 0 0 1.5px var(--accent); background: rgba(226,166,64,.1); }
#hud-layer .ev-pick li.dis { opacity: .45; pointer-events: none; }
#hud-layer .ev-pick li > i { flex: none; width: 1.9em; height: 1.9em; display: flex; align-items: center; justify-content: center; background: var(--accent); color: var(--accent-ink); font-style: normal; font-weight: 800; }
#hud-layer .ev-pick li div { flex: 1; min-width: 0; }
#hud-layer .ev-pick li b { display: block; font-size: 1.12em; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
#hud-layer .ev-pick li span { display: block; font-family: var(--font-body); font-size: .8em; color: var(--muted); line-height: 1.3; }
#hud-layer .ev-pick li em { flex: none; font-style: normal; font-weight: 700; color: var(--money); font-variant-numeric: tabular-nums; text-align: right; font-size: .95em; }
#hud-layer .ev-pick .ev-cancel { margin-top: .8em; align-self: flex-end; padding: .4em .9em; box-shadow: inset 0 0 0 1px var(--line); cursor: pointer; letter-spacing: .14em; font-weight: 600; font-size: .86em; text-transform: uppercase; }
#hud-layer .ev-res.compact { background: none; pointer-events: none; align-items: flex-start; padding-top: 15vh; }
#hud-layer .ev-res.compact .ev-card { width: min(72vw, 21em); font-size: .9em; }
#hud-layer .ev-res.compact .ev-tap { display: none; }
@keyframes ev-in { from { opacity: 0; transform: translateX(8px); } to { opacity: 1; transform: none; } }
@keyframes ev-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes ev-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
@media (max-height: 430px) { #hud-layer .ev-card { font-size: .86em; padding: .8em 1em .7em; } #hud-layer .ev-res table { font-size: .9em; } }
`;

const ICON = {
  job: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><rect x="3.5" y="7.5" width="17" height="12"/><path d="M9 7.5V5h6v2.5M3.5 12.5h17"/></svg>',
  flag: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="3" width="2" height="18"/><path d="M6 4h14v10H6z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 4h3.5v3.3H6zM13 4h3.5v3.3H13zM9.5 7.3H13v3.4H9.5zM16.5 7.3H20v3.4h-3.5zM6 10.7h3.5V14H6zM13 10.7h3.5V14H13z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12"/></svg>',
  ticket: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4z"/><path d="M15 7v10" stroke-dasharray="2 2"/></svg>',
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createEventUI(game) {
  const layer = typeof document !== 'undefined' ? (document.getElementById('hud-layer') || game.uiRoot) : null;
  if (!layer) return null;
  injectCSS('lodos-events', CSS);
  const mk = (cls, html) => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; layer.appendChild(e); return e; };
  const act = mk('ev-act lh-g', '<span class="ev-k"></span><span class="ev-t"><b></b><i></i></span>');
  const actK = act.querySelector('.ev-k'), actB = act.querySelector('b'), actI = act.querySelector('i');
  const nitro = mk('ev-nitro lh-g', '<b></b><span>NİTRO</span>');
  const nitroBar = nitro.querySelector('b');
  const race = mk('ev-race lh-g', '<div class="ev-lab"></div><div class="ev-pos"><b></b><span></span></div><div class="ev-row ev-lap"><i>Tur</i><em></em></div><div class="ev-row"><i>Süre</i><em class="ev-time"></em></div><div class="ev-row ev-bestr"><i>En iyi</i><em class="ev-best"></em></div>');
  const rq = (s) => race.querySelector(s);
  const rLab = rq('.ev-lab'), rPos = rq('.ev-pos b'), rTot = rq('.ev-pos span'), rLapRow = rq('.ev-lap'), rLap = rq('.ev-lap em'), rTime = rq('.ev-time'), rBestRow = rq('.ev-bestr'), rBest = rq('.ev-best');
  const res = mk('ev-res', '');
  const pick = mk('ev-pick', '');
  const claims = new Map();
  let shown = null, nitroCb = null, resDone = null, resCompact = false, resT = 0, resAt = 0, pickDone = null, pickItems = [];
  const cache = {};
  const set = (el, key, v) => { if (cache[key] !== v) { cache[key] = v; el.textContent = v; } };
  const touch = () => !!(game.input && game.input.scheme === 'touch');

  function refresh() {
    let best = null;
    for (const c of claims.values()) if (!best || (c.prio || 0) > (best.prio || 0)) best = c;
    if (pickDone || (resDone && !resCompact)) best = null;
    shown = best;
    act.classList.toggle('on', !!best);
    if (!best) return;
    const keyHtml = touch() ? (ICON[best.icon] || ICON.job) : 'J';
    if (cache.k !== keyHtml) { cache.k = keyHtml; actK.innerHTML = keyHtml; }
    set(actB, 'b', best.text || '');
    set(actI, 'i', best.sub || '');
  }
  function press() {
    if (pickDone || (resDone && !resCompact)) { if (resDone) closeResults(); return; }
    if (!shown || game.paused || game.mode !== 'play') return;
    try { game.audio.play('ui_confirm'); } catch (e) { /* optional */ }
    const fn = shown.onPress;
    try { if (fn) fn(); } catch (err) { if (game._report) game._report('events', 'press', err); }
  }
  const stopEv = (e) => { e.preventDefault(); e.stopPropagation(); };
  act.addEventListener('pointerdown', (e) => { stopEv(e); press(); });
  nitro.addEventListener('pointerdown', (e) => { stopEv(e); if (nitroCb) nitroCb(); });
  res.addEventListener('pointerdown', (e) => { stopEv(e); closeResults(); });
  pick.addEventListener('pointerdown', (e) => {
    const li = e.target.closest ? e.target.closest('[data-i]') : null;
    stopEv(e);
    if (li) choose(parseInt(li.getAttribute('data-i'), 10));
    else if (e.target.closest && e.target.closest('.ev-cancel')) choose(-1);
  });
  function onKey(e) {
    if (e.repeat) return;
    const c = e.code;
    if (pickDone) {
      if (/^Digit[1-9]$/.test(c)) { stopEv(e); choose(parseInt(c.slice(5), 10) - 1); }
      else if (c === 'Escape' || c === 'Backspace') { stopEv(e); choose(-1); }
      return;
    }
    if (resDone && !resCompact && (c === 'Enter' || c === 'KeyJ' || c === 'Space')) { stopEv(e); closeResults(); return; }
    if (c === 'KeyJ' || c === 'Digit2') press();
    else if (c === 'KeyN' && nitroCb && game.mode === 'play' && !game.paused) nitroCb();
  }
  window.addEventListener('keydown', onKey, true);
  const offScheme = game.events.on('input:scheme', () => { cache.k = null; refresh(); });

  function closeResults() {
    if (!resDone) return;
    res.classList.remove('on');
    const r = resDone; resDone = null;
    refresh();
    r();
  }
  function choose(i) {
    if (!pickDone) return;
    const it = i >= 0 ? pickItems[i] : null;
    if (it && it.disabled) return;
    pick.classList.remove('on');
    const r = pickDone; pickDone = null;
    try { game.audio.play(it ? 'ui_confirm' : 'ui_back'); } catch (e) { /* optional */ }
    refresh();
    r(it ? it.id : null);
  }

  return {
    claim(owner, o) {
      const c = claims.get(owner);
      if (c && c.text === o.text && c.sub === o.sub && c.icon === o.icon && c.prio === o.prio) { c.onPress = o.onPress; return; }
      claims.set(owner, o); refresh();
    },
    release(owner) { if (claims.delete(owner)) refresh(); },
    has(owner) { return claims.has(owner); },
    press,
    setNitro(frac, onPress) {
      nitroCb = frac === null || frac === undefined ? null : onPress || nitroCb;
      const on = !!nitroCb;
      if (cache.nOn !== on) { cache.nOn = on; nitro.classList.toggle('on', on); }
      if (!on) return;
      const f = Math.round(Math.max(0, Math.min(1, frac)) * 20) / 20;
      if (cache.nF !== f) { cache.nF = f; nitroBar.style.transform = `scaleY(${f})`; nitro.classList.toggle('full', f >= 1); }
    },
    race(o) {
      if (!o) { if (cache.rOn) { cache.rOn = false; race.classList.remove('on'); } return; }
      if (!cache.rOn) { cache.rOn = true; race.classList.add('on'); }
      set(rLab, 'rl', o.label || '');
      const solo = !(o.total > 1);
      if (cache.solo !== solo) { cache.solo = solo; rPos.parentNode.style.display = solo ? 'none' : ''; }
      set(rPos, 'rp', o.place ? String(o.place) : '–');
      set(rTot, 'rt', o.total ? '/' + o.total : '');
      race.classList.toggle('first', o.place === 1);
      const lapOn = o.laps > 1;
      if (cache.lapOn !== lapOn) { cache.lapOn = lapOn; rLapRow.style.display = lapOn ? '' : 'none'; }
      if (lapOn) set(rLap, 'rlap', `${Math.min(o.lap, o.laps)}/${o.laps}`);
      set(rTime, 'rtime', o.timeText || '');
      const bOn = !!o.bestText;
      if (cache.bOn !== bOn) { cache.bOn = bOn; rBestRow.style.display = bOn ? '' : 'none'; }
      if (bOn) set(rBest, 'rbest', o.bestText);
    },
    results(o, seconds = 7) {
      if (resDone) closeResults();
      const rows = (o.rows || []).map((r) => `<tr class="${r.you ? 'you' : ''}"><td>${r.dnf ? '–' : esc(r.pos)}</td><td>${esc(r.name)}</td><td>${esc(r.time || '')}</td></tr>`).join('');
      const lines = (o.lines || []).map(([k, v]) => `<span>${esc(k)}</span><b>${esc(v)}</b>`).join('');
      const big = o.place ? `<div class="ev-big${o.place > 1 ? ' lost' : ''}"><b>${esc(o.place)}.</b><span>${esc(o.placeText || '')}</span></div>` : (o.bigText ? `<div class="ev-big${o.lost ? ' lost' : ''}"><b>${esc(o.bigText)}</b><span>${esc(o.placeText || '')}</span></div>` : '');
      res.innerHTML = `<div class="ev-card"><div class="ev-kick">${esc(o.kicker || '')}</div><h2>${esc(o.title || '')}</h2>${big}` +
        (rows ? `<table>${rows}</table>` : '') + (lines ? `<div class="ev-lines">${lines}</div>` : '') +
        `<div class="ev-foot"><span class="ev-prize">${o.prize ? '+' + esc(o.prize) : ''}</span><span class="ev-rec">${o.record ? 'YENİ REKOR' : ''}</span></div>` +
        `<div class="ev-tap">${touch() ? 'Devam için dokun' : 'Devam: ENTER'}</div></div>`;
      resCompact = !!o.compact;
      res.classList.toggle('compact', resCompact);
      res.classList.add('on');
      refresh();
      resT = performance.now() + seconds * 1000;          // wall clock: a UI card, not game time
      resAt = game.time ? game.time.elapsed : 0;
      return new Promise((r) => { resDone = r; });
    },
    get resultsOpen() { return !!resDone; },
    closeResults,
    pilotClose() { if (resDone && (!game.time || game.time.elapsed - resAt >= PILOT_SHOW)) closeResults(); },
    pick(o) {
      if (pickDone) choose(-1);
      pickItems = o.items || [];
      const items = pickItems.map((it, i) => `<li data-i="${i}" class="${it.disabled ? 'dis' : ''}"><i>${i + 1}</i><div><b>${esc(it.name)}</b><span>${esc(it.desc || '')}</span></div><em>${esc(it.meta || '')}</em></li>`).join('');
      pick.innerHTML = `<div class="ev-card"><div class="ev-kick">${esc(o.kicker || '')}</div><h2>${esc(o.title || '')}</h2><div class="ev-sub">${esc(o.sub || '')}</div><ul>${items}</ul><div class="ev-cancel">${touch() ? 'Vazgeç' : 'ESC  Vazgeç'}</div></div>`;
      pick.classList.add('on');
      refresh();
      return new Promise((r) => { pickDone = r; });
    },
    get isPicking() { return !!pickDone; },
    cancelPick() { choose(-1); },
    choose,
    update(dt) {
      if (resDone && resT > 0 && performance.now() > resT) closeResults();
    },
    dispose() {
      window.removeEventListener('keydown', onKey, true);
      offScheme();
      for (const e of [act, nitro, race, res, pick]) e.remove();
    },
  };
}
