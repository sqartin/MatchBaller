// CSS for the layer scaffold, the HUD, subtitles, world health bars and screen overlays (injected by ui.js).
// Identity: type and instruments sit straight on the picture with a soft shadow; small solid dark plates only where text
// needs them; brass for "yours / next", red for danger, police blue for the law. No glass, no italics, 2 px corners.
export const HUD_CSS = `
#hud-layer, #fx-layer, #menu-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
#hud-layer { z-index: 10; } #fx-layer { z-index: 25; } #menu-layer { z-index: 30; }
#ui-root {
  --plate: rgba(8, 10, 13, 0.78);
  --tshadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 14px rgba(0, 0, 0, 0.45);
  --edge-t: calc(var(--safe-t) + var(--pad)); --edge-r: calc(var(--safe-r) + var(--pad));
  --edge-b: calc(var(--safe-b) + var(--pad)); --edge-l: calc(var(--safe-l) + var(--pad));
  --map: clamp(92px, 24vmin, 188px);
}
#hud-layer[data-scale="s"] { font-size: .88em; --map: clamp(84px, 21vmin, 168px); }
#hud-layer[data-scale="l"] { font-size: 1.14em; --map: clamp(100px, 27vmin, 212px); }
#ui-root svg { display: block; width: 100%; height: 100%; }
.lh-num { font-family: var(--font-display); font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: .02em; }

/* gameplay instruments hide together (cutscenes, menus) */
.lh-g { transition: opacity .3s ease, visibility 0s linear 0s; }
#hud-layer.off .lh-g { opacity: 0; visibility: hidden; transition: opacity .3s ease, visibility 0s linear .3s; }
.lh-hb { position: absolute; inset: 0; width: 100%; height: 100%; }

/* ---------- top-left: radar, vitals, area name, notifications ---------- */
.lh-tl { position: absolute; top: var(--edge-t); left: var(--edge-l); width: var(--map); }
.lh-map { position: relative; width: var(--map); height: var(--map); border-radius: var(--radius); overflow: hidden;
  background: #0b0e12; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(236, 229, 216, 0.12), 0 6px 20px rgba(0, 0, 0, 0.4); }
.lh-map-view { position: absolute; inset: 0; }
.lh-map-view > * { position: absolute; inset: 0; width: 100%; height: 100%; }
.lh-vitals { display: flex; gap: 3px; margin-top: 5px; height: 6px; }
.lh-vitals i { position: relative; flex: 1; overflow: hidden; background: rgba(8, 10, 13, 0.75); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5); }
.lh-vitals b { position: absolute; inset: 0; transform-origin: 0 50%; background: var(--health); transition: transform .25s ease, background .3s; }
.lh-vitals .lh-ar b { background: var(--armor); }
.lh-vitals.low .lh-hp b { background: var(--coral); animation: lh-pulse .6s ease-in-out infinite alternate; }
.lh-area { margin-top: .9em; width: max-content; max-width: min(60vw, 26em); opacity: 0; transform: translateX(-8px); transition: opacity .45s ease, transform .45s var(--ease);
  text-shadow: var(--tshadow); }
.lh-area.on { opacity: 1; transform: none; }
.lh-area b { display: block; font-family: var(--font-display); font-weight: 700; font-size: 1.7em; line-height: 1; letter-spacing: .04em; text-transform: uppercase; }
.lh-area span { display: block; color: var(--accent); font-family: var(--font-display); font-weight: 600; font-size: .86em; letter-spacing: .14em; text-transform: uppercase; margin-top: .25em; }
.lh-area span:empty { display: none; }
.lh-notes { margin-top: .7em; display: flex; flex-direction: column; gap: .35em; width: max-content; max-width: min(64vw, 22em); }
.lh-note { display: flex; align-items: flex-start; gap: .6em; padding: .5em .8em .52em .6em; line-height: 1.3; background: var(--plate); box-shadow: inset 2px 0 0 var(--accent);
  animation: lh-note-in .3s var(--ease) both; }
.lh-note.out { animation: lh-note-out .3s ease both; }
.lh-note i { flex: none; width: 1.2em; height: 1.2em; color: var(--accent); margin-top: .03em; }
.lh-note span { overflow-wrap: anywhere; }
#ui-root.is-touch .lh-area { max-height: 0; margin-top: 0; transition: opacity .45s ease, transform .45s ease, max-height .3s ease, margin-top .3s ease; }
#ui-root.is-touch .lh-area.on { max-height: 5em; margin-top: .9em; }
#ui-root.is-touch .lh-notes { max-width: min(31vw, 19em); font-size: .93em; }
#ui-root.is-touch .lh-note { padding: .38em .65em .4em .5em; }
#ui-root.is-touch .lh-note span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }

/* ---------- top-right: wanted stars, money, weapon ---------- */
.lh-tr { position: absolute; top: var(--edge-t); right: var(--edge-r); display: flex; flex-direction: column; align-items: flex-end; gap: .1em; text-shadow: var(--tshadow); }
#ui-root.is-touch .lh-tr { right: calc(var(--edge-r) + 60px); }
#ui-root.has-dev:not(.is-touch) .lh-tr { right: calc(var(--safe-r) + 72px); }
.lh-wanted { display: flex; gap: .16em; height: 1.45em; margin-bottom: .2em; visibility: hidden; }
.lh-wanted.show { visibility: visible; }
.lh-wanted i { width: 1.45em; height: 1.45em; color: rgba(236, 229, 216, 0.2); filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.9)); transition: color .2s; }
.lh-wanted svg { fill: currentColor; }
.lh-wanted i.on { color: var(--text); animation: lh-star-in .35s var(--ease) both; }
.lh-wanted.show:not(.search) { animation: lh-siren 1s steps(1, end) infinite; }
.lh-wanted.search i.on { animation: lh-blink .8s steps(1, end) infinite; }
.lh-money { font-size: 2.05em; line-height: 1; color: var(--text); white-space: nowrap; }
.lh-delta { font-size: 1.1em; line-height: 1.1; white-space: nowrap; color: var(--money); height: 0; overflow: visible; opacity: 0; transform: translateY(-3px); transition: opacity .25s, transform .25s; }
.lh-delta.on { opacity: 1; transform: none; height: 1.15em; }
.lh-delta.neg { color: var(--coral); }
.lh-weapon { display: flex; align-items: center; justify-content: flex-end; gap: .55em; margin-top: .2em; }
.lh-weapon > i { width: 3.4em; height: 1.5em; color: var(--text); }
.lh-weapon svg { fill: currentColor; filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.85)); }
.lh-ammo { font-size: 1.35em; line-height: 1; white-space: nowrap; }
.lh-ammo small { font-size: .72em; color: var(--muted); font-weight: 600; margin-left: .25em; }
.lh-ammo small::before { content: '/ '; opacity: .7; }
.lh-ammo small:empty { display: none; }
.lh-ammo.empty span { color: var(--coral); }
.lh-fps { font-size: .72em; color: var(--muted); padding: .1em .5em; background: var(--plate); font-variant-numeric: tabular-nums; margin-top: .3em; text-shadow: none; }

/* ---------- top-centre: objective, timer, counter ---------- */
.lh-tc { position: absolute; top: var(--edge-t); left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: .45em;
  width: max-content; max-width: min(46vw, 34em); }
#ui-root.is-touch .lh-tc { max-width: min(34vw, 34em); }
.lh-objective { display: none; padding: .35em 1.4em .4em; text-align: center; line-height: 1.3; font-weight: 500; font-size: 1.04em; text-wrap: balance; overflow-wrap: anywhere;
  text-shadow: var(--tshadow); background: radial-gradient(closest-side, rgba(7, 8, 11, 0.62), rgba(7, 8, 11, 0)); }
.lh-objective.on { display: block; }
.lh-objective span::before { content: ''; display: inline-block; width: .42em; height: .42em; background: var(--accent); transform: rotate(45deg) translateY(-.18em); margin-right: .7em; }
.lh-objective.reveal { animation: lh-obj .55s var(--ease) both; }
.lh-meters { display: flex; gap: .4em; flex-wrap: wrap; justify-content: center; }
.lh-meter { display: none; align-items: baseline; gap: .6em; padding: .22em .75em .26em; background: var(--plate); }
.lh-meter.on { display: flex; }
.lh-meter small { color: var(--muted); font-family: var(--font-display); font-weight: 600; font-size: .78em; letter-spacing: .14em; text-transform: uppercase; }
.lh-meter b { font-size: 1.55em; line-height: 1; }
.lh-meter.hot b { color: var(--coral); animation: lh-pulse .5s ease-in-out infinite alternate; }
.lh-meter.hot { box-shadow: inset 0 -2px 0 var(--coral); }

/* ---------- bottom-centre stack: subtitles, flashes, prompt (+ speedometer on touch) ---------- */
.lh-bc { position: absolute; left: 50%; bottom: var(--edge-b); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: .5em;
  width: min(64vw, 46em); }
#ui-root.is-touch .lh-bc { width: min(48vw, 46em); }
.lh-subs { width: 100%; display: flex; justify-content: center; min-height: 0; }
.lh-sub { display: none; text-align: center; padding: .45em 1em .52em; max-width: 100%; background: rgba(7, 8, 11, 0.7); line-height: 1.36; font-size: 1.12em; font-weight: 500; }
.lh-sub.on { display: block; animation: lh-sub-in .22s ease both; }
.lh-sub b { display: block; color: var(--accent); font-family: var(--font-display); font-weight: 600; font-size: .78em; letter-spacing: .16em; text-transform: uppercase; margin-bottom: .1em; }
.lh-sub span { overflow-wrap: anywhere; text-wrap: balance; }
.lh-flash { display: flex; align-items: center; gap: .55em; max-width: 100%; opacity: 0; transform: translateY(6px); transition: opacity .35s ease, transform .35s ease; height: 0; overflow: visible;
  text-shadow: var(--tshadow); }
.lh-flash.on { opacity: 1; transform: none; height: auto; }
.lh-flash i { width: 1.15em; height: 1.15em; color: var(--accent); flex: none; display: none; }
.lh-flash.radio i { display: block; }
.lh-flash b { font-family: var(--font-display); font-weight: 700; font-size: 1.5em; letter-spacing: .06em; text-transform: uppercase; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lh-flash.radio b { font-size: 1.1em; font-weight: 600; letter-spacing: .14em; }
.lh-prompt { display: none; align-items: center; gap: .65em; padding: .32em .9em .34em .36em; max-width: 100%; font-weight: 500; background: var(--plate); }
.lh-prompt.on { display: flex; animation: lh-sub-in .2s ease both; }
#ui-root.is-touch .lh-prompt { display: none; }
.lh-key { flex: none; min-width: 1.9em; padding: .1em .5em .14em; text-align: center; font-family: var(--font-display); font-weight: 700; font-size: 1.02em; color: var(--accent-ink);
  background: var(--accent); border-radius: var(--radius); }
.lh-key:empty { display: none; }
.lh-prompt:has(.lh-key:empty) { padding-left: .9em; }
.lh-prompt span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ---------- speedometer (bottom-right, or in the touch lane) ---------- */
.lh-br { position: absolute; right: var(--edge-r); bottom: var(--edge-b); }
.lh-speedo { display: none; width: clamp(148px, 25vmin, 206px); text-shadow: var(--tshadow); }
.lh-speedo.on { display: block; }
.lh-bc .lh-speedo { width: clamp(140px, 22vmin, 190px); }
.lh-spd { display: flex; align-items: baseline; justify-content: flex-end; gap: .35em; }
.lh-spd b { font-size: 2.9em; line-height: .9; }
.lh-spd small { font-family: var(--font-display); font-weight: 600; font-size: .82em; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
.lh-segs { position: relative; height: 6px; margin-top: .4em; background: rgba(236, 229, 216, 0.16);
  -webkit-mask: repeating-linear-gradient(90deg, #000 0 5px, transparent 5px 7px); mask: repeating-linear-gradient(90deg, #000 0 5px, transparent 5px 7px); }
.lh-segs i { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); background: var(--text); transition: transform .12s linear; }
.lh-speedo.fast .lh-segs i { background: linear-gradient(90deg, var(--text) 0 70%, var(--accent) 86%, var(--coral)); }
.lh-spd-meta { display: flex; justify-content: space-between; align-items: center; margin-top: .35em; }
.lh-gear { font-size: 1.25em; line-height: 1; color: var(--accent); min-width: 1.2em; }
.lh-hull { display: flex; align-items: center; gap: .35em; color: var(--muted); }
.lh-hull i { width: 1.15em; height: 1.15em; }
.lh-hull b { font-size: 1.05em; color: var(--text); }
.lh-hull.warn, .lh-hull.warn b { color: var(--accent); }
.lh-hull.crit, .lh-hull.crit b { color: var(--coral); animation: lh-pulse .45s ease-in-out infinite alternate; }

/* ---------- fx layer: fade, letterbox, banners ---------- */
.lf-fade { position: absolute; inset: 0; background: #000; opacity: 0; display: none; }
.lf-bar { position: absolute; left: 0; right: 0; height: 11vh; background: #000; transition: transform .7s cubic-bezier(.6, 0, .2, 1); }
.lf-bar.t { top: 0; transform: translateY(-101%); } .lf-bar.b { bottom: 0; transform: translateY(101%); }
#fx-layer.letterbox .lf-bar { transform: none; }
.lf-banner { position: absolute; inset: 0; display: none; }
.lf-banner.on { display: block; }
.lf-banner.out { animation: lf-out .5s ease both; }
.lf-in { position: absolute; display: flex; flex-direction: column; }
.lf-h { font-family: var(--font-display); font-weight: 700; line-height: .95; letter-spacing: .05em; text-transform: uppercase; overflow-wrap: anywhere; text-wrap: balance; order: 1; }
.lf-rule { order: 2; display: none; }
.lf-k { order: 3; font-family: var(--font-display); font-weight: 600; letter-spacing: .14em; text-transform: uppercase; font-size: 1.15em; }
.lf-s { order: 4; font-size: 1.08em; font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; text-wrap: balance; color: var(--muted); }
.lf-r { order: 5; font-family: var(--font-display); font-weight: 700; font-variant-numeric: tabular-nums; color: var(--money); font-size: clamp(22px, 5.6vmin, 42px); line-height: 1.1; }
.lf-k:empty, .lf-s:empty, .lf-r:empty, .lf-h:empty { display: none; }

/* mission title card: lower-left, brass rule */
.lf-banner.title { background: linear-gradient(75deg, rgba(7, 8, 11, 0.7) 0%, rgba(7, 8, 11, 0.3) 36%, rgba(7, 8, 11, 0) 62%); animation: lf-fadein .5s ease both; }
.lf-banner.title .lf-in { left: calc(var(--safe-l) + 7vw); bottom: calc(var(--safe-b) + 16vh); max-width: min(78vw, 44em); gap: .35em; padding-left: 1em; box-shadow: inset 3px 0 0 var(--accent);
  animation: lf-slide .7s var(--ease) both; }
.lf-banner.title .lf-k { order: 0; color: var(--accent); font-size: .95em; letter-spacing: .2em; }
.lf-banner.title .lf-h { font-size: clamp(32px, 10vmin, 96px); text-shadow: 0 4px 30px rgba(0, 0, 0, 0.6); }
.lf-banner.title .lf-s { font-size: 1.15em; color: var(--text); opacity: .8; }

/* result bands: passed / failed / wasted / busted */
.lf-banner.passed, .lf-banner.failed, .lf-banner.busted, .lf-banner.wasted { animation: lf-fadein .35s ease both; }
.lf-banner.wasted { background: radial-gradient(80% 70% at 50% 45%, rgba(0, 0, 0, 0.15) 0%, rgba(0, 0, 0, 0.75) 100%); animation-duration: 1s; }
.lf-banner.passed .lf-in, .lf-banner.failed .lf-in, .lf-banner.busted .lf-in, .lf-banner.wasted .lf-in {
  left: 0; right: 0; top: 40%; transform: translateY(-50%); align-items: center; text-align: center; gap: .5em;
  padding: clamp(14px, 3.6vmin, 30px) calc(var(--safe-r) + 6vw) clamp(16px, 4vmin, 34px) calc(var(--safe-l) + 6vw);
  background: linear-gradient(90deg, rgba(7, 8, 11, 0) 0%, rgba(7, 8, 11, 0.8) 22%, rgba(7, 8, 11, 0.8) 78%, rgba(7, 8, 11, 0) 100%);
  animation: lf-band .5s var(--ease) both; }
.lf-banner.passed .lf-h, .lf-banner.failed .lf-h, .lf-banner.busted .lf-h, .lf-banner.wasted .lf-h { font-size: clamp(32px, 10vmin, 92px); animation: lf-pop .6s var(--ease) both; }
.lf-banner.passed .lf-rule, .lf-banner.failed .lf-rule, .lf-banner.busted .lf-rule, .lf-banner.wasted .lf-rule {
  display: block; width: min(40vw, 16em); height: 2px; background: currentColor; animation: lf-rule .7s var(--ease) .1s both; }
.lf-banner.passed .lf-h, .lf-banner.passed .lf-rule { color: var(--accent); }
.lf-banner.passed .lf-k, .lf-banner.failed .lf-k { color: var(--text); font-size: 1.3em; }
.lf-banner.failed .lf-h, .lf-banner.failed .lf-rule { color: var(--coral); }
.lf-banner.wasted .lf-h { color: var(--coral); letter-spacing: .12em; margin-right: -.12em; animation: lf-dim 2s ease both; }
.lf-banner.wasted .lf-rule { color: var(--coral); opacity: .6; }
.lf-banner.busted .lf-h { color: var(--text); letter-spacing: .1em; margin-right: -.1em; }
.lf-banner.busted .lf-rule { height: 3px; background: linear-gradient(90deg, var(--coral) 0 50%, var(--police) 50% 100%); animation: lf-rule .7s var(--ease) both, lf-siren .5s steps(1, end) infinite; }
/* info: compact card under the objective zone */
.lf-banner.info .lf-in { left: 50%; top: calc(var(--safe-t) + 20vh); transform: translateX(-50%); align-items: center; text-align: center; gap: .3em; width: max-content; max-width: min(86vw, 40em);
  padding: .75em 1.6em .85em; background: var(--plate); box-shadow: inset 0 2px 0 var(--accent); animation: lf-drop .45s var(--ease) both; }
.lf-banner.info .lf-h { font-size: clamp(20px, 5vmin, 34px); }
.lf-banner.info .lf-s { font-size: 1em; }

@keyframes lh-pulse { from { opacity: 1; } to { opacity: .35; } }
@keyframes lh-blink { 0% { color: var(--text); } 50% { color: rgba(236, 229, 216, 0.28); } }
@keyframes lh-siren { 0% { filter: drop-shadow(-3px 0 6px rgba(224, 70, 75, 0.75)); } 50% { filter: drop-shadow(3px 0 6px rgba(77, 141, 255, 0.85)); } }
@keyframes lh-star-in { from { transform: scale(1.6); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes lh-note-in { from { opacity: 0; transform: translateX(-14px); } to { opacity: 1; transform: none; } }
@keyframes lh-note-out { to { opacity: 0; transform: translateX(-10px); } }
@keyframes lh-obj { 0% { opacity: 0; transform: translateY(-6px); } 100% { opacity: 1; transform: none; } }
@keyframes lh-sub-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
@keyframes lf-out { to { opacity: 0; } }
@keyframes lf-fadein { from { opacity: 0; } to { opacity: 1; } }
@keyframes lf-band { from { clip-path: inset(0 50% 0 50%); } to { clip-path: inset(0 0 0 0); } }
@keyframes lf-slide { from { opacity: 0; transform: translateX(-30px); } to { opacity: 1; transform: none; } }
@keyframes lf-drop { from { opacity: 0; transform: translate(-50%, -14px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes lf-pop { from { opacity: 0; transform: scale(1.08); } to { opacity: 1; transform: none; } }
@keyframes lf-rule { from { transform: scaleX(0); } to { transform: none; } }
@keyframes lf-dim { 0% { opacity: 0; } 18% { opacity: 1; } 26% { opacity: .45; } 34% { opacity: 1; } 100% { opacity: .92; } }
@keyframes lf-siren { 0% { filter: none; } 50% { filter: hue-rotate(160deg) brightness(1.2); } }

@media (orientation: landscape) and (max-height: 480px) {
  /* short phone screens: a spoken line outranks the vehicle / radio name flash */
  #ui-root.is-touch .lh-bc:has(.lh-sub.on) .lh-flash { display: none; }
  #ui-root.is-touch .lh-bc { gap: .4em; }
  #ui-root.is-touch .lh-sub { font-size: 1.04em; padding: .4em .8em .46em; }
}
@media (orientation: portrait) {
  .lh-tc { top: calc(var(--edge-t) + var(--map) + 1.6em); max-width: min(92vw, 34em); }
  #ui-root.is-touch .lh-tc { max-width: min(92vw, 34em); }
  .lh-tl > .lh-area, #ui-root.is-touch .lh-tl > .lh-area, .lh-tl > .lh-notes { max-height: none; position: absolute; left: 0; top: calc(var(--map) + 7.5em); margin-top: 0; }
  .lh-tl > .lh-notes, #ui-root.is-touch .lh-tl > .lh-notes { top: calc(var(--map) + 12.6em); max-width: 88vw; }
  .lh-bc, #ui-root.is-touch .lh-bc { width: min(92vw, 46em); }
  #ui-root.is-touch .lh-bc { bottom: calc(var(--edge-b) + 44vmin); }
  .lf-bar { height: 9vh; }
}
@media (prefers-reduced-motion: reduce) {
  #hud-layer *, #fx-layer * { animation-duration: .01s !important; animation-iteration-count: 1 !important; transition-duration: .01s !important; }
}
`;
