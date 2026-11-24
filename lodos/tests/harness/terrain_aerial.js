// Aerial overview of the whole city, the Boğaz Köprüsü, both shores, the Haliç and Kadıköy + init metrics.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, shot } = await bootTerrain();
const rows = [];
game.quality = { ...game.quality, drawDistance: 4000 }; terrain.update(1);
rows.push(await shot('city', [0, 1100, 1100], [0, 0, 60], 70));
rows.push(await shot('bridge_aerial', [-40, 160, -120], [-40, 10, -440], 60));
rows.push(await shot('bridge_ramp_eu', [-560, 70, -340], [-640, 5, -440], 60));
rows.push(await shot('avrupa_shore', [-80, 140, -150], [-260, 0, -150], 60));
rows.push(await shot('halic', [-200, 200, 420], [-420, 0, 200], 60));
rows.push(await shot('peninsula', [-300, 260, 820], [-450, 0, 420], 60));
rows.push(await shot('uskudar', [60, 180, -60], [280, 0, -40], 60));
rows.push(await shot('kadikoy_moda', [180, 200, 820], [420, 0, 580], 60));
window.__harnessResult = { stats: terrain.stats, rows, errors: game.errors.map((e) => String(e.error || e.message || e)).slice(0, 5), warnings: game.world.layout.warnings };
window.__harnessDone = true;
