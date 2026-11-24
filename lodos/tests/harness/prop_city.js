// Props in the real layout: boulevard day / night, signalled junction over time, promenade, parks, port; metrics.
import { bootCity } from './prop_common.js';
const noAssets = new URLSearchParams(location.search).has('noassets') || window.__NO_ASSETS;
const { game, world, view, shot, cost } = await bootCity(['props'], {}, { noAssets: !!noAssets });
const props = world.props, L = world.layout, out = { initMs: props.initMs, timing: props.timing, usesModels: props.usesModels, counts: props.counts, shots: {} };
const mid = (e) => [(e.ax + e.bx) / 2, (e.az + e.bz) / 2];
const along = (e, back, up, side = 0) => { const [mx, mz] = mid(e); return [[mx - e.dirX * back - e.dirZ * side, up, mz - e.dirZ * back + e.dirX * side], [mx + e.dirX * 20, 1.5, mz + e.dirZ * 20]]; };
const S = async (label, hour) => { out.shots[label] = { ...(await shot(label, hour)), ...props.stats }; };

const av = L.edges.filter((e) => e.kind === 'avenue' && e.district === 'merkez' && e.length > 110).sort((a, b) => b.length - a.length)[0];
view(...along(av, 45, 5, 5)); await S('avenue_day', 13); await S('avenue_night', 22.5);
view(...along(av, 8, 2.2, av.width / 2 + 2)); await S('avenue_sidewalk', 16);
const bl = L.edges.filter((e) => e.kind === 'boulevard').sort((a, b) => b.length - a.length)[0];
view(...along(bl, 40, 6, 6)); await S('boulevard_day', 10); await S('boulevard_night', 21.5);
const st = L.edges.filter((e) => e.kind === 'street' && e.district === 'eski_carsi' && e.length > 70)[3];
view(...along(st, 30, 3.5, 2)); await S('oldtown_street', 17.5);
const sy = L.edges.filter((e) => e.kind === 'service' && e.length > 80)[2];
view(...along(sy, 25, 3, 3)); await S('service_port', 11);
// signalled junction over time
const sig = L.signals.find((s) => L.nodes[s.node].edges.length === 4 && L.nodes[s.node].edges.every((id) => L.edges[id].kind === 'avenue')) || L.signals[0];
const n = L.nodes[sig.node], arm = L.edges[n.edges[0]], ux = arm.a === n.id ? arm.dirX : -arm.dirX, uz = arm.a === n.id ? arm.dirZ : -arm.dirZ;
view([n.x + ux * 34 + uz * 3, 3.2, n.z + uz * 34 - ux * 3], [n.x, 3.5, n.z]);
out.signal = { cycle: sig.cycle, states: [] };
for (const t of [0, sig.green[0] - 1, sig.green[0] + 1, sig.green[0] + sig.yellow + sig.allRed + 2]) {
  const dt = ((t - sig.offset - game.time.elapsed) % sig.cycle + sig.cycle) % sig.cycle;
  game.advance(dt + 0.3);
  out.signal.states.push(n.edges.map((id) => world.nav.signalState(n.id, id, game.time.elapsed)).join(','));
  await S('junction_t' + Math.round(t), t > 20 ? 21 : 15);
}
// promenade, beach, parks, plaza, scrapyard, road end
const z0 = 180, px = L.areas.find((a) => a.id === 'promenade');
const { inlandX } = await import('../../src/world/layoutCoast.js');
view([inlandX(z0, 38), 2.6, z0 - 30], [inlandX(z0 + 40, 36), 1.5, z0 + 40]); await S('promenade_day', 15.5); await S('promenade_night', 21);
view([inlandX(z0, 10), 7, z0 - 40], [inlandX(z0 + 30, 30), 0, z0 + 30]); await S('beach', 12);
const park = L.areas.find((a) => a.id === 'park_korfez'); view([park.x - 60, 14, park.z - 50], [park.x, 0, park.z]); await S('park', 14);
const plz = L.areas.find((a) => a.id === 'plaza_saat'); view([plz.x - 30, 9, plz.z + 34], [plz.x, 1, plz.z]); await S('plaza_saat', 18.5);
const pm = L.areas.find((a) => a.id === 'plaza_merkez'); view([pm.x - 20, 5, pm.z + 22], [pm.x, 1, pm.z]); await S('plaza_merkez', 11);
const sc = L.areas.find((a) => a.id === 'scrapyard'); view([sc.x - 40, 8, sc.z + 20], [sc.x, 0, sc.z]); await S('scrapyard', 16);
const end = L.nodes.find((q) => q.end === 'barrier'), ee = L.edges[end.edges[0]], inw = ee.a === end.id ? 1 : -1;
view([end.x + ee.dirX * inw * 22 + 3, 3, end.z + ee.dirZ * inw * 22], [end.x, 0.5, end.z]); await S('road_end', 9);
const ex = L.edges.filter((e) => e.kind === 'expressway').sort((a, b) => b.length - a.length)[0];
view(...along(ex, 120, 9, 8)); await S('expressway_night', 23);
const ya = L.edges.filter((e) => e.district === 'yamaclar' && e.kind === 'street' && e.length > 80)[2];
view(...along(ya, 40, 12, 10)); await S('yamaclar', 8.5);
// atlas props close up: billboard, bus stop + sign + poster, stop sign
const bb = L.landmarks.find((q) => q.type === 'billboard'); view([bb.x + Math.sin(bb.yaw) * 30 + 6, 6, bb.z + Math.cos(bb.yaw) * 30], [bb.x, 10, bb.z]); await S('billboard_day', 12); await S('billboard_night', 22);
const bs = props.find('busStop', -140, 10, 2000); if (bs) { const yw = bs.yaw; view([bs.x + Math.sin(yw) * 7 + Math.cos(yw) * 3, 2, bs.z + Math.cos(yw) * 7 - Math.sin(yw) * 3], [bs.x, 1.4, bs.z]); await S('bus_stop', 14); }
const sg = props.find('sign', -300, 350, 2000); if (sg) { const yw = sg.yaw; view([sg.x + Math.sin(yw) * 5, 2, sg.z + Math.cos(yw) * 5], [sg.x, 2.2, sg.z]); await S('sign_front', 14); view([sg.x - Math.sin(yw) * 5, 2, sg.z - Math.cos(yw) * 5], [sg.x, 2.2, sg.z]); await S('sign_back', 14); }
view(...along(av, 45, 5, 5));
out.updateMs = cost(300);
// moving camera: includes window refills
const t0 = performance.now(); for (let i = 0; i < 300; i++) { game.camera.position.x += 0.6; world.update(1 / 60); } out.updateMovingMs = +((performance.now() - t0) / 300).toFixed(4);
try { const n0 = game.scene.children.length, b0 = game.physics.world.bodies.length; props.dispose(); out.dispose = { removedObjects: n0 - game.scene.children.length, removedBodies: b0 - game.physics.world.bodies.length }; } catch (err) { out.dispose = String(err && err.stack).slice(0, 300); }
out.errors = game.errors.map((e) => String(e.error || e.message || JSON.stringify(e)).slice(0, 200));
window.__harnessResult = out; window.__harnessDone = true;
