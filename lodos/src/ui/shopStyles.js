// CSS for the walk-in shop panel (ui/shop.js). Theme tokens from ui/theme.js; layer #shop-layer sits above the HUD /
// touch controls / fx (z 27) and under #menu-layer (30) so the pause menu still opens on top of a shop.
export const SHOP_CSS = `
#shop-layer { position: absolute; inset: 0; z-index: 27; pointer-events: none; }
.sh-root { position: absolute; top: 0; bottom: 0; right: 0; width: min(100%, clamp(320px, 46vw, 560px)); pointer-events: auto; display: flex; flex-direction: column;
  padding: calc(var(--safe-t) + var(--pad)) calc(var(--safe-r) + var(--pad)) calc(var(--safe-b) + var(--pad)) var(--pad);
  animation: sh-in .28s cubic-bezier(.2, .8, .2, 1) both; touch-action: none; }
.sh-root.sh-out { animation: sh-out .2s ease both; pointer-events: none; }
.sh-scrim { position: absolute; inset: 0 0 0 -30%; background: linear-gradient(90deg, rgba(7, 8, 11, 0) 0%, rgba(7, 8, 11, 0.72) 30%, rgba(7, 8, 11, 0.86) 100%); pointer-events: none; }
.sh-panel { position: relative; display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; background: var(--panel);
  border: 1px solid var(--line); border-top: 2px solid var(--sh-accent, var(--accent)); border-radius: var(--radius); box-shadow: var(--shadow); }
.sh-head { flex: none; display: flex; align-items: flex-end; gap: 12px; padding: clamp(8px, 1.8vmin, 16px) clamp(10px, 2.2vmin, 20px) clamp(6px, 1.4vmin, 12px); border-bottom: 1px solid var(--line); }
.sh-titles { flex: 1 1 auto; min-width: 0; }
.sh-kicker { font-family: var(--font-display); font-weight: 600; font-size: .82em; letter-spacing: .28em; text-transform: uppercase; color: var(--sh-accent, var(--sun)); }
.sh-title { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(24px, 6vmin, 42px); line-height: .95; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sh-wallet { flex: none; text-align: right; font-family: var(--font-display); font-weight: 700; font-size: clamp(18px, 4.2vmin, 28px); color: var(--money); font-variant-numeric: tabular-nums; line-height: 1; }
.sh-wallet small { display: block; font-family: var(--font-body); font-weight: 500; font-size: .45em; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); margin-bottom: .3em; }
.sh-wallet.sh-tick { animation: sh-tick .45s ease; }
.sh-grid { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; scrollbar-width: thin;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(clamp(132px, 19vmin, 172px), 1fr)); gap: clamp(6px, 1.2vmin, 10px); padding: clamp(8px, 1.6vmin, 14px); align-content: start; grid-auto-rows: max-content; }
.sh-card { position: relative; height: auto; overflow: hidden; appearance: none; text-align: left; cursor: pointer; outline: none; color: var(--text); font: inherit; min-height: 44px;
  display: flex; flex-direction: column; gap: 4px; padding: 9px 10px 9px; border-radius: var(--radius); background: rgba(236, 229, 216, 0.04); border: 1px solid var(--line);
  transition: background .14s, border-color .14s, transform .1s; }
.sh-card:hover { background: rgba(236, 229, 216, 0.08); }
.sh-card:active { transform: scale(.98); }
.sh-card.sel { border-color: var(--sh-accent, var(--sun)); background: rgba(226, 166, 64, 0.10); box-shadow: inset 0 0 0 1px var(--sh-accent, var(--sun)); }
.sh-card.dim { opacity: .55; }
.sh-ico { height: clamp(28px, 6vmin, 40px); display: flex; align-items: center; color: var(--text); }
.sh-ico svg { height: 100%; width: auto; max-width: 100%; fill: currentColor; }
.sh-ico.glyph svg { width: clamp(26px, 5.4vmin, 36px); height: clamp(26px, 5.4vmin, 36px); color: var(--sh-accent, var(--sun)); }
.sh-sw { display: flex; gap: 3px; height: 100%; align-items: stretch; }
.sh-sw i { width: clamp(12px, 2.6vmin, 18px); border-radius: var(--radius); border: 1px solid rgba(255, 255, 255, 0.18); }
.sh-name { font-family: var(--font-display); font-weight: 700; font-size: 1.12em; letter-spacing: .04em; line-height: 1.05; text-transform: uppercase; }
.sh-desc { color: var(--muted); font-size: .82em; line-height: 1.2; min-height: 1.2em; }
.sh-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: auto; padding-top: 2px; }
.sh-price { font-family: var(--font-display); font-weight: 700; font-size: 1.1em; color: var(--money); font-variant-numeric: tabular-nums; }
.sh-price.poor { color: var(--coral); }
.sh-badge { font-family: var(--font-display); font-weight: 700; font-size: .78em; letter-spacing: .12em; text-transform: uppercase; padding: 1px 6px; border-radius: var(--radius); background: rgba(236, 229, 216, 0.12); color: var(--text); white-space: nowrap; }
.sh-badge.on { background: var(--accent); color: var(--accent-ink); }
.sh-badge:empty { display: none; }
.sh-foot { flex: none; display: flex; align-items: center; gap: 8px; padding: clamp(6px, 1.4vmin, 12px) clamp(8px, 1.8vmin, 16px); border-top: 1px solid var(--line); flex-wrap: wrap; }
.sh-msg { flex: 1 1 0; min-width: 0; font-size: .92em; color: var(--muted); line-height: 1.2; min-height: 1.2em; }
.sh-msg.ok { color: var(--money); }
.sh-msg.bad { color: var(--coral); animation: sh-shake .35s ease; }
.sh-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: .4em; min-height: 44px; min-width: 44px; padding: .35em 1em .4em; cursor: pointer; outline: none; white-space: nowrap;
  font-family: var(--font-display); font-weight: 700; font-size: 1.12em; letter-spacing: .1em; text-transform: uppercase; color: var(--text);
  background: rgba(236, 229, 216, 0.06); border: 1px solid rgba(236, 229, 216, 0.3); border-radius: var(--radius); transition: background .14s, transform .1s, opacity .14s; }
.sh-btn:active { transform: scale(.97); }
.sh-btn.primary { background: var(--sh-accent, var(--sun)); border-color: transparent; color: var(--accent-ink); }
.sh-btn[disabled] { opacity: .45; cursor: default; }
.sh-btn kbd { font-family: var(--font-display); font-size: .78em; border: 1px solid currentColor; border-radius: var(--radius); padding: 0 .35em; opacity: .75; }
.sh-hints { flex: 1 0 100%; color: var(--muted); font-size: .76em; letter-spacing: .06em; display: flex; flex-wrap: wrap; gap: .2em 1.1em; }
.sh-hints:empty { display: none; }
.sh-hints kbd { font-family: var(--font-display); font-weight: 700; color: var(--text); border: 1px solid var(--line); border-radius: var(--radius); padding: 0 .35em; margin-right: .3em; }
.sh-kb .sh-card:focus { border-color: var(--text); }
@media (orientation: portrait) {
  .sh-root { top: auto; left: 0; width: 100%; height: min(64%, 560px); padding-left: calc(var(--safe-l) + var(--pad)); }
  .sh-scrim { inset: -30% 0 0 0; background: linear-gradient(0deg, rgba(7, 8, 11, 0.88) 0%, rgba(7, 8, 11, 0.74) 70%, rgba(7, 8, 11, 0) 100%); }
}
@keyframes sh-in { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: none; } }
@keyframes sh-out { to { opacity: 0; transform: translateX(24px); } }
@keyframes sh-tick { 0% { transform: scale(1); } 35% { transform: scale(1.12); } 100% { transform: scale(1); } }
@keyframes sh-shake { 0%, 100% { transform: none; } 25% { transform: translateX(-5px); } 75% { transform: translateX(5px); } }
@media (prefers-reduced-motion: reduce) { .sh-root, .sh-root.sh-out, .sh-wallet.sh-tick, .sh-msg.bad { animation: none; } }
`;
