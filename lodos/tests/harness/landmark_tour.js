// Every landmark by day and by night, clock check, wheel rotation, metrics.
import { bootCity } from './prop_common.js';
const { game, world, view, shot, cost } = await bootCity(['landmarks']);
const lm = world.landmarks, L = world.layout, out = { initMs: lm.initMs, stats: lm.stats, shots: {} };
const of = (t) => L.landmarks.find((l) => l.type === t);
const S = async (label, hour) => { out.shots[label] = await shot(label, hour); };
const around = (l, dist, h, ang, lookY) => view([l.x + Math.sin(ang) * dist, h, l.z + Math.cos(ang) * dist], [l.x, lookY, l.z]);
let l = of('lighthouse'); around(l, 62, 9, 1.2, 15); await S('lighthouse_day', 11); await S('lighthouse_night', 22); game.advance(2.2); await S('lighthouse_night2', 22);
l = of('clock_tower'); around(l, 40, 6, 0.5, 14); await S('clock_day_0915', 9.25); await S('clock_night_2140', 21.667);
view([l.x + 6, 14, l.z + 14], [l.x, 19.6, l.z]); await S('clock_close_1500', 15);
l = of('ferris_wheel'); around(l, 75, 8, l.yaw + Math.PI + 0.35, 22); await S('ferris_day', 16); const a0 = lm.objects.wheel.rotation.z; game.advance(6); out.wheelDelta = +(lm.objects.wheel.rotation.z - a0).toFixed(3); await S('ferris_night', 21.5);
l = L.landmarks.filter((q) => q.type === 'crane')[1]; view([l.x + 95, 22, l.z + 80], [l.x - 5, 22, l.z - 20]); await S('port_cranes_day', 14); await S('port_cranes_night', 23);
const yard = L.areas.find((a) => a.id === 'yard_b'); view([yard.x + 60, 16, yard.z + 70], [yard.x, 2, yard.z]); await S('containers', 10);
view([yard.x - 10, 2, yard.z + 5], [yard.x - 60, 3, yard.z - 10]); await S('containers_street', 17);
l = of('radio_tower'); around(l, 70, 12, 3.9, 42); await S('radio_day', 12); await S('radio_night', 22);
l = of('oil_tank'); view([720 - 20, 14, -690 + 95], [720, 6, -690]); await S('tanks', 15);
l = of('stadium'); view([l.x - 120, 50, l.z + 110], [l.x, 6, l.z]); await S('stadium_day', 13); await S('stadium_night', 21);
view([l.x - 105, 4, l.z + 10], [l.x, 14, l.z]); await S('stadium_street', 17);
l = of('fountain'); around(l, 17, 5, 0.8, 2); await S('fountain', 12);
l = of('gate'); view([l.x + 26, 4, l.z + 5], [l.x, 4, l.z]); await S('gate_day', 9); await S('gate_night', 22);
const br = L.decks.find((d) => d.type === 'bridge'); view([br.x + 150, 7, br.z + 55], [br.x - 20, 10, br.z]); await S('bridge_day', 17.5); await S('bridge_night', 21);
view([br.x + 128, 2.4, br.z], [br.x, 6, br.z]); await S('bridge_drive', 12);
const j = L.decks.find((d) => d.type === 'jetty'); view([j.x + 50, 9, j.z - 34], [j.x, 1, j.z + 12]); await S('marina', 16); await S('marina_night', 21.5);
const fh = L.decks.find((d) => d.id === 'ferry_head'); view([fh.x + 70, 10, fh.z + 55], [fh.x - 12, 4, fh.z - 6]); await S('ferry', 10); await S('ferry_night', 22);
view([-560, 30, 150], [-800, 10, 40]); await S('bay_overview', 18.8);
out.updateMs = cost(300);
try { const n0 = game.scene.children.length, b0 = game.physics.world.bodies.length; lm.dispose(); out.dispose = { removedObjects: n0 - game.scene.children.length, removedBodies: b0 - game.physics.world.bodies.length }; } catch (err) { out.dispose = String(err && err.stack).slice(0, 300); }
out.errors = game.errors.map((e) => String(e.error && e.error.stack || e.message || JSON.stringify(e)).slice(0, 300));
window.__harnessResult = out; window.__harnessDone = true;
