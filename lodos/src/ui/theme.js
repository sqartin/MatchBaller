// Shared design tokens for every DOM surface (HUD, menus, touch controls). Inject once via injectTheme().
// Art direction "Lodos gecesi": near-black night, bone-white type, one brass accent (sodium lamps, Ottoman brass),
// red only for danger, police blue only for the law. Sharp corners, hairline rules, no glass, no italics.
// Token names are a contract (touch.js, crosshair, cutscene, sandbox read them): --ink --panel --panel-solid --line
// --text --muted --sea --sun --coral --money --police --shadow --font-display --font-body --safe-* --pad.
// Added: --accent (= --sun), --accent-ink (text on accent), --health, --armor, --radius, --ease.
export const FONT_DISPLAY = `'Barlow Condensed', 'Arial Narrow', 'Roboto Condensed', system-ui, sans-serif`;
export const FONT_BODY = `'Barlow', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
export const THEME_CSS = `
#ui-root {
  --ink: #07080b;            /* deepest background */
  --panel: rgba(11, 13, 17, 0.94);
  --panel-solid: #0f1217;
  --line: rgba(236, 229, 216, 0.14);
  --text: #ece5d8;           /* bone */
  --muted: #9a958c;
  --accent: #e2a640;         /* brass / sodium lamp: the one accent */
  --accent-ink: #120d04;
  --sun: #e2a640;
  --sea: #3fc9bb;            /* legacy secondary (touch highlights, friendly blips) */
  --coral: #e0464b;          /* danger, damage, failure */
  --money: #8fd07f;
  --police: #4d8dff;
  --health: #6cc27d;
  --armor: #7fa9e3;
  --shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
  --radius: 2px;
  --ease: cubic-bezier(.2, .8, .2, 1);
  --font-display: ${FONT_DISPLAY};
  --font-body: ${FONT_BODY};
  --safe-t: env(safe-area-inset-top, 0px);
  --safe-r: env(safe-area-inset-right, 0px);
  --safe-b: env(safe-area-inset-bottom, 0px);
  --safe-l: env(safe-area-inset-left, 0px);
  --pad: clamp(10px, 2vmin, 20px);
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
