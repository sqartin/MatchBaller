// Visual tuning parts for gameplay/modShop.js — built for BOTH the procedural (lofted) cars and the downloaded textured
// cars, without touching the shared vehicle caches.
//
// createModVisual(vehicle) → ModVisual {
//   apply(mods)          rebuild what changed: one merged "mods" mesh (spoiler, hood scoop / blower, side skirts + kit,
//                        exhaust tips and the four custom rims) drawn with the vehicle's OWN detail material — same
//                        shader program, same uniforms: paint-masked parts (aux.w = 1) follow the body paint (uPaint)
//                        on procedural and textured cars alike; rim vertices are tagged aux.z = WHEEL_ID + i so the
//                        detail vertex shader moves them with wheel i (pivot · spin, uWheel). = 1 extra draw call.
//                        Neon underglow: one additive ground quad (shared material per colour). Nitro flame: additive
//                        cones at the exhaust anchors, only drawn while boosting. Paint finish (procedural paint mesh
//                        only: matte / pearl / gloss variants of the paint material, ref-counted), window tint (tinted
//                        clone of the clean glass material), suspension lowering (body meshes −d, wheel pivots +d).
//   update(dt, { night, boost })   per frame (after vehicles.update): re-applies finish / tint when the model swapped
//                        materials (damage, repaint, quality change), keeps the mods mesh on the current detail
//                        material, LOD visibility, lowering offsets, neon strength (stronger at night), flame flicker.
//   hasPaintMesh (bool: finish options available), stats { triangles }, dispose() }
// Geometry is cached per vehicle type × part set (ref-counted). Model internals used (vehicleModels.js layout):
// group children [paint, detail, glass, far, box, …pivots, blob, beam]; detail material = material.userData.u.
import * as THREE from 'three';
import { GeoBuilder, lin } from '../entities/vehicleModelGeo.js';
import { ATLAS } from '../entities/vehicleModelAtlas.js';
import { WHEEL_ID, glassMaterial, unitPlane } from '../entities/vehicleModelMaterials.js';
import { LOWER_M } from './modData.js';

const DET_LAYOUT = { uv: true, aux: { name: 'aux', size: 4 } };
const U = ATLAS.white.u + 4, V = ATLAS.white.v;            // uv.x > 3.5: shared atlas (white texel), no plate offset
const M = {                                                // [linear colour, metalness, roughness]
  chrome: [lin(0xe9ebee), 1, 0.07], dark: [lin(0x121315), 0.2, 0.45], carbon: [lin(0x17181b), 0.4, 0.3],
  silver: [lin(0xc9ced4), 0.9, 0.22], gun: [lin(0x45484d), 0.85, 0.3], gold: [lin(0xc9a13a), 0.95, 0.25], rubber: [lin(0x0c0c0d), 0, 0.92],
  white: [lin(0xf2f2ee), 0.3, 0.35], vent: [lin(0x050506), 0, 0.9],
};
const BODY = [[1, 1, 1], 0.45, 0.38];
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4();

// ------------------------------------------------------------------------------------------------ probe
const probes = new Map();
/** Height profile of a vehicle type from its LOD0 geometry: top[z bin] (centre strip), zMin / zMax. */
function probe(def, meshes) {
  let p = probes.get(def.id);
  if (p) return p;
  const N = 28, L = def.length, top = new Float32Array(N).fill(0), half = def.width * 0.28;
  let zMin = Infinity, zMax = -Infinity, yMax = 0;
  for (const mesh of meshes) {
    const g = mesh && mesh.geometry, P = g && g.attributes.position, A = g && g.attributes.aux;
    if (!P) continue;
    for (let i = 0; i < P.count; i++) {
      if (A && A.getZ(i) > WHEEL_ID - 0.5) continue;
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (Math.abs(x) > def.width * 0.6 || Math.abs(z) > L * 0.6 || y > def.height * 1.3) continue;
      if (y > 0.25) { if (z < zMin) zMin = z; if (z > zMax) zMax = z; }
      if (y > yMax) yMax = y;
      if (Math.abs(x) > half) continue;
      const k = Math.max(0, Math.min(N - 1, Math.floor((z / L + 0.5) * N)));
      if (y > top[k]) top[k] = y;
    }
  }
  if (!(zMax > zMin)) { zMin = -L / 2; zMax = L / 2; }
  const at = (z) => top[Math.max(0, Math.min(N - 1, Math.floor((z / L + 0.5) * N)))] || def.height * 0.7;
  p = { top, zMin, zMax, yMax: yMax || def.height, at, N, L };
  probes.set(def.id, p);
  return p;
}

// ------------------------------------------------------------------------------------------------ geometry
function mat(b, m, mask = 0) { b.col(m[0]); b.aux(m[1], m[2], 0, mask); b.setUV(U, V); return b; }
function bodyMat(b, color2) { if (typeof color2 === 'number') return mat(b, [lin(color2), 0.45, 0.32], 0); return mat(b, BODY, 1); }

function buildRim(b, def, style, color2) {
  const r = def.wheelRadius, hw = def.wheelWidth / 2, rr = r * 0.66, x0 = hw * 0.9, x1 = hw * 0.99;
  const paintRim = typeof color2 === 'number';
  const face = paintRim ? [lin(color2), 0.7, 0.3] : style === 'alti' ? M.gun : style === 'turbin' ? M.white : M.silver;
  const spokes = (n, w, a0, rIn, rOut, m, xa = x0 + 0.004, xb = x1, twist = 0) => {
    mat(b, m);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2, mid = (rIn + rOut) / 2;
      _m.makeRotationX(a);
      _r.makeRotationY(twist); _m.multiply(_r);
      b.transform(_m);
      b.box((xa + xb) / 2, mid, 0, xb - xa, rOut - rIn, w);
      b.transform(null);
    }
  };
  // dark barrel face hides the stock spokes; lip ring + spokes + centre cap
  mat(b, M.dark); b.discX(x0, rr, 20, 1);
  mat(b, style === 'derin' ? M.chrome : face); b.discX(x1, rr * 1.02, 20, 1, 0, 0, rr * (style === 'derin' ? 0.7 : 0.88));
  switch (style) {
    case 'yildiz': spokes(5, rr * 0.22, 0, rr * 0.18, rr * 0.92, face); break;
    case 'cok': spokes(10, rr * 0.09, 0, rr * 0.2, rr * 0.9, face); break;
    case 'alti': spokes(6, rr * 0.27, 0.3, rr * 0.18, rr * 0.9, face); break;
    case 'derin': spokes(5, rr * 0.16, 0, rr * 0.16, rr * 0.72, paintRim ? face : M.gun, x0 - 0.01, x1 - 0.03); break;
    case 'turbin': mat(b, face); b.discX(x1 - 0.004, rr * 0.88, 20, 1); spokes(12, rr * 0.05, 0, rr * 0.3, rr * 0.86, M.gun, x1 - 0.004, x1 + 0.006, 0.5); break;
    case 'tel': spokes(16, rr * 0.035, 0, rr * 0.16, rr * 0.92, M.chrome, x0 + 0.01, x0 + 0.03, 0.35); spokes(16, rr * 0.035, 0.2, rr * 0.16, rr * 0.92, M.chrome, x0 + 0.03, x0 + 0.05, -0.35); break;
    default: break;
  }
  mat(b, style === 'tel' || style === 'derin' ? M.chrome : M.gun);
  b.cyl(x0, 0, 0, x1 + (style === 'tel' ? 0.06 : 0.012), 0, 0, rr * 0.17, rr * 0.13, 10, false, true);
}

function buildBody(b, def, P, mods, anchors) {
  const W = def.width, c2 = mods.color2;
  const rearZ = P.zMin, frontZ = P.zMax, len = frontZ - rearZ;
  // rear deck height: highest point in the last 18 % of the body
  let deck = 0;
  for (let z = rearZ + 0.05; z < rearZ + len * 0.18; z += 0.05) deck = Math.max(deck, P.at(z));
  if (mods.spoiler === 'lip') {
    bodyMat(b, c2); b.taperBox(0, deck + 0.025, rearZ + 0.16, W * 0.78, 0.05, 0.2, 1, 0.5, 0, -0.04);
  } else if (mods.spoiler === 'wing' || mods.spoiler === 'gt') {
    const gt = mods.spoiler === 'gt', h = gt ? 0.3 : 0.17, span = W * (gt ? 0.96 : 0.84), zc = rearZ + 0.2;
    mat(b, gt ? M.carbon : M.dark);
    for (const s of [-1, 1]) b.box(s * W * 0.27, deck + h / 2, zc, 0.045, h + 0.02, 0.1);
    bodyMat(b, c2);
    b.taperBox(0, deck + h + 0.025, zc - 0.02, span, 0.05, gt ? 0.34 : 0.26, 1, 0.55, 0, 0.05);
    mat(b, gt ? M.carbon : M.dark);
    for (const s of [-1, 1]) b.box(s * span / 2, deck + h + 0.02, zc - 0.02, 0.02, gt ? 0.18 : 0.12, gt ? 0.38 : 0.28);
  }
  // hood scoop: on the bonnet, a quarter of the body length behind the nose
  const hz = frontZ - len * 0.24, hy = P.at(hz);
  if (mods.scoop === 'scoop') {
    bodyMat(b, c2); b.taperBox(0, hy + 0.04, hz, 0.52, 0.08, 0.62, 0.8, 0.85, 0, -0.04);
    mat(b, M.vent); b.box(0, hy + 0.045, hz + 0.29, 0.38, 0.05, 0.02);
  } else if (mods.scoop === 'twin') {
    for (const s of [-1, 1]) { bodyMat(b, c2); b.taperBox(s * W * 0.2, hy + 0.035, hz, 0.24, 0.07, 0.55, 0.8, 0.85); mat(b, M.vent); b.box(s * W * 0.2, hy + 0.04, hz + 0.26, 0.17, 0.045, 0.02); }
  } else if (mods.scoop === 'blower') {
    mat(b, M.chrome); b.box(0, hy + 0.1, hz + 0.05, 0.36, 0.2, 0.42);
    mat(b, M.dark); b.box(0, hy + 0.24, hz + 0.05, 0.3, 0.09, 0.34);
    mat(b, M.vent); b.box(0, hy + 0.29, hz + 0.05, 0.26, 0.012, 0.28);
    bodyMat(b, c2); b.box(0, hy + 0.012, hz + 0.05, 0.5, 0.025, 0.56);
  }
  // side skirts between the wheels (+ front lip / rear diffuser for the wide kit)
  if (mods.skirt) {
    const z0 = -def.wheelBase / 2 + def.wheelRadius * 1.05, z1 = def.wheelBase / 2 - def.wheelRadius * 1.05;
    const y0 = Math.max(0.1, def.wheelRadius * 0.42), wide = mods.skirt === 'wide';
    for (const s of [-1, 1]) {
      bodyMat(b, c2); b.box(s * (W / 2 - 0.02), y0 + 0.07, (z0 + z1) / 2, wide ? 0.09 : 0.06, 0.14, Math.max(0.2, z1 - z0));
      mat(b, M.carbon); b.box(s * (W / 2 - 0.02), y0 - 0.005, (z0 + z1) / 2, wide ? 0.11 : 0.075, 0.02, Math.max(0.2, z1 - z0));
    }
    if (wide) {
      mat(b, M.carbon);
      b.taperBox(0, y0 - 0.01, frontZ - 0.12, W * 0.86, 0.05, 0.22, 1, 0.6, 0, 0.05);
      b.box(0, y0 + 0.02, rearZ + 0.1, W * 0.7, 0.08, 0.16);
      for (let i = -2; i <= 2; i++) b.box(i * W * 0.12, y0 - 0.02, rearZ + 0.12, 0.02, 0.08, 0.2);
    }
  }
  // exhaust tips at the model's exhaust anchors (side pipes before the rear wheels)
  if (mods.exhaust) {
    mat(b, M.chrome);
    const ex = anchors && anchors.exhaust && anchors.exhaust.length ? anchors.exhaust : [{ x: W * 0.28, y: 0.3, z: rearZ + 0.05 }];
    if (mods.exhaust === 'side') {
      const zs = -def.wheelBase / 2 + def.wheelRadius * 1.25, y = Math.max(0.16, def.wheelRadius * 0.5);
      for (const s of [-1, 1]) { b.cyl(s * (W / 2 - 0.1), y, zs, s * (W / 2 + 0.06), y, zs, 0.05, 0.055, 10, false, true); mat(b, M.vent); b.discX(s * (W / 2 + 0.061), 0.04, 8, s, y, zs); mat(b, M.chrome); }
    } else {
      const r = mods.exhaust === 'big' ? 0.07 : 0.042;
      for (const e of ex) {
        const ez = Math.min(e.z, rearZ + 0.08);
        const offs = mods.exhaust === 'twin' ? [-0.055, 0.055] : [0];
        for (const o of offs) {
          b.cyl(e.x + o, e.y, ez + 0.14, e.x + o, e.y, ez - 0.06, r, r * 1.08, 10, false, false);
          mat(b, M.vent); b.transform(_m.makeRotationY(Math.PI / 2).setPosition(e.x + o, e.y, ez - 0.055)); b.discX(0, r * 0.85, 10, 1); b.transform(null); mat(b, M.chrome);
        }
      }
    }
  }
}

const geoCache = new Map();
function partsGeometry(def, P, mods, anchors) {
  const key = def.id + '|' + [mods.wheel, mods.spoiler, mods.scoop, mods.skirt, mods.exhaust, mods.color2].join(',');
  let e = geoCache.get(key);
  if (e) { e.refs++; return e; }
  const b = new GeoBuilder(DET_LAYOUT);
  buildBody(b, def, P, mods, anchors);
  const bodyTris = b.triangles;
  if (mods.wheel && def.kind !== 'bike') {
    for (let i = 0; i < 4; i++) {
      const w = new GeoBuilder(DET_LAYOUT);
      buildRim(w, def, mods.wheel, mods.color2);
      const A = w.AUX;
      for (let k = 2; k < A.length; k += 4) A[k] = WHEEL_ID + i;
      if (i === 1 || i === 3) {                                      // right-hand wheels: turned by π (as the stock ones)
        for (let k = 0; k < w.P.length; k += 3) { w.P[k] = -w.P[k]; w.P[k + 2] = -w.P[k + 2]; w.N[k] = -w.N[k]; w.N[k + 2] = -w.N[k + 2]; }
      }
      b.append(w);
    }
  }
  if (!b.triangles) { e = { key, geo: null, refs: 1, tris: 0 }; geoCache.set(key, e); return e; }
  const geo = b.build();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, def.height / 2, 0), Math.hypot(def.length, def.width, def.height) * 0.6);
  e = { key, geo, refs: 1, tris: b.triangles, bodyTris };
  geoCache.set(key, e);
  return e;
}
function releaseGeo(e) {
  if (!e || --e.refs > 0) return;
  geoCache.delete(e.key);
  if (e.geo) e.geo.dispose();
}

// ------------------------------------------------------------------------------------------------ neon / flame
let glowTex = null;
function neonTexture() {
  if (glowTex) return glowTex;
  const s = 64, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d'), img = g.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = Math.abs((x + 0.5) / s * 2 - 1), v = Math.abs((y + 0.5) / s * 2 - 1);
    // bright rim just outside the body outline, soft falloff outwards and a dimmer centre
    // body outline at d ≈ 0.55 (the quad is ~1.8 × the car): bright band just outside it, soft fall-off to the edge
    const d = Math.max(u, v), ring = Math.exp(-((d - 0.6) * (d - 0.6)) / 0.02), tail = d > 0.6 ? Math.max(0, 1 - (d - 0.6) / 0.38) : 1;
    const a = Math.min(1, (d < 0.6 ? 0.55 : 0) + ring * 0.9 * tail + (d > 0.6 ? 0.35 * tail * tail : 0));
    const o = (y * s + x) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = 255; img.data[o + 3] = Math.round(255 * a);
  }
  g.putImageData(img, 0, 0);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
const neonMats = new Map();
function neonMaterial(hex) {
  let m = neonMats.get(hex);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ map: neonTexture(), color: hex, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    m.name = 'mod-neon'; neonMats.set(hex, m);
  }
  return m;
}
let flameMat = null;
const flameGeos = new Map();
function flameGeometry(def, anchors, mods) {
  const key = def.id + '|' + (mods.exhaust || '');
  let g = flameGeos.get(key);
  if (g) return g;
  const b = new GeoBuilder({ colorSize: 3 });
  const ex = anchors && anchors.exhaust && anchors.exhaust.length ? anchors.exhaust : [{ x: def.width * 0.28, y: 0.3, z: -def.length / 2 }];
  const pts = mods.exhaust === 'side' ? [-1, 1].map((s) => ({ x: s * (def.width / 2 + 0.06), y: Math.max(0.16, def.wheelRadius * 0.5), z: -def.wheelBase / 2 + def.wheelRadius * 1.25, side: s })) : ex.map((e) => ({ x: e.x, y: e.y, z: e.z - 0.06, side: 0 }));
  for (const p of pts) {
    const dx = p.side ? p.side * 0.55 : 0, dz = p.side ? 0 : -0.7;
    b.color(1, 0.42, 0.06); b.cyl(p.x, p.y, p.z, p.x + dx, p.y, p.z + dz, 0.09, 0.0, 8, true, false);
    b.color(0.55, 0.7, 1); b.cyl(p.x, p.y, p.z - (p.side ? 0 : 0.01), p.x + dx * 0.55, p.y, p.z + dz * 0.55, 0.055, 0.0, 8, false, false);
  }
  g = b.build();
  flameGeos.set(key, g);
  return g;
}
function getFlameMat() {
  // normal blend (not additive): the flame must read on a sunlit road too
  if (!flameMat) { flameMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, fog: false }); flameMat.name = 'mod-flame'; }
  return flameMat;
}

// ------------------------------------------------------------------------------------------------ paint finish / tint
const finishMats = new Map();
function finishMaterial(base, finish) {
  const key = base.uuid + finish;
  let e = finishMats.get(key);
  if (!e) {
    const phong = !!base.isMeshPhongMaterial || !!base.isMeshLambertMaterial;
    const color = base.color.clone();
    let m;
    if (phong) {
      m = finish === 'matte' ? new THREE.MeshLambertMaterial({ color, vertexColors: true })
        : new THREE.MeshPhongMaterial({ color, vertexColors: true, specular: new THREE.Color(finish === 'pearl' ? 0x9a92b0 : 0xb0b0b0), shininess: finish === 'pearl' ? 90 : 150 });
      if (finish !== 'matte' && base.onBeforeCompile) { m.onBeforeCompile = base.onBeforeCompile; m.customProgramCacheKey = base.customProgramCacheKey; }
    } else if (finish === 'matte') m = new THREE.MeshStandardMaterial({ color, vertexColors: true, metalness: 0.08, roughness: 0.7 });
    else if (finish === 'pearl') m = new THREE.MeshPhysicalMaterial({ color, vertexColors: true, metalness: 0.3, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.7, iridescence: 0.45, iridescenceIOR: 1.4, iridescenceThicknessRange: [200, 400] });
    else m = new THREE.MeshPhysicalMaterial({ color, vertexColors: true, metalness: 0.02, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.02 });
    m.name = 'vehicle-paint-' + finish;
    e = { key, mat: m, refs: 0, base };
    finishMats.set(key, e);
  }
  e.refs++;
  return e;
}
function releaseFinish(e) {
  if (!e || --e.refs > 0) return;
  finishMats.delete(e.key); e.mat.dispose();
}
const tintMats = new Map();
function tintMaterial(base, level) {
  const key = base.uuid + ':' + level;
  let m = tintMats.get(key);
  if (!m) {
    m = base.clone();
    m.color.setHex(0x040506);
    m.opacity = [base.opacity, 0.9, 0.95, 0.985][level] || base.opacity;
    m.name = 'vehicle-glass-tint';
    tintMats.set(key, m);
  }
  return m;
}

// ------------------------------------------------------------------------------------------------ per vehicle
export function createModVisual(vehicle) {
  const model = vehicle && vehicle.model, def = vehicle && vehicle.def;
  if (!model || !model.group || !def) return null;
  const kids = model.group.children;
  const meshes = kids.filter((c) => c.isMesh);
  const paintMesh = meshes.find((m) => m.material && m.material.name === 'vehicle-paint') || null;
  const detMesh = meshes.find((m) => m.material && m.material.userData && m.material.userData.u) || null;
  const glassMesh = meshes.find((m) => m.material && m.material.name === 'vehicle-glass') || null;
  if (!detMesh) return null;
  const plane = unitPlane();
  const bodyMeshes = meshes.filter((m) => m.geometry !== plane);            // paint, detail, glass, far, box, rider
  const hasPaintMesh = !!(paintMesh && paintMesh.geometry.index && paintMesh.geometry.index.count > 0);   // textured cars: empty paint geometry
  const P = probe(def, [paintMesh, detMesh, glassMesh].filter(Boolean));
  const wheels = model.wheels;

  let mods = {}, geoE = null, finishE = null, tintLevel = 0, lowerD = 0, appliedLower = 0, disposed = false;
  const modsMesh = new THREE.Mesh(new THREE.BufferGeometry(), detMesh.material);
  modsMesh.name = 'vehicle-mods'; modsMesh.castShadow = true; modsMesh.visible = false; modsMesh.frustumCulled = true;
  modsMesh.onBeforeRender = () => {
    const u = modsMesh.material && modsMesh.material.userData && modsMesh.material.userData.u;
    if (!u || !u.uWheel) return;
    for (let i = 0; i < 4; i++) if (wheels[i]) u.uWheel.value[i].multiplyMatrices(wheels[i].pivot.matrix, wheels[i].spin.matrix);
  };
  const emptyGeo = modsMesh.geometry;
  model.group.add(modsMesh);
  const neon = new THREE.Mesh(plane, neonMaterial(0xffffff));
  neon.name = 'vehicle-neon'; neon.visible = false; neon.renderOrder = 1; neon.frustumCulled = true;
  neon.scale.set((def.width + 0.34) / 0.6, 1, (def.length + 0.34) / 0.6); neon.position.y = 0.1;   // glow band (texture d = 0.6) 17 cm outside the body
  model.group.add(neon);
  let flame = null;

  function setLower(d) {
    if (d === appliedLower) return;
    const delta = d - appliedLower;
    appliedLower = d;
    for (const m of bodyMeshes) m.position.y -= delta;
    modsMesh.position.y = -d;
  }

  const api = {
    get mods() { return mods; },
    hasPaintMesh, stats: { triangles: 0 },
    apply(next) {
      if (disposed) return;
      next = next || {};
      const old = mods; mods = { ...next };
      // parts geometry
      const gk = (m) => [m.wheel, m.spoiler, m.scoop, m.skirt, m.exhaust, m.color2].join(',');
      if (!geoE || gk(old) !== gk(mods)) {
        const e = partsGeometry(def, P, mods, model.anchors);
        releaseGeo(geoE); geoE = e;
        modsMesh.geometry = e.geo || emptyGeo;
        api.stats.triangles = e.tris;
      }
      // flame geometry follows the exhaust choice
      if (mods.nitro || old.nitro) {
        const fg = flameGeometry(def, model.anchors, mods);
        if (!flame) { flame = new THREE.Mesh(fg, getFlameMat()); flame.name = 'vehicle-flame'; flame.visible = false; flame.frustumCulled = false; model.group.add(flame); }
        else flame.geometry = fg;
      }
      // finish (procedural paint mesh only)
      if ((old.finish || null) !== (mods.finish || null) && finishE) {
        if (paintMesh && paintMesh.material === finishE.mat) paintMesh.material = finishE.base;
        releaseFinish(finishE); finishE = null;
      }
      tintLevel = mods.tint || 0;
      lowerD = LOWER_M[mods.lower || 0] || 0;
      if (mods.neon) neon.material = neonMaterial(mods.neon);
      api.update(0, null);
    },
    update(dt, s) {
      if (disposed) return;
      const lod = model.lod || 0, near = lod === 0;
      // keep sharing the detail material (refreshMaterials() swaps it on quality changes)
      if (modsMesh.material !== detMesh.material) modsMesh.material = detMesh.material;
      const showMods = near && !!(geoE && geoE.geo) && model.group.visible;
      if (modsMesh.visible !== showMods) modsMesh.visible = showMods;
      // finish: re-wrap the current paint material when the model replaced it (repaint / damage / shading)
      if (paintMesh && hasPaintMesh) {
        const cur = paintMesh.material;
        if (mods.finish) {
          if (!finishE || cur !== finishE.mat) {
            const base = cur && cur.userData && cur.userData.entry ? cur : null;      // the model's own (ref-counted) paint
            if (base) {
              if (!finishE || finishE.base !== base) { const e = finishMaterial(base, mods.finish); releaseFinish(finishE); finishE = e; }
              paintMesh.material = finishE.mat;
            }
          }
        } else if (finishE) {
          if (paintMesh.material === finishE.mat) paintMesh.material = finishE.base;
          releaseFinish(finishE); finishE = null;
        }
      }
      // window tint over the clean glass only
      if (glassMesh) {
        const clean = glassMaterial(0), cur = glassMesh.material;
        if (tintLevel > 0 && cur === clean) glassMesh.material = tintMaterial(clean, tintLevel);
        else if (cur && cur.name === 'vehicle-glass-tint' && (tintLevel <= 0 || cur !== tintMaterial(clean, tintLevel))) glassMesh.material = tintLevel > 0 ? tintMaterial(clean, tintLevel) : clean;
      }
      // lowering: body meshes down, wheels (written by vehicles.update this frame when visible) back up
      setLower(lowerD);
      if (appliedLower && model.group.visible && s && s.pivotsFresh) for (let i = 0; i < 4; i++) if (wheels[i]) wheels[i].pivot.position.y += appliedLower;
      // neon
      const neonOn = !!mods.neon && lod < 2 && vehicle.alive !== false;
      if (neon.visible !== neonOn) neon.visible = neonOn;
      if (neonOn) neon.material.opacity = 0.32 + 0.68 * (s ? s.night || 0 : 0);
      if (flame) {
        const boost = !!(s && s.boost) && lod < 2;
        flame.visible = boost;
        if (boost) { const t = (s.time || 0) * 31; flame.scale.set(1, 0.9 + 0.2 * Math.sin(t * 1.7), 0.75 + 0.45 * Math.abs(Math.sin(t))); }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      setLower(0);
      if (paintMesh && finishE && paintMesh.material === finishE.mat) paintMesh.material = finishE.base;
      releaseFinish(finishE); finishE = null;
      if (glassMesh && glassMesh.material && glassMesh.material.name === 'vehicle-glass-tint') glassMesh.material = glassMaterial(0);
      model.group.remove(modsMesh); model.group.remove(neon); if (flame) model.group.remove(flame);
      releaseGeo(geoE); geoE = null;
      emptyGeo.dispose();
    },
  };
  return api;
}

export const _modPartsDebug = { probes, geoCache, finishMats };
