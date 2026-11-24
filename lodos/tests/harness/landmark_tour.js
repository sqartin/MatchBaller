// İstanbul landmarks by day and by night: the Boğaz Köprüsü (aerial + deck level), the mosque skyline across the water,
// Sultanahmet / Süleymaniye close, Galata Kulesi, Kız Kulesi, the TV tower, ferries, Kapalıçarşı, port cranes + metrics.
// Boots physics + sky + terrain (terrain_common.js) and the landmarks system on top (no buildings / props).
import { bootTerrain } from './terrain_common.js';
import { createLandmarks } from '../../src/world/landmarks.js';
const { game, data, view: view0, shot: shot0 } = await bootTerrain();
game.quality = { ...game.quality, drawDistance: 3000 };
const lm = createLandmarks(game, data); lm.init();
const L = data.layout, out = { initMs: lm.initMs, stats: lm.stats, shots: {} };
let cam = null;
const view = (pos, look) => { cam = [pos, look]; };
const shot = async (label, hour) => { game.sky.setTime(hour); lm.update(0.016); game.world.terrain.update(); return shot0(label, cam[0], cam[1], 60); };
const cost = (n) => { const t0 = performance.now(); for (let i = 0; i < n; i++) lm.update(1 / 60); return +((performance.now() - t0) / n).toFixed(4); };
const of = (t, k) => L.landmarks.find((l) => l.type === t && (!k || l.key === k));
const S = async (label, hour) => { out.shots[label] = await shot(label, hour); };
void view0;
const br = L.bridges[0];
view([br.xm + 60, 70, br.z + 330], [br.xm, 25, br.z]); await S('bridge_day', 15); await S('bridge_night', 21.5);
view([br.towers[0].x + 40, 32, br.z + 40], [br.xm, 30, br.z]); await S('bridge_deck_level', 11);
view([br.towers[1].x + 70, 6, br.z - 60], [br.towers[1].x, 40, br.z]); await S('bridge_tower_shore', 17.5);
view([330, 30, 150], [-380, 40, 400]); await S('skyline_from_uskudar', 17.2); await S('skyline_night', 21);
let l = of('mosque', 'sultanahmet'); view([l.x + 70, 30, l.z + 90], [l.x, 25, l.z]); await S('sultanahmet_day', 12); await S('sultanahmet_night', 22);
l = of('mosque', 'ortakoy'); view([l.x + 50, 12, l.z + 35], [l.x, 10, l.z - 25]); await S('ortakoy_bridge', 18.3);
l = of('galata_tower'); view([l.x + 55, 20, l.z + 60], [l.x, 32, l.z]); await S('galata_day', 10); await S('galata_night', 21.5);
l = of('maiden_tower'); view([l.x + 70, 10, l.z + 40], [l.x, 12, l.z]); await S('maiden_day', 9); await S('maiden_night', 22);
l = of('bazaar'); view([l.x + 60, 30, l.z + 60], [l.x, 6, l.z]); await S('bazaar', 13);
l = of('tv_tower'); view([700, 30, -120], [l.x, 120, l.z]); await S('tv_tower', 16);
const f = lm.objects.ferries && lm.objects.ferries[0];
if (f) { lm.update(40); view([f.position.x + 45, 14, f.position.z + 30], [f.position.x, 3, f.position.z]); await S('ferry', 14); }
const p0 = f ? [f.position.x, f.position.z] : null; lm.update(10); out.ferryMoved = f ? +Math.hypot(f.position.x - p0[0], f.position.z - p0[1]).toFixed(1) : null;
l = L.landmarks.filter((q) => q.type === 'crane')[1]; view([l.x + 95, 22, l.z + 80], [l.x - 5, 22, l.z - 20]); await S('port_cranes', 14);
out.updateMs = cost(300);
try { const n0 = game.scene.children.length, b0 = game.physics.world.bodies.length; lm.dispose(); out.dispose = { removedObjects: n0 - game.scene.children.length, removedBodies: b0 - game.physics.world.bodies.length }; } catch (err) { out.dispose = String(err && err.stack).slice(0, 300); }
out.errors = game.errors.map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 300));
window.__harnessResult = out; window.__harnessDone = true;
