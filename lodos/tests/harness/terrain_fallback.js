// Procedural-texture fallback (game.assets.available === false): init time + a few looks.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, layout, shot } = await bootTerrain({}, { noAssets: true });
const sig = layout.nodes.find((n) => n.signal && n.edges.length === 4 && layout.districtAt(n.x, n.z).id === 'merkez' && n.x > -60);
const rows = [];
rows.push(await shot('junction', [sig.x - 22, 6, sig.z + 26], [sig.x, 0, sig.z]));
rows.push(await shot('oldtown', [-380, 14, 330], [-420, 0, 290]));
rows.push(await shot('beach', [430, 6, 660], [340, -0.5, 640]));
rows.push(await shot('park', [-200, 12, 440], [-248, 0, 410]));
window.__harnessResult = { stats: terrain.stats, rows };
window.__harnessDone = true;
