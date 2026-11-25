// Galata Kulesi alone (terrain + landmarks, no buildings): close-ups by day / night + the far (LOD-simplified) mesh check.
import { bootTerrain } from './terrain_common.js';
import { createLandmarks } from '../../src/world/landmarks.js';
const { game, data, shot: shot0 } = await bootTerrain();
game.quality = { ...game.quality, drawDistance: 3000 };
const lm = createLandmarks(game, data); lm.init();
const L = data.layout, out = { stats: lm.stats, shots: {} };
const l = L.landmarks.find((q) => q.type === 'galata_tower'), y = data.heightAt(l.x, l.z);
const S = async (label, hour, p, t) => { game.sky.setTime(hour); lm.update(0.016); game.world.terrain.update(); out.shots[label] = await shot0(label, p, t, 60); };
await S('g_full_day', 15, [l.x + 70, y + 30, l.z + 85], [l.x, y + 33, l.z]);
await S('g_top_day', 10, [l.x + 24, y + 52, l.z + 30], [l.x, y + 54, l.z]);
await S('g_base_day', 10, [l.x + 10, y + 2, l.z + 30], [l.x, y + 14, l.z]);
await S('g_full_night', 21.5, [l.x + 70, y + 30, l.z + 85], [l.x, y + 33, l.z]);
const g = lm.objects.galata; out.tris = g && g.geometry.index ? g.geometry.index.count / 3 : g && g.geometry.attributes.position.count / 3;
out.errors = game.errors.map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 300));
window.__harnessResult = out; window.__harnessDone = true;
