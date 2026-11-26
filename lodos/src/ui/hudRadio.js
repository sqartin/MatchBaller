// HUD radio widget (created by hud.js): the station name shown big at the top centre for ~2 s when the station
// changes or the player gets in a car (San Andreas style), and a one-line radio caption in the bottom stack for the
// DJ talk / adverts / news / scanner chatter / song credits that src/audio/radio.js emits as text.
//   createRadioHud(game, layer, bottom) → { show(info), caption(e), update(realDt), dispose(), nameVisible, captionText, debug }
//   info = 'radio:changed' payload { id, name, freq?, genre?, color? } (a plain name string also works)
// Touch / mouse: a tap on the station name tunes to the next station, a horizontal swipe on it goes next / previous.
// The caption hides while a dialogue subtitle is on screen and when the player leaves the car.
import { h, str, num } from './uiDom.js';
import { injectCSS } from './theme.js';

const NAME_SECONDS = 2.2;

const CSS = `
.lr-name { position: absolute; left: 50%; top: calc(var(--edge-t) + 5.2em); transform: translate(-50%, -6px); text-align: center; opacity: 0;
  transition: opacity .3s ease, transform .3s ease; pointer-events: none; padding: .3em 1.2em; white-space: nowrap; --rc: var(--accent); }
.lr-name.on { opacity: 1; transform: translate(-50%, 0); pointer-events: auto; cursor: pointer; }
.lr-name b { display: block; font-family: var(--font-display); font-weight: 800; font-size: 2.15em; letter-spacing: .07em; text-transform: uppercase; line-height: 1.05;
  color: var(--rc); text-shadow: 0 0 2px #000, 0 2px 0 rgba(0,0,0,.85), 0 0 16px rgba(0,0,0,.6); -webkit-text-stroke: .6px rgba(0,0,0,.55); }
.lr-name span { display: block; margin-top: .2em; font-family: var(--font-display); font-weight: 600; font-size: .82em; letter-spacing: .18em; text-transform: uppercase;
  color: #e9edf2; text-shadow: 0 1px 0 rgba(0,0,0,.8); }
.lr-name.off b { color: #c9ced6; }
.lr-cap { display: none; max-width: 100%; text-align: center; padding: .3em .9em .34em; background: rgba(7, 8, 11, 0.55); line-height: 1.32; font-size: .95em;
  box-shadow: inset 0 -2px 0 var(--rc, var(--accent)); --rc: var(--accent); }
.lr-cap.on { display: block; animation: lr-in .25s ease both; }
.lr-cap i { font-style: normal; font-family: var(--font-display); font-weight: 700; font-size: .76em; letter-spacing: .14em; text-transform: uppercase; color: var(--rc); margin-right: .55em; }
.lr-cap b { font-weight: 600; color: #f3f5f8; margin-right: .35em; }
.lr-cap span { font-style: italic; color: #dfe4ea; overflow-wrap: anywhere; }
.lr-cap.song span { font-style: normal; color: #b9c2cc; }
.lh-bc:has(.lh-sub.on) .lr-cap { display: none; }
#ui-root.is-touch .lr-name { top: calc(var(--edge-t) + 4.4em); }
#ui-root.is-touch .lr-name b { font-size: 1.75em; }
#ui-root.is-touch .lr-cap { font-size: .88em; display: none; }
#ui-root.is-touch .lr-cap.on { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
#ui-root.is-touch .lh-bc:has(.lh-sub.on) .lr-cap { display: none; }
@keyframes lr-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
`;

export function createRadioHud(game, layer, bottom) {
  injectCSS('lodos-hud-radio', CSS);
  const nameEl = h('div', 'lr-name lh-g');
  const nameB = h('b'), nameS = h('span');
  nameEl.append(nameB, nameS);
  layer.appendChild(nameEl);
  const capEl = h('div', 'lr-cap');
  const capI = h('i'), capB = h('b'), capS = h('span');
  capEl.append(capI, capB, capS);
  bottom.insertBefore(capEl, bottom.firstChild);
  const st = { nameT: 0, capT: 0 };

  function show(info) {
    const o = typeof info === 'string' ? { name: info } : (info || {});
    const off = !o.id;
    nameB.textContent = str(o.name, 'Radyo kapalı') || 'Radyo kapalı';
    nameS.textContent = off ? '' : [str(o.freq, ''), str(o.genre, '')].filter(Boolean).join(' · ');
    nameEl.style.setProperty('--rc', o.color ? o.color : 'var(--accent)');
    nameEl.classList.toggle('off', off);
    nameEl.classList.add('on');
    st.nameT = NAME_SECONDS; rect = null;
    caption(null);
  }
  function caption(e) {
    if (!e || !e.text) { st.capT = 0; capEl.classList.remove('on'); return; }
    capI.textContent = str(e.station, '');
    capB.textContent = e.who && e.who !== '♪' ? str(e.who, '') + ':' : (e.who === '♪' ? '♪' : '');
    capS.textContent = str(e.text, '');
    capEl.style.setProperty('--rc', e.color || 'var(--accent)');
    capEl.classList.toggle('song', e.kind === 'song');
    capEl.classList.remove('on'); void capEl.offsetWidth; capEl.classList.add('on');
    st.capT = Math.max(1.5, num(e.seconds, 4));
  }
  let lastNow = 0;
  function update(frameDt) {
    // wall clock: on a slow phone the frame delta is clamped, the name must still go after ~2 s of real time
    const now = performance.now(), realDt = lastNow ? Math.min(0.5, (now - lastNow) / 1000) : num(frameDt, 0);
    lastNow = now;
    hookTouch(realDt);
    if (st.nameT > 0) {
      if (!rect) rect = nameEl.getBoundingClientRect();         // once per show (after the text changed)
      st.nameT -= realDt; if (st.nameT <= 0) nameEl.classList.remove('on');
    }
    if (st.capT > 0) { st.capT -= realDt; if (st.capT <= 0) capEl.classList.remove('on'); }
  }

  // tap = next station, horizontal swipe = next / previous
  let downX = 0, downY = 0, tracking = false;
  const radio = () => (game.audio && game.audio.radio && typeof game.audio.radio.next === 'function' ? game.audio.radio : null);
  const onDown = (e) => { tracking = true; downX = e.clientX; downY = e.clientY; e.stopPropagation(); };
  const onUp = (e) => {
    if (!tracking) return;
    tracking = false; e.stopPropagation();
    const r = radio();
    if (!r || !r.active) return;
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { if (dx < 0) r.prev(); else r.next(); } else if (Math.abs(dx) < 14 && Math.abs(dy) < 14) r.next();
  };
  nameEl.addEventListener('pointerdown', onDown);
  nameEl.addEventListener('pointerup', onUp);
  nameEl.addEventListener('pointercancel', () => { tracking = false; });

  // touch: the touch layer sits above the HUD, so the name receives taps through a touch zone (ui/touch.js addZone)
  let rect = null, zoneOff = null, hookT = 0;
  const zone = {
    high: true,           // tested before the on-screen controls (only while the name is shown: a small top-centre box)
    hit(cx, cy) { return st.nameT > -1.2 && !!rect && cx >= rect.left - 12 && cx <= rect.right + 12 && cy >= rect.top - 10 && cy <= rect.bottom + 10; },
    down(id, cx, cy) { onDown({ clientX: cx, clientY: cy, stopPropagation() {} }); },
    move() {},
    up(id, cx, cy, cancelled) { if (cancelled) { tracking = false; return; } onUp({ clientX: cx, clientY: cy, stopPropagation() {} }); },
  };
  function hookTouch(dt) {
    if (zoneOff || (hookT -= dt) > 0) return;
    hookT = 1;
    const inp = game.input, t = inp && !inp.isStub ? inp.touch : null;
    if (!t || typeof t.addZone !== 'function') return;
    zoneOff = t.addZone(zone);
  }

  const offs = [
    game.events.on('radio:caption', (e) => { if (game.mode === 'play') caption(e); }),
    game.events.on('player:exitVehicle', () => caption(null)),
  ];
  return {
    show, caption, update,
    get nameVisible() { return st.nameT > 0; },
    get debug() { return { rect, zoneHooked: !!zoneOff, nameT: st.nameT, hit: (x, y) => zone.hit(x, y), zone }; },
    get captionText() { return st.capT > 0 ? capS.textContent : ''; },
    dispose() { for (const off of offs) off(); if (typeof zoneOff === 'function') zoneOff(); nameEl.remove(); capEl.remove(); },
  };
}
