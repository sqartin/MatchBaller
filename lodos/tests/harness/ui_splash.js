// Boot sequence look: studio card → loading key art (driven like overlays.loading would) at the current viewport.
import { injectFonts, sleep } from './ui_common.js';
await injectFonts();
const fill = document.getElementById('boot-fill'), pct = document.getElementById('boot-pct'), label = document.getElementById('boot-label');
await sleep(900); await window.__shot('splash_studio');
await sleep(2600);
fill.style.width = '62%'; pct.textContent = '62%'; label.textContent = 'Trafik akıyor';
await sleep(700); await window.__shot('splash_loading');
window.__harnessDone = true;
