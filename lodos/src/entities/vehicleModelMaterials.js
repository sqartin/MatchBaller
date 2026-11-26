// Materials for the procedural vehicles (entities/vehicleModels.js).
//   createDetailMaterial(map?)  per-vehicle MeshStandardMaterial for the merged "detail" mesh (trim, lamps, liveries,
//                               plates, LOD1 body). All instances share ONE shader program; per-vehicle state lives in
//                               material.userData.u = { uLights, uPaint, uPlate, uWear } (uniform objects).
//                               Vertex attribute aux = (metalness, roughness, light id, paint mask).
//                               map (optional) = a textured car's own atlas (tools/pack-cars.mjs): its alpha (0.5..1) is a
//                               per-texel paint mask (tint where aux.w · (2·alpha − 1) > 0.5); vertices with uv.x > 1.5 still
//                               sample the shared livery / plate atlas (uv.x > 3.5: atlas at uv − (4, 0), no plate offset).
//                               Potato (setPaintShading('phong')): the detail / wheel / glass materials are Lambert / Phong
//                               variants of the same patched shader (no PBR, no env map); createDetailMaterial(map, u) reuses
//                               uniform objects so vehicleModels.refreshMaterials() can swap the shading in place.
//                               Wheels merged into the detail mesh (vehicleModels.js, rendering pass): vertices with
//                               aux.z = WHEEL_ID + i (i = 0..3) are moved by uWheel[i] (pivot · spin matrix of wheel i).
//   LIGHT                       light-id table for the uLights uniform array. LIGHT.lift is not a lamp: vertices tagged
//                               with it are raised by uLights[lift] metres in the vertex shader (active rear spoiler)
//   wheelMaterial() / burntWheelMaterial()   shared detail-shader materials for every wheel (no lamps)
//   acquirePaint(hex, wear) / releasePaint(mat)   ref-counted clearcoat paint cache (per colour × wear step × shading)
//   setPaintShading('pbr' | 'phong')   'phong' (potato preset, quality.lambert): cheap Blinn-Phong paint with a tight
//                               sun highlight and a fresnel-ish sky sheen instead of the clearcoat PBR + env map
//                               (vehicles.js switches it on 'quality:changed' and calls model.refreshMaterials())
//   glassMaterial(state)        0 clean, 1 cracked / dusty, 2 burnt
//   blobMaterial(), beamMaterial(), unitPlane()   contact shadow and fake headlight pool (the pool fades out near the camera
//                               while fx/cityLights.js lights the road with real headlight cones)
//   WEAR_STEPS                  number of paint wear steps (0 = factory fresh … WEAR_STEPS = wreck)
import * as THREE from 'three';
import { getAtlasTexture } from './vehicleModelAtlas.js';
import { CITY } from '../fx/cityLights.js';

export const LIGHT = { none: 0, head: 1, tail: 2, brake: 3, reverse: 4, indL: 5, indR: 6, sirenR: 7, sirenB: 8, sign: 9, drl: 10, lift: 11, count: 12 };
export const WEAR_STEPS = 5;
/** aux.z of merged wheel vertices: WHEEL_ID + wheel index (0..3, FL FR RL RR); never a lamp. */
export const WHEEL_ID = 20;

function patchDetail(shader) {
  const u = this.userData.u;
  shader.uniforms.uLights = u.uLights; shader.uniforms.uPaint = u.uPaint; shader.uniforms.uPlate = u.uPlate; shader.uniforms.uWear = u.uWear;
  shader.uniforms.uAtlas = ATLAS_U; shader.uniforms.uTexd = u.uTexd; shader.uniforms.uWheel = u.uWheel;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nuniform mat4 uWheel[4];`)
    // merged wheels: hub-local wheel vertices → group space through the wheel's pivot · spin matrix
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\nint vmW = int(aux.z - ${WHEEL_ID}.0 + 0.5);\nif (aux.z > ${WHEEL_ID}.0 - 0.5) objectNormal = mat3(uWheel[vmW]) * objectNormal;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nif (aux.z > ${WHEEL_ID}.0 - 0.5) transformed = (uWheel[vmW] * vec4(transformed, 1.0)).xyz;`)
    .replace('#include <common>', '#include <common>\nattribute vec4 aux;\nvarying vec4 vAux;\nvarying float vAtl;\nuniform vec2 uPlate;')
    .replace('#include <common>', `#include <common>\nuniform float uLights[${LIGHT.count}];`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nif (abs(aux.z - ${LIGHT.lift}.0) < 0.5) { transformed.y += uLights[${LIGHT.lift}]; transformed.z -= uLights[${LIGHT.lift}] * 0.25; }`)
    .replace('#include <uv_vertex>', '#include <uv_vertex>\nvAux = aux;\nvAtl = uv.x > 1.5 ? 1.0 : 0.0;\n#ifdef USE_MAP\nif (uv.x > 3.5) vMapUv = uv - vec2(4.0, 0.0);\nelse if (uv.x > 1.5) vMapUv = uv - vec2(2.0, 0.0) + uPlate;\n#endif');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec4 vAux;\nvarying float vAtl;\nuniform sampler2D uAtlas;\nuniform float uTexd;\nuniform float uLights[${LIGHT.count}];\nuniform vec3 uPaint;\nuniform float uWear;`)
    // textured cars: map = the car's own atlas (alpha = paint mask); uv.x > 1.5 samples the shared livery / plate atlas
    .replace('#include <map_fragment>', `float vmMask = 1.0;
      #ifdef USE_MAP
        vec4 vmTex = vAtl > 0.5 ? texture2D(uAtlas, vMapUv) : texture2D(map, vMapUv);
        vmMask = vAtl > 0.5 ? 1.0 : clamp(vmTex.a * 2.0 - 1.0, 0.0, 1.0);
        diffuseColor.rgb *= vmTex.rgb;
      #endif`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uPaint, step(0.5, vAux.w * vmMask));
      vec3 vmGrime = vec3(0.045, 0.04, 0.035);
      diffuseColor.rgb = mix(diffuseColor.rgb, vmGrime, uWear * (0.6 + 0.4 * uWear));`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(vAux.y, 1.0, uWear * 0.85);')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vAux.x * (1.0 - uWear * 0.8);')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      int vmLight = int(vAux.z + 0.5);
      if (vmLight > 0 && vmLight < ${LIGHT.count} && vmLight != ${LIGHT.lift}) totalEmissiveRadiance += diffuseColor.rgb * uLights[vmLight] * (1.0 - uTexd * vmMask * (1.0 - vAtl));`);
}
const detailKey = () => 'lodos-vehicle-detail';
const ATLAS_U = { value: null };

/** @returns {THREE.MeshStandardMaterial | THREE.MeshLambertMaterial} with userData.u (uniform objects; pass `u` to
 *  rebuild a vehicle's material with another shading but the same lamp / paint / plate state) */
export function createDetailMaterial(map = null, u = null) {
  const atlas = getAtlasTexture();
  ATLAS_U.value = atlas;
  const m = shading === 'phong'
    ? new THREE.MeshLambertMaterial({ vertexColors: true, map: map || atlas })
    : new THREE.MeshStandardMaterial({ vertexColors: true, map: map || atlas, roughness: 1, metalness: 1 });
  m.userData.u = u || {
    uLights: { value: new Float32Array(LIGHT.count) }, uPaint: { value: new THREE.Color(1, 1, 1) },
    uPlate: { value: new THREE.Vector2() }, uWear: { value: 0 }, uTexd: { value: map ? 1 : 0 },
    uWheel: { value: [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()] },
  };
  m.onBeforeCompile = patchDetail;
  m.customProgramCacheKey = detailKey;
  return m;
}

const wheelMats = {}, wheelBurnts = {};
export function wheelMaterial() {
  if (!wheelMats[shading]) { const m = createDetailMaterial(); m.name = 'vehicle-wheel'; wheelMats[shading] = m; }
  return wheelMats[shading];
}

/** Shared charred wheel material for wrecks. */
export function burntWheelMaterial() {
  if (!wheelBurnts[shading]) { const m = createDetailMaterial(); m.userData.u.uWear.value = 1; m.name = 'vehicle-wheel-burnt'; wheelBurnts[shading] = m; }
  return wheelBurnts[shading];
}

// ------------------------------------------------------------------------------------------------ paint
const paints = new Map();
const _c = new THREE.Color(), _char = new THREE.Color(0x0e0d0b), _dust = new THREE.Color(0x4a4238);
let shading = 'pbr';
export function setPaintShading(mode) { shading = mode === 'phong' ? 'phong' : 'pbr'; }
export function paintShading() { return shading; }
// potato paint: Phong + a view-angle sheen (sky colour at grazing angles) that reads as a lacquer reflection; its
// strength follows the daylight (setPaintSheen, driven by vehicles.js from sky.nightFactor)
const SHEEN = { value: 0.55 };
export function setPaintSheen(v) { SHEEN.value = v; }
function patchSheen(sh) {
  sh.uniforms.uSheen = SHEEN;
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSheen;').replace('#include <opaque_fragment>', `
    float vmF = 1.0 - clamp(dot(normalize(vViewPosition), -normal), 0.0, 1.0);
    vmF = vmF * vmF * vmF;
    outgoingLight += vec3(0.42, 0.5, 0.6) * vmF * uSheen * (0.35 + 0.65 * clamp(normal.y * 0.5 + 0.5, 0.0, 1.0));
    #include <opaque_fragment>`);
}
/** Clearcoat paint for a colour at a wear step (0..WEAR_STEPS). Shared: release it with releasePaint(). */
export function acquirePaint(hex, wear = 0) {
  const key = (hex * 8 + wear) * 2 + (shading === 'phong' ? 1 : 0);
  let e = paints.get(key);
  if (!e) {
    const w = wear / WEAR_STEPS, wreck = wear >= WEAR_STEPS;
    _c.setHex(hex);
    // light solid colours carry less flake, dark ones read as deep metallic
    const lum = 0.2126 * _c.r + 0.7152 * _c.g + 0.0722 * _c.b;
    const metal = THREE.MathUtils.lerp(0.62, 0.22, Math.min(1, lum * 1.6));
    if (wreck) _c.copy(_char); else _c.lerp(_dust, w * 0.5).multiplyScalar(1 - w * 0.35);
    const mat = shading === 'phong'
      ? new THREE.MeshPhongMaterial({ color: _c.clone(), vertexColors: true, specular: new THREE.Color(wreck ? 0x050505 : 0x8a8a8a).multiplyScalar(1 - w * 0.8), shininess: wreck ? 4 : 70 - w * 50 })
      : new THREE.MeshPhysicalMaterial({
        color: _c.clone(), vertexColors: true,
        metalness: wreck ? 0.1 : metal * (1 - w * 0.6), roughness: wreck ? 0.95 : 0.36 + w * 0.6,
        clearcoat: wreck ? 0 : Math.max(0, 1 - w * 1.5), clearcoatRoughness: 0.05 + w * 0.6, envMapIntensity: 1.0,
      });
    if (shading === 'phong' && !wreck) { mat.onBeforeCompile = patchSheen; mat.customProgramCacheKey = () => 'lodos-paint-sheen'; }
    mat.name = 'vehicle-paint';
    e = { mat, refs: 0, key };
    paints.set(key, e);
    mat.userData.entry = e;
  }
  e.refs++;
  return e.mat;
}
export function releasePaint(mat) {
  const e = mat && mat.userData.entry;
  if (!e) return;
  if (--e.refs <= 0) { paints.delete(e.key); mat.dispose(); }
}

// ------------------------------------------------------------------------------------------------ glass / blob / beam
const glassSets = {};
export function glassMaterial(state = 0) {
  let glass = glassSets[shading];
  if (!glass) {
    glass = glassSets[shading] = shading === 'phong'
      // potato: Blinn-Phong glass with a tight sun glint (no clearcoat / env map / PBR)
      ? [
        new THREE.MeshPhongMaterial({ color: 0x0b1117, specular: 0x9aa4ad, shininess: 90, transparent: true, opacity: 0.86 }),
        new THREE.MeshLambertMaterial({ color: 0x59636b, transparent: true, opacity: 0.93 }),
        new THREE.MeshLambertMaterial({ color: 0x0a0908 }),
      ]
      : [
        new THREE.MeshPhysicalMaterial({ color: 0x0b1117, metalness: 0.75, roughness: 0.05, transparent: true, opacity: 0.86, envMapIntensity: 1.5, clearcoat: 1, clearcoatRoughness: 0.03 }),
        new THREE.MeshStandardMaterial({ color: 0x59636b, metalness: 0.3, roughness: 0.5, transparent: true, opacity: 0.93 }),
        new THREE.MeshStandardMaterial({ color: 0x0a0908, metalness: 0, roughness: 0.9 }),
      ];
    for (const g of glass) g.name = 'vehicle-glass';
  }
  return glass[state];
}

function radialTexture(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let blobMat = null, beamMat = null, plane = null;
/** Soft contact shadow (alpha blob), shared. */
export function blobMaterial() {
  if (!blobMat) {
    const tex = radialTexture(64, (g, s) => {
      // rounded-rectangle falloff: product of two smooth 1D profiles
      const img = g.createImageData(s, s);
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        const u = Math.abs((x + 0.5) / s * 2 - 1), v = Math.abs((y + 0.5) / s * 2 - 1);
        const f = (t) => { const k = Math.min(1, Math.max(0, (1 - t) / 0.42)); return k * k * (3 - 2 * k); };
        const o = (y * s + x) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = 0; img.data[o + 3] = Math.round(255 * f(u) * f(v));
      }
      g.putImageData(img, 0, 0);
    });
    blobMat = new THREE.MeshBasicMaterial({ map: tex, color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    blobMat.name = 'vehicle-blob';
  }
  return blobMat;
}
/** Additive headlight pool on the road, shared. */
export function beamMaterial() {
  if (!beamMat) {
    const tex = radialTexture(64, (g, s) => {
      const img = g.createImageData(s, s);
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        // v = 0 at the car (top row), throw fades with distance; two overlapping lobes across
        const u = (x + 0.5) / s * 2 - 1, v = (y + 0.5) / s;
        const spread = 0.2 + v * 0.42;
        const lobe = (c) => Math.exp(-((u - c) * (u - c)) / (spread * spread * 0.32));
        const along = Math.pow(Math.min(1, v / 0.1), 1.5) * Math.pow(1 - v, 1.7);
        const a = Math.min(1, (lobe(-0.2) + lobe(0.2)) * 0.62 * along * 2.4) * Math.min(1, (1 - Math.abs(u)) * 5);
        const o = (y * s + x) * 4;
        img.data[o] = 255; img.data[o + 1] = 240; img.data[o + 2] = 208; img.data[o + 3] = Math.round(255 * a);
      }
      g.putImageData(img, 0, 0);
    });
    beamMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    beamMat.name = 'vehicle-beam';
    // near the camera the clustered city lights (fx/cityLights.js) light the road with a real headlight cone: the
    // painted pool fades in only beyond CITY.params.w metres (0 = system off → painted pool everywhere, as before)
    beamMat.onBeforeCompile = (sh) => {
      sh.uniforms.cityParams = { value: CITY.params };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vBeamD;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvBeamD = -mvPosition.z;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBeamD;\nuniform vec4 cityParams;')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= smoothstep( cityParams.w * 0.75, cityParams.w, vBeamD );');
    };
    beamMat.customProgramCacheKey = () => 'lodos-vehicle-beam';
  }
  return beamMat;
}
/** Unit quad in the XZ plane facing +Y (uv v = 1 along the −Z edge), shared. */
export function unitPlane() {
  if (!plane) {
    plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
  }
  return plane;
}
