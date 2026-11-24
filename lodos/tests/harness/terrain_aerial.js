// Aerial overview of the whole city and each district + init metrics.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, shot } = await bootTerrain();
const rows = [];
game.quality = { ...game.quality, drawDistance: 4000 }; terrain.update(1);
rows.push(await shot('city', [-100, 1500, 500], [-100, 0, 20], 60));
rows.push(await shot('merkez', [-60, 330, 250], [-60, 0, -40]));
rows.push(await shot('eski_carsi', [-300, 260, 640], [-300, 0, 380]));
rows.push(await shot('kordon', [-760, 240, 330], [-600, 0, 120]));
rows.push(await shot('liman', [-560, 300, -260], [-560, 0, -560]));
rows.push(await shot('sanayi', [450, 320, -150], [450, 0, -450]));
rows.push(await shot('yamaclar', [600, 320, 760], [600, 0, 420]));
rows.push(await shot('roundabout', [-80, 70, 215], [-80, 0, 150]));
window.__harnessResult = { stats: terrain.stats, rows, errors: game.errors.map((e) => String(e.error || e.message || e)).slice(0, 5), warnings: game.world.layout.warnings };
window.__harnessDone = true;
