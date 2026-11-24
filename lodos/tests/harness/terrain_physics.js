// Physics checks: ray probes against the colliders, a dropped box, a real vehicle over a kerb, along the bridge and down the beach.
import * as THREE from 'three';
import { bootTerrain } from './terrain_common.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { inlandX } from '../../src/world/layoutCoast.js';
const { game, terrain, layout, data, shot } = await bootTerrain({ vehicles: createVehicles });
const P = game.physics, r2 = (v) => +v.toFixed(3);
const probe = (x, z) => { const h = P.raycast({ x, y: 30, z }, { x, y: -30, z }, { mask: P.groups.STATIC }); return h ? r2(h.point.y) : null; };
const out = { stats: terrain.stats };
// 1. ray probes
const e = layout.edges.find((q) => q.kind === 'street' && q.sidewalk >= 2.5 && q.length > 90 && q.district === 'merkez');
const mid = (s, lat) => [e.ax + e.dirX * s - e.dirZ * lat, e.az + e.dirZ * s + e.dirX * lat];
const m0 = mid(e.length / 2, 0), m1 = mid(e.length / 2, e.width / 2 + 1.2), m2 = mid(e.length / 2, -(e.width / 2 + 1.2));
out.probes = { road: probe(...m0), walkR: probe(...m1), walkL: probe(...m2), bridge: probe(-700, 60), seaBed: probe(-1000, -300), island: probe(-890, 60), pier: probe(-800, 325.5), quay: probe(-700, -560), portWater: probe(-730, -560) };
let maxErr = 0, worst = null, n = 0;
for (let z = -330; z <= 580; z += 13) for (const u of [-40, -20, -10, 0, 6, 15, 30, 44]) {
  const x = inlandX(z, -u); if (data.layout.surfaceAt(x, z) === 'asphalt' || data.heightAt(x, z) === 0 && u > -14) continue;
  const y = probe(x, z), want = u < -30 ? null : data.heightAt(x, z); if (want === null || y === null) continue;
  const err = Math.abs(y - want); n++; if (err > maxErr) { maxErr = err; worst = [r2(x), z, u, y, r2(want)]; }
}
out.beach = { samples: n, maxErr: r2(maxErr), worst };
// 2. dropped box
const box = new P.CANNON.Body({ mass: 50, shape: new P.CANNON.Box(new P.CANNON.Vec3(0.5, 0.5, 0.5)) });
box.position.set(m0[0], 3, m0[1]); box.collisionFilterGroup = P.groups.PROP; box.collisionFilterMask = P.masks.PROP; P.addBody(box);
game.advance(3);
out.box = { y: r2(box.position.y) };
// 3. vehicle: settle on the road, then cross the kerb at a right angle
const V = game.vehicles;
const yawOf = (dx, dz) => Math.atan2(dx, dz);
const car = V.spawn('sedan', { position: [m0[0] + e.dirX * 8, 0.8, m0[1] + e.dirZ * 8], yaw: yawOf(-e.dirZ, e.dirX) });
game.advance(1.5);
const rest = car.position.y;
let maxY = -9, minY = 9;
car.controls.throttle = 0.6;
for (let i = 0; i < 40; i++) { game.advance(0.1); maxY = Math.max(maxY, car.position.y); minY = Math.min(minY, car.position.y); }
const lat = (car.position.x - e.ax) * -e.dirZ + (car.position.z - e.az) * e.dirX;
out.kerb = { restY: r2(rest), maxY: r2(maxY), endLateral: r2(lat), kerbAt: e.width / 2, climbed: lat > e.width / 2 + 1.5, wheelsOnGround: car.wheelsOnGround };
await shot('kerb_car', [car.position.x + 6, 2.5, car.position.z + 6], [car.position.x, 0.5, car.position.z]);
// 4. bridge run, east → west
car.controls.throttle = 0; car.teleport(-560, 0.8, 58.3, -Math.PI / 2); game.advance(1);
car.controls.throttle = 1; let by = [9, -9], bz = [999, -999];
for (let i = 0; i < 140; i++) { game.advance(0.1); by = [Math.min(by[0], car.position.y), Math.max(by[1], car.position.y)]; bz = [Math.min(bz[0], car.position.z), Math.max(bz[1], car.position.z)]; if (car.position.x < -840) break; }
out.bridge = { endX: r2(car.position.x), yRange: by.map(r2), zRange: bz.map(r2), speed: r2(car.speed) };
await shot('bridge_car', [car.position.x + 9, 3, car.position.z + 5], [car.position.x, 0.6, car.position.z]);
// 5. down the beach into the sea
car.controls.throttle = 0; const bx = inlandX(250, 26); car.teleport(bx, 0.9, 250, -Math.PI / 2); game.advance(1);
car.controls.throttle = 0.5; const track = [];
for (let i = 0; i < 60; i++) { game.advance(0.1); if (i % 6 === 0) track.push([r2(car.position.x), r2(car.position.y), r2(data.heightAt(car.position.x, car.position.z))]); }
out.beachDrive = track;
await shot('beach_car', [car.position.x + 10, 3, car.position.z + 8], [car.position.x, 0, car.position.z]);
out.errors = game.errors.map((x) => String(x.error || x.message || JSON.stringify(x))).slice(0, 4);
window.__harnessResult = out;
window.__harnessDone = true;
