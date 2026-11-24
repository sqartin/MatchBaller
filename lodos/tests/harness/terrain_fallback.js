// Procedural-texture fallback (game.assets.available === false): init time + a few looks.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, layout, shot } = await bootTerrain({}, { noAssets: true });
const sig = layout.nodes.find((n) => n.signal && n.edges.length === 4 && layout.districtAt(n.x, n.z).id === 'merkez' && n.x > -60);
const rows = [];
rows.push(await shot('junction', [sig.x - 22, 6, sig.z + 26], [sig.x, 0, sig.z]));
rows.push(await shot('oldtown', [-300, 14, 392], [-296, 0, 350]));
rows.push(await shot('beach', [-585, 5, 110], [-618, -0.5, 60]));
rows.push(await shot('park', [100, 12, 160], [100, 0, 105]));
window.__harnessResult = { stats: terrain.stats, rows };
window.__harnessDone = true;
