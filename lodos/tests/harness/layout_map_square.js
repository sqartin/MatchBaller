// The square map (4th enlargement) only: whole city + the new northern / southern regions (see layout_map.js).
//   node tools/harness.mjs tests/harness/layout_map_square.js --width 1400 --height 1400 --seconds 120 --shots 0
window.__MAP_VIEWS = 'city,north_avrupa,north_anadolu,buyukdere,south,kagithane,umraniye_atasehir';
await import('./layout_map.js');
