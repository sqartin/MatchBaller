// CSS for #menu-layer: title screen, pause, panel screens (settings, controls, about, map, missions), dialogs, widgets.
// One grid: content starts at --col-x from the left edge on full-screen menus; panels are solid, sharp, hairline-ruled.
export const MENU_CSS = `
#ui-root { --col-x: calc(var(--safe-l) + clamp(22px, 7vw, 112px)); --ix: clamp(12px, 2.4vmin, 18px); }
.lm-screen { position: absolute; inset: 0; pointer-events: auto; display: flex; animation: lm-in .3s ease both; touch-action: none; }
.lm-scrim { position: absolute; inset: 0; }
.lm-dip { position: absolute; inset: 0; background: #000; display: none; pointer-events: none; }

/* ---------- title screen ---------- */
.lm-title .lm-scrim { background:
  linear-gradient(90deg, rgba(7, 8, 11, 0.82) 0%, rgba(7, 8, 11, 0.5) 30%, rgba(7, 8, 11, 0) 58%),
  linear-gradient(0deg, rgba(7, 8, 11, 0.72) 0%, rgba(7, 8, 11, 0) 24%),
  linear-gradient(180deg, rgba(7, 8, 11, 0.4) 0%, rgba(7, 8, 11, 0) 16%); }
.lm-col { position: relative; display: flex; flex-direction: column; justify-content: center; min-height: 0; height: 100%; width: min(100%, 600px);
  padding: calc(var(--safe-t) + clamp(16px, 6vmin, 64px)) 16px calc(var(--safe-b) + clamp(44px, 11vmin, 96px)) var(--col-x); }
.lm-logo { flex: none; width: clamp(210px, 33vw, 460px); max-width: 100%; color: var(--text); margin-bottom: clamp(14px, 5.5vmin, 54px); }
#ui-root .lm-logo svg { width: 100%; height: auto; }
.lm-list { display: flex; flex-direction: column; align-items: flex-start; min-height: 0; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; scrollbar-width: none;
  padding: 2px 0; margin-left: calc(-1 * var(--ix)); }
.lm-list::-webkit-scrollbar { display: none; }
.lm-item { position: relative; flex: none; display: block; appearance: none; border: 0; background: none; cursor: pointer; text-align: left; outline: none; max-width: 100%;
  color: rgba(236, 229, 216, 0.7); font-family: var(--font-display); font-weight: 600; font-size: clamp(18px, 4.4vmin, 30px); line-height: 1.12; letter-spacing: .08em; text-transform: uppercase;
  padding: .26em .8em .28em var(--ix); transition: color .18s ease, transform .22s var(--ease); }
.lm-item::before { content: ''; position: absolute; left: 0; top: .32em; bottom: .32em; width: 3px; background: var(--accent); transform: scaleY(0); transition: transform .22s var(--ease); }
.lm-item:hover, .lm-kb .lm-item:focus, .lm-item:focus-visible { color: #fff; transform: translateX(.3em); }
.lm-item:hover::before, .lm-kb .lm-item:focus::before, .lm-item:focus-visible::before { transform: none; }
.lm-item:active { color: var(--accent); }
.lm-item.quiet, .lm-item.dev { font-size: clamp(15px, 3.3vmin, 22px); color: var(--muted); }
.lm-item.quiet, .lm-item.dev { margin-top: .35em; }
.lm-title.intro .lm-logo { animation: lm-logo .9s var(--ease) .1s both; }
.lm-title.intro .lm-item { animation: lm-rise .6s var(--ease) backwards; animation-delay: calc(.35s + var(--i, 0) * .06s); }
.lm-title.intro .lm-foot { animation: lm-in .8s ease .7s both; }
.lm-foot { position: absolute; left: var(--col-x); right: calc(var(--safe-r) + clamp(16px, 4vw, 56px)); bottom: calc(var(--safe-b) + clamp(12px, 3.4vmin, 30px));
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: .5em 2em; color: var(--muted); font-size: .8em; letter-spacing: .04em; pointer-events: none; }
.lm-credit b { color: var(--text); font-weight: 600; margin-right: 1em; }
.lm-keys { display: flex; gap: 1.4em; }
.lm-keys span { white-space: nowrap; }
.lm-keys kbd, .lm-hints kbd { font-family: var(--font-display); font-weight: 600; font-size: .98em; color: var(--text); border: 1px solid rgba(236, 229, 216, 0.3); border-radius: var(--radius);
  padding: .02em .45em .06em; margin-right: .5em; letter-spacing: .04em; }

/* ---------- pause ---------- */
.lm-pause .lm-scrim { background: linear-gradient(90deg, rgba(7, 8, 11, 0.9) 0%, rgba(7, 8, 11, 0.72) 40%, rgba(7, 8, 11, 0.5) 100%); }
.lm-phead { flex: none; margin-bottom: clamp(12px, 4.4vmin, 40px); }
.lm-pause .lm-title { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(30px, 8.4vmin, 68px); line-height: .95; letter-spacing: .06em; text-transform: uppercase; }
.lm-where { color: var(--muted); margin-top: .55em; font-variant-numeric: tabular-nums; letter-spacing: .04em; }
.lm-side { position: absolute; right: calc(var(--safe-r) + clamp(20px, 6vw, 96px)); top: 50%; transform: translateY(-50%); width: clamp(190px, 26vw, 300px);
  background: var(--panel); border-top: 2px solid var(--accent); padding: .4em 1.1em .5em; animation: lm-rise .4s var(--ease) .08s both; }
.lm-side-row { display: flex; justify-content: space-between; align-items: baseline; gap: 1em; padding: .65em 0; }
.lm-side-row + .lm-side-row { border-top: 1px solid var(--line); }
.lm-side-row small { font-family: var(--font-display); font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); font-size: .82em; flex: none; }
.lm-side-row b { font-weight: 600; text-align: right; min-width: 0; overflow-wrap: anywhere; }
.lm-side-row b.money { font-family: var(--font-display); font-weight: 700; font-size: 1.3em; color: var(--money); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lm-side-row b.wanted { color: var(--text); letter-spacing: .12em; }

/* ---------- panel screens ---------- */
.lm-sub { align-items: stretch; justify-content: center;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad)); }
.lm-sub .lm-scrim { background: rgba(7, 8, 11, 0.8); }
.lm-main.lm-sub .lm-scrim { background: rgba(7, 8, 11, 0.66); }
.lm-panel { position: relative; display: flex; flex-direction: column; width: min(100%, 860px); min-height: 0; background: rgba(13, 15, 19, 0.97);
  border: 1px solid var(--line); box-shadow: var(--shadow); border-radius: var(--radius); animation: lm-rise .32s var(--ease) both; }
.lm-panel.wide { width: min(100%, 1180px); }
.lm-head { flex: none; display: flex; align-items: center; gap: .4em clamp(8px, 2vmin, 18px); padding: clamp(6px, 1.6vmin, 12px) clamp(10px, 2.4vmin, 22px) 0; flex-wrap: wrap; border-bottom: 1px solid var(--line); }
.lm-head h2 { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(20px, 4.6vmin, 32px); line-height: 1; letter-spacing: .1em; text-transform: uppercase; flex: 1 1 auto; white-space: nowrap;
  padding: .3em 0 clamp(6px, 1.6vmin, 12px); }
.lm-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: .5em; min-height: 40px; padding: .4em 1.1em .44em; cursor: pointer; outline: none; white-space: nowrap;
  font-family: var(--font-display); font-weight: 600; font-size: 1.08em; letter-spacing: .12em; text-transform: uppercase; color: var(--text);
  background: transparent; border: 1px solid rgba(236, 229, 216, 0.24); border-radius: var(--radius); transition: background .15s, border-color .15s, color .15s, transform .1s; }
.lm-btn i { width: 1.05em; height: 1.05em; flex: none; }
.lm-btn:hover { background: rgba(236, 229, 216, 0.08); border-color: rgba(236, 229, 216, 0.45); }
.lm-btn:active { transform: scale(.97); }
.lm-btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.lm-btn.primary:hover { background: #ecb85c; }
.lm-btn.danger { background: var(--coral); border-color: var(--coral); color: #1d0405; }
.lm-kb .lm-btn:focus, .lm-btn:focus-visible { box-shadow: 0 0 0 2px var(--ink), 0 0 0 4px var(--text); }
.lm-back { padding-left: .55em; border-color: transparent; color: var(--muted); margin-bottom: clamp(6px, 1.6vmin, 12px); }
.lm-back:hover { color: var(--text); }
.lm-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; padding: clamp(4px, 1.2vmin, 12px) clamp(10px, 2.4vmin, 22px) clamp(8px, 2vmin, 18px);
  scrollbar-width: thin; scrollbar-color: rgba(236, 229, 216, 0.3) transparent; }
.lm-body.swap { animation: lm-swap .26s var(--ease) both; }
.lm-hints { flex: none; display: flex; flex-wrap: wrap; gap: .3em 1.6em; padding: .6em clamp(10px, 2.4vmin, 22px); border-top: 1px solid var(--line); color: var(--muted); font-size: .8em; letter-spacing: .04em; }
#ui-root.is-touch .lm-hints, #ui-root.is-touch .lm-keys { display: none; }
.lm-group { font-family: var(--font-display); font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); font-size: .84em; padding: 1.3em 0 .4em; display: flex; align-items: center; gap: .9em; }
.lm-group::after { content: ''; flex: 1; height: 1px; background: var(--line); }
.lm-group:first-child { padding-top: .6em; }

/* tabs (settings, controls sheet) */
.lm-tabs { order: 3; flex: 1 1 100%; display: flex; gap: 0; margin: 0 calc(-1 * clamp(4px, 1vmin, 10px)); outline: none; overflow-x: auto; scrollbar-width: none; }
.lm-tabs::-webkit-scrollbar { display: none; }
.lm-tabs button { appearance: none; display: inline-flex; align-items: center; gap: .5em; flex: none; border: 0; background: none; cursor: pointer; outline: none; color: var(--muted);
  font-family: var(--font-display); font-weight: 600; font-size: 1.05em; letter-spacing: .1em; text-transform: uppercase; padding: .55em clamp(8px, 1.6vmin, 14px) .6em;
  box-shadow: inset 0 -2px 0 transparent; transition: color .15s, box-shadow .2s; min-height: 40px; }
.lm-tabs button i { width: 1.1em; height: 1.1em; flex: none; }
.lm-tabs button:hover { color: var(--text); }
.lm-tabs button[aria-selected="true"], .lm-tabs button[aria-checked="true"] { color: var(--text); box-shadow: inset 0 -2px 0 var(--accent); }
.lm-tabs button[aria-selected="true"] i, .lm-tabs button[aria-checked="true"] i { color: var(--accent); }
.lm-kb .lm-tabs:focus button[aria-selected="true"], .lm-kb .lm-tabs:focus button[aria-checked="true"] { background: rgba(226, 166, 64, 0.12); }

/* settings rows + widgets */
.lm-row { display: flex; align-items: center; justify-content: space-between; gap: .6em 1.2em; flex-wrap: wrap; padding: .55em .7em; margin: 0 -.7em; outline: none; cursor: pointer; min-height: 50px;
  border-bottom: 1px solid rgba(236, 229, 216, 0.06); }
.lm-row:hover { background: rgba(236, 229, 216, 0.04); }
.lm-kb .lm-row:focus, .lm-row:focus-visible { background: rgba(226, 166, 64, 0.1); box-shadow: inset 3px 0 0 var(--accent); }
.lm-row-l { flex: 1 1 11em; min-width: 0; }
.lm-row-l b { display: block; font-weight: 600; font-size: 1.05em; }
.lm-row-l small { display: block; color: var(--muted); font-size: .86em; line-height: 1.3; margin-top: .12em; }
.lm-row-c { flex: 0 1 auto; display: flex; align-items: center; justify-content: flex-end; gap: .8em; max-width: 100%; }
.lm-switch { position: relative; width: 3.1em; height: 1.55em; background: rgba(236, 229, 216, 0.1); border: 1px solid rgba(236, 229, 216, 0.28); border-radius: var(--radius); transition: background .18s, border-color .18s; flex: none; }
.lm-switch::after { content: ''; position: absolute; top: .2em; left: .2em; width: 1.05em; height: 1.05em; background: var(--muted); border-radius: 1px; transition: transform .2s var(--ease), background .18s; }
.lm-row[aria-checked="true"] .lm-switch { background: var(--accent); border-color: var(--accent); }
.lm-row[aria-checked="true"] .lm-switch::after { transform: translateX(1.55em); background: var(--accent-ink); }
.lm-state { min-width: 3.4em; text-align: right; color: var(--muted); font-family: var(--font-display); font-weight: 600; letter-spacing: .1em; text-transform: uppercase; font-variant-numeric: tabular-nums; }
.lm-row[aria-checked="true"] .lm-state { color: var(--text); }
.lm-seg { display: flex; flex-wrap: wrap; border: 1px solid rgba(236, 229, 216, 0.24); border-radius: var(--radius); overflow: hidden; max-width: 100%; }
.lm-seg button { appearance: none; border: 0; border-left: 1px solid rgba(236, 229, 216, 0.16); margin-left: -1px; background: none; color: var(--muted); cursor: pointer; min-height: 36px; padding: .3em .85em; flex: 1 0 auto;
  font-family: var(--font-display); font-weight: 600; font-size: 1em; letter-spacing: .08em; text-transform: uppercase; transition: background .15s, color .15s; outline: none; }
.lm-seg button:hover { color: var(--text); background: rgba(236, 229, 216, 0.06); }
.lm-seg button[aria-checked="true"] { background: var(--accent); color: var(--accent-ink); }
.lm-slider { position: relative; width: clamp(120px, 34vmin, 260px); height: 36px; touch-action: none; cursor: ew-resize; flex: 0 1 auto; }
.lm-slider::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 2px; margin-top: -1px; background: rgba(236, 229, 216, 0.2); }
.lm-slider-fill { position: absolute; left: 0; top: 50%; height: 2px; margin-top: -1px; background: var(--accent); width: 0; }
.lm-slider-knob { position: absolute; top: 50%; width: 6px; height: 20px; margin: -10px 0 0 -3px; background: var(--text); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.6); left: 0; }
.lm-kb .lm-row:focus .lm-slider-knob { background: var(--accent); }

/* control sheet, credits */
.lm-sheet { width: 100%; border-collapse: collapse; }
.lm-sheet td { padding: .5em .3em; border-bottom: 1px solid rgba(236, 229, 216, 0.07); vertical-align: baseline; }
.lm-sheet td:first-child { color: var(--muted); width: 46%; padding-right: 1em; }
.lm-sheet td:last-child { font-weight: 600; }
.lm-sheet kbd { display: inline-block; font-family: var(--font-display); font-weight: 600; font-size: 1.02em; letter-spacing: .04em; min-width: 1.7em; text-align: center; padding: .02em .45em .06em; margin: 0 .22em .1em 0;
  border: 1px solid rgba(236, 229, 216, 0.32); border-bottom-width: 2px; border-radius: var(--radius); }
.lm-tips { margin: .2em 0 0; padding: 0; list-style: none; }
.lm-tips li { position: relative; padding: .4em 0 .4em 1.3em; line-height: 1.42; }
.lm-tips li::before { content: ''; position: absolute; left: .15em; top: 1em; width: .38em; height: .38em; transform: rotate(45deg); background: var(--accent); }
.lm-about { display: flex; align-items: center; gap: clamp(14px, 4vmin, 34px); padding: clamp(10px, 2.6vmin, 22px) 0 .4em; flex-wrap: wrap; }
.lm-about-logo { width: clamp(150px, 26vmin, 230px); color: var(--text); flex: none; }
#ui-root .lm-about-logo svg { width: 100%; height: auto; }
.lm-about p { flex: 1 1 16em; margin: 0; color: var(--muted); line-height: 1.5; }
.lm-credits td:first-child { width: 42%; }
.lm-studio { display: flex; align-items: center; gap: .8em; padding: 1.4em 0 .6em; color: var(--muted); font-size: .9em; }
#ui-root .lm-studio svg { width: 1.8em; height: 1.8em; color: var(--text); flex: none; }

/* map */
.lm-map-body { display: flex; flex-direction: column; overflow: hidden; padding-top: clamp(8px, 2vmin, 18px); }
.lm-map-host { position: relative; flex: 1 1 auto; min-height: 120px; border: 1px solid var(--line); overflow: hidden; touch-action: none; background: #0b0e12; }
.lm-map-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); letter-spacing: .2em; text-transform: uppercase; font-family: var(--font-display); z-index: 0; text-align: center; padding: 1em; }
.lm-map-host > :not(.lm-map-empty) { z-index: 1; }
.lm-legend { flex: none; display: flex; flex-wrap: wrap; gap: .3em 1.3em; padding-top: .7em; font-size: .88em; color: var(--muted); }
.lm-legend span { display: inline-flex; align-items: center; gap: .45em; white-space: nowrap; }
.lm-legend i { width: .6em; height: .6em; transform: rotate(45deg); background: currentColor; flex: none; }

/* missions */
.lm-mission { display: flex; align-items: center; gap: .9em; width: 100%; text-align: left; appearance: none; color: var(--text); font: inherit; cursor: pointer; outline: none;
  background: none; border: 0; border-bottom: 1px solid rgba(236, 229, 216, 0.08); padding: .75em .7em; margin: 0 -.7em; width: calc(100% + 1.4em); transition: background .15s; }
.lm-mission:hover { background: rgba(236, 229, 216, 0.04); }
.lm-kb .lm-mission:focus, .lm-mission:focus-visible { background: rgba(226, 166, 64, 0.1); box-shadow: inset 3px 0 0 var(--accent); }
.lm-mission > i { flex: none; width: 1.4em; height: 1.4em; color: var(--muted); }
.lm-mission.open > i { color: var(--accent); }
.lm-mission.done > i { color: var(--health); }
.lm-mission.locked { cursor: default; opacity: .5; }
.lm-mission-t { flex: 1 1 auto; min-width: 0; }
.lm-mission-t b { display: block; font-family: var(--font-display); font-weight: 700; font-size: 1.35em; letter-spacing: .04em; text-transform: uppercase; line-height: 1.1; overflow-wrap: anywhere; }
.lm-mission-t small { display: block; color: var(--muted); line-height: 1.35; margin-top: .2em; overflow-wrap: anywhere; }
.lm-mission-t em { font-style: normal; color: var(--accent); font-family: var(--font-display); font-weight: 600; letter-spacing: .12em; text-transform: uppercase; font-size: .8em; }
.lm-mission-r { flex: none; text-align: right; }
.lm-mission-r b { display: block; font-family: var(--font-display); font-weight: 700; font-size: 1.2em; color: var(--money); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lm-mission-r small { display: block; font-family: var(--font-display); font-weight: 600; letter-spacing: .12em; text-transform: uppercase; font-size: .78em; color: var(--muted); white-space: nowrap; }
.lm-empty { padding: 2.4em 1em; text-align: center; color: var(--muted); }

/* dialogs (confirm / failed) */
.lm-modal { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(7, 8, 11, 0.74); pointer-events: auto; z-index: 5;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad)); animation: lm-in .18s ease both; }
.lm-dialog-screen { align-items: center; justify-content: center;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) calc(var(--safe-l) + var(--pad)); }
.lm-dialog-screen .lm-scrim { background: linear-gradient(90deg, rgba(7, 8, 11, 0.5), rgba(7, 8, 11, 0.86) 30%, rgba(7, 8, 11, 0.86) 70%, rgba(7, 8, 11, 0.5)); }
.lm-dialog { position: relative; width: min(100%, 30em); max-height: 100%; overflow-y: auto; touch-action: pan-y; padding: clamp(16px, 3.6vmin, 30px); text-align: left;
  background: rgba(13, 15, 19, 0.98); border: 1px solid var(--line); box-shadow: inset 0 2px 0 var(--accent), var(--shadow); border-radius: var(--radius);
  animation: lm-rise .26s var(--ease) both; }
.lm-dialog.danger { box-shadow: inset 0 2px 0 var(--coral), var(--shadow); }
.lm-dialog h3 { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(24px, 5.6vmin, 40px); line-height: 1; letter-spacing: .05em; text-transform: uppercase; overflow-wrap: anywhere; }
.lm-dialog.danger h3 { color: var(--coral); }
.lm-dialog p { margin: .75em 0 0; color: var(--muted); line-height: 1.45; font-size: 1.05em; overflow-wrap: anywhere; }
.lm-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .7em; margin-top: clamp(16px, 3.6vmin, 28px); }
.lm-actions .lm-btn { flex: 1 1 auto; }

/* portrait tip */
.lm-tip { position: absolute; left: 0; right: 0; margin: 0 auto; top: 42%; z-index: 9; pointer-events: auto; display: flex; align-items: center; gap: .6em; width: max-content; max-width: calc(100% - 32px);
  padding: .45em .5em .45em .85em; background: var(--panel); border: 1px solid var(--line); box-shadow: inset 2px 0 0 var(--accent), var(--shadow); font-size: .92em; animation: lm-rise .3s ease both; }
.lm-tip > i { width: 1.3em; height: 1.3em; color: var(--accent); flex: none; }
.lm-tip button { appearance: none; border: 0; background: none; color: var(--muted); width: 36px; height: 36px; padding: 9px; cursor: pointer; flex: none; }
@media (orientation: landscape) { .lm-tip { display: none; } }
#menu-layer:has(.lm-sub, .lm-dialog-screen, .lm-modal) .lm-tip { display: none; }

@keyframes lm-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes lm-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
@keyframes lm-swap { from { opacity: 0; transform: translateX(8px); } to { opacity: 1; transform: none; } }
@keyframes lm-logo { from { opacity: 0; transform: translateX(-18px); clip-path: inset(0 100% 0 0); } to { opacity: 1; transform: none; clip-path: inset(0 0 0 0); } }

@media (orientation: portrait) {
  .lm-title .lm-scrim { background: linear-gradient(0deg, rgba(7, 8, 11, 0.94) 0%, rgba(7, 8, 11, 0.78) 44%, rgba(7, 8, 11, 0.1) 75%, rgba(7, 8, 11, 0.45) 100%); }
  .lm-pause .lm-scrim { background: rgba(7, 8, 11, 0.82); }
  #ui-root { --col-x: calc(var(--safe-l) + clamp(22px, 7vw, 60px)); }
  .lm-col { width: 100%; justify-content: flex-end; padding-right: calc(var(--safe-r) + 22px); padding-bottom: calc(var(--safe-b) + 88px); }
  .lm-logo { width: min(78vw, 380px); margin-bottom: 7vh; }
  .lm-foot { flex-direction: column; align-items: flex-start; }
  .lm-side { position: absolute; left: var(--col-x); right: auto; top: calc(var(--safe-t) + 20px); transform: none; width: auto; min-width: 60vw; }
  .lm-pause .lm-col { justify-content: flex-end; }
  .lm-row-c { flex: 1 1 100%; justify-content: flex-start; }
  .lm-slider { flex: 1 1 auto; width: auto; }
  .lm-sheet td:first-child { width: 42%; }
  .lm-tabs button span { display: none; }
  .lm-tabs button { flex: 1 1 0; justify-content: center; }
  .lm-tabs button[aria-selected="true"] span, .lm-tabs button[aria-checked="true"] span { display: inline; }
}
@media (max-height: 460px) and (orientation: landscape) {
  .lm-col { padding-top: calc(var(--safe-t) + 12px); padding-bottom: calc(var(--safe-b) + 40px); }
  .lm-item { font-size: clamp(16px, 5.6vh, 24px); padding-top: .2em; padding-bottom: .22em; }
  .lm-item.quiet, .lm-item.dev { font-size: clamp(14px, 4.4vh, 18px); }
  .lm-logo { width: clamp(180px, 30vw, 280px); margin-bottom: 12px; }
  .lm-pause .lm-title { font-size: clamp(26px, 10vh, 44px); }
  .lm-phead { margin-bottom: 10px; }
  .lm-head h2 { font-size: clamp(18px, 6vh, 26px); }
  .lm-tabs button { min-height: 34px; padding-top: .35em; padding-bottom: .4em; }
}
@media (prefers-reduced-motion: reduce) {
  #menu-layer * { animation-duration: .01s !important; animation-delay: 0s !important; animation-iteration-count: 1 !important; transition-duration: .01s !important; }
}
`;
