// Shared design tokens for every DOM surface (HUD, menus, touch controls). FROZEN CONTRACT.
// Single committed dark look: night sea + sodium/amber light. Inject once via injectTheme().
export const FONT_DISPLAY = `'Barlow Condensed', 'Arial Narrow', 'Roboto Condensed', system-ui, sans-serif`;
export const FONT_BODY = `'Barlow', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
export const THEME_CSS = `
#ui-root {
  --ink: #06111b;            /* deepest background */
  --panel: rgba(7, 19, 31, 0.74);
  --panel-solid: #0b1d2c;
  --line: rgba(150, 215, 230, 0.20);
  --text: #eaf6f7;
  --muted: #8eb0ba;
  --sea: #1fd6c7;            /* primary accent: turquoise water */
  --sun: #ffb23e;            /* secondary accent: sodium lamp / sunset amber */
  --coral: #ff5a5f;          /* danger, damage, failure */
  --money: #7fe27a;
  --police: #3f8cff;
  --shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
  --font-display: ${FONT_DISPLAY};
  --font-body: ${FONT_BODY};
  --safe-t: env(safe-area-inset-top, 0px);
  --safe-r: env(safe-area-inset-right, 0px);
  --safe-b: env(safe-area-inset-bottom, 0px);
  --safe-l: env(safe-area-inset-left, 0px);
  --pad: clamp(8px, 1.6vmin, 18px);
  color: var(--text);
  font-family: var(--font-body);
  font-size: clamp(12px, 1.9vmin, 16px);
  -webkit-font-smoothing: antialiased;
}
#ui-root, #ui-root * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
#ui-root { user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
`;
let injected = false;
export function injectTheme() {
  if (injected) return;
  injected = true;
  const st = document.createElement('style');
  st.id = 'lodos-theme';
  st.textContent = THEME_CSS;
  document.head.appendChild(st);
}
/** Helper for modules that ship their own CSS as a JS string. */
export function injectCSS(id, css) {
  let st = document.getElementById(id);
  if (!st) { st = document.createElement('style'); st.id = id; document.head.appendChild(st); }
  st.textContent = css;
  return st;
}
