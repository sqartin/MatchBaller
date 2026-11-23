// CSS for #menu-layer: main / pause columns, panel screens (settings, controls, map, missions), dialogs, widgets.
export const MENU_CSS = `
.lm-screen { position: absolute; inset: 0; pointer-events: auto; display: flex; animation: lm-in .28s ease both; touch-action: none; }
.lm-scrim { position: absolute; inset: 0; }
.lm-main .lm-scrim { background:
  linear-gradient(90deg, rgba(4, 11, 18, 0.94) 0%, rgba(4, 11, 18, 0.80) 30%, rgba(4, 11, 18, 0.28) 62%, rgba(4, 11, 18, 0) 82%),
  linear-gradient(0deg, rgba(4, 11, 18, 0.55) 0%, rgba(4, 11, 18, 0) 32%); }
.lm-pause .lm-scrim { background:
  linear-gradient(90deg, rgba(4, 11, 18, 0.95) 0%, rgba(4, 11, 18, 0.84) 34%, rgba(4, 11, 18, 0.56) 100%); }
.lm-sub .lm-scrim, .lm-dialog-screen .lm-scrim { background: rgba(4, 11, 18, 0.80); }
.lm-main.lm-sub .lm-scrim { background: rgba(4, 11, 18, 0.72); }

/* ---------- left column (main / pause) ---------- */
.lm-col { position: relative; display: flex; flex-direction: column; justify-content: center; min-height: 0; height: 100%;
  width: min(100%, clamp(280px, 52vw, 620px));
  padding: calc(var(--safe-t) + clamp(14px, 5vmin, 56px)) clamp(14px, 3vmin, 40px) calc(var(--safe-b) + clamp(12px, 4vmin, 44px)) calc(var(--safe-l) + clamp(18px, 6vw, 96px)); }
.lm-logo { position: relative; font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: clamp(46px, 17vmin, 150px); line-height: .86; letter-spacing: .03em;
  text-shadow: 0 6px 40px rgba(0, 0, 0, 0.55); flex: none; }
.lm-logo small { display: block; font-style: normal; font-weight: 600; font-size: .235em; letter-spacing: .56em; color: var(--sun); margin-top: .62em; padding-left: .12em; }
.lm-wind { position: absolute; left: -30vw; right: -8%; top: 8%; height: 62%; overflow: hidden; pointer-events: none; opacity: .8; }
.lm-wind i { position: absolute; left: -45%; height: 1px; background: linear-gradient(90deg, transparent, rgba(234, 246, 247, 0.5), transparent); animation: lm-wind 3.2s linear infinite; }
.lm-wind i:nth-child(1) { top: 9%; width: 38%; }
.lm-wind i:nth-child(2) { top: 37%; width: 56%; animation-delay: -1.1s; animation-duration: 2.5s; background: linear-gradient(90deg, transparent, rgba(255, 178, 62, 0.55), transparent); }
.lm-wind i:nth-child(3) { top: 66%; width: 30%; animation-delay: -2.2s; animation-duration: 3.9s; }
.lm-wind i:nth-child(4) { top: 91%; width: 46%; animation-delay: -.5s; animation-duration: 2.9s; background: linear-gradient(90deg, transparent, rgba(31, 214, 199, 0.5), transparent); }
.lm-tag { margin: clamp(8px, 2.4vmin, 22px) 0 0; font-style: italic; color: var(--muted); font-size: clamp(12px, 2.3vmin, 19px); flex: none; }
.lm-kicker { font-family: var(--font-display); font-weight: 600; letter-spacing: .3em; text-transform: uppercase; color: var(--sun); font-size: .92em; flex: none; }
.lm-title { font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: clamp(34px, 10.5vmin, 92px); line-height: .92; letter-spacing: .02em; margin: .08em 0 0; flex: none; }
.lm-where { color: var(--muted); margin-top: .5em; font-variant-numeric: tabular-nums; flex: none; min-height: 1.2em; }
.lm-list { display: flex; flex-direction: column; align-items: flex-start; margin-top: clamp(10px, 4.4vmin, 48px); gap: clamp(0px, .5vmin, 6px); min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  touch-action: pan-y; scrollbar-width: none; padding: 2px 0 2px 2px; margin-left: -2px; }
.lm-list::-webkit-scrollbar { display: none; }
.lm-item { position: relative; flex: none; display: flex; align-items: baseline; gap: .7em; appearance: none; border: 0; background: none; color: var(--text); cursor: pointer; text-align: left;
  font-family: var(--font-display); font-weight: 600; font-size: clamp(19px, 5.1vmin, 40px); line-height: 1.12; letter-spacing: .05em; text-transform: uppercase;
  padding: .2em .7em .22em .55em; border-left: 3px solid transparent; transition: transform .16s ease, color .16s ease, background .16s ease; outline: none; max-width: 100%; }
.lm-item small { font-size: .42em; font-weight: 600; letter-spacing: .1em; color: var(--muted); font-variant-numeric: tabular-nums; transform: translateY(-.5em); }
.lm-item:hover { color: #fff; transform: translateX(4px); }
.lm-kb .lm-item:focus, .lm-item:focus-visible { color: var(--ink); background: var(--sun); border-left-color: var(--text); transform: translateX(8px); }
.lm-kb .lm-item:focus small, .lm-item:focus-visible small { color: rgba(6, 17, 27, 0.7); }
.lm-item:active { transform: translateX(8px) scale(.985); }
.lm-foot { margin-top: auto; padding-top: clamp(8px, 2.5vmin, 26px); color: var(--muted); font-size: .8em; letter-spacing: .08em; display: flex; flex-wrap: wrap; gap: .35em 1.4em; flex: none; }
.lm-col > :first-child { margin-top: auto; }
.lm-foot kbd, .lm-hints kbd { font-family: var(--font-display); font-weight: 700; color: var(--text); border: 1px solid var(--line); border-radius: 3px; padding: 0 .4em; margin-right: .35em; font-size: 1.02em; }

/* ---------- panel screens ---------- */
.lm-sub { align-items: stretch; justify-content: center;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad)); }
.lm-panel { position: relative; display: flex; flex-direction: column; width: min(100%, 880px); min-height: 0; background: linear-gradient(180deg, rgba(12, 31, 47, 0.96), rgba(6, 17, 27, 0.96));
  border: 1px solid var(--line); border-top: 2px solid var(--sun); box-shadow: var(--shadow); border-radius: 3px; animation: lm-rise .3s cubic-bezier(.2, .8, .2, 1) both; }
.lm-panel.wide { width: min(100%, 1180px); }
.lm-head { flex: none; display: flex; align-items: center; gap: clamp(8px, 2vmin, 18px); padding: clamp(7px, 1.7vmin, 14px) clamp(10px, 2.4vmin, 22px); border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.lm-head h2 { margin: 0; font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: clamp(22px, 5.4vmin, 40px); line-height: 1; letter-spacing: .03em; text-transform: uppercase; flex: 1 1 auto; white-space: nowrap; }
.lm-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: .45em; min-height: 40px; padding: .4em 1.05em .44em; cursor: pointer; outline: none; white-space: nowrap;
  font-family: var(--font-display); font-weight: 600; font-size: 1.12em; letter-spacing: .12em; text-transform: uppercase; color: var(--text);
  background: rgba(150, 215, 230, 0.07); border: 1px solid var(--line); border-radius: 3px; transition: background .15s, border-color .15s, color .15s, transform .1s; }
.lm-btn i { width: 1.05em; height: 1.05em; flex: none; }
.lm-btn:hover { background: rgba(150, 215, 230, 0.16); border-color: rgba(150, 215, 230, 0.45); }
.lm-btn:active { transform: scale(.97); }
.lm-btn.primary { background: var(--sun); border-color: var(--sun); color: var(--ink); }
.lm-btn.primary:hover { background: #ffc566; }
.lm-btn.danger { background: var(--coral); border-color: var(--coral); color: #2a0608; }
.lm-kb .lm-btn:focus, .lm-btn:focus-visible { box-shadow: 0 0 0 2px var(--ink), 0 0 0 4px var(--text); }
.lm-back { padding-left: .6em; }
.lm-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; padding: clamp(4px, 1.2vmin, 12px) clamp(10px, 2.4vmin, 22px) clamp(8px, 2vmin, 18px);
  scrollbar-width: thin; scrollbar-color: rgba(150, 215, 230, 0.35) transparent; }
.lm-hints { flex: none; display: flex; flex-wrap: wrap; gap: .3em 1.4em; padding: .55em clamp(10px, 2.4vmin, 22px); border-top: 1px solid var(--line); color: var(--muted); font-size: .8em; letter-spacing: .06em; }
#ui-root.is-touch .lm-hints, #ui-root.is-touch .lm-foot .lm-keys { display: none; }
.lm-group { font-family: var(--font-display); font-weight: 600; letter-spacing: .3em; text-transform: uppercase; color: var(--sun); font-size: .86em; padding: 1.2em 0 .35em; display: flex; align-items: center; gap: .9em; }
.lm-group::after { content: ''; flex: 1; height: 1px; background: var(--line); }
.lm-group:first-child { padding-top: .6em; }

/* settings rows + widgets */
.lm-row { display: flex; align-items: center; justify-content: space-between; gap: .6em 1.2em; flex-wrap: wrap; padding: .5em .6em; margin: 0 -.6em; border-radius: 3px; outline: none; cursor: pointer; min-height: 46px; }
.lm-row:hover { background: rgba(150, 215, 230, 0.05); }
.lm-kb .lm-row:focus, .lm-row:focus-visible { background: rgba(255, 178, 62, 0.13); box-shadow: inset 3px 0 0 var(--sun); }
.lm-row-l { flex: 1 1 11em; min-width: 0; }
.lm-row-l b { display: block; font-weight: 600; font-size: 1.06em; }
.lm-row-l small { display: block; color: var(--muted); font-size: .84em; line-height: 1.3; margin-top: .1em; }
.lm-row-c { flex: 0 1 auto; display: flex; align-items: center; justify-content: flex-end; gap: .8em; max-width: 100%; }
.lm-switch { position: relative; width: 3.5em; height: 1.75em; border-radius: 1em; background: rgba(150, 215, 230, 0.14); border: 1px solid var(--line); transition: background .18s, border-color .18s; flex: none; }
.lm-switch::after { content: ''; position: absolute; top: 50%; left: .2em; width: 1.2em; height: 1.2em; margin-top: -.6em; border-radius: 50%; background: var(--muted); transition: transform .18s cubic-bezier(.3, 1.4, .5, 1), background .18s; }
.lm-row[aria-checked="true"] .lm-switch { background: rgba(31, 214, 199, 0.28); border-color: var(--sea); }
.lm-row[aria-checked="true"] .lm-switch::after { transform: translateX(1.72em); background: var(--sea); }
.lm-state { min-width: 3.4em; text-align: right; color: var(--muted); font-family: var(--font-display); font-weight: 600; letter-spacing: .1em; text-transform: uppercase; font-variant-numeric: tabular-nums; }
.lm-row[aria-checked="true"] .lm-state { color: var(--text); }
.lm-seg { display: flex; flex-wrap: wrap; border: 1px solid var(--line); border-radius: 3px; overflow: hidden; max-width: 100%; }
.lm-seg button { appearance: none; border: 0; border-left: 1px solid var(--line); margin-left: -1px; background: none; color: var(--muted); cursor: pointer; min-height: 36px; padding: .3em .82em; flex: 1 0 auto;
  font-family: var(--font-display); font-weight: 600; font-size: 1.02em; letter-spacing: .08em; text-transform: uppercase; transition: background .15s, color .15s; outline: none; }
.lm-seg button:hover { color: var(--text); background: rgba(150, 215, 230, 0.08); }
.lm-seg button[aria-checked="true"] { background: var(--sea); color: var(--ink); }
.lm-slider { position: relative; width: clamp(120px, 34vmin, 260px); height: 36px; touch-action: none; cursor: ew-resize; flex: 0 1 auto; }
.lm-slider::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 4px; margin-top: -2px; background: rgba(150, 215, 230, 0.18); border-radius: 2px; }
.lm-slider-fill { position: absolute; left: 0; top: 50%; height: 4px; margin-top: -2px; background: var(--sea); border-radius: 2px; width: 0; }
.lm-slider-knob { position: absolute; top: 50%; width: 14px; height: 22px; margin: -11px 0 0 -7px; background: var(--text); border-radius: 2px; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5); left: 0; }
.lm-kb .lm-row:focus .lm-slider-knob { background: var(--sun); }

/* control sheet */
.lm-tabs { flex: 0 1 auto; }
.lm-sheet { width: 100%; border-collapse: collapse; }
.lm-sheet td { padding: .46em .3em; border-bottom: 1px solid rgba(150, 215, 230, 0.09); vertical-align: baseline; }
.lm-sheet td:first-child { color: var(--muted); width: 46%; padding-right: 1em; }
.lm-sheet td:last-child { font-weight: 600; }
.lm-sheet kbd { display: inline-block; font-family: var(--font-display); font-weight: 700; font-size: 1.04em; letter-spacing: .04em; min-width: 1.7em; text-align: center; padding: .02em .45em .06em; margin: 0 .22em .1em 0;
  border: 1px solid rgba(150, 215, 230, 0.4); border-bottom-width: 2px; border-radius: 3px; background: rgba(150, 215, 230, 0.07); }
.lm-tips { margin: .2em 0 0; padding: 0; list-style: none; }
.lm-tips li { position: relative; padding: .38em 0 .38em 1.4em; line-height: 1.4; }
.lm-tips li::before { content: ''; position: absolute; left: .2em; top: .92em; width: .45em; height: .45em; transform: rotate(45deg); background: var(--sun); }

/* map */
.lm-map-body { display: flex; flex-direction: column; overflow: hidden; padding-top: clamp(8px, 2vmin, 18px); }
.lm-map-host { position: relative; flex: 1 1 auto; min-height: 120px; border: 1px solid var(--line); border-radius: 3px; overflow: hidden; touch-action: none; background:
  radial-gradient(circle at 50% 50%, rgba(31, 214, 199, 0.09) 0, rgba(31, 214, 199, 0) 60%),
  repeating-linear-gradient(0deg, rgba(150, 215, 230, 0.06) 0 1px, transparent 1px 48px),
  repeating-linear-gradient(90deg, rgba(150, 215, 230, 0.06) 0 1px, transparent 1px 48px), #071421; }
.lm-map-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); letter-spacing: .2em; text-transform: uppercase; font-family: var(--font-display); z-index: 0; text-align: center; padding: 1em; }
.lm-map-host > :not(.lm-map-empty) { z-index: 1; }
.lm-legend { flex: none; display: flex; flex-wrap: wrap; gap: .3em 1.3em; padding-top: .7em; font-size: .88em; color: var(--muted); }
.lm-legend span { display: inline-flex; align-items: center; gap: .45em; white-space: nowrap; }
.lm-legend i { width: .62em; height: .62em; transform: rotate(45deg); background: currentColor; flex: none; }

/* missions */
.lm-mission { display: flex; align-items: center; gap: .9em; width: 100%; text-align: left; appearance: none; color: var(--text); font: inherit; cursor: pointer; outline: none;
  background: rgba(150, 215, 230, 0.04); border: 1px solid transparent; border-left: 3px solid var(--line); border-radius: 3px; padding: .6em .8em; margin-top: .5em; transition: background .15s; }
.lm-mission:hover { background: rgba(150, 215, 230, 0.09); }
.lm-kb .lm-mission:focus, .lm-mission:focus-visible { background: rgba(255, 178, 62, 0.13); border-color: var(--sun); }
.lm-mission > i { flex: none; width: 1.5em; height: 1.5em; color: var(--muted); }
.lm-mission.open { border-left-color: var(--sun); } .lm-mission.open > i { color: var(--sun); }
.lm-mission.done { border-left-color: var(--sea); } .lm-mission.done > i { color: var(--sea); }
.lm-mission.locked { cursor: default; opacity: .55; }
.lm-mission-t { flex: 1 1 auto; min-width: 0; }
.lm-mission-t b { display: block; font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: 1.4em; letter-spacing: .02em; line-height: 1.1; overflow-wrap: anywhere; }
.lm-mission-t small { display: block; color: var(--muted); line-height: 1.32; margin-top: .15em; overflow-wrap: anywhere; }
.lm-mission-t em { font-style: normal; color: var(--sun); font-family: var(--font-display); font-weight: 600; letter-spacing: .14em; text-transform: uppercase; font-size: .8em; }
.lm-mission-r { flex: none; text-align: right; }
.lm-mission-r b { display: block; font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: 1.2em; color: var(--money); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lm-mission-r small { display: block; font-family: var(--font-display); font-weight: 600; letter-spacing: .14em; text-transform: uppercase; font-size: .76em; color: var(--muted); white-space: nowrap; }
.lm-empty { padding: 2.4em 1em; text-align: center; color: var(--muted); }

/* dialogs (confirm / failed) */
.lm-modal { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(4, 11, 18, 0.72); pointer-events: auto; z-index: 5;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad)); animation: lm-in .18s ease both; }
.lm-dialog-screen { align-items: center; justify-content: center;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad)); }
.lm-dialog { position: relative; width: min(100%, 30em); max-height: 100%; overflow-y: auto; touch-action: pan-y; padding: clamp(14px, 3.4vmin, 28px); text-align: left;
  background: linear-gradient(180deg, rgba(14, 35, 52, 0.98), rgba(6, 17, 27, 0.98)); border: 1px solid var(--line); border-top: 2px solid var(--sun); border-radius: 3px; box-shadow: var(--shadow);
  animation: lm-rise .24s cubic-bezier(.2, .8, .2, 1) both; }
.lm-dialog.danger { border-top-color: var(--coral); }
.lm-dialog h3 { margin: 0; font-family: var(--font-display); font-style: italic; font-weight: 700; font-size: clamp(24px, 5.6vmin, 40px); line-height: 1; letter-spacing: .02em; text-transform: uppercase; overflow-wrap: anywhere; }
.lm-dialog.danger h3 { color: var(--coral); }
.lm-dialog p { margin: .7em 0 0; color: var(--muted); line-height: 1.45; font-size: 1.05em; overflow-wrap: anywhere; }
.lm-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .7em; margin-top: clamp(14px, 3.4vmin, 26px); }
.lm-actions .lm-btn { flex: 1 1 auto; }

/* portrait tip */
.lm-tip { position: absolute; left: 50%; top: calc(var(--safe-t) + 8px); transform: translateX(-50%); z-index: 9; pointer-events: auto; display: flex; align-items: center; gap: .6em; width: max-content; max-width: calc(100% - 24px);
  padding: .4em .5em .4em .8em; background: rgba(6, 17, 27, 0.94); border: 1px solid var(--line); border-left: 2px solid var(--sun); border-radius: 3px; box-shadow: var(--shadow); font-size: .92em; animation: lm-rise .3s ease both; }
.lm-tip > i { width: 1.3em; height: 1.3em; color: var(--sun); flex: none; }
.lm-tip button { appearance: none; border: 0; background: none; color: var(--muted); width: 32px; height: 32px; padding: 8px; cursor: pointer; flex: none; }
@media (orientation: landscape) { .lm-tip { display: none; } }

@keyframes lm-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes lm-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
@keyframes lm-wind { from { transform: translateX(0); } to { transform: translateX(460%); } }

@media (orientation: portrait) {
  .lm-main .lm-scrim { background: linear-gradient(0deg, rgba(4, 11, 18, 0.95) 0%, rgba(4, 11, 18, 0.82) 46%, rgba(4, 11, 18, 0.18) 100%); }
  .lm-col { width: 100%; justify-content: flex-end; padding-left: calc(var(--safe-l) + clamp(18px, 7vw, 60px)); padding-right: calc(var(--safe-r) + clamp(18px, 7vw, 60px)); }
  .lm-col > :first-child { margin-top: auto; }
  .lm-foot { margin-top: clamp(14px, 4vmin, 40px); }
  .lm-row-c { flex: 1 1 100%; justify-content: flex-start; }
  .lm-slider { flex: 1 1 auto; width: auto; }
  .lm-sheet td:first-child { width: 42%; }
}
@media (max-height: 420px) {
  .lm-list { margin-top: 8px; }
  .lm-item { font-size: clamp(17px, 6.4vh, 26px); }
  .lm-logo { font-size: clamp(40px, 17vh, 72px); }
  .lm-title { font-size: clamp(28px, 11vh, 46px); }
}
@media (prefers-reduced-motion: reduce) {
  #menu-layer * { animation-duration: .01s !important; animation-iteration-count: 1 !important; transition-duration: .01s !important; }
  .lm-wind { display: none; }
}
`;
