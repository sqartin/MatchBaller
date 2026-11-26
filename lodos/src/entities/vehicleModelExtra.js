// Extra vehicle geometry for entities/vehicleModels.js: the downloaded / packed GLB models (assets/models/vehicles,
// tools/pack-vehicles.mjs — sources and licences in assets/CREDITS.md) and the procedural two-wheelers and boats.
// Everything ends up in the same "type" record the lofted cars use (paint / glass / detail / wheel / far geometry with
// the detail-shader vertex layout: color + uv + aux = (metalness, roughness, light id, paint mask)), so lamps, paint,
// wear, dents, plates and LODs work exactly like on the procedural cars.
//
// API
//   loadVehicleAssets(game) → Promise<string[]>   fetch + parse the packed GLBs once (ids loaded; [] when the asset
//                                                 folder is not available — single-file build, file://, offline)
//   extraType(def) → type | null                  type record for vehicleModels.buildType (null = use the lofted body)
//       type.wheelMode   'car' (4 × wheelGeo) | 'bike' (wheelGeoF / wheelGeoR in line at x = 0) | 'none' (boats)
//       type.riderGeo    bikes / jet ski: a helmeted stand-in rider (detail layout) for traffic riders without a
//                        Character (vehicleModels model.setRider(bool))
//       type.anchors     as the lofted cars + bars / pegs (bikes)
//   glbLoaded(id) → bool
// Textured traffic cars (tools/pack-cars.mjs: GLB meshes body / glass / wheel / far + <id>.webp atlas, alpha = paint
//   mask): texType(def) → type with type.tex (THREE.Texture; 512 variant below quality.textureSize 1024), the paint
//   mesh empty; liveries (taxi sign + checker band, police light bar + POLİS side decals) and plates are added from the
//   shared atlas (uv.x shifted past 3.5). GLB_INFO per pack: seats, plates (dz = offset off the bumper), roofZ (sign /
//   light bar), polisZ / polisY, checker / checkerY, open (no roof → unlimited headroom), box / bed (LOD2 box shape).
// Procedural styles (used directly, or as the fallback when a GLB is missing):
//   bike body 'scooter' (Serçe), 'bike' (Kartal fallback) · hull body 'jetski' (Yunus), 'speedboat' (Lodos 23 fallback),
//   'skiff' (Çektiri fallback). A procedural outboard motor is added to the downloaded rowboat (Çektiri).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GeoBuilder, lin } from './vehicleModelGeo.js';
import { MAT, setMat } from './vehicleModelBody.js';
import { buildWheel } from './vehicleModelWheel.js';
import { ATLAS, PLATE } from './vehicleModelAtlas.js';
import { LIGHT } from './vehicleModelMaterials.js';
import { bicycleType } from './vehicleModelBicycle.js';   // bicycles (pedal: true) — gameplay/gearBicycle.js

const DET = { uv: true, aux: { name: 'aux', size: 4 } };
const glb = new Map();          // glb id → { meshes: { name: BufferGeometry }, extras }
const built = new Map();        // def id → type (GLB types only; procedural types are cached by vehicleModels)
let loading = null;

/** Per-GLB placement data the pack does not carry (model space: +Z forward, +X left, y = 0 ground / keel). */
const GLB_INFO = {
  yildirim: {
    seats: [[0.42, 0.3, 0.02], [-0.42, 0.3, 0.02]], engine: [0, 0.62, 1.55], exhaust: [],
    plates: [{ y: 0.3, z: 1, w: 0.5, h: 0.112 }, { y: 0.52, z: -1, w: 0.5, h: 0.112 }],
  },
  // textured traffic cars (tools/pack-cars.mjs); roofZ = roof sign / light bar, polisZ / polisY = POLİS door decal
  taksi: { seats: [[0.37, 0.4, -0.22], [-0.37, 0.4, -0.22], [0.36, 0.43, -1.08], [-0.36, 0.43, -1.08]], roofZ: -0.45, checker: [-1.5, 0.75], checkerY: [0.62, 0.7], plates: [{ y: 0.36, z: 1, w: 0.48, h: 0.108 }, { y: 0.58, z: -1, w: 0.48, h: 0.108 }] },
  meltem: { seats: [[0.38, 0.33, -0.18], [-0.38, 0.33, -0.18], [0.37, 0.36, -1.02], [-0.37, 0.36, -1.02]], roofZ: -0.5, polisZ: [-0.95, 0.35], polisY: [0.5, 0.72], plates: [{ y: 0.36, z: 1, w: 0.5, h: 0.112, dz: 0.035 }, { y: 0.62, z: -1, w: 0.5, h: 0.112 }] },
  bozkir: { seats: [[0.45, 0.78, -0.12], [-0.45, 0.78, -0.12], [0.44, 0.8, -1.0], [-0.44, 0.8, -1.0]], roofZ: -0.4, polisZ: [-0.9, 0.4], polisY: [0.8, 1.1], plates: [{ y: 0.55, z: 1, w: 0.5, h: 0.112 }, { y: 0.66, z: -1, w: 0.5, h: 0.112 }] },
  yoruk: { seats: [[0.45, 0.72, 0.25], [-0.45, 0.72, 0.25]], bed: true, plates: [{ y: 0.52, z: 1, w: 0.5, h: 0.112 }, { y: 0.66, z: -1, w: 0.5, h: 0.112 }] },
  otobus: { seats: [[0.75, 1.15, 4.6], [-0.75, 1.15, 3.9]], box: true, plates: [{ y: 0.62, z: 1, w: 0.5, h: 0.112 }, { y: 0.9, z: -1, w: 0.5, h: 0.112 }] },
  firtina: { open: true, seats: [[0.37, 0.24, 0.0], [-0.37, 0.24, 0.0]], engine: [0, 0.6, -1.0], exhaust: [[0.12, 0.38, -2.08], [-0.12, 0.38, -2.08]], plates: [{ y: 0.32, z: 1, w: 0.5, h: 0.112, dz: 0.02 }, { y: 0.4, z: -1, w: 0.5, h: 0.112 }] },
  hamal: { seats: [[0.45, 0.95, 1.05], [-0.45, 0.95, 1.05], [0.45, 0.95, 0.05], [-0.45, 0.95, 0.05]], box: true, roofZ: 0.6, polisZ: [-1.6, -0.2], polisY: [1.0, 1.35], engine: [0, 1.0, 2.6], exhaust: [[0.5, 0.35, -3.85]], plates: [{ y: 0.55, z: 1, w: 0.5, h: 0.112, dz: 0.02 }, { y: 0.62, z: -1, w: 0.5, h: 0.112 }] },
  sardalya: { seats: [[0.37, 0.42, -0.12], [-0.37, 0.42, -0.12], [0.36, 0.44, -0.98], [-0.36, 0.44, -0.98]], plates: [{ y: 0.38, z: 1, w: 0.48, h: 0.108 }, { y: 0.62, z: -1, w: 0.48, h: 0.108 }] },
  kartal: { seats: null, engine: [0, 0.5, 0.1], exhaust: [[-0.16, 0.42, -0.85]], plates: [{ y: 0.62, z: -1, w: 0.2, h: 0.12, tilt: 0.3 }], bars: [0.33, 1.02, 0.46], pegs: [0.2, 0.36, -0.22] },
  lodos23: { seats: [[-0.5, 0.66, 0.15], [0.5, 0.66, 0.15], [-0.45, 0.66, -1.75], [0.45, 0.66, -1.75]], engine: [0, 0.9, -3.0], exhaust: [] },
  cektiri: { seats: [[0, 0.36, -1.2], [0, 0.32, 0.18]], engine: [0, 0.55, -1.9], exhaust: [] },
};

// ------------------------------------------------------------------------------------------------ loading
export function glbLoaded(id) { return glb.has(id); }

export function loadVehicleAssets(game) {
  if (loading) return loading;
  loading = (async () => {
    const A = game && game.assets;
    try { if (A && A.ready) await A.ready; } catch (e) { /* no assets */ }
    if (!A || !A.available || typeof fetch !== 'function') return [];
    const base = A.base || 'assets/';
    let index = null;
    try {
      const r = await fetch(base + 'models/vehicles/index.json');
      if (!r.ok) return [];
      index = await r.json();
    } catch (e) { return []; }
    const loader = new GLTFLoader();
    const ids = Object.keys(index || {});
    // textured cars: 1024 atlas on medium+, the 512 variant on the cheap presets
    // (rendering pass) phones on medium take the small atlas too: 1536×1024 per car type was ~8 MB of GPU memory each
    const qn = game.quality && game.quality.name;
    const big = !!(game.quality && (game.quality.textureSize || 0) >= 1024) && !(game.isMobile && qn === 'medium');
    await Promise.all(ids.map(async (id) => {
      try {
        const e = index[id];
        const r = await fetch(base + e.file);
        if (!r.ok) return;
        const gltf = await loader.parseAsync(await r.arrayBuffer(), '');
        const meshes = {};
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((o) => { if (o.isMesh) meshes[o.name] = bake(o); });
        let tex = null;
        if (meshes.body && e.tex) {
          tex = await new THREE.TextureLoader().loadAsync(base + (big ? e.tex[1024] : e.tex[512] || e.tex[1024]));
          tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = big ? 4 : 2; tex.name = 'vehicle-tex:' + id;
        }
        if ((meshes.det || (meshes.body && tex)) && meshes.far) glb.set(id, { meshes, tex, extras: gltf.scene.userData || {} });
      } catch (e) { /* keep the procedural fallback for this one */ }
    }));
    return [...glb.keys()];
  })();
  return loading;
}

/** GLTF mesh → float, world-baked BufferGeometry in the detail layout (color, aux, uv = white texel). */
function bake(mesh) {
  const src = mesh.geometry, g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color', '_aux']) {
    const a = src.attributes[name];
    if (!a) continue;
    const n = a.count, s = a.itemSize, arr = new Float32Array(n * s);
    for (let i = 0; i < n; i++) for (let k = 0; k < s; k++) arr[i * s + k] = a.getComponent(i, k);
    g.setAttribute(name === '_aux' ? 'aux' : name, new THREE.BufferAttribute(arr, s));
  }
  if (src.index) g.setIndex(new THREE.BufferAttribute(src.index.array.slice(), 1));
  g.applyMatrix4(mesh.matrixWorld);
  const n = g.attributes.position.count, su = src.attributes.uv;
  const uv = new Float32Array(n * 2);
  if (su) for (let i = 0; i < n; i++) { uv[i * 2] = su.getX(i); uv[i * 2 + 1] = su.getY(i); }       // textured car atlas
  else for (let i = 0; i < n; i++) { uv[i * 2] = ATLAS.white.u; uv[i * 2 + 1] = ATLAS.white.v; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (!g.attributes.aux) g.setAttribute('aux', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

// ------------------------------------------------------------------------------------------------ geometry queries
const tris = (g) => (g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0);

/** Lamp anchors from the vertices tagged with a light id: one per side (|x| > 0.15) or a single centre one. */
function lampAnchors(geos, ids) {
  const sum = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];   // left, right, centre
  for (const g of geos) {
    if (!g || !g.attributes.aux) continue;
    const P = g.attributes.position, A = g.attributes.aux;
    for (let i = 0; i < P.count; i++) {
      const id = Math.round(A.getZ(i));
      if (!ids.includes(id)) continue;
      const x = P.getX(i), k = x > 0.15 ? 0 : x < -0.15 ? 1 : 2;
      sum[k][0] += x; sum[k][1] += P.getY(i); sum[k][2] += P.getZ(i); sum[k][3]++;
    }
  }
  const out = [];
  for (const s of sum) if (s[3]) out.push(new THREE.Vector3(s[0] / s[3], s[1] / s[3], s[2] / s[3]));
  return out;
}

/** Highest geometry point within a small column around (x, z) above y0 (headroom). */
function roofAbove(geos, x, z, y0) {
  let top = Infinity;
  for (const g of geos) {
    if (!g) continue;
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const px = P.getX(i), pz = P.getZ(i), py = P.getY(i);
      if (Math.abs(px - x) < 0.22 && pz > z - 0.4 && pz < z + 0.15 && py > y0 + 0.45 && py < top) top = py;
    }
  }
  return top;
}

function extent(g) {
  if (!g) return null;
  if (!g.boundingBox) g.computeBoundingBox();
  return g.boundingBox;
}

/** Ray along z (dir ±1) at (0, y) against the geometry → z of the first hit coming from outside (plates). */
function surfaceZ(geos, y, dir) {
  let best = dir > 0 ? -Infinity : Infinity;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const g of geos) {
    if (!g) continue;
    const P = g.attributes.position, I = g.index;
    const n = I ? I.count : P.count;
    for (let t = 0; t < n; t += 3) {
      const i0 = I ? I.getX(t) : t, i1 = I ? I.getX(t + 1) : t + 1, i2 = I ? I.getX(t + 2) : t + 2;
      a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); c.fromBufferAttribute(P, i2);
      // barycentric hit of the line x = 0, y = y with the triangle (projected on the xy plane)
      const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(d) < 1e-9) continue;
      const l1 = ((b.y - c.y) * (0 - c.x) + (c.x - b.x) * (y - c.y)) / d, l2 = ((c.y - a.y) * (0 - c.x) + (a.x - c.x) * (y - c.y)) / d, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const z = l1 * a.z + l2 * b.z + l3 * c.z;
      if (dir > 0 ? z > best : z < best) best = z;
    }
  }
  return Number.isFinite(best) ? best : null;
}

/** Plate quad (detail layout, plate uv flag) facing ±Z at z, centred at x = 0. */
function plateQuad(b, y, z, w, h, dir, tilt = 0) {
  setMat(b, [[1, 1, 1], 0, 0.5]);
  const s = dir > 0 ? 1 : -1, hy = h / 2 * Math.cos(tilt), hz = h / 2 * Math.sin(tilt) * s;
  // corners bottom-left, bottom-right, top-right, top-left as seen by a viewer facing the plate (CCW, text reads →)
  const pts = dir > 0
    ? [[-w / 2, y - hy, z + hz], [w / 2, y - hy, z + hz], [w / 2, y + hy, z - hz], [-w / 2, y + hy, z - hz]]
    : [[w / 2, y - hy, z + hz], [-w / 2, y - hy, z + hz], [-w / 2, y + hy, z - hz], [w / 2, y + hy, z - hz]];
  const uv = [[PLATE.flag, 0], [PLATE.flag + PLATE.w, 0], [PLATE.flag + PLATE.w, PLATE.h], [PLATE.flag, PLATE.h]];
  const nz = s * Math.cos(tilt), ny = Math.sin(tilt);
  const id = pts.map((p, i) => { b.setUV(uv[i][0], uv[i][1]); return b.vert(p[0], p[1], p[2], 0, ny, nz); });
  b.quad(id[0], id[1], id[2], id[3]);
}

/** Merge a GeoBuilder's geometry into a baked GLB detail geometry (same attribute layout). */
function mergeDet(g, b, shiftU = false) {
  if (!b.count) return g;
  const o = b.build();
  // on a textured car the add-ons sample the shared atlas: move their uv past 3.5 (the shader subtracts 4)
  if (shiftU) { const U = o.attributes.uv; for (let i = 0; i < U.count; i++) if (U.getX(i) < 1.5) U.setX(i, U.getX(i) + 4); }
  const names = ['position', 'normal', 'color', 'uv', 'aux'];
  const out = new THREE.BufferGeometry();
  const n0 = g.attributes.position.count, n1 = o.attributes.position.count;
  for (const nm of names) {
    const a = g.attributes[nm], c = o.attributes[nm], s = a.itemSize;
    const arr = new Float32Array((n0 + n1) * s);
    arr.set(a.array.subarray(0, n0 * s), 0); arr.set(c.array.subarray(0, n1 * s), n0 * s);
    out.setAttribute(nm, new THREE.BufferAttribute(arr, s));
  }
  const i0 = g.index ? g.index.array : Uint32Array.from({ length: n0 }, (_, i) => i), i1 = o.index.array;
  const idx = new Uint32Array(i0.length + i1.length);
  idx.set(i0, 0); for (let i = 0; i < i1.length; i++) idx[i0.length + i] = i1[i] + n0;
  out.setIndex(new THREE.BufferAttribute(n0 + n1 > 65535 ? idx : Uint16Array.from(idx), 1));
  out.computeBoundingBox(); out.computeBoundingSphere();
  o.dispose();
  return out;
}

function seatsFrom(list, geos, open) {
  const seats = [], headroom = [];
  for (const s of list) {
    seats.push(new THREE.Vector3(s[0], s[1], s[2]));
    const roof = open ? Infinity : roofAbove(geos, s[0], s[2], s[1]);
    headroom.push(Number.isFinite(roof) ? Math.max(0.3, roof - 0.05 - s[1]) : 2);
  }
  return { seats, headroom };
}

// ------------------------------------------------------------------------------------------------ GLB → type
function glbType(def) {
  const key = def.id + ':' + def.glb;
  if (built.has(key)) return built.get(key);
  const src = glb.get(def.glb);
  if (src.meshes.body) { const t = texType(def, src); built.set(key, t); return t; }
  const info = GLB_INFO[def.glb] || {};
  const M = src.meshes, X = src.extras || {};
  const bike = def.kind === 'bike', boat = def.kind === 'boat';
  let det = M.det;
  const extra = new GeoBuilder(DET);
  const all = [M.paint, M.glass, M.det];
  const bbP = extent(M.paint) || extent(M.det), bbD = extent(M.det);
  const F = Math.max(bbP.max.z, bbD.max.z), Rz = Math.min(bbP.min.z, bbD.min.z);
  // fictional plates on the bumpers (the source logos / plates are not packed)
  for (const p of info.plates || []) {
    const z = surfaceZ(all, p.y, p.z);
    if (z !== null) plateQuad(extra, p.y, z + p.z * (p.dz || 0.006), p.w, p.h, p.z, p.tilt || 0);
  }
  if (def.glb === 'cektiri') outboard(extra, Rz + 0.05, 0.32, 0.6);
  det = mergeDet(det, extra);
  // seats: pack data (motorcycle seat node) or the table
  let seatList = info.seats;
  if (!seatList && X.seat) seatList = [[0, X.seat[1] - 0.02, X.seat[2]], [0, X.seat[1] + 0.02, X.seat[2] - 0.42]];
  if (!seatList) seatList = [[0.4, 0.3, 0]];
  const { seats, headroom } = seatsFrom(seatList, [M.paint, M.glass], bike || boat || !!info.open);
  const anchors = {
    headlights: lampAnchors([det], [LIGHT.head]), taillights: lampAnchors([det], [LIGHT.tail]),
    exhaust: (info.exhaust || []).map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    engine: new THREE.Vector3(...(info.engine || [0, def.height * 0.6, def.length * 0.3])), siren: null, seats, headroom,
  };
  if (!anchors.headlights.length) anchors.headlights.push(new THREE.Vector3(0, def.height * 0.5, F));
  if (!anchors.taillights.length) anchors.taillights.push(new THREE.Vector3(0, def.height * 0.5, Rz));
  let riderGeo = null;
  if (bike && info.bars) {
    anchors.bars = new THREE.Vector3(...info.bars); anchors.pegs = new THREE.Vector3(...info.pegs);
    riderGeo = buildRider(seats[0], anchors.bars, anchors.pegs, 'ride');
  }
  const t = {
    id: def.id, st: { F, R: Rz }, glb: def.glb,
    paintGeo: M.paint, glassGeo: M.glass || new THREE.BufferGeometry(), detGeo: det, farGeo: M.far,
    wheelGeo: M.wheel || null, wheelGeoF: M.wheelF || null, wheelGeoR: M.wheelR || null,
    wheelMode: boat ? 'none' : bike ? 'bike' : 'car', riderGeo, anchors, castDetail: true,
    tris0: tris(M.paint) + tris(M.glass) + tris(det) + (bike ? tris(M.wheelF) + tris(M.wheelR) : boat ? 0 : tris(M.wheel) * 4),
    tris1: tris(M.far),
  };
  built.set(key, t);
  return t;
}

// ------------------------------------------------------------------------------------------------ textured cars
/** Ray along x (dir ±1, from outside) at (y, z) → x of the outermost surface (side decals). */
function surfaceX(geos, y, z, dir) {
  let best = null;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const g of geos) {
    if (!g) continue;
    const P = g.attributes.position, I = g.index, n = I ? I.count : P.count;
    for (let t = 0; t < n; t += 3) {
      a.fromBufferAttribute(P, I ? I.getX(t) : t); b.fromBufferAttribute(P, I ? I.getX(t + 1) : t + 1); c.fromBufferAttribute(P, I ? I.getX(t + 2) : t + 2);
      if ((a.x > 0) !== (dir > 0) && (b.x > 0) !== (dir > 0)) continue;
      const d = (b.z - c.z) * (a.y - c.y) + (c.y - b.y) * (a.z - c.z);
      if (Math.abs(d) < 1e-9) continue;
      const l1 = ((b.z - c.z) * (y - c.y) + (c.y - b.y) * (z - c.z)) / d, l2 = ((c.z - a.z) * (y - c.y) + (a.y - c.y) * (z - c.z)) / d, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const x = l1 * a.x + l2 * b.x + l3 * c.x;
      if (best === null || (dir > 0 ? x > best : x < best)) best = x;
    }
  }
  return best;
}
/** Decal strip hugging the side surface: nu columns from z0 to z1, rows y0..y1, uv rect r (shared atlas). */
function sideDecal(b, geos, side, z0, z1, y0, y1, r, nu = 4) {
  const cols = [];
  for (let i = 0; i <= nu; i++) {
    const z = z0 + (z1 - z0) * i / nu, xs = [y0, y1].map((y) => surfaceX(geos, y, z, side));
    if (xs[0] === null || xs[1] === null) return false;
    cols.push({ z, x0: xs[0] + side * 0.008, x1: xs[1] + side * 0.008 });
  }
  for (let i = 0; i < nu; i++) {
    const A = cols[i], B = cols[i + 1];
    // side +1 (left, +X) is seen from +X: text reads towards −Z … keep the decal readable from outside on both sides
    const ua = side > 0 ? r.u1 + (r.u0 - r.u1) * i / nu : r.u0 + (r.u1 - r.u0) * i / nu, ub = side > 0 ? r.u1 + (r.u0 - r.u1) * (i + 1) / nu : r.u0 + (r.u1 - r.u0) * (i + 1) / nu;
    const nx = side, p = [[A.x0, y0, A.z, ua, r.v0], [B.x0, y0, B.z, ub, r.v0], [B.x1, y1, B.z, ub, r.v1], [A.x1, y1, A.z, ua, r.v1]];
    const id = p.map((q) => { b.setUV(q[3], q[4]); return b.vert(q[0], q[1], q[2], nx, 0, 0); });
    if (side > 0) b.quad(id[0], id[3], id[2], id[1]); else b.quad(id[0], id[1], id[2], id[3]);
  }
  return true;
}

/** Type record of a textured car pack (tools/pack-cars.mjs): body / glass / wheel / far + the car's atlas texture. */
function texType(def, src) {
  const info = GLB_INFO[def.glb] || {};
  const M = src.meshes;
  const geos = [M.body, M.glass];
  const bb = extent(M.body);
  const F = bb.max.z, Rz = bb.min.z, top = bb.max.y;
  const extra = new GeoBuilder(DET), farX = new GeoBuilder(DET);
  for (const p of info.plates || []) {
    const z = surfaceZ(geos, p.y, p.z);
    if (z !== null) plateQuad(extra, p.y, z + p.z * (p.dz || 0.006), p.w, p.h, p.z, p.tilt || 0);
  }
  let siren = null;
  const roofAt = (z) => { let y = -Infinity; const P = M.body.attributes.position; for (let i = 0; i < P.count; i++) if (Math.abs(P.getZ(i) - z) < 0.25 && Math.abs(P.getX(i)) < 0.3) y = Math.max(y, P.getY(i)); return Number.isFinite(y) ? y : top; };
  for (const b of [extra, farX]) {
    const far = b === farX;
    if (def.livery === 'taxi') {
      const z = info.roofZ ?? -0.1, y = roofAt(z) - 0.01;
      setMat(b, [[1, 0.82, 0.12], 0, 0.4], LIGHT.sign); b.taperBox(0, y + 0.075, z, 0.52, 0.15, 0.17, 0.86, 0.6);
      setMat(b, MAT.plastic); b.box(0, y + 0.012, z, 0.56, 0.024, 0.2, 8);
      if (!far) {
        setMat(b, [[1, 1, 1], 0, 0.45], LIGHT.sign);
        for (const dz of [1, -1]) {
          const zz = z + dz * 0.071, s = dz * 0.2, r = ATLAS.taxi, id = [];
          const pts = [[-s, y + 0.03, zz + dz * 0.012], [s, y + 0.03, zz + dz * 0.012], [s, y + 0.135, zz - dz * 0.012], [-s, y + 0.135, zz - dz * 0.012]];
          const uv = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]];
          for (let i = 0; i < 4; i++) { b.setUV(uv[i][0], uv[i][1]); id.push(b.vert(pts[i][0], pts[i][1], pts[i][2], 0, 0, dz)); }
          b.quad(id[0], id[1], id[2], id[3]);
        }
        setMat(b, [[1, 1, 1], 0, 0.45]);
        for (const side of [1, -1]) sideDecal(b, geos, side, info.checker ? info.checker[0] : -1.2, info.checker ? info.checker[1] : 0.9, info.checkerY ? info.checkerY[0] : 0.6, info.checkerY ? info.checkerY[1] : 0.68, ATLAS.checker, 8);
      }
    }
    if (def.livery === 'police' || def.livery === 'ambulance') {
      const z = info.roofZ ?? -0.1, y = roofAt(z) - 0.01, w = Math.min(1.3, def.width * 0.7);
      setMat(b, MAT.gloss); b.box(0, y + 0.02, z, w, 0.04, 0.26, 8);
      setMat(b, [[0.03, 0.14, 1], 0, 0.15], LIGHT.sirenB); b.taperBox(-w * 0.27, y + 0.085, z, w * 0.42, 0.09, 0.22, 0.94, 0.7);
      setMat(b, [[1, 0.03, 0.02], 0, 0.15], LIGHT.sirenR); b.taperBox(w * 0.27, y + 0.085, z, w * 0.42, 0.09, 0.22, 0.94, 0.7);
      siren = new THREE.Vector3(0, y + 0.14, z);
      if (!far && def.livery === 'ambulance') {                    // gameplay/jobs.js: red band + AMBULANS panels
        const pz = info.polisZ || [-0.2, 0.75], py = info.polisY || [0.55, 0.78], wz = ATLAS.white, band = { u0: wz.u, u1: wz.u, v0: wz.v, v1: wz.v };
        setMat(b, [[0.62, 0.01, 0.03], 0, 0.45]);
        for (const side of [1, -1]) sideDecal(b, geos, side, pz[0] - 1.6, pz[1] + 2.2, py[0] - 0.36, py[0] - 0.2, band, 8);
        setMat(b, [[1, 1, 1], 0, 0.45]);
        for (const side of [1, -1]) sideDecal(b, geos, side, pz[0] - 0.55, pz[1] + 0.25, py[0] - 0.08, py[1] + 0.08, ATLAS.ambulance, 4);
      } else if (!far) {
        const pz = info.polisZ || [-0.2, 0.75], py = info.polisY || [0.55, 0.78];
        setMat(b, [[1, 1, 1], 0, 0.45]);
        for (const side of [1, -1]) sideDecal(b, geos, side, pz[0], pz[1], py[0], py[1], ATLAS.police, 4);
      }
    }
  }
  const det = mergeDet(M.body, extra, true);
  const far = mergeDet(M.far, farX, true);
  // headroom: the outer roof (highest point over the head path) minus the lining — interior parts (head rests) ignored
  const seats = [], headroom = [];
  for (const q of info.seats || [[0.38, 0.35, 0]]) {
    seats.push(new THREE.Vector3(q[0], q[1], q[2]));
    let top = -Infinity;
    for (const g of [M.body, M.glass]) {
      if (!g) continue;
      const P = g.attributes.position;
      for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i) - q[0]) < 0.2 && P.getZ(i) > q[2] - 0.4 && P.getZ(i) < q[2] + 0.1 && P.getY(i) > top) top = P.getY(i);
    }
    headroom.push(info.open || !Number.isFinite(top) ? 2 : Math.max(0.3, top - 0.1 - q[1]));
  }
  const anchors = {
    headlights: lampAnchors([det], [LIGHT.head]), taillights: lampAnchors([det], [LIGHT.tail]),
    exhaust: (info.exhaust || []).map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    engine: new THREE.Vector3(...(info.engine || [0, def.height * 0.55, F - 0.8])), siren, seats, headroom,
  };
  if (!anchors.headlights.length) anchors.headlights.push(new THREE.Vector3(0.6, def.height * 0.45, F), new THREE.Vector3(-0.6, def.height * 0.45, F));
  if (!anchors.taillights.length) anchors.taillights.push(new THREE.Vector3(0.6, def.height * 0.5, Rz), new THREE.Vector3(-0.6, def.height * 0.5, Rz));
  const empty = new THREE.BufferGeometry();
  return {
    id: def.id, st: { F, R: Rz, box: !!info.box, bed: !!info.bed }, glb: def.glb, tex: src.tex,
    paintGeo: empty, glassGeo: M.glass || empty, detGeo: det, farGeo: far,
    wheelGeo: M.wheel, wheelMode: 'car', riderGeo: null, anchors, castDetail: true,
    tris0: tris(det) + tris(M.glass) + tris(M.wheel) * 4, tris1: tris(far),
  };
}

// ------------------------------------------------------------------------------------------------ procedural parts
const C = {
  white: lin(0xe8e6df), hull: lin(0xd9d6cc), grey: lin(0x3b3e43), dark: lin(0x121315), black: lin(0x060607), seat: lin(0x15161a),
  chrome: lin(0xd4d7db), amber: lin(0xff8a12), red: lin(0xb3120c), lamp: lin(0xf2f0e6), jeans: lin(0x1d2b45), jacket: lin(0x17181b),
  skin: lin(0x9a6a4e), visor: lin(0x0b0d10), wood: lin(0x6b3a1c),
};
const m3 = (c, metal = 0, rough = 0.6) => [c, metal, rough];

/** Paint / glass / detail state on a sink set; on the far builder everything lands in one detail mesh. */
function use(sink, which, m = MAT.plastic, light = 0) {
  const b = sink[which];
  if (which === 'paint') { if (b.AUX) setMat(b, MAT.paint, 0, 1); else b.color(1, 1, 1); }
  else if (which === 'glass') { if (b.AUX) setMat(b, MAT.glass); }
  else setMat(b, m, light);
  return b;
}

/** Helmeted stand-in rider (traffic): hips on the seat, hands on the bars, feet on the pegs. Helmet takes the paint. */
function buildRider(seat, bars, pegs, pose) {
  const b = new GeoBuilder(DET);
  const sx = seat.x, sy = seat.y, sz = seat.z;
  const lean = pose === 'ride' ? 0.6 : 0.15;
  const sh = [sx, sy + 0.46 * Math.cos(lean), sz + 0.46 * Math.sin(lean)];
  // torso (jacket)
  setMat(b, m3(C.jacket, 0, 0.8));
  b.transform(new THREE.Matrix4().makeTranslation(sx, sy + 0.26 * Math.cos(lean), sz + 0.26 * Math.sin(lean)).multiply(new THREE.Matrix4().makeRotationX(lean)));
  b.ellipsoid(0, 0.02, 0, 0.22, 0.3, 0.155, 10, 7);
  b.ellipsoid(0, -0.2, -0.02, 0.18, 0.12, 0.14, 8, 5);              // hips
  b.transform(null);
  // arms to the bars
  for (const s of [1, -1]) {
    const hx = s * bars.x * 0.92;
    const elbow = [s * (0.2 + Math.abs(hx)) * 0.62, (sh[1] + bars.y) / 2 - 0.05, (sh[2] + bars.z) / 2 - 0.06];
    b.ellipsoid(s * 0.2, sh[1] - 0.03, sh[2], 0.08, 0.075, 0.08, 6, 4);                    // shoulder
    b.cyl(s * 0.2, sh[1] - 0.04, sh[2], elbow[0], elbow[1], elbow[2], 0.068, 0.058, 7);
    b.cyl(elbow[0], elbow[1], elbow[2], hx, bars.y, bars.z, 0.058, 0.046, 7);
    setMat(b, m3(C.black, 0, 0.7)); b.ellipsoid(hx, bars.y, bars.z, 0.05, 0.045, 0.06, 6, 4); setMat(b, m3(C.jacket, 0, 0.8));
  }
  // legs (jeans): thigh forward / out, shin down to the pegs
  setMat(b, m3(C.jeans, 0, 0.85));
  for (const s of [1, -1]) {
    const knee = [s * (Math.abs(pegs.x) + 0.04), Math.max(pegs.y + 0.32, sy - 0.02), sz + 0.36];
    b.cyl(s * 0.11, sy + 0.04, sz, knee[0], knee[1], knee[2], 0.1, 0.075, 7);
    b.cyl(knee[0], knee[1], knee[2], s * Math.abs(pegs.x), pegs.y + 0.06, pegs.z, 0.07, 0.052, 7);
    setMat(b, m3(C.black, 0, 0.6)); b.box(s * Math.abs(pegs.x), pegs.y + 0.03, pegs.z + 0.06, 0.1, 0.08, 0.26); setMat(b, m3(C.jeans, 0, 0.85));
  }
  // neck + helmet (paint-tinted shell, dark visor)
  const hx = sx, hy = sh[1] + 0.17, hz = sh[2] + 0.09;
  setMat(b, m3(C.jacket, 0, 0.8)); b.cyl(hx, sh[1] - 0.02, sh[2], hx, hy - 0.08, hz, 0.06, 0.06, 6);
  setMat(b, MAT.paint, 0, 1); b.ellipsoid(hx, hy, hz, 0.135, 0.15, 0.16, 10, 7);
  setMat(b, m3(C.visor, 0.6, 0.1)); b.ellipsoid(hx, hy - 0.005, hz + 0.075, 0.11, 0.065, 0.1, 8, 5);
  return b.build();
}

/** Outboard motor at the stern (z = transom), mount height y, shaft down to the keel. */
function outboard(b, z, y, h) {
  setMat(b, m3(C.dark, 0.3, 0.35));
  b.taperBox(0, y + h * 0.55, z - 0.17, 0.3, h * 0.42, 0.42, 0.9, 0.85);           // cowl
  setMat(b, m3(C.white, 0.1, 0.4)); b.box(0, y + h * 0.78, z - 0.17, 0.31, 0.03, 0.43);  // cap stripe
  setMat(b, m3(C.grey, 0.6, 0.4));
  b.box(0, y + h * 0.12, z - 0.12, 0.1, h * 0.55, 0.12);                             // leg
  b.box(0, y - h * 0.22, z - 0.13, 0.12, 0.12, 0.3);                                 // gearcase
  b.cyl(0, y - h * 0.22, z - 0.28, 0, y - h * 0.22, z - 0.34, 0.04, 0.03, 6, false, true);
  setMat(b, m3(C.black, 0.2, 0.5)); b.box(0, y + h * 0.05, z + 0.05, 0.2, 0.08, 0.1);  // clamp bracket
  b.cyl(0.0, y + h * 0.45, z - 0.0, 0, y + h * 0.42, z + 0.42, 0.022, 0.02, 6);       // tiller
}

// --- two-wheelers -------------------------------------------------------------------------------
function procBike(def, style) {
  const R = def.wheelRadius, half = def.wheelBase / 2, scooter = style === 'scooter';
  const mk = (far) => (far ? { paint: null, glass: null, det: new GeoBuilder(DET) } : { paint: new GeoBuilder(), glass: new GeoBuilder(), det: new GeoBuilder(DET) });
  const S = mk(false), Fb = mk(true);
  Fb.paint = Fb.det; Fb.glass = Fb.det;
  const seat = scooter ? [0, 0.78, -0.22] : [0, 0.84, -0.24];
  const bars = scooter ? [0.34, 1.02, 0.5] : [0.33, 1.0, 0.44];
  const pegs = scooter ? [0.14, 0.36, 0.12] : [0.2, 0.36, -0.22];
  for (const [sink, lo] of [[S, 0], [Fb, 1]]) {
    const seg = lo ? 6 : 12;
    if (scooter) {
      // floorboard + leg shield + front apron, rear body shell, seat
      use(sink, 'det', MAT.plastic).box(0, 0.33, 0.1, 0.34, 0.06, 0.7);
      use(sink, 'paint').taperBox(0, 0.68, 0.52, 0.44, 0.7, 0.16, 0.7, 0.8, 0, -0.03);
      use(sink, 'paint').ellipsoid(0, 0.56, -0.46, 0.25, 0.25, 0.52, seg, lo ? 4 : 7);
      use(sink, 'det', m3(C.seat, 0, 0.75)).taperBox(0, 0.79, -0.3, 0.3, 0.1, 0.66, 0.9, 0.95);
      use(sink, 'paint').taperBox(0, 0.95, 0.56, 0.2, 0.16, 0.22, 0.8, 0.8);        // headset
      // front mudguard
      use(sink, 'paint').taperBox(0, R + 0.2, half + 0.02, 0.16, 0.06, 0.46, 0.9, 0.7);
      // fork
      use(sink, 'det', MAT.steel);
      for (const s of [1, -1]) sink.det.cyl(s * 0.06, 0.92, 0.58, s * 0.06, R, half, 0.025, 0.025, 6);
      // windscreen
      if (!lo) { use(sink, 'glass'); sink.glass.taperBox(0, 1.18, 0.6, 0.38, 0.26, 0.02, 0.8, 1, 0, -0.04); }
    } else {
      // sport bike fallback: tank, tail, belly pan, engine block, frame
      use(sink, 'paint').ellipsoid(0, 0.86, 0.12, 0.2, 0.15, 0.32, seg, lo ? 4 : 7);
      use(sink, 'paint').taperBox(0, 0.86, -0.62, 0.2, 0.12, 0.5, 0.5, 0.8, 0, -0.05);
      use(sink, 'det', m3(C.grey, 0.6, 0.4)).box(0, 0.5, 0.05, 0.3, 0.34, 0.46);
      use(sink, 'det', m3(C.seat, 0, 0.75)).taperBox(0, 0.86, -0.25, 0.26, 0.06, 0.4, 0.9, 0.9);
      use(sink, 'det', MAT.steel);
      for (const s of [1, -1]) sink.det.cyl(s * 0.08, 0.96, 0.5, s * 0.08, R, half, 0.03, 0.03, 6);
      sink.det.cyl(0, 0.85, 0.4, 0, 0.42, -0.5, 0.035, 0.035, 6);
      use(sink, 'det', m3(C.grey, 0.8, 0.3)).cyl(-0.15, 0.38, -0.2, -0.17, 0.48, -0.88, 0.05, 0.06, 8, false, true);
      use(sink, 'paint').taperBox(0, R + 0.18, half, 0.14, 0.04, 0.4, 0.9, 0.6);
    }
    // handlebar + grips + mirrors
    use(sink, 'det', m3(C.black, 0.3, 0.4)).cyl(-bars[0], bars[1], bars[2], bars[0], bars[1], bars[2], 0.016, 0.016, 6);
    for (const s of [1, -1]) {
      use(sink, 'det', m3(C.black, 0, 0.8)).cyl(s * (bars[0] - 0.1), bars[1], bars[2], s * (bars[0] + 0.01), bars[1], bars[2], 0.022, 0.022, 6);
      if (!lo) { use(sink, 'det', MAT.chrome).cyl(s * 0.2, bars[1], bars[2] - 0.02, s * 0.26, bars[1] + 0.2, bars[2] - 0.05, 0.008, 0.008, 4); use(sink, 'det', m3(C.black, 0.4, 0.3)).box(s * 0.27, bars[1] + 0.22, bars[2] - 0.05, 0.1, 0.06, 0.02); }
    }
    // lamps: headlight, tail light, indicators
    const hz = scooter ? 0.69 : 0.62, hy = scooter ? 0.95 : 0.98;
    use(sink, 'det', m3(C.lamp, 0.2, 0.1), LIGHT.head).ellipsoid(0, hy, hz, 0.075, 0.075, 0.04, seg, lo ? 3 : 6);
    use(sink, 'det', m3(C.red, 0.1, 0.3), LIGHT.tail).box(0, scooter ? 0.66 : 0.9, scooter ? -0.97 : -0.88, 0.14, 0.05, 0.03);
    for (const s of [1, -1]) {
      use(sink, 'det', m3(C.amber, 0.1, 0.3), s > 0 ? LIGHT.indL : LIGHT.indR);
      sink.det.box(s * 0.17, hy - 0.04, hz - 0.04, 0.05, 0.035, 0.04);
      sink.det.box(s * 0.13, scooter ? 0.66 : 0.86, scooter ? -0.94 : -0.84, 0.05, 0.035, 0.04);
    }
    if (!lo) plateQuad(sink.det, scooter ? 0.52 : 0.66, scooter ? -0.99 : -0.95, 0.18, 0.11, -1, 0.2);
  }
  // wheels
  const ws = scooter ? { type: 'five', spokes: 5, rim: 0.62, color: 0x2b2d31, dish: 0.2 } : { type: 'ysplit', spokes: 5, rim: 0.7, color: 0x1b1c1f, dish: 0.25 };
  const wF = new GeoBuilder(DET), wR = new GeoBuilder(DET);
  buildWheel(wF, def, ws); buildWheel(wR, def, ws);
  const farW = new GeoBuilder(DET);
  for (const z of [half, -half]) { setMat(farW, MAT.rubber); farW.lathe([[def.wheelWidth / 2, R * 0.6], [def.wheelWidth / 2, R], [-def.wheelWidth / 2, R], [-def.wheelWidth / 2, R * 0.6]], 8, { cy: R, cz: z }); }
  Fb.det.append(farW);
  const geos = { paintGeo: S.paint.build(), glassGeo: S.glass.build(), detGeo: S.det.build() };
  const seats = [new THREE.Vector3(...seat), new THREE.Vector3(seat[0], seat[1] + 0.03, seat[2] - 0.4)];
  const anchors = {
    headlights: lampAnchors([geos.detGeo], [LIGHT.head]), taillights: lampAnchors([geos.detGeo], [LIGHT.tail]),
    exhaust: [new THREE.Vector3(-0.17, 0.42, scooter ? -0.7 : -0.9)], engine: new THREE.Vector3(0, 0.45, -0.3), siren: null,
    seats, headroom: [2, 2], bars: new THREE.Vector3(...bars), pegs: new THREE.Vector3(...pegs),
  };
  const wheelGeoF = wF.build(), wheelGeoR = wR.build(), farGeo = Fb.det.build();
  return {
    id: def.id, st: { F: def.length / 2, R: -def.length / 2 }, ...geos, wheelGeo: null, wheelGeoF, wheelGeoR, farGeo,
    wheelMode: 'bike', riderGeo: buildRider(seats[0], anchors.bars, anchors.pegs, def.riderPose === 'ride' ? 'ride' : 'sit'),
    anchors, castDetail: true,
    tris0: tris(geos.paintGeo) + tris(geos.glassGeo) + tris(geos.detGeo) + tris(wheelGeoF) + tris(wheelGeoR), tris1: tris(farGeo),
  };
}

// --- boats -------------------------------------------------------------------------------------
/**
 * V hull lofted along z (stern → bow): keel at y = rise(t), chine, topside, gunwale at deck(t). Both sides + deck.
 * p: { L, hw, deck0, deck1, rise, dead, bowT, flare }
 */
function hull(sink, p, lo) {
  const nv = lo ? 6 : 18, L = p.L;
  const width = (t) => p.hw * (t < p.bowT ? 0.9 + 0.1 * Math.sin(t / p.bowT * Math.PI / 2) : Math.sqrt(Math.max(0, 1 - Math.pow((t - p.bowT) / (1 - p.bowT), 1.7))));
  const keel = (t) => p.rise * Math.pow(Math.max(0, (t - 0.5) / 0.5), 2.2);
  const deck = (t) => p.deck0 + (p.deck1 - p.deck0) * t * t;
  const sec = (t, u, out, side) => {
    const w = Math.max(0.012, width(t)), k = keel(t), d = deck(t);
    const pts = [[0, k], [w * 0.92, k + Math.min(p.dead * w, (d - k) * 0.5)], [w, (k + d) * 0.5 + 0.06], [w * 0.97, d]];
    const f = u * 3, i = Math.min(2, Math.floor(f)), r = f - i;
    out.set(side * (pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r), pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r, -L / 2 + t * L);
  };
  for (const side of [1, -1]) {
    use(sink, p.hullPaint ? 'paint' : 'det', m3(p.hullColor || C.hull, 0.1, 0.35));
    const b = sink[p.hullPaint ? 'paint' : 'det'];
    b.patch(3, nv, (u, v, out) => sec(v, u, out, side), { flip: side < 0 });
  }
  // deck: gunwale → centre line, slight crown
  for (const side of [1, -1]) {
    use(sink, p.deckPaint ? 'paint' : 'det', m3(p.deckColor || C.white, 0.05, 0.4));
    const b = sink[p.deckPaint ? 'paint' : 'det'];
    b.patch(2, nv, (u, v, out) => {
      const w = Math.max(0.012, width(v)) * 0.97, d = deck(v);
      out.set(side * w * (1 - u), d + p.crown * Math.sin(u * Math.PI / 2), -L / 2 + v * L);
    }, { flip: side < 0 });
  }
  // transom
  use(sink, 'det', m3(p.hullColor || C.hull, 0.1, 0.4));
  const w0 = width(0), k0 = keel(0), d0 = deck(0);
  const b = sink.det, z = -L / 2;
  const q = [[0, k0], [w0 * 0.92, k0 + Math.min(p.dead * w0, (d0 - k0) * 0.5)], [w0, (k0 + d0) * 0.5 + 0.06], [w0 * 0.97, d0], [0, d0 + p.crown]];
  const c0 = b.vert(0, (k0 + d0) * 0.5, z, 0, 0, -1);
  for (const side of [1, -1]) for (let i = 0; i < q.length - 1; i++) {
    const a = b.vert(side * q[i][0], q[i][1], z, 0, 0, -1), c = b.vert(side * q[i + 1][0], q[i + 1][1], z, 0, 0, -1);
    if (side > 0) b.tri(c0, c, a); else b.tri(c0, a, c);
  }
  return { width, keel, deck };
}

function procHull(def, style) {
  const L = def.length, hw = def.width / 2;
  const S = { paint: new GeoBuilder(), glass: new GeoBuilder(), det: new GeoBuilder(DET) };
  const Fb = { det: new GeoBuilder(DET) }; Fb.paint = Fb.det; Fb.glass = Fb.det;
  let seats, bars = null, pegs = null, engine, rider = null;
  for (const [sink, lo] of [[S, 0], [Fb, 1]]) {
    const seg = lo ? 6 : 12;
    if (style === 'jetski') {
      hull(sink, { L, hw, deck0: 0.4, deck1: 0.5, rise: 0.36, dead: 0.42, bowT: 0.45, crown: 0.05, hullColor: C.white, deckPaint: true }, lo);
      // saddle, sculpted hood / steering pod, footwells, handlebar, sponson stripes
      use(sink, 'det', m3(C.seat, 0, 0.7)).ellipsoid(0, 0.55, -0.42, 0.24, 0.16, 0.72, seg, lo ? 3 : 6);
      use(sink, 'paint').ellipsoid(0, 0.52, 0.62, 0.42, 0.24, 0.62, seg, lo ? 3 : 7);
      use(sink, 'paint').taperBox(0, 0.68, 0.3, 0.42, 0.16, 0.34, 0.7, 0.8, 0, -0.04);
      use(sink, 'det', m3(C.grey, 0.4, 0.4)).cyl(0, 0.74, 0.3, 0, 0.88, 0.24, 0.05, 0.04, 6);
      use(sink, 'det', m3(C.black, 0.3, 0.4)).cyl(-0.32, 0.9, 0.24, 0.32, 0.9, 0.24, 0.018, 0.018, 6);
      for (const s of [1, -1]) use(sink, 'det', m3(C.black, 0, 0.8)).cyl(s * 0.22, 0.9, 0.24, s * 0.34, 0.9, 0.24, 0.026, 0.026, 6);
      use(sink, 'det', m3(C.dark, 0, 0.8));
      for (const s of [1, -1]) sink.det.box(s * 0.36, 0.42, -0.35, 0.22, 0.03, 1.1);
      use(sink, 'det', m3(C.lamp, 0.2, 0.1), LIGHT.head).box(0, 0.62, 1.12, 0.3, 0.04, 0.05);
      use(sink, 'det', m3(C.red, 0.1, 0.3), LIGHT.tail).box(0, 0.42, -L / 2 - 0.005, 0.2, 0.04, 0.02);
      use(sink, 'det', m3(C.grey, 0.7, 0.35)).cyl(0, 0.16, -L / 2 + 0.1, 0, 0.16, -L / 2 - 0.1, 0.075, 0.06, seg, false, true);
      seats = [[0, 0.66, -0.3], [0, 0.68, -0.8]];
      bars = [0.3, 0.9, 0.24]; pegs = [0.34, 0.44, -0.16]; engine = [0, 0.45, -0.6];
    } else if (style === 'speedboat') {
      hull(sink, { L, hw, deck0: 1.0, deck1: 1.18, rise: 0.55, dead: 0.45, bowT: 0.5, crown: 0.04, hullColor: C.hull, hullPaint: true }, lo);
      use(sink, 'det', m3(C.white, 0, 0.6)).box(0, 0.7, -0.7, hw * 1.3, 0.12, L * 0.55);       // cockpit floor
      use(sink, 'det', m3(C.white, 0, 0.6));
      for (const s of [1, -1]) sink.det.taperBox(s * 0.5, 0.82, 0.1, 0.52, 0.4, 0.5, 1, 0.9);
      sink.det.taperBox(0, 0.85, -2.1, hw * 1.5, 0.42, 0.55, 1, 0.9);
      if (!lo) { use(sink, 'glass'); sink.glass.taperBox(0, 1.3, 0.9, hw * 1.4, 0.32, 0.06, 0.95, 1, 0, -0.1); }
      outboard(sink.det, -L / 2, 0.75, 0.95);
      use(sink, 'det', m3(C.lamp, 0.2, 0.1), LIGHT.head).box(0, 1.2, L / 2 - 0.35, 0.16, 0.05, 0.05);
      seats = [[-0.5, 0.66, 0.15], [0.5, 0.66, 0.15], [-0.45, 0.66, -1.75], [0.45, 0.66, -1.75]];
      engine = [0, 0.9, -L / 2 - 0.2];
    } else {
      hull(sink, { L, hw, deck0: 0.5, deck1: 0.6, rise: 0.25, dead: 0.3, bowT: 0.55, crown: 0, hullColor: C.wood, hullPaint: true }, lo);
      use(sink, 'det', m3(C.wood, 0, 0.7)).box(0, 0.32, -1.2, hw * 1.6, 0.04, 0.3);
      sink.det.box(0, 0.32, 0.18, hw * 1.7, 0.04, 0.3);
      outboard(sink.det, -L / 2, 0.42, 0.75);
      seats = [[0, 0.36, -1.2], [0, 0.32, 0.18]];
      engine = [0, 0.55, -L / 2 - 0.2];
    }
  }
  const geos = { paintGeo: S.paint.build(), glassGeo: S.glass.build(), detGeo: S.det.build() };
  const anchors = {
    headlights: lampAnchors([geos.detGeo], [LIGHT.head]), taillights: lampAnchors([geos.detGeo], [LIGHT.tail]),
    exhaust: [], engine: new THREE.Vector3(...engine), siren: null,
    seats: seats.map((s) => new THREE.Vector3(...s)), headroom: seats.map(() => 2),
  };
  if (!anchors.headlights.length) anchors.headlights.push(new THREE.Vector3(0, 0.8, L / 2));
  if (!anchors.taillights.length) anchors.taillights.push(new THREE.Vector3(0, 0.6, -L / 2));
  if (bars) {
    anchors.bars = new THREE.Vector3(...bars); anchors.pegs = new THREE.Vector3(...pegs);
    rider = buildRider(anchors.seats[0], anchors.bars, anchors.pegs, 'ride');
  }
  const farGeo = Fb.det.build();
  return {
    id: def.id, st: { F: L / 2, R: -L / 2 }, ...geos, wheelGeo: null, wheelGeoF: null, wheelGeoR: null, farGeo,
    wheelMode: 'none', riderGeo: rider, anchors, castDetail: true,
    tris0: tris(geos.paintGeo) + tris(geos.glassGeo) + tris(geos.detGeo), tris1: tris(farGeo),
  };
}

// ------------------------------------------------------------------------------------------------ entry
/** Type record for vehicleModels.buildType, or null when the def is a plain lofted car. */
export function extraType(def) {
  if (!def) return null;
  if (def.glb && glb.has(def.glb)) {
    try { return glbType(def); } catch (e) { /* broken pack: fall through to the procedural model */ }
  }
  switch (def.body) {
    case 'scooter': return procBike(def, 'scooter');
    case 'citybike': case 'bmx': case 'mtb': return bicycleType(def);
    case 'bike': return procBike(def, 'sport');
    case 'jetski': return procHull(def, 'jetski');
    case 'speedboat': return procHull(def, 'speedboat');
    case 'skiff': return procHull(def, 'skiff');
    default: return null;
  }
}
