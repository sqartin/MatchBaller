// Collider audit: walks a probe (the player, teleported with world.streaming.ready when available) to ~40 places that
// together show every visible object class — buildings of every style incl. towers with setbacks, shop fronts, every
// landmark type, piers / quays / portals / beach / parks, all prop kinds — and compares, on a dense grid of vertical
// rays, the DRAWN top surface (THREE raycast against the visible static meshes) with the COLLIDABLE top surface
// (physics.raycast, STATIC | PROP). Per class (= what the visual ray hit):
//   noHit    the drawn surface is > tol above the physics one (you would walk / drive through it)  — overhangs (eaves,
//            balconies, awnings, parasols with free space under them) are skipped: an upward visual ray from the
//            physics surface must not hit anything within 1.9 m; sea-bed and bridge cables are not counted
//   phantom  the physics surface is > tol above the drawn one (an invisible wall / box)
// Plus targeted rays at prop instances (props.find near each probe: vertical at the centre + horizontal at +0.5 m).
//   node tools/harness.mjs tests/harness/collide_audit.js --seconds 1500 --quality medium
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, putFoot, closeMenus } = Q;
const { world, physics } = game;
const L = world.layout;
const G = physics.groups;
const MASK = G.STATIC | G.PROP;
const S = world.streaming;
const rc = new THREE.Raycaster(); rc.far = 200;
const V = new THREE.Vector3(), D = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
const classes = new Map();
const stat = (k) => { let c = classes.get(k); if (!c) classes.set(k, c = { n: 0, noHit: 0, phantom: 0, ex: [] }); return c; };
const lmName = new Map();
{
  const o = world.landmarks && world.landmarks.objects;
  if (o) for (const k in o) { const v = o[k]; for (const m of Array.isArray(v) ? v : [v]) if (m && m.isObject3D) m.traverse((x) => { if (x.isMesh && !lmName.has(x)) lmName.set(x, 'landmark:' + k); }); }
}
function classOf(obj, x, z) {
  if (lmName.has(obj)) return lmName.get(obj);
  let n = obj;
  while (n) {
    if (n.name && /^prop:/.test(n.name)) return n.name.replace(/_\d+$/, '');
    if (n.name === 'terrain') { const s = world.surfaceAt(x, z); return 'terrain:' + (L.isRoad(x, z) ? 'road' : s); }
    if (n.name === 'buildings') { const b = buildingAt(x, z); return 'building:' + (b ? b.style + (b.roof ? '/' + b.roof : '') : 'outside-footprint'); }
    if (/^shopfront|^shop-door/.test(n.name)) return 'shopfront';
    if (/^interior/.test(n.name)) return 'interior';
    n = n.parent;
  }
  const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
  return 'other:' + (obj.name || (m && m.type) || obj.type);
}
function buildingAt(x, z) {
  for (const b of L.buildings) {
    const c = Math.cos(b.yaw || 0), s = Math.sin(b.yaw || 0), dx = x - b.x, dz = z - b.z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    if (Math.abs(lx) <= b.w / 2 + 0.3 && Math.abs(lz) <= b.d / 2 + 0.3) return b;
  }
  return null;
}
const SKIP = /^(sky|ocean|hlod|fx|particles|markers|clouds|rain|weather|decals|skid|lm-far)/i;
function targets() {
  const out = [];
  const visibleChain = (o) => { for (let n = o; n; n = n.parent) { if (!n.visible) return false; if (n === game.scene) return true; } return false; };
  game.scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.isSprite || o.isPoints) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!m || m.transparent || m.blending === THREE.AdditiveBlending || m.depthWrite === false || m.colorWrite === false) return;
    for (let n = o; n; n = n.parent) if (n.name && SKIP.test(n.name)) return;
    if (o.isInstancedMesh && o.count === 0) return;
    // characters / vehicles / player
    for (let n = o; n; n = n.parent) if (n.userData && (n.userData.entity || n.userData.vehicle || n.userData.character)) return;
    if (!visibleChain(o)) return;
    out.push(o);
  });
  return out;
}
function visualTop(list, x, z, from = 120) {
  rc.set(V.set(x, from, z), D.set(0, -1, 0)); rc.far = from + 60;
  const hits = rc.intersectObjects(list, false);
  for (const h of hits) { const m = h.object; if (m.geometry && m.geometry.index === null && m.isInstancedMesh === false && m.geometry.attributes.position.count < 4) continue; return h; }
  return null;
}
function visualUp(list, x, y, z, len) {
  rc.set(V.set(x, y, z), D.set(0, 1, 0)); rc.far = len;
  const hits = rc.intersectObjects(list, false);
  return hits.length ? hits[0] : null;
}
function physTop(x, z, from = 120) {
  const h = physics.raycast(A.set(x, from, z), B.set(x, -30, z), { mask: MASK });
  return h ? h.point.y : -30;
}
async function goTo(x, z) {
  if (S && S.ready) await S.ready(x, z);
  const s = world.findSpawn({ x, z }, { kind: 'foot', min: 0, max: 60 }) || { x, z, yaw: 0 };
  putFoot(s.x, s.z, 0);
  game.camera.position.set(x, 60, z + 40); game.camera.lookAt(x, 0, z);
  await run(0.6);
  game.camera.position.set(x, 60, z + 40); game.camera.lookAt(x, 0, z);
  world.props && world.props.refresh && world.props.refresh();
  game.lod && game.lod.lateUpdate && game.lod.lateUpdate(0);
}
const probes = [];
const addP = (label, x, z, half = 26) => { if (Number.isFinite(x) && Number.isFinite(z)) probes.push({ label, x, z, half }); };
{
  const seen = {};
  for (const l of L.landmarks) { seen[l.type] = (seen[l.type] || 0) + 1; if (seen[l.type] <= (l.type === 'mosque' ? 2 : 1)) addP('lm:' + l.type, l.x, l.z, Math.min(60, Math.max(22, (l.w || l.size || 30) * 0.6))); }
  for (const br of L.bridges || []) { for (const t of br.towers.slice(0, 1)) addP('bridge_tower', t.x, t.z, 30); addP('bridge_anchor', br.anchors[0], br.z, 30); addP('bridge_deck', br.ax + (br.bx - br.ax) * 0.2, br.z, 30); }
  const styles = {};
  for (const b of L.buildings) { const k = b.style + (b.style === 'tower' ? '' : ''); styles[k] = (styles[k] || 0) + 1; if (styles[k] <= (b.style === 'tower' ? 4 : 1)) addP('bld:' + b.style, b.x, b.z, Math.max(20, Math.max(b.w, b.d) * 0.8)); }
  for (const p of L.pois) if (/hospital|burger|food|police_station$|gun|silah|clothes|butik|respray|garage/.test(p.name)) addP('poi:' + p.name, p.x, p.z, 24);
  for (const d of (L.decks || []).slice(0, 4)) addP('deck:' + (d.type || d.id), d.x, d.z, 26);
  for (const p of (L.boundary.portals || []).slice(0, 2)) addP('portal:' + p.type, p.x, p.z, 26);
  for (const a of L.areas) if (/park|plaza|container_yard|promenade|parking/.test(a.type) && !probes.some((q) => q.label === 'area:' + a.type)) addP('area:' + a.type, a.x, a.z, 26);
}
const LIM = globalThis.__auditProbes || 999;
R.probes = probes.length;
const STEP = globalThis.__auditStep || 1.5;
const propKinds = world.props && world.props.kinds ? Object.keys(world.props.kinds) : [];
const propRes = {};
try {
  if (game.culling && game.culling.setEnabled) game.culling.setEnabled(false, { all: true });
  let pi = 0;
  for (const p of probes.slice(0, LIM)) {
    await goTo(p.x, p.z);
    const list = targets();
    for (let gx = p.x - p.half; gx <= p.x + p.half; gx += STEP) for (let gz = p.z - p.half; gz <= p.z + p.half; gz += STEP) {
      const x = gx + ((gz * 7.31) % 0.37), z = gz;
      const v = visualTop(list, x, z);
      if (!v) continue;
      const yv = v.point.y, yp = physTop(x, z);
      const cls = classOf(v.object, x, z), c = stat(cls);
      c.n++;
      if (cls === 'terrain:water' || /cables|blink/.test(cls)) continue;   // swimming depth / thin cables / lamps: not walkable surfaces
      const tol = /^terrain/.test(cls) ? 0.3 : yv > 4 ? 1.6 : 0.6;
      if (yv - yp > tol) {
        // overhang? (free space under the drawn surface)
        const up = visualUp(list, x, yp + 0.05, z, Math.min(yv - yp + 0.5, 60));
        if (up && up.point.y - yp > 1.9) continue;
        c.noHit++; if (c.ex.length < 4) c.ex.push([+x.toFixed(1), +z.toFixed(1), +yv.toFixed(2), +yp.toFixed(2), p.label]);
      } else if (yp - yv > Math.max(tol, 0.8)) {
        c.phantom++; if (c.ex.length < 4) c.ex.push([+x.toFixed(1), +z.toFixed(1), +yv.toFixed(2), +yp.toFixed(2), p.label, 'phantom']);
      }
    }
    // targeted prop rays
    for (const k of propKinds) {
      const f = world.props.find(k, p.x, p.z, p.half);
      if (!f) continue;
      const r = propRes[k] || (propRes[k] = { n: 0, vert: 0, horiz: 0, ex: null });
      const fx = f.x, fz = f.z, fy = f.y;
      if (Math.hypot(fx - game.player.position.x, fz - game.player.position.z) > 40) continue;
      r.n++;
      const top = physTop(fx, fz, fy + 25);
      if (top > fy + 0.2) r.vert++;
      const hh = physics.raycast(A.set(fx - 3, fy + 0.5, fz + 0.01), B.set(fx + 3, fy + 0.5, fz + 0.01), { mask: MASK });
      const hh2 = physics.raycast(A.set(fx + 0.01, fy + 0.5, fz - 3), B.set(fx + 0.01, fy + 0.5, fz + 3), { mask: MASK });
      if ((hh && Math.abs(hh.point.x - fx) < 2.6) || (hh2 && Math.abs(hh2.point.z - fz) < 2.6)) r.horiz++;
      if (!r.ex && top <= fy + 0.2) r.ex = [+fx.toFixed(1), +fz.toFixed(1), +fy.toFixed(2), +top.toFixed(2)];
    }
    if (pi++ % 8 === 0) console.log('probe', pi, p.label, JSON.stringify({ classes: classes.size, bodies: physics.world.bodies.length }));
  }
  // targeted: perimeter fences (airport / military base): a horizontal ray across the middle of each run at 1.2 m
  const fences = { runs: 0, hit: 0, miss: [] };
  for (const site of [...(L.airports || []), ...(L.militaryBases || [])]) for (const f of site.fenceRuns || []) {
    const len = Math.hypot(f.bx - f.ax, f.bz - f.az); if (len < 2) continue;
    const mx = (f.ax + f.bx) / 2, mz = (f.az + f.bz) / 2, nx = -(f.bz - f.az) / len, nz = (f.bx - f.ax) / len;
    await goTo(mx, mz);
    const gy = world.heightAt(mx, mz);
    const h = physics.raycast(A.set(mx - nx * 3, gy + 1.2, mz - nz * 3), B.set(mx + nx * 3, gy + 1.2, mz + nz * 3), { mask: MASK });
    fences.runs++; if (h && h.distance < 3.6) fences.hit++; else if (fences.miss.length < 6) fences.miss.push([Math.round(mx), Math.round(mz)]);
  }
  R.fences = fences;
  const rows = [...classes].map(([k, c]) => ({ cls: k, n: c.n, noHitPct: +(100 * c.noHit / c.n).toFixed(1), phantomPct: +(100 * c.phantom / c.n).toFixed(1), ex: c.ex }));
  rows.sort((a, b) => b.noHitPct - a.noHitPct);
  R.classes = rows;
  R.bad = rows.filter((r) => r.n >= 6 && (r.noHitPct > 8 || r.phantomPct > 8)).map((r) => r.cls + ' noHit ' + r.noHitPct + '% phantom ' + r.phantomPct + '%');
  R.props = Object.fromEntries(Object.entries(propRes).map(([k, r]) => [k, { n: r.n, vert: r.vert, horiz: r.horiz, ex: r.ex }]));
  R.propsNoCollider = Object.entries(propRes).filter(([, r]) => r.n && r.vert === 0 && r.horiz === 0).map(([k]) => k);
  for (const r of rows) console.log('CLASS', JSON.stringify(r));
  console.log('PROPS', JSON.stringify(R.props));
} catch (err) { check('no exception', false, String(err && err.stack || err)); }
if (game.culling && game.culling.setEnabled) game.culling.setEnabled(true, { all: true });
Q.finish();
