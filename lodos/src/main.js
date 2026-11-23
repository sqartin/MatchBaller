// Entry point of the shipped game.
import { boot } from './debug/bootAll.js';
import { createSandbox } from './debug/sandbox.js';

async function start(hotData) {
  const game = await boot({ start: true });
  // flow owns menus / new game / continue. Until it exists, early builds drop straight into a drive sandbox.
  if (game.flow && !game.flow.isStub && typeof game.flow.startup === 'function') game.flow.startup(hotData);
  else {
    const sandbox = createSandbox(game);
    game.addSystem('sandbox', sandbox);
    if (!sandbox.start()) game.setMode('play');
  }
}

const hot = window.claude && window.claude.hot;
const run = (data) => start(data).catch((err) => {
  console.error('[lodos] boot failed', err);
  const el = document.getElementById('boot-error');
  if (el) { el.hidden = false; el.textContent = 'Oyun başlatılamadı: ' + (err && err.message ? err.message : err); }
});
if (hot && typeof hot.ready === 'function') hot.ready(run); else run((hot && hot.data) || {});
