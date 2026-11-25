// Shared HTML shell used by the production build, the artifact build and the dev harness.
// Boot sequence (pure HTML/CSS, runs while the bundle loads and the systems initialise):
//   1. studio card "Poyraz Oyun Stüdyosu" (0 – 2.5 s; skipped with prefers-reduced-motion)
//   2. loading screen: dusk key art of the Boğaz, LODOS wordmark, rotating tip (#boot-tip), progress (#boot-fill,
//      #boot-label, #boot-pct). ui/overlays.js drives the progress and fades #boot-screen out (class "done").
import { LOGO_SVG, STUDIO_SVG, KEYART_SVG, STUDIO_NAME } from '../src/ui/brand.js';

export const TITLE = 'LODOS — İstanbul';
export const FONT_LINK = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:wght@500;600;700&display=swap">';

// Layout: one fixed full-bleed stage (canvas) with a DOM overlay; every edge control adds safe-area insets itself.
export const SHELL_CSS = `
:root { color-scheme: dark; --boot-ink: #07080b; --boot-text: #ece5d8; --boot-muted: #8f8b84; --accent: #e2a640; }
[hidden] { display: none !important; }
html, body { height: 100%; }
body {
  margin: 0; background: var(--boot-ink); color: var(--boot-text); overflow: hidden;
  overscroll-behavior: none; touch-action: none;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px));
  font-family: 'Barlow', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
#game-root { position: fixed; inset: 0; overflow: hidden; background: var(--boot-ink); touch-action: none; }
#game-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; outline: none; touch-action: none; }
#ui-root { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
#boot-screen { position: absolute; inset: 0; z-index: 50; background: var(--boot-ink); overflow: hidden; transition: opacity .9s ease; pointer-events: none;
  --bx: max(20px, env(safe-area-inset-left, 0px), 5vw); --bxr: max(20px, env(safe-area-inset-right, 0px), 5vw); }
#boot-screen.done { opacity: 0; }
#boot-screen.done #boot-studio { visibility: hidden; }
#boot-studio { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; color: var(--boot-text);
  animation: boot-studio 2.5s ease both; }
#boot-studio .st-mark { width: clamp(52px, 11vmin, 84px); height: auto; display: block; }
#boot-studio b { font: 600 clamp(22px, 5.4vmin, 38px)/1 'Barlow Condensed', 'Arial Narrow', sans-serif; letter-spacing: .42em; margin-right: -.42em; text-transform: uppercase; margin-top: 6px; }
#boot-studio small { font: 500 clamp(10px, 1.9vmin, 13px)/1 'Barlow', sans-serif; letter-spacing: .32em; margin-right: -.32em; color: var(--boot-muted); text-transform: uppercase; }
#boot-main { position: absolute; inset: 0; animation: boot-in .9s ease 2.3s both; }
#boot-art { position: absolute; inset: 0; animation: boot-push 24s linear both; transform-origin: 66% 72%; }
#boot-art svg { width: 100%; height: 100%; display: block; }
#boot-logo { position: absolute; left: var(--bx); top: max(6vh, env(safe-area-inset-top, 0px)); width: clamp(200px, 32vw, 460px); color: var(--boot-text);
  filter: drop-shadow(0 6px 24px rgba(0, 0, 0, .45)); }
#boot-logo svg { width: 100%; height: auto; display: block; }
#boot-foot { position: absolute; left: var(--bx); right: var(--bxr); bottom: max(5vh, calc(env(safe-area-inset-bottom, 0px) + 14px)); }
#boot-tip { margin: 0 0 18px; max-width: 34em; font-size: clamp(13px, 2.2vmin, 16px); line-height: 1.45; color: var(--boot-text); text-shadow: 0 1px 3px rgba(0, 0, 0, .8); min-height: 2.9em;
  padding-left: 14px; border-left: 2px solid var(--accent); transition: opacity .4s ease; }
#boot-row { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; margin-bottom: 8px;
  font: 600 clamp(11px, 1.8vmin, 13px)/1.2 'Barlow Condensed', 'Arial Narrow', sans-serif; letter-spacing: .2em; text-transform: uppercase; color: var(--boot-muted); }
#boot-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#boot-pct { color: var(--boot-text); font-variant-numeric: tabular-nums; letter-spacing: .08em; }
#boot-bar { height: 2px; background: rgba(236, 229, 216, .16); overflow: hidden; }
#boot-fill { width: 0%; height: 100%; background: var(--accent); transition: width .3s ease; }
#boot-error { position: absolute; left: 0; right: 0; bottom: 0; padding: 14px max(16px, env(safe-area-inset-right, 0px)) calc(14px + env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px)); background: #5c1418; color: #ffe9e9; font-size: 14px; z-index: 60; }
@keyframes boot-studio { 0% { opacity: 0; transform: scale(.985); } 18% { opacity: 1; transform: none; } 78% { opacity: 1; } 100% { opacity: 0; visibility: hidden; } }
@keyframes boot-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes boot-push { from { transform: scale(1.07); } to { transform: scale(1); } }
@media (orientation: portrait) {
  #boot-logo { left: 0; right: 0; margin: 0 auto; width: min(72vw, 420px); top: max(9vh, env(safe-area-inset-top, 0px)); }
  #boot-art svg { transform: scale(1.35); transform-origin: 62% 74%; }
}
@media (prefers-reduced-motion: reduce) {
  #boot-studio { display: none; }
  #boot-main, #boot-art { animation: none; }
  #boot-screen, #boot-fill, #boot-tip { transition: none; }
}
`;

export const SHELL_BODY = `
<div id="game-root">
  <canvas id="game-canvas" tabindex="0" aria-label="Oyun ekranı"></canvas>
  <div id="ui-root"></div>
  <div id="boot-screen" role="status" aria-live="polite">
    <div id="boot-main">
      <div id="boot-art">${KEYART_SVG}</div>
      <div id="boot-logo">${LOGO_SVG}</div>
      <div id="boot-foot">
        <p id="boot-tip">Lodos estiğinde Boğaz kabarır, yollar ıslanır. Virajlara yavaş gir, el freniyle çık.</p>
        <div id="boot-row"><span id="boot-label">Şehir kuruluyor</span><span id="boot-pct">0%</span></div>
        <div id="boot-bar"><div id="boot-fill"></div></div>
      </div>
    </div>
    <div id="boot-studio" aria-hidden="true">${STUDIO_SVG}<b>${STUDIO_NAME}</b><small>Oyun Stüdyosu</small></div>
  </div>
  <div id="boot-error" hidden></div>
</div>`;

/** Fragment for the Artifact publisher (no doctype/html/head/body; title + style first). */
export function artifactHTML(scriptTag) {
  return `<title>${TITLE}</title>
<meta name="claude:viewport-fit-sides" content="cover">
${FONT_LINK}
<style>${SHELL_CSS}</style>
${SHELL_BODY}
${scriptTag}
`;
}

/** Complete standalone document (GitHub Pages, local file, Android WebView). fontCSS = inlined @font-face rules (offline). */
export function standaloneHTML(scriptTag, { fonts = true, fontCSS = '' } = {}) {
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#07080b">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>${TITLE}</title>
${fontCSS ? `<style>${fontCSS}</style>` : (fonts ? FONT_LINK : '')}
<style>${SHELL_CSS}</style>
</head>
<body>
${SHELL_BODY}
${scriptTag}
</body>
</html>
`;
}
