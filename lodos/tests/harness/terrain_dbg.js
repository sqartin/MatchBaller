// Debug close-ups.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, layout, shot } = await bootTerrain();
await shot('e', [250, 1.5, 680], [250, 1.5, 760]);
game.sky.ocean.mesh.visible = false;
await shot('e_noocean', [250, 1.5, 680], [250, 1.5, 760]);
game.sky.ocean.mesh.visible = true;
await shot('e2', [250, 1.5, 680], [250, 1.4, 760]);
await shot('e3', [250, 1.5, 681], [250, 1.5, 760]);
await shot('e4', [251, 1.6, 680], [250, 1.5, 760]);
const names = [];
terrain.group.children.forEach((m) => { const s = m.geometry.boundingSphere; if (Math.hypot(s.center.x - 300, s.center.z - 700) < 250) names.push([m.name, Math.round(s.center.x), Math.round(s.center.z), Math.round(s.radius)]); });
window.__harnessResult = { names };
window.__harnessDone = true;
