// Night variant of vehx_show.js: lamps on, glow halos.   node tools/harness.mjs tests/harness/vehx_show_night.js --seconds 120
window.__NIGHT = true;
window.__IDS = 'yildirim,kartal,yunus';
await import('./vehx_show.js');
