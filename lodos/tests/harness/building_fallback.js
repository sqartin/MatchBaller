// Procedural fallback (no photographic assets) + low quality sanity: same views, numbers.
import { setupBuildings, options } from './building_common.js';
options.noAssets = true;
const s = await setupBuildings();
const out = [];
s.street('eski_carsi'); out.push(await s.shot('fb_old_day', 13)); out.push(await s.shot('fb_old_night', 22));
s.street('liman'); out.push(await s.shot('fb_liman_day', 13));
s.street('merkez', { style: 'tower', ly: 30 }); out.push(await s.shot('fb_merkez_day', 15));
window.__harnessResult = { quality: s.game.quality.name, stats: s.buildings.stats, out, errors: s.game.errors.length };
window.__harnessDone = true;
