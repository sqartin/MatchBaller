// The enlarged map's new landmarks: the Fatih Sultan Mehmet Köprüsü (aerial, deck level, from the shore), Rumeli Hisarı,
// Anadolu Hisarı, the Fenerbahçe point lighthouse and the Adalar, plus the whole northern Boğaz with both bridges.
// Physics + sky + terrain (terrain_common.js) + landmarks (no buildings / props).
//   node tools/harness.mjs tests/harness/landmark_north.js --seconds 300 --shots 0
import { bootTerrain } from './terrain_common.js';
import { createLandmarks } from '../../src/world/landmarks.js';
const { game, data, shot: shot0 } = await bootTerrain();
game.quality = { ...game.quality, drawDistance: 3000 };
const lm = createLandmarks(game, data); lm.init();
const L = data.layout, out = { initMs: lm.initMs, stats: lm.stats, shots: {} };
const S = async (label, hour, pos, look) => { game.sky.setTime(hour); lm.update(0.016); game.world.terrain.update(); out.shots[label] = await shot0(label, pos, look, 60); };
const br = L.bridges[1], of = (k) => L.landmarks.find((l) => l.type === 'fortress' && l.key === k);
await S('fsm_day', 15, [br.xm + 80, 75, br.z + 360], [br.xm, 25, br.z]);
await S('fsm_deck', 11, [br.towers[0].x + 40, 32, br.z + 40], [br.xm, 30, br.z]);
await S('fsm_night', 21.5, [br.xm - 120, 60, br.z - 380], [br.xm, 25, br.z]);
let f = of('rumeli');
await S('rumeli_hisari', 16, [f.x + 150, 45, f.z + 90], [f.x, 10, f.z]);
await S('rumeli_close', 10, [f.x + 70, 8, f.z + 65], [f.x, 14, f.z]);
f = of('anadolu');
await S('anadolu_hisari', 17, [f.x - 90, 22, f.z + 55], [f.x, 8, f.z]);
const fl = L.landmarks.find((l) => l.name === 'Fenerbahçe Feneri');
await S('fenerbahce', 18.5, [fl.x - 120, 30, fl.z + 90], [fl.x + 40, 8, fl.z - 30]);
await S('adalar', 13, [-560, 60, 760], [-760, 0, 960]);
await S('both_bridges', 14, [40, 260, 120], [0, 0, -900]);
out.errors = game.errors.map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 300));
window.__harnessResult = out; window.__harnessDone = true;
