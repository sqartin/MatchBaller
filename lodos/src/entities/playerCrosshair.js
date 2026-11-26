// Player crosshair + auto-aim lock bracket: two small DOM elements in #ui-root (z-index 11, pointer-events none),
// styled with the theme tokens. The DOM is only touched when a value actually changes.
//
//   createCrosshair(game) → {
//     set(visible, gapPx, hostile)     four ticks around a centre dot; gap follows the weapon spread
//     lock(x, y, sizePx, hard?) / lock()   bracket around the auto-aim target in CSS pixels; no arguments hides it.
//                                      hard = the view sits on the head (aim assist converged): the bracket
//                                      closes in, turns solid and shows a centre pip on the head
//     kick()                           short outward pulse (a shot was fired)
//     scope(on)                        sniper scope overlay: black surround + lens vignette + reticle with mil-dots
//                                      (#player-scope, z-index 9, under the HUD layer; pointer-events none)
//     dispose()
//   }
import { injectCSS, injectTheme } from '../ui/theme.js';

const CSS = `
#player-crosshair { position: absolute; left: 50%; top: 50%; width: 0; height: 0; z-index: 11; pointer-events: none;
  opacity: 0; transition: opacity .14s ease; color: var(--text); --gap: 10px; }
#player-crosshair.on { opacity: .95; }
#player-crosshair.hostile { color: var(--coral); }
#player-crosshair i { position: absolute; background: currentColor; border-radius: 1px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, .5), 0 0 5px rgba(0, 0, 0, .35);
  transition: transform .08s ease-out, background-color .12s ease; }
#player-crosshair .t { left: -1px; bottom: 0; width: 2px; height: 7px; transform: translateY(calc(-1 * var(--gap))); }
#player-crosshair .b { left: -1px; top: 0; width: 2px; height: 7px; transform: translateY(var(--gap)); }
#player-crosshair .l { top: -1px; right: 0; width: 7px; height: 2px; transform: translateX(calc(-1 * var(--gap))); }
#player-crosshair .r { top: -1px; left: 0; width: 7px; height: 2px; transform: translateX(var(--gap)); }
#player-crosshair .d { left: -1px; top: -1px; width: 2px; height: 2px; border-radius: 0; }
#player-crosshair.kick i { transition-duration: .02s; }
#player-lock { position: absolute; left: 0; top: 0; width: 0; height: 0; z-index: 11; pointer-events: none;
  opacity: 0; transition: opacity .12s ease; --s: 40px; will-change: transform; }
#player-lock.on { opacity: 1; }
#player-lock b { position: absolute; width: 9px; height: 9px; border: 1.5px solid var(--coral);
  filter: drop-shadow(0 0 2px rgba(0, 0, 0, .7)); }
#player-lock.on b { animation: player-lock-in .22s ease-out; }
#player-lock .a { left: calc(var(--s) / -2); top: calc(var(--s) / -2); border-right: 0; border-bottom: 0; border-top-left-radius: var(--radius); }
#player-lock .c { right: calc(var(--s) / -2); top: calc(var(--s) / -2); border-left: 0; border-bottom: 0; border-top-right-radius: var(--radius); }
#player-lock .e { left: calc(var(--s) / -2); bottom: calc(var(--s) / -2); border-right: 0; border-top: 0; border-bottom-left-radius: var(--radius); }
#player-lock .f { right: calc(var(--s) / -2); bottom: calc(var(--s) / -2); border-left: 0; border-top: 0; border-bottom-right-radius: var(--radius); }
#player-lock i { position: absolute; left: -3px; top: -3px; width: 6px; height: 6px; transform: rotate(45deg) scale(0);
  background: var(--coral); box-shadow: 0 0 0 1px rgba(0, 0, 0, .55), 0 0 6px rgba(255, 90, 70, .6); transition: transform .12s ease-out; }
#player-lock.hard i { transform: rotate(45deg) scale(1); }
#player-lock.hard b { border-width: 2.5px; transition: border-width .1s ease-out; }
#player-lock.hard { --k: .82; }
#player-lock b { transform: scale(var(--k, 1)); transition: transform .12s ease-out; }
@keyframes player-lock-in { from { transform: scale(1.9); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { #player-lock.on b { animation: none; } }
#player-scope { position: absolute; inset: 0; z-index: 9; pointer-events: none; overflow: hidden; opacity: 0;
  visibility: hidden; transition: opacity .12s ease, visibility 0s linear .12s; --r: 44vmin; }
#player-scope.on { opacity: 1; visibility: visible; transition: opacity .12s ease; }
#player-scope .lens { position: absolute; left: 50%; top: 50%; width: calc(var(--r) * 2); height: calc(var(--r) * 2);
  margin: calc(var(--r) * -1) 0 0 calc(var(--r) * -1); border-radius: 50%; box-shadow: 0 0 0 200vmax #000;
  background: radial-gradient(circle, rgba(236, 229, 216, .03) 0, rgba(0, 0, 0, 0) 62%, rgba(0, 0, 0, .55) 90%, #000 100%); }
#player-scope .lens::after { content: ''; position: absolute; inset: -2px; border-radius: 50%; border: 3px solid #050607; }
#player-scope i { position: absolute; left: 50%; top: 50%; background: #050607; }
#player-scope .h { width: calc(var(--r) * 2); height: 1px; margin: -0.5px 0 0 calc(var(--r) * -1); }
#player-scope .v { width: 1px; height: calc(var(--r) * 2); margin: calc(var(--r) * -1) 0 0 -0.5px; }
#player-scope .pl, #player-scope .pr { width: calc(var(--r) * .62); height: 5px; margin-top: -2.5px; }
#player-scope .pl { margin-left: calc(var(--r) * -1); }
#player-scope .pr { margin-left: calc(var(--r) * .38); }
#player-scope .pb { width: 5px; height: calc(var(--r) * .62); margin: calc(var(--r) * .38) 0 0 -2.5px; }
#player-scope .pt { width: 5px; height: calc(var(--r) * .62); margin: calc(var(--r) * -1) 0 0 -2.5px; }
#player-scope b { position: absolute; left: 50%; top: 50%; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 50%; background: #050607; }
#player-scope .c { position: absolute; left: 50%; top: 50%; width: 3px; height: 3px; margin: -1.5px 0 0 -1.5px; border-radius: 50%;
  background: #ff4a3a; box-shadow: 0 0 3px rgba(255, 74, 58, .8); }
`;
// mil-dots: four per arm, 7.2 % of the lens radius apart
const MIL = (() => {
  let h = '';
  for (let k = 1; k <= 4; k++) {
    const d = `calc(var(--r) * ${(k * 0.072).toFixed(3)})`;
    h += `<b style="transform:translateX(${d})"></b><b style="transform:translateX(calc(-1 * ${d}))"></b>`;
    h += `<b style="transform:translateY(${d})"></b><b style="transform:translateY(calc(-1 * ${d}))"></b>`;
  }
  return h;
})();

function el(tag, id, html) {
  const e = document.createElement(tag);
  e.id = id; e.innerHTML = html; e.setAttribute('aria-hidden', 'true');
  return e;
}

export function createCrosshair(game) {
  injectTheme();
  injectCSS('lodos-player-crosshair', CSS);
  const cross = el('div', 'player-crosshair', '<i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><i class="d"></i>');
  const bracket = el('div', 'player-lock', '<b class="a"></b><b class="c"></b><b class="e"></b><b class="f"></b><i></i>');
  const scopeEl = el('div', 'player-scope', `<div class="lens"></div><i class="h"></i><i class="v"></i><i class="pl"></i><i class="pr"></i><i class="pt"></i><i class="pb"></i>${MIL}<span class="c"></span>`);
  game.uiRoot.append(scopeEl, cross, bracket);

  let visible = false, gap = -1, hostile = false, locked = false, hardOn = false, lx = -1, ly = -1, ls = -1, kickT = 0, scoped = false;

  return {
    set(on, gapPx, isHostile) {
      on = !!on;
      if (on !== visible) { visible = on; cross.classList.toggle('on', on); }
      if (!on) return;
      const g = Math.round(gapPx);
      if (g !== gap && g === g) { gap = g; cross.style.setProperty('--gap', g + 'px'); }
      isHostile = !!isHostile;
      if (isHostile !== hostile) { hostile = isHostile; cross.classList.toggle('hostile', isHostile); }
      if (kickT > 0 && game.time.realElapsed > kickT) { kickT = 0; cross.classList.remove('kick'); }
    },
    kick() {
      if (!visible) return;
      if (kickT === 0) cross.classList.add('kick');
      kickT = game.time.realElapsed + 0.05;
    },
    lock(x, y, size, hard) {
      const on = typeof x === 'number' && x === x && y === y;
      if (on !== locked) { locked = on; bracket.classList.toggle('on', on); }
      const h = on && !!hard;
      if (h !== hardOn) { hardOn = h; bracket.classList.toggle('hard', h); }
      if (!on) return;
      const rx = Math.round(x), ry = Math.round(y), rs = Math.round(size / 2) * 2;
      if (rx !== lx || ry !== ly) { lx = rx; ly = ry; bracket.style.transform = `translate3d(${rx}px, ${ry}px, 0)`; }
      if (rs !== ls) { ls = rs; bracket.style.setProperty('--s', rs + 'px'); }
    },
    scope(on) {
      on = !!on;
      if (on === scoped) return;
      scoped = on; scopeEl.classList.toggle('on', on);
    },
    dispose() { cross.remove(); bracket.remove(); scopeEl.remove(); },
  };
}
