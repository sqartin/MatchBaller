// Close-ups (old town, tower, POI signs) + numbers: draw calls / triangles per view, init time, colliders, far raycast.
import * as THREE from 'three';
import { setupBuildings } from './building_common.js';
const s = await setupBuildings();
const { game, layout } = s;
const out = [], B = layout.buildings;
const poi = (n) => B.find((b) => b.poi === n);
const far = (style) => B.filter((b) => b.style === style).sort((a, b2) => Math.hypot(b2.x, b2.z) - Math.hypot(a.x, a.z))[0];
const shop = B.find((b) => b.style === 'shop' && b.district === 'eski_carsi' && b.floors === 3);
s.front(shop, 9, 1.7, 3, 3.5); out.push(await s.shot('close_shop_day', 11));
out.push(await s.shot('close_shop_night', 22));
const house = B.find((b) => b.style === 'oldtown' && b.floors === 3 && b.roof === 'gable');
s.front(house, 14, 1.7, -4); out.push(await s.shot('close_house_golden', 18.6));
const tower = B.filter((b) => b.style === 'tower').sort((a, b2) => b2.height - a.height)[3];
s.front(tower, 45, 1.7, 14, tower.height * 0.45); out.push(await s.shot('close_tower_day', 15));
s.front(tower, 16, 1.7, 8, 6); out.push(await s.shot('close_tower_lobby_night', 21.5));
s.front(tower, 120, 40, 60, tower.height * 0.7); out.push(await s.shot('towers_night', 22));
for (const [n, dist, h] of [['hospital', 42, 2], ['police_station', 26, 2], ['garage', 22, 1.8], ['respray', 20, 1.8], ['gun_shop', 11, 1.7], ['beach_club', 30, 2], ['warehouse_13', 50, 2], ['marina_workshop', 22, 1.8], ['baron_villa', 30, 2]]) {
  const b = poi(n); s.front(b, dist, h, n === 'police_station' ? 0 : dist * 0.25);
  out.push(await s.shot('poi_' + n + '_day', 16.5));
  if (n !== 'baron_villa') out.push(await s.shot('poi_' + n + '_night', 22));
}
// raycast against a building far from the origin
const fb = far('warehouse'), nx = Math.sin(fb.yaw), nz = Math.cos(fb.yaw);
const from = new THREE.Vector3(fb.x + nx * (fb.d / 2 + 30), 3, fb.z + nz * (fb.d / 2 + 30)), to = new THREE.Vector3(fb.x, 3, fb.z);
const hit = game.physics.raycast(from, to, { mask: game.physics.groups.STATIC });
const ray = hit ? { building: [fb.x, fb.z], distance: +hit.distance.toFixed(3), expected: 30, normalDotFront: +(hit.normal.x * nx + hit.normal.z * nz).toFixed(3) } : null;
// rotated building: ray along its local X must hit at w/2
const rb = B.filter((b) => Math.abs(Math.sin(2 * b.yaw)) > 0.5).sort((a, b2) => Math.hypot(b2.x, b2.z) - Math.hypot(a.x, a.z))[0];
const tx = Math.cos(rb.yaw), tz = -Math.sin(rb.yaw);
const hit2 = game.physics.raycast(new THREE.Vector3(rb.x + tx * (rb.w / 2 + 20), 2, rb.z + tz * (rb.w / 2 + 20)), new THREE.Vector3(rb.x, 2, rb.z), { mask: game.physics.groups.STATIC });
const ray2 = hit2 ? { yaw: rb.yaw, distance: +hit2.distance.toFixed(3), expected: 20 } : null;
window.__harnessResult = { quality: game.quality.name, stats: s.buildings.stats, colliders: game.physics.world.bodies.length - game.world.bodiesBefore, ray, ray2, out, errors: game.errors.map((e) => e.system + ':' + e.message).slice(0, 5) };
window.__harnessDone = true;
