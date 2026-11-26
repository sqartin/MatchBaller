// API / lifecycle check: interface shape, anchors, repaint, damage sweep, LOD toggling, dispose + shared-cache survival.
//   node tools/harness.mjs tests/harness/vehmodel_api.js --seconds 60
import { showroom, IDS, VEHICLE_DEFS, THREE } from './vehmodel_common.js';
import { PAINT_COLORS, PAINT_BY_BODY } from '../../src/entities/vehicleModels.js';
const s = await showroom();
const problems = [];
const geoBefore = s.game.renderer.info.memory.geometries;
for (let round = 0; round < 2; round++) {
  const ms = IDS.map((id, i) => s.spawn(id, (i - 5) * 6, 0, 0));
  s.look([0, 12, 40], [0, 0, 0], 50); s.info();
  ms.forEach((m, i) => {
    const def = VEHICLE_DEFS[IDS[i]], id = def.id;
    if (m.wheels.length !== 4) problems.push(id + ' wheels');
    const inLine = !!def.kind;            // bikes: wheels in line at x = 0; boats: empty pivots
    m.wheels.forEach((w, k) => {
      const ex = [inLine ? 0 : (k % 2 ? -1 : 1) * def.track / 2, def.wheelRadius, (k < 2 ? 1 : -1) * def.wheelBase / 2];
      if (w.pivot.parent !== m.group || w.spin.parent !== w.pivot || w.pivot.position.distanceTo(new THREE.Vector3(...ex)) > 1e-6) problems.push(id + ' wheel ' + k);
    });
    const a = m.anchors;
    const ok = (v) => v && v.isVector3 && Number.isFinite(v.x + v.y + v.z);
    const lamps = def.pedal ? 0 : def.kind ? 1 : 2, noExhaust = def.kind === 'boat' || def.id === 'yildirim' || !!def.pedal;   // bicycles: no lamps required, no exhaust   // boats / the EV: no exhaust
    if (a.headlights.length < lamps || a.taillights.length < lamps || !a.headlights.every(ok) || !a.taillights.every(ok) || (!noExhaust && !a.exhaust.length) || !a.exhaust.every(ok) || !ok(a.engine)) problems.push(id + ' anchors');
    if (lamps === 2 && !(a.headlights[0].x > 0 && a.headlights[1].x < 0 && a.headlights[0].z > 0 && a.taillights[0].x > 0 && a.taillights[0].z < 0)) problems.push(id + ' anchor sides');
    if (lamps === 1 && a.headlights.length && a.taillights.length && !(a.headlights[0].z > 0 && a.taillights[0].z < 0)) problems.push(id + ' anchor ends');
    if (((def.livery === 'police') !== !!a.siren) && !['ambulans', 'itfaiye'].includes(def.id)) problems.push(id + ' siren anchor');
    for (const d of [0, 0.2, 0.35, 0.5, 0.7, 1, 0.4, 0, NaN]) { m.setDamage(d); m.setLights({ head: 1, brake: 1, reverse: 1, indicatorL: 1, indicatorR: 1, siren: true, time: 1.23 }); }
    m.setLights({}); m.setLights(null); m.setColor(PAINT_COLORS[i % PAINT_COLORS.length]); m.setColor(undefined);
    m.setLOD(1); m.setLOD(0); m.setLOD(1);
  });
  s.info();
  ms.forEach((m) => { m.setDamage(0.8); });
  s.info();
  ms.forEach((m) => { m.dispose(); m.dispose(); m.setLights({ head: 1 }); m.setDamage(1); m.setColor(0); m.setLOD(0); });
  s.info();
}
const geoAfter = s.game.renderer.info.memory.geometries;
window.__harnessResult = { problems, geoBefore, geoAfter, palette: PAINT_COLORS.length, bodies: Object.keys(PAINT_BY_BODY).length, errors: s.game.errors.length };
window.__harnessDone = true;
