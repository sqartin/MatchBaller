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
    if (!sandbox.start()) {
      // real player exists but no flow yet: a small free-roam playground
      game.setMode('play');
      try {
        game.player.spawn({ x: 0, z: 0, yaw: 0 });
        const types = ['sport', 'sedan', 'suv', 'muscle', 'police', 'van', 'super', 'pickup'];
        types.forEach((t, i) => game.vehicles.spawn(t, { position: [6 + (i % 4) * 5, 0.8, 8 + Math.floor(i / 4) * 9], yaw: 0, mode: 'parked' }));
        const inv = game.player.inventory;
        if (inv && inv.give) { inv.give('pistol', 60); inv.give('smg', 150); inv.give('shotgun', 24); }
        if (!game.ui.isStub) game.ui.hud.setObjective('Ön sürüm: serbest dolaşım. Bir araca yaklaş ve bin.');
      } catch (err) { console.error('[lodos] playground setup failed', err); }
    }
  }
}

const hot = window.claude && window.claude.hot;
const run = (data) => start(data).catch((err) => {
  console.error('[lodos] boot failed', err);
  const el = document.getElementById('boot-error');
  if (el) { el.hidden = false; el.textContent = 'Oyun başlatılamadı: ' + (err && err.message ? err.message : err); }
});
if (hot && typeof hot.ready === 'function') hot.ready(run); else run((hot && hot.data) || {});
