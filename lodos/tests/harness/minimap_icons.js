// Map icons + label declutter (minimapIcons.js): full game, pause-menu full map at wide / mid / close zoom and the
// enlarged in-game overlay at its default + widest zoom. Checks: no names at overview zoom, names appear close up,
// no two labels (place / blip / district) overlap at any zoom, the legend lists the badges, no errors.
//   node tools/harness.mjs tests/harness/minimap_icons.js --mobile --seconds 600 --name mm_icons_land
//   node tools/harness.mjs tests/harness/minimap_icons.js --mobile --portrait --seconds 600 --name mm_icons_port
//   node tools/harness.mjs tests/harness/minimap_icons.js --seconds 600 --name mm_icons_desk
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, closeMenus } = Q;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
game.flow.newGame(); await run(3);
for (let i = 0; i < 20 && (game.missions.active || game.mode !== 'play'); i++) { if (game.missions.active) game.missions.abort(); closeMenus(); if (game.mode === 'cutscene') game.setMode('play'); await run(0.5); }
await run(1);
const mm = game.ui.hud.minimap;
const blips = game.ui.blips.list;
R.notes.blips = { total: blips.length, missionStarts: blips.filter((b) => b.tag === 'mission-start').length, activity: blips.filter((b) => b.tag === 'activity').length };

function overlaps(rects) {
  const bad = [];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) bad.push(a.text + ' × ' + b.text);
  }
  return bad;
}
async function view(map, label, z, x, zz, wait = 700) {
  map.view(z, x, zz);
  await sleep(wait); await run(0.2); await sleep(150);
  const rects = map.labelRects();
  const places = rects.filter((r) => !r.district).length, districts = rects.length - places;
  const bad = overlaps(rects);
  R.notes[label] = { zoom: +map.zoom.toFixed(3), badges: map.badgesShown, labels: places, districts, overlaps: bad.length };
  check(label + ': no overlapping text', bad.length === 0, bad.slice(0, 5));
  await shot(label);
  return { places, districts };
}

// ---- pause-menu full map
game.ui.menus.showMap(); await run(0.1); await sleep(800);
const full = mm.fullMap;
check('full map open', mm.fullMapOpen);
full.debug = true;
const lz = full.labelZoom, kf = full.fitZoom;
R.notes.full = { fit: +kf.toFixed(3), labelZoom: lz.map((v) => +v.toFixed(3)) };
const legend = document.querySelectorAll('.mm-full .mm-legend span');
R.notes.legend = [...legend].map((s) => s.textContent);
check('legend lists place icons', legend.length >= 10, R.notes.legend);
let r = await view(full, 'full_wide', kf * 0.5);
check('wide: no place names', r.places === 0, r);
check('wide: at most 4 district names', r.districts <= 4, r);
full.press(document.querySelector('.mm-full [data-a="legend"]'));     // hide legend for the next shots if it was open
if (document.querySelector('.mm-full .mm-legend.on')) full.press(document.querySelector('.mm-full [data-a="legend"]'));
r = await view(full, 'full_mid', lz[0] * 0.75, 300, 200);
check('mid: no place names', r.places === 0, r);
r = await view(full, 'full_close', lz[1] * 1.6, 650, 600);
check('close: place names shown', r.places > 0, r);
await view(full, 'full_close_besiktas', lz[1] * 1.3, -480, -120);
await view(full, 'full_zoom_max', 3.2, 700, 650);
full.press(document.querySelector('.mm-full [data-a="legend"]'));
await sleep(500); await shot('full_legend');
closeMenus(); await run(0.3);

// ---- in-game enlarged overlay
mm.expandMap(true); await sleep(450); await run(0.3);
const big = mm.bigMap;
big.debug = true;
R.notes.overlayLabelZoom = big.labelZoom.map((v) => +v.toFixed(3));
await view(big, 'overlay_default', big.zoom, undefined, undefined, 400);
await view(big, 'overlay_wide', 0.0001, undefined, undefined, 400);
await view(big, 'overlay_max', 99, 650, 600, 400);
big.press(big.surface.querySelector('[data-a="legend"]'));
await sleep(300); await run(0.2); await shot('overlay_legend');
mm.expandMap(false); await sleep(400); await run(0.3);
await shot('radar');
Q.finish();
