// Debug close-ups: the east tunnel portal of the Çevre Yolu, with and without the ocean.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, shot } = await bootTerrain();
await shot('e', [1000, 1.5, -442], [1080, 1.5, -442]);
game.sky.ocean.mesh.visible = false;
await shot('e_noocean', [1000, 1.5, -442], [1080, 1.5, -442]);
game.sky.ocean.mesh.visible = true;
const names = [];
terrain.group.children.forEach((m) => { const s = m.geometry.boundingSphere; if (Math.hypot(s.center.x - 1000, s.center.z + 440) < 250) names.push([m.name, Math.round(s.center.x), Math.round(s.center.z), Math.round(s.radius)]); });
window.__harnessResult = { names };
window.__harnessDone = true;
