// Physics checks: ray probes against the colliders, a dropped box, a real vehicle over a kerb, a real vehicle over the
// Boğaz Köprüsü at 120 km/h in both directions (lane keeping + speed hold), and down the Moda beach into the sea.
import { bootTerrain } from './terrain_common.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { inlandX } from '../../src/world/layoutCoast.js';
const { game, terrain, layout, data, shot } = await bootTerrain({ vehicles: createVehicles });
const P = game.physics, r2 = (v) => +(+v).toFixed(3);
const probe = (x, z, top = 60) => { const h = P.raycast({ x, y: top, z }, { x, y: -30, z }, { mask: P.groups.STATIC }); return h ? r2(h.point.y) : null; };
const out = { stats: terrain.stats };
const br = layout.bridges[0];
// 1. ray probes
const e = layout.edges.find((q) => q.kind === 'street' && q.sidewalk >= 2.5 && q.length > 90 && q.district === 'merkez');
const mid = (s, lat) => [e.ax + e.dirX * s - e.dirZ * lat, e.az + e.dirZ * s + e.dirX * lat];
const m0 = mid(e.length / 2, 0), m1 = mid(e.length / 2, e.width / 2 + 1.2);
const lh = layout.poi('lighthouse'), fp = layout.poi('ferry_pier');
out.probes = {
  road: probe(...m0), walk: probe(...m1), seaBed: probe(0, 300), islet: probe(112, 40), causeway: probe(lh.x, lh.z), pier: probe(fp.x, fp.z),
  quayEU: probe(-300, -150), waterEU: probe(-190, -150), bridgeMid: [probe(br.xm, br.z), r2(data.heightAt(br.xm, br.z))],
  rampW: [probe(-600, br.z - 4), r2(data.heightAt(-600, br.z - 4))], rampE: [probe(560, br.z + 4), r2(data.heightAt(560, br.z + 4))],
  underViaduct: probe(-400, br.z + 12, 10),
};
let maxErr = 0, worst = null, n = 0;
for (let x = br.ax + 2; x < br.bx - 2; x += 7) for (const lat of [-11, -4, 4, 11]) {
  const z = br.z + lat, y = probe(x, z), want = data.heightAt(x, z); n++;
  const err = y === null ? 99 : Math.abs(y - want); if (err > maxErr) { maxErr = err; worst = [r2(x), r2(z), y, r2(want)]; }
}
out.deck = { samples: n, maxErr: r2(maxErr), worst };
// 2. dropped box
const box = new P.CANNON.Body({ mass: 50, shape: new P.CANNON.Box(new P.CANNON.Vec3(0.5, 0.5, 0.5)) });
box.position.set(m0[0], 3, m0[1]); box.collisionFilterGroup = P.groups.PROP; box.collisionFilterMask = P.masks.PROP; P.addBody(box);
game.advance(3);
out.box = { y: r2(box.position.y) };
// 3. vehicle: settle on the road, then cross the kerb at a right angle
const V = game.vehicles;
const car = V.spawn('sedan', { position: [m0[0] + e.dirX * 8, 0.8, m0[1] + e.dirZ * 8], yaw: Math.atan2(-e.dirZ, e.dirX) });
game.advance(1.5);
const rest = car.position.y;
let maxY = -9;
car.controls.throttle = 0.6;
for (let i = 0; i < 40; i++) { game.advance(0.1); maxY = Math.max(maxY, car.position.y); }
const lat = (car.position.x - e.ax) * -e.dirZ + (car.position.z - e.az) * e.dirX;
out.kerb = { restY: r2(rest), maxY: r2(maxY), endLateral: r2(lat), kerbAt: e.width / 2, climbed: lat > e.width / 2 + 1.5 };
// 4. Boğaz Köprüsü, both directions at 120 km/h: speed hold + lane keeping on the right-hand middle lane
const drive = async (dir, label) => {
  const ex = layout.edges.find((q) => q.kind === 'expressway' && q.ya === 0 && q.yb === 0 && Math.abs(q.az - br.z) < 1 && (dir > 0 ? q.bx <= br.ax + 1 && q.ax < -900 : q.ax >= br.bx - 1 && q.bx > 900));
  const laneZ = br.z + dir * (ex.median / 2 + 1.5 * ex.laneWidth);        // right of travel: eastbound → +z
  const x0 = dir > 0 ? -1050 : 1000;
  car.controls.throttle = 0; car.controls.brake = 0; car.controls.steer = 0;
  car.teleport(x0, 0.9, laneZ, dir > 0 ? Math.PI / 2 : -Math.PI / 2); game.advance(1);
  const rec = { minClear: 9, maxDy: 0, maxSpeed: 0, speedOnDeck: [], yMax: -9, airborne: 0, lateralMax: 0, ok: true };
  let prevY = car.position.y;
  for (let i = 0; i < 1200; i++) {
    const v = car.speed, want = 33.3;
    car.controls.throttle = v < want - 0.5 ? 1 : v < want ? 0.4 : 0;
    car.controls.brake = v > want + 1.5 ? 0.3 : 0;
    const latErr = (car.position.z - laneZ) * dir, yawErr = Math.atan2(Math.sin(car.yaw - (dir > 0 ? Math.PI / 2 : -Math.PI / 2)), Math.cos(car.yaw - (dir > 0 ? Math.PI / 2 : -Math.PI / 2)));
    car.controls.steer = Math.max(-1, Math.min(1, -latErr * 0.06 + yawErr * 1.2));
    game.advance(1 / 30);
    const x = car.position.x, y = car.position.y, g = data.heightAt(x, car.position.z);
    rec.maxSpeed = Math.max(rec.maxSpeed, v); rec.yMax = Math.max(rec.yMax, y);
    rec.maxDy = Math.max(rec.maxDy, Math.abs(y - prevY)); prevY = y;
    if (x > br.ax && x < br.bx) { rec.minClear = Math.min(rec.minClear, y - g); rec.lateralMax = Math.max(rec.lateralMax, Math.abs(car.position.z - laneZ)); if (car.wheelsOnGround < 2) rec.airborne++; if (i % 90 === 0) rec.speedOnDeck.push(r2(v)); }
    if (y < g - 2 || !(y === y)) { rec.ok = false; break; }
    if (dir > 0 ? x > br.bx + 60 : x < br.ax - 60) break;
    if (i === 520) await shot(label + '_deck', [x - dir * 14, y + 4, car.position.z + dir * 6], [x + dir * 10, y + 1, car.position.z]);
  }
  rec.endX = r2(car.position.x); rec.endY = r2(car.position.y); rec.crossed = dir > 0 ? car.position.x > br.bx : car.position.x < br.ax;
  rec.minClear = r2(rec.minClear); rec.maxDy = r2(rec.maxDy); rec.maxSpeed = r2(rec.maxSpeed); rec.yMax = r2(rec.yMax); rec.lateralMax = r2(rec.lateralMax);
  return rec;
};
out.bridgeEast = await drive(1, 'east');
out.bridgeWest = await drive(-1, 'west');
// 5. down the Moda beach into the sea
car.controls.throttle = 0; car.controls.steer = 0; const bx = inlandX(640, 26); car.teleport(bx, 0.9, 640, -Math.PI / 2); game.advance(1);
car.controls.throttle = 0.5; const track = [];
for (let i = 0; i < 60; i++) { game.advance(0.1); if (i % 6 === 0) track.push([r2(car.position.x), r2(car.position.y), r2(data.heightAt(car.position.x, car.position.z))]); }
out.beachDrive = track;
await shot('beach_car', [car.position.x + 10, 3, car.position.z + 8], [car.position.x, 0, car.position.z]);
out.errors = game.errors.map((x) => String(x.error || x.message || JSON.stringify(x))).slice(0, 4);
window.__harnessResult = out;
window.__harnessDone = true;
