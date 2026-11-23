// CSS for the layer scaffold, the HUD instruments, subtitles and screen overlays (injected by ui.js).
// Identity: ship's-bridge instruments in dark glass, hairline teal rules, amber sodium highlights.
export const HUD_CSS = `
#hud-layer, #fx-layer, #menu-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
#hud-layer { z-index: 10; } #fx-layer { z-index: 25; } #menu-layer { z-index: 30; }
#ui-root {
  --glass: linear-gradient(180deg, rgba(11, 29, 44, 0.80), rgba(5, 14, 23, 0.76));
  --glass-shadow: 0 4px 18px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  --edge-t: calc(var(--safe-t) + var(--pad)); --edge-r: calc(var(--safe-r) + var(--pad));
  --edge-b: calc(var(--safe-b) + var(--pad)); --edge-l: calc(var(--safe-l) + var(--pad));
  --map: clamp(96px, 25vmin, 204px);
}
#ui-root svg { display: block; width: 100%; height: 100%; }
.lh-num { font-family: var(--font-display); font-style: italic; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: .01em; }
.lh-cap { font-family: var(--font-display); font-weight: 600; text-transform: uppercase; letter-spacing: .16em; }
.lh-glass { background: var(--glass); border: 1px solid var(--line); box-shadow: var(--glass-shadow); border-radius: 3px; }

/* gameplay instruments hide together (cutscenes, menus) */
.lh-g { transition: opacity .3s ease, visibility 0s linear 0s; }
#hud-layer.off .lh-g { opacity: 0; visibility: hidden; transition: opacity .3s ease, visibility 0s linear .3s; }

/* ---------- top-left: radar frame, area name, notifications ---------- */
.lh-tl { position: absolute; top: var(--edge-t); left: var(--edge-l); width: var(--map); }
.lh-map { position: relative; width: var(--map); height: var(--map); }
.lh-map-view { position: absolute; inset: 5.5%; border-radius: 7%; overflow: hidden; background:
  radial-gradient(circle at 50% 50%, rgba(31, 214, 199, 0.10) 0, rgba(31, 214, 199, 0) 62%),
  repeating-linear-gradient(0deg, rgba(150, 215, 230, 0.07) 0 1px, transparent 1px 25%),
  repeating-linear-gradient(90deg, rgba(150, 215, 230, 0.07) 0 1px, transparent 1px 25%),
  linear-gradient(180deg, rgba(11, 29, 44, 0.86), rgba(5, 14, 23, 0.84));
  box-shadow: inset 0 0 0 1px var(--line), 0 4px 18px rgba(0, 0, 0, 0.38); }
.lh-map-view > * { position: absolute; inset: 0; width: 100%; height: 100%; }
.lh-map-frame { position: absolute; inset: 0; overflow: visible; }
.lh-map-frame path { fill: none; stroke-linecap: round; }
.lh-map-frame .trk { stroke: rgba(6, 17, 27, 0.72); stroke-width: 3.6; }
.lh-map-frame .trk2 { stroke: rgba(150, 215, 230, 0.22); stroke-width: 2; }
.lh-map-frame .hp { stroke: var(--sea); stroke-width: 2; transition: stroke-dasharray .25s ease, stroke .3s ease; }
.lh-map-frame .ar { stroke: #d5e6ee; stroke-width: 2; transition: stroke-dasharray .25s ease; }
.lh-map-frame .tick { stroke: rgba(234, 246, 247, 0.5); stroke-width: 0.8; stroke-linecap: butt; }
.lh-map.low .hp { stroke: var(--coral); animation: lh-pulse .7s ease-in-out infinite alternate; }
.lh-map-tags { position: absolute; left: 0; right: 0; bottom: -0.2em; display: flex; justify-content: center; gap: 1.5em; pointer-events: none; }
.lh-map-tags i { width: 1.05em; height: 1.05em; padding: .12em; border-radius: 50%; background: var(--ink); color: var(--sea); box-shadow: 0 0 0 1px var(--line); }
.lh-map-tags i + i { color: #d5e6ee; }
.lh-map.low .lh-map-tags i:first-child { color: var(--coral); }
.lh-heading { position: absolute; top: -0.15em; left: 50%; transform: translateX(-50%); padding: 0 .55em; background: var(--ink); color: var(--sun);
  font-size: .78em; line-height: 1.35; border-radius: 2px; box-shadow: 0 0 0 1px var(--line); white-space: nowrap; }
.lh-area { margin-top: .9em; width: max-content; max-width: min(60vw, 26em); opacity: 0; transform: translateX(-10px); transition: opacity .45s ease, transform .45s ease;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 14px rgba(0, 0, 0, 0.7); }
.lh-area.on { opacity: 1; transform: none; }
.lh-area b { display: block; font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: 1.75em; line-height: 1.05; letter-spacing: .02em; }
.lh-area span { display: block; color: var(--sun); font-size: .74em; }
.lh-area::before { content: ''; display: block; width: 2.4em; height: 2px; background: var(--sun); margin-bottom: .4em; }
.lh-notes { margin-top: .7em; display: flex; flex-direction: column; gap: .4em; width: max-content; max-width: min(64vw, 23em); }
.lh-note { display: flex; align-items: flex-start; gap: .6em; padding: .5em .75em .5em .6em; border-left: 2px solid var(--sun); line-height: 1.3;
  animation: lh-note-in .32s cubic-bezier(.2, .8, .2, 1) both; }
.lh-note.out { animation: lh-note-out .3s ease both; }
.lh-note i { flex: none; width: 1.25em; height: 1.25em; color: var(--sun); margin-top: .02em; }
.lh-note span { overflow-wrap: anywhere; }
#ui-root.is-touch .lh-area { max-height: 0; margin-top: 0; transition: opacity .45s ease, transform .45s ease, max-height .3s ease, margin-top .3s ease; }
#ui-root.is-touch .lh-area.on { max-height: 5em; margin-top: .9em; }
#ui-root.is-touch .lh-notes { max-width: min(31vw, 19em); font-size: .93em; }
#ui-root.is-touch .lh-note { padding: .38em .65em .4em .5em; }
#ui-root.is-touch .lh-note span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }

/* ---------- top-right: wanted / clock / money / weapon ---------- */
.lh-tr { position: absolute; top: var(--edge-t); right: var(--edge-r); display: flex; flex-direction: column; align-items: flex-end; gap: .45em; }
#ui-root.is-touch .lh-tr { right: calc(var(--edge-r) + 60px); }
.lh-inst { position: relative; min-width: clamp(128px, 27vmin, 200px); padding: .5em .75em .55em; }
.lh-inst-top { display: flex; align-items: center; justify-content: space-between; gap: .9em; padding-bottom: .42em; border-bottom: 1px solid var(--line); }
.lh-wanted { display: flex; gap: .42em; align-items: center; height: 1.1em; }
.lh-pip { position: relative; width: .62em; height: .62em; transform: rotate(45deg); border: 1px solid rgba(150, 215, 230, 0.38); border-radius: 1px; transition: border-color .2s; }
.lh-pip::after { content: ''; position: absolute; left: 50%; top: 50%; width: 260%; height: 2px; transform: translate(-50%, -50%) rotate(-45deg) scaleX(0); opacity: 0;
  background: linear-gradient(90deg, transparent, currentColor 35%, currentColor 65%, transparent); }
.lh-pip.on { border-color: transparent; color: var(--coral); background: currentColor; box-shadow: 0 0 .6em currentColor; animation: lh-fener .9s steps(1, end) infinite; }
.lh-pip.on::after { opacity: .85; animation: lh-beam .9s ease-in-out infinite; }
.lh-pip.on:nth-child(even) { animation-delay: -.45s; }
.lh-pip.on:nth-child(even)::after { animation-delay: -.45s; }
.lh-wanted.search .lh-pip.on { color: var(--sun); animation: lh-pulse 1.1s ease-in-out infinite alternate; }
.lh-wanted.search .lh-pip.on::after { animation: none; opacity: 0; }
.lh-clock { font-size: 1.12em; color: var(--muted); line-height: 1; font-style: normal; font-weight: 600; }
.lh-money-row { display: flex; align-items: baseline; justify-content: flex-end; gap: .5em; padding-top: .34em; position: relative; }
.lh-money { font-size: 1.72em; line-height: 1.05; color: var(--text); white-space: nowrap; }
.lh-delta { position: absolute; right: 0; top: 100%; font-size: 1.05em; white-space: nowrap; opacity: 0; transform: translateY(-4px); transition: opacity .25s, transform .25s; color: var(--money);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 10px rgba(0, 0, 0, 0.7); padding: .25em .7em 0 0; z-index: 1; }
.lh-delta.on { opacity: 1; transform: none; }
.lh-delta.neg { color: var(--coral); }
.lh-weapon { display: flex; align-items: center; justify-content: flex-end; gap: .6em; padding-top: .3em; }
.lh-weapon i { width: 3.3em; height: 1.45em; color: var(--text); opacity: .92; }
.lh-weapon svg { fill: currentColor; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.6)); }
.lh-ammo { font-size: 1.22em; line-height: 1; white-space: nowrap; }
.lh-ammo small { font-size: .78em; color: var(--muted); font-weight: 600; font-style: normal; }
.lh-ammo.empty { color: var(--coral); }
.lh-fps { font-size: .72em; color: var(--muted); padding: .1em .5em; background: rgba(6, 17, 27, 0.6); border-radius: 2px; font-variant-numeric: tabular-nums; }

/* ---------- top-centre: objective, timer, counter ---------- */
.lh-tc { position: absolute; top: var(--edge-t); left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: .5em;
  width: max-content; max-width: min(46vw, 34em); }
#ui-root.is-touch .lh-tc { max-width: min(34vw, 34em); }
.lh-objective { display: none; padding: .5em .95em .55em; text-align: center; line-height: 1.28; border-top: 2px solid var(--sun); font-weight: 500; text-wrap: balance; overflow-wrap: anywhere; }
.lh-objective.on { display: block; }
.lh-objective.reveal { animation: lh-obj .6s cubic-bezier(.2, .8, .2, 1) both; }
.lh-objective small { display: block; color: var(--sun); font-size: .68em; margin-bottom: .15em; }
.lh-meters { display: flex; gap: .5em; flex-wrap: wrap; justify-content: center; }
.lh-meter { display: none; align-items: baseline; gap: .6em; padding: .28em .8em .3em; }
.lh-meter.on { display: flex; }
.lh-meter small { color: var(--muted); font-size: .7em; }
.lh-meter b { font-size: 1.65em; line-height: 1; }
.lh-meter.hot b { color: var(--coral); animation: lh-pulse .5s ease-in-out infinite alternate; }
.lh-meter.hot { border-color: rgba(255, 90, 95, 0.55); }

/* ---------- bottom-centre stack: subtitles, flashes, prompt, speedometer ---------- */
.lh-bc { position: absolute; left: 50%; bottom: var(--edge-b); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: .55em;
  width: min(64vw, 46em); }
#ui-root.is-touch .lh-bc { width: min(48vw, 46em); }
.lh-subs { width: 100%; display: flex; justify-content: center; min-height: 0; }
.lh-sub { display: none; text-align: center; padding: .5em 1em .58em; border-radius: 3px; max-width: 100%;
  background: rgba(4, 11, 18, 0.74); box-shadow: 0 0 22px 8px rgba(4, 11, 18, 0.42); line-height: 1.34; font-size: 1.12em; font-weight: 500; }
.lh-sub.on { display: block; animation: lh-sub-in .22s ease both; }
.lh-sub b { display: block; color: var(--sun); font-family: var(--font-display); font-weight: 600; font-size: .8em; letter-spacing: .16em; text-transform: uppercase; margin-bottom: .1em; }
.lh-sub span { overflow-wrap: anywhere; text-wrap: balance; }
.lh-flash { display: flex; align-items: center; gap: .55em; max-width: 100%; opacity: 0; transform: translateY(6px); transition: opacity .35s ease, transform .35s ease; height: 0; overflow: visible;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 14px rgba(0, 0, 0, 0.7); }
.lh-flash.on { opacity: 1; transform: none; height: auto; }
.lh-flash i { width: 1.2em; height: 1.2em; color: var(--sun); flex: none; display: none; }
.lh-flash.radio i { display: block; }
.lh-flash b { font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: 1.5em; letter-spacing: .03em; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lh-flash.radio b { font-size: 1.15em; font-style: normal; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; }
.lh-prompt { display: none; align-items: center; gap: .65em; padding: .34em .9em .36em .4em; max-width: 100%; font-weight: 500; }
.lh-prompt.on { display: flex; animation: lh-sub-in .2s ease both; }
#ui-root.is-touch .lh-prompt { display: none; }
.lh-key { flex: none; min-width: 1.9em; padding: .12em .5em .16em; text-align: center; font-family: var(--font-display); font-weight: 700; font-size: 1.05em; color: var(--ink);
  background: var(--sun); border-radius: 3px; box-shadow: 0 2px 0 rgba(0, 0, 0, 0.45), inset 0 -2px 0 rgba(0, 0, 0, 0.18); }
.lh-key:empty { display: none; }
.lh-prompt:has(.lh-key:empty) { padding-left: .9em; }
.lh-prompt span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lh-speedo { display: none; position: relative; width: clamp(128px, 33vmin, 236px); aspect-ratio: 200 / 118; }
.lh-speedo.on { display: block; }
.lh-speedo svg { position: absolute; inset: 0; overflow: visible; }
.lh-speedo path, .lh-speedo line { fill: none; }
.lh-speedo .bg { fill: rgba(6, 17, 27, 0.66); stroke: none; }
.lh-speedo .trk { stroke: rgba(150, 215, 230, 0.2); stroke-width: 5; }
.lh-speedo .val { stroke: var(--sea); stroke-width: 5; }
.lh-speedo .rpm { stroke: var(--sun); stroke-width: 1.6; opacity: .9; }
.lh-speedo .tick { stroke: rgba(234, 246, 247, 0.55); stroke-width: 1; }
.lh-speedo.fast .val { stroke: var(--sun); }
.lh-kmh { position: absolute; left: 0; right: 0; top: 33%; text-align: center; font-size: clamp(30px, 9.4vmin, 64px); line-height: .9; text-shadow: 0 2px 10px rgba(0, 0, 0, 0.6); }
.lh-kmh small { display: block; font-family: var(--font-display); font-style: normal; font-weight: 600; font-size: .2em; letter-spacing: .22em; color: var(--muted); margin-top: .5em; }
.lh-gear, .lh-hull { position: absolute; bottom: 0; display: flex; flex-direction: column; align-items: center; gap: .1em; min-width: 2.6em; padding: .2em .4em .25em; }
.lh-gear { left: 2%; } .lh-hull { right: 2%; }
.lh-gear small, .lh-hull small { font-size: .56em; color: var(--muted); letter-spacing: .14em; }
.lh-gear b { font-size: 1.4em; line-height: 1; color: var(--sun); }
.lh-hull b { font-size: 1.05em; line-height: 1.33; }
.lh-hull.warn b { color: var(--sun); }
.lh-hull.crit b { color: var(--coral); animation: lh-pulse .45s ease-in-out infinite alternate; }
.lh-hull.crit { border-color: rgba(255, 90, 95, 0.55); }

/* ---------- fx layer: fade, letterbox, banners ---------- */
.lf-fade { position: absolute; inset: 0; background: #000; opacity: 0; display: none; }
.lf-bar { position: absolute; left: 0; right: 0; height: 12vh; background: #000; transition: transform .7s cubic-bezier(.6, 0, .2, 1); }
.lf-bar.t { top: 0; transform: translateY(-101%); } .lf-bar.b { bottom: 0; transform: translateY(101%); }
#fx-layer.letterbox .lf-bar { transform: none; }
.lf-banner { position: absolute; inset: 0; display: none; }
.lf-banner.on { display: block; }
.lf-banner.out { animation: lf-out .5s ease both; }
.lf-in { position: absolute; display: flex; flex-direction: column; }
.lf-h { font-family: var(--font-display); font-style: italic; font-weight: 700; line-height: .95; letter-spacing: .02em; text-transform: uppercase; overflow-wrap: anywhere; text-wrap: balance; }
.lf-k { font-family: var(--font-display); font-weight: 600; letter-spacing: .3em; text-transform: uppercase; font-size: .95em; }
.lf-s { font-size: 1.18em; font-weight: 500; line-height: 1.3; overflow-wrap: anywhere; text-wrap: balance; }
.lf-r { font-family: var(--font-display); font-style: italic; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--money); font-size: clamp(22px, 6vmin, 44px); line-height: 1.1; }
.lf-k:empty, .lf-s:empty, .lf-r:empty, .lf-h:empty { display: none; }

/* title card: lower-left, wind streaks */
.lf-banner.title { background: linear-gradient(75deg, rgba(4, 11, 18, 0.82) 0%, rgba(4, 11, 18, 0.45) 38%, rgba(4, 11, 18, 0) 68%); animation: lf-fadein .5s ease both; }
.lf-banner.title .lf-in { left: calc(var(--safe-l) + 7vw); bottom: calc(var(--safe-b) + 17vh); max-width: min(78vw, 46em); gap: .5em; padding-left: 1.1em; border-left: 3px solid var(--sun); animation: lf-slide .7s cubic-bezier(.2, .8, .2, 1) both; }
.lf-banner.title .lf-k { color: var(--sun); }
.lf-banner.title .lf-h { font-size: clamp(34px, 11vmin, 104px); text-shadow: 0 4px 30px rgba(0, 0, 0, 0.6); }
.lf-banner.title .lf-s { color: var(--muted); }
.lf-wind { position: absolute; left: 0; right: 0; bottom: calc(var(--safe-b) + 10vh); height: 40vh; overflow: hidden; display: none; }
.lf-banner.title .lf-wind { display: block; }
.lf-wind i { position: absolute; left: -40%; height: 1px; background: linear-gradient(90deg, transparent, rgba(234, 246, 247, 0.55), transparent); animation: lf-wind 2.6s linear infinite; }
.lf-wind i:nth-child(1) { top: 12%; width: 34%; animation-duration: 2.3s; }
.lf-wind i:nth-child(2) { top: 31%; width: 52%; animation-delay: -.8s; background: linear-gradient(90deg, transparent, rgba(255, 178, 62, 0.6), transparent); }
.lf-wind i:nth-child(3) { top: 55%; width: 26%; animation-delay: -1.5s; animation-duration: 1.9s; }
.lf-wind i:nth-child(4) { top: 74%; width: 44%; animation-delay: -.3s; animation-duration: 3.1s; }
.lf-wind i:nth-child(5) { top: 92%; width: 30%; animation-delay: -2s; background: linear-gradient(90deg, transparent, rgba(31, 214, 199, 0.6), transparent); }

/* centred cards: passed / failed / busted / wasted */
.lf-banner.passed, .lf-banner.failed, .lf-banner.busted { background: radial-gradient(90% 60% at 50% 42%, rgba(4, 11, 18, 0.74) 0%, rgba(4, 11, 18, 0) 72%); animation: lf-fadein .4s ease both; }
.lf-banner.passed .lf-in, .lf-banner.failed .lf-in, .lf-banner.busted .lf-in, .lf-banner.wasted .lf-in {
  left: 50%; top: 42%; transform: translate(-50%, -50%); align-items: center; text-align: center; gap: .55em; width: min(88vw, 52em); }
.lf-banner.passed .lf-h, .lf-banner.failed .lf-h, .lf-banner.busted .lf-h { font-size: clamp(30px, 10vmin, 92px); animation: lf-pop .55s cubic-bezier(.2, .9, .2, 1) both; text-shadow: 0 4px 30px rgba(0, 0, 0, 0.6); }
.lf-rule { width: min(60vw, 30em); height: 1px; background: linear-gradient(90deg, transparent, currentColor, transparent); animation: lf-rule .7s cubic-bezier(.2, .8, .2, 1) both; display: none; }
.lf-banner.passed .lf-rule, .lf-banner.failed .lf-rule, .lf-banner.busted .lf-rule, .lf-banner.wasted .lf-rule { display: block; }
.lf-banner.passed .lf-h, .lf-banner.passed .lf-rule { color: var(--sea); }
.lf-banner.passed .lf-k { color: var(--sun); }
.lf-banner.failed .lf-h, .lf-banner.failed .lf-rule { color: var(--coral); }
.lf-banner.failed .lf-k, .lf-banner.busted .lf-k, .lf-banner.wasted .lf-k { color: var(--text); letter-spacing: .18em; }
.lf-banner.busted .lf-h { color: var(--text); }
.lf-banner.busted .lf-rule { height: 3px; width: min(70vw, 36em); background: linear-gradient(90deg, transparent, var(--coral) 20%, var(--coral) 49%, var(--police) 51%, var(--police) 80%, transparent); animation: lf-rule .7s cubic-bezier(.2, .8, .2, 1) both, lf-siren .5s steps(1, end) infinite; }
.lf-banner.wasted { background: radial-gradient(70% 55% at 50% 42%, rgba(0, 0, 0, 0.5) 0%, rgba(0, 0, 0, 0.9) 100%); animation: lf-fadein 1.1s ease both; }
.lf-banner.wasted .lf-h { font-style: normal; font-weight: 600; font-size: clamp(24px, 7.4vmin, 70px); letter-spacing: .3em; margin-right: -.3em; color: #f4e9d2; animation: lf-dim 2.2s ease both; }
.lf-banner.wasted .lf-rule { color: var(--sun); animation: lf-rule-off 1.6s ease .2s both; }
.lf-banner.wasted .lf-s { color: var(--muted); }
/* info: compact card under the objective zone */
.lf-banner.info .lf-in { left: 50%; top: calc(var(--safe-t) + 20vh); transform: translateX(-50%); align-items: center; text-align: center; gap: .3em; width: max-content; max-width: min(86vw, 40em);
  padding: .8em 1.6em .9em; background: var(--glass); border: 1px solid var(--line); border-top: 2px solid var(--sea); box-shadow: var(--glass-shadow); animation: lf-drop .45s cubic-bezier(.2, .8, .2, 1) both; }
.lf-banner.info .lf-h { font-size: clamp(20px, 5vmin, 36px); }
.lf-banner.info .lf-s { color: var(--muted); font-size: 1em; }

@keyframes lh-pulse { from { opacity: 1; } to { opacity: .35; } }
@keyframes lh-fener { 0% { color: var(--coral); } 50% { color: var(--police); } }
@keyframes lh-beam { 0%, 100% { transform: translate(-50%, -50%) rotate(-45deg) scaleX(.2); } 50% { transform: translate(-50%, -50%) rotate(-45deg) scaleX(1); } }
@keyframes lh-note-in { from { opacity: 0; transform: translateX(-16px); } to { opacity: 1; transform: none; } }
@keyframes lh-note-out { to { opacity: 0; transform: translateX(-10px); } }
@keyframes lh-obj { 0% { opacity: 0; transform: translateY(-8px); border-top-color: var(--text); } 60% { border-top-color: var(--text); } 100% { opacity: 1; transform: none; } }
@keyframes lh-sub-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
@keyframes lf-out { to { opacity: 0; } }
@keyframes lf-fadein { from { opacity: 0; } to { opacity: 1; } }
@keyframes lf-slide { from { opacity: 0; transform: translateX(-36px); } to { opacity: 1; transform: none; } }
@keyframes lf-drop { from { opacity: 0; transform: translate(-50%, -14px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes lf-pop { from { opacity: 0; transform: scale(1.12); letter-spacing: .12em; } to { opacity: 1; transform: none; } }
@keyframes lf-rule { from { transform: scaleX(0); } to { transform: none; } }
@keyframes lf-rule-off { 0% { transform: scaleX(1); opacity: 1; } 100% { transform: scaleX(.04); opacity: .5; } }
@keyframes lf-dim { 0% { opacity: 0; filter: brightness(2.2); } 22% { opacity: 1; filter: brightness(2.2); } 30% { filter: brightness(.5); } 36% { filter: brightness(1.6); } 100% { filter: brightness(.82); } }
@keyframes lf-siren { 0% { filter: none; } 50% { filter: hue-rotate(150deg) brightness(1.2); } }
@keyframes lf-wind { from { transform: translateX(0); } to { transform: translateX(480%); } }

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
  .lf-wind { display: none !important; }
}
`;
