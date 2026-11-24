// Shared HTML shell used by the production build, the artifact build and the dev harness.
export const TITLE = 'Lodos — İstanbul';
export const FONT_LINK = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:ital,wght@0,500;0,600;0,700;1,600;1,700&display=swap">';

// Layout: one fixed full-bleed stage (canvas) with a DOM overlay; every edge control adds safe-area insets itself.
export const SHELL_CSS = `
:root { color-scheme: dark; --boot-ink: #06111b; --boot-text: #eaf6f7; --boot-sea: #1fd6c7; --boot-sun: #ffb23e; --boot-muted: #8eb0ba; }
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
#boot-screen {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px;
  background: radial-gradient(120% 90% at 50% 110%, #12344a 0%, #0a2030 45%, var(--boot-ink) 100%); z-index: 50;
  transition: opacity .6s ease;
}
#boot-screen.done { opacity: 0; pointer-events: none; }
#boot-logo { font-family: 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif; font-style: italic; font-weight: 700; font-size: clamp(44px, 12vmin, 110px); letter-spacing: .04em; line-height: .9; text-align: center; }
#boot-logo small { display: block; font-style: normal; font-weight: 600; font-size: .26em; letter-spacing: .5em; color: var(--boot-sun); margin-top: .5em; padding-left: .5em; }
#boot-bar { width: min(60vw, 320px); height: 3px; background: rgba(150,215,230,.18); overflow: hidden; }
#boot-fill { width: 0%; height: 100%; background: var(--boot-sea); transition: width .25s ease; }
#boot-label { font-size: 12px; letter-spacing: .18em; text-transform: uppercase; color: var(--boot-muted); min-height: 1.2em; }
#boot-error { position: absolute; left: 0; right: 0; bottom: 0; padding: 14px max(16px, env(safe-area-inset-right, 0px)) calc(14px + env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px)); background: #5c1418; color: #ffe9e9; font-size: 14px; z-index: 60; }
@media (prefers-reduced-motion: reduce) { #boot-screen, #boot-fill { transition: none; } }
`;

export const SHELL_BODY = `
<div id="game-root">
  <canvas id="game-canvas" tabindex="0" aria-label="Oyun ekranı"></canvas>
  <div id="ui-root"></div>
  <div id="boot-screen" role="status" aria-live="polite">
    <div id="boot-logo">LODOS<small>İSTANBUL</small></div>
    <div id="boot-bar"><div id="boot-fill"></div></div>
    <div id="boot-label">Şehir kuruluyor</div>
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
<meta name="theme-color" content="#06111b">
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
