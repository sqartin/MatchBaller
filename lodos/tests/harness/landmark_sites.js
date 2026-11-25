// The third enlargement's sites: Lodos Havalimanı (runway paint, approach lights, apron, terminal area, control tower,
// fence + cargo gate) and Poyraz Askeri Bölgesi (fence with razor wire + warning signs, gate checkpoint, watchtowers,
// helipad, motor pool, firing range). Physics + sky + terrain + landmarks (no buildings / props).
//   node tools/harness.mjs tests/harness/landmark_sites.js --seconds 300 --shots 0
import { bootTerrain } from './terrain_common.js';
import { createLandmarks } from '../../src/world/landmarks.js';
const { game, data, shot: shot0 } = await bootTerrain();
game.quality = { ...game.quality, drawDistance: 3000 };
const lm = createLandmarks(game, data); lm.init();
const L = data.layout, out = { initMs: lm.initMs, stats: lm.stats, shots: {} };
const S = async (label, hour, pos, look) => { game.sky.setTime(hour); lm.update(0.016); game.world.terrain.update(); out.shots[label] = await shot0(label, pos, look, 60); };
const ap = L.airports[0], rw = ap.runway, mb = L.militaryBases[0];
await S('airport_aerial', 15, [rw.ax - 150, 220, rw.az + 420], [(rw.ax + rw.bx) / 2, 0, rw.az - 60]);
await S('runway_threshold', 11, [rw.ax - 120, 14, rw.az], [rw.ax + 300, 0, rw.az]);
await S('runway_night', 21.5, [rw.bx + 260, 30, rw.az + 40], [rw.ax + 400, 0, rw.az]);
await S('tower_apron', 16, [ap.tower.x + 120, 25, ap.tower.z + 160], [ap.tower.x - 40, 20, ap.tower.z]);
await S('cargo_gate', 12, [ap.gate.x + 30, 8, ap.gate.z - 50], [ap.gate.x, 3, ap.gate.z]);
await S('base_aerial', 14, [mb.gate.x - 220, 180, mb.gate.z + 300], [mb.gate.x + 330, 0, mb.gate.z]);
await S('base_gate', 10, [mb.gate.x - 60, 6, mb.gate.z + 14], [mb.gate.x + 10, 3, mb.gate.z]);
const sg = mb.signs[2];
await S('base_fence_sign', 13, [sg.x + Math.sin(sg.yaw) * 10, 2.5, sg.z + Math.cos(sg.yaw) * 10], [sg.x, 1.8, sg.z]);
await S('base_night', 21.5, [mb.gate.x - 120, 40, mb.gate.z - 200], [mb.gate.x + 200, 0, mb.gate.z]);
out.errors = game.errors.map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 300));
window.__harnessResult = out; window.__harnessDone = true;
