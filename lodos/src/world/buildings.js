// buildings — every building of the city: facades, roofs, night windows, signs and colliders.
// Contract: createBuildings(game, data) → { init(): Promise, update(dt), dispose() }   (data = createWorldData())
//
// How it works
//   · buildingGeom.js writes each building into two merged meshes per ~200 m chunk: a detailed near mesh (ground-floor
//     frontage, balconies, eaves, roof plant, signs) and a far shell (walls + roof, same facade shader, ~12 triangles).
//     update() swaps them at game.quality.detailDistance and hides chunks beyond game.quality.drawDistance (= fog far).
//   · ONE material for the whole city (one draw call per visible chunk + its shadow pass). Facade tiles live in a
//     texture array (buildingAtlas.js) and repeat per bay × floor in the shader, so windows always match floor counts.
//     Tile alpha = glass mask: reflective by day, lit per window (hashed on/off, staggered switch-on at dusk) by
//     game.sky.uniforms.night; signs and neon use the same channel. HDR emissive (> 1.3) so the bloom picks it up.
//   · Shading extras in the same shader: ambient-occlusion-like darkening at the foot of every wall (world y < ~3 m) and
//     wet, darker, glossier walls from game.sky.uniforms.wetness. (Fog, aerial perspective and cloud shadows come from
//     the shared chunks patched by world/skyAtmo.js.)
//   · Photographic walls: when game.assets is available the Poly Haven sets plaster, plaster_old, brick, roof_tiles,
//     metal_corrugated, concrete_wall and concrete are packed into two more arrays (albedo+roughness, normal) and mapped
//     at real scale under the window tiles, tinted per building. Without assets the procedural tiles carry the look.
//   · One static box collider per building (physics.addStaticBox with yaw).
// Beyond the contract: stats { buildings, chunks, colliders, triangles, midTriangles, midMs (mid LOD generation), farTriangles, initMs, photo, layers },
//   chunks (array, read-only: { near, mid, far, minX, maxX, minZ, maxZ, state }), material, farMaterial,
//   setNight(v | null) (override the night uniform for tools; null = follow the sky), legacyLod() (re-run the built-in
//   near / far selection now).
// LOD (wave 3, core/lod.js): every chunk also has a MID mesh (genBuilding 'mid': no balconies, signs, neon, roof plant /
//   solar heaters / roof signs, parapets) drawn with farMaterial = the same shader minus the wall normal map and the
//   grime fetch (define B_MID); far shells use farMaterial too. While game.lod.manages('buildings') the lod system
//   picks near / mid / far / HLOD per chunk (and merges far shells into HLOD cell proxies); otherwise update() keeps
//   the legacy two-level swap at detailDistance / drawDistance.
// Mobile (wave 3): low-end presets (isLowEnd) use 256² surface arrays (the 256 file variants), 128² facade tiles and no
//   wall normal map; quality.lambert (potato) shades the city with MeshLambertMaterial (no PBR / env-map reflections,
//   glass stays a dark tile that lights up at night) and skips the grime fetch.
import * as THREE from 'three';
import { isLowEnd } from '../core/config.js';
import { createFacadeTexture, createSurfaceArrays, SLOTS, LAYER_COUNT } from './buildingAtlas.js';
import { MeshWriter, genBuilding, colliderHeight } from './buildingGeom.js';

const CHUNK = 200;

const VERT_PARS = `
attribute vec4 aFx;
attribute vec2 aSuv;
varying vec4 vFx;
varying vec2 vTuv;
varying vec2 vSuv;
varying float vBy;
`;
const FRAG_PARS = `
uniform mediump sampler2DArray uTiles;
uniform float uNight;
uniform float uWet;
varying float vBy;
varying vec4 vFx;
varying vec2 vTuv;
varying vec2 vSuv;
#ifdef B_PHOTO
uniform mediump sampler2DArray uSurfA;
uniform mediump sampler2DArray uSurfN;
#endif
float bHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`;
const FRAG_MAP = `
vec4 bTile = texture(uTiles, vec3(vTuv, floor(vFx.x + 0.5)));
float bMode = vFx.z;
float bGlass = bMode >= 0.0 ? bTile.a : 0.0;
float bTm = smoothstep(0.08, 0.22, min(bTile.r, min(bTile.g, bTile.b)));
vec3 bTint = vColor.rgb;
float bPhoto = 0.0;
float bRough = 0.85;
#ifdef B_PHOTO
  float bSlot = floor(max(vFx.w, 0.0) + 0.5);
  vec4 bPh = texture(uSurfA, vec3(vSuv, bSlot));
  if (vFx.w >= 0.0) {
    // large-scale weathering from the old-plaster set breaks up the tiling and flat colour
#if defined(B_CHEAP) || defined(B_MID)
    float bGrime = 0.62;
#else
    float bGrime = dot(texture(uSurfA, vec3(vSuv * 0.173 + 0.31, 1.0)).rgb, vec3(0.34));
#endif
    bPhoto = bTm * (1.0 - bGlass); bTint *= mix(vec3(1.0), bPh.rgb * (0.62 + 0.42 * bGrime), 1.0 - bGlass); bRough = bPh.a;
  }
#endif
diffuseColor.rgb = bTile.rgb * mix(vec3(1.0), bTint, bTm);
// baked-looking ambient occlusion where the walls meet the pavement, and rain-darkened (wet) plaster
float bAo = mix(0.58, 1.0, smoothstep(0.0, 2.8, vBy) * 0.75 + smoothstep(0.0, 0.45, vBy) * 0.25);
float bWet = uWet * (1.0 - bGlass) * (0.75 + 0.25 * smoothstep(6.0, 0.0, vBy));
diffuseColor.rgb *= bAo * (1.0 - 0.30 * bWet);
vec3 bEmis;
if (bMode >= 0.0) {
  vec2 bCell = floor(vTuv) + floor(vFx.y + 0.5) * vec2(7.0, 13.0);
  float h1 = bHash(bCell), h2 = bHash(bCell + 31.7);
  float hr = bHash(vec2(bCell.y, floor(bCell.x / 40.0) + 3.0));
  float on = step(h1, mix(bMode * (0.35 + 1.3 * hr), 1.0, smoothstep(0.75, 0.9, bMode))) * smoothstep(h2 * 0.5, h2 * 0.5 + 0.3, uNight);
  vec3 lc = mix(vec3(1.0, 0.70, 0.40), vec3(0.72, 0.86, 1.0), step(0.8, h2));
  bEmis = lc * (bTile.rgb * 0.75 + 0.2) * (bGlass * on * (0.6 + 0.7 * fract(h1 * 13.7)) * 3.0);
  diffuseColor.rgb *= 1.0 - 0.5 * bGlass * on;
} else {
  bEmis = diffuseColor.rgb * bTile.a * ((-bMode - 1.0) * 0.9 + smoothstep(0.05, 0.45, uNight) * 1.7);
}
#ifdef B_CHEAP
// no environment map on the Lambert path: a flat sky tint stands in for the daytime reflection of the glass
bEmis += bGlass * (1.0 - uNight) * vec3(0.16, 0.24, 0.34) * (0.7 + 0.3 * smoothstep(0.0, 30.0, vBy));
#endif
`;
const FRAG_NORMAL = `
#ifdef B_PHOTO
#if defined(B_NORMAL) && !defined(B_MID)
{
  vec3 mapN = texture(uSurfN, vec3(vSuv, bSlot)).xyz * 2.0 - 1.0;
  mapN.xy *= bPhoto * 1.2;
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(vSuv), st1 = dFdy(vSuv);
  vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
  vec3 bT = q1p * st0.x + q0p * st1.x, bB = q1p * st0.y + q0p * st1.y;
  float det = max(dot(bT, bT), dot(bB, bB));
  float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  normal = normalize(bT * (mapN.x * sc) + bB * (mapN.y * sc) + normal * mapN.z);
}
#endif
#endif
`;

export function createBuildings(game, data) {
  const chunks = [];
  const bodies = [];
  let material = null, farMaterial = null, tiles = null, surf = null, group = null, built = false, disposed = false;
  let nightRef = { value: 0 }, nightOverride = null, tick = 0;
  const own = { value: 0 };
  const stats = { buildings: 0, chunks: 0, colliders: 0, triangles: 0, midTriangles: 0, midMs: 0, farTriangles: 0, initMs: 0, photo: false, layers: LAYER_COUNT };

  function resolveNight() {
    const sky = game.sky, u = sky && !sky.isStub ? sky.uniforms : null;
    const on = !game.quality || game.quality.windowLights !== false;
    return on && u && u.night && typeof u.night.value === 'number' ? u.night : { value: 0 };
  }

  function resolveWet() {
    const sky = game.sky, u = sky && !sky.isStub ? sky.uniforms : null;
    return u && u.wetness && typeof u.wetness.value === 'number' ? u.wetness : { value: 0 };
  }

  async function loadSurfaces() {
    const assets = game.assets;
    try {
      if (!assets || assets.isStub || !assets.ready) return null;
      if (!(await assets.ready) || !SLOTS.every((s) => assets.hasTexture(s))) return null;
      const size = isLowEnd(game.quality) ? 256 : 512;
      const sets = await Promise.all(SLOTS.map((s) => assets.texture(s, { size })));
      if (sets.some((s) => !s || !s.albedo || !s.albedo.image)) return null;
      return createSurfaceArrays(sets, size);
    } catch (err) { return null; }
  }

  function makeMaterial(photo, mid = false) {
    const lambert = !!(game.quality && game.quality.lambert);
    const m = lambert ? new THREE.MeshLambertMaterial({ vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    m.defines = {};
    if (photo) { m.defines.B_PHOTO = ''; if (!isLowEnd(game.quality)) m.defines.B_NORMAL = ''; }
    if (lambert) m.defines.B_CHEAP = '';
    if (mid) m.defines.B_MID = '';
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTiles = { value: tiles };
      sh.uniforms.uNight = nightRef;
      sh.uniforms.uWet = resolveWet();
      if (photo) { sh.uniforms.uSurfA = { value: surf.albedo }; sh.uniforms.uSurfN = { value: surf.normal }; }
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFx = aFx; vTuv = uv; vSuv = aSuv; vBy = transformed.y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_PARS)
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, bRough, bPhoto), 0.1, bGlass * 0.92) * (1.0 - 0.42 * bWet);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = bGlass * 0.6;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bEmis;');
    };
    m.customProgramCacheKey = () => 'lodos-buildings' + (photo ? '-photo' : '') + (m.defines.B_NORMAL !== undefined ? '-n' : '') + (lambert ? '-l' : '') + (mid ? '-mid' : '');
    return m;
  }

  function toMesh(W, shadows, mat = material) {
    if (!W.ni) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(W.pos.slice(0, W.nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(W.nrm.slice(0, W.nv * 3), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(W.uv.slice(0, W.nv * 2), 2));
    g.setAttribute('aSuv', new THREE.BufferAttribute(W.suv.slice(0, W.nv * 2), 2));
    g.setAttribute('color', new THREE.BufferAttribute(W.col.slice(0, W.nv * 3), 3, true));
    g.setAttribute('aFx', new THREE.BufferAttribute(W.fx.slice(0, W.nv * 4), 4));
    g.setIndex(new THREE.BufferAttribute(W.nv > 65535 ? W.idx.slice(0, W.ni) : new Uint16Array(W.idx.subarray(0, W.ni)), 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false; mesh.castShadow = shadows; mesh.receiveShadow = true;
    return mesh;
  }

  /** Built-in two-level swap (near < detailDistance < far shell < drawDistance), used while core/lod.js is not in charge. */
  function legacyLod() {
    if (!built) return;
    const cam = game.camera.position, q = game.quality || {};
    const detail = q.detailDistance || 130, draw = q.drawDistance || 480;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const dx = cam.x < c.minX ? c.minX - cam.x : cam.x > c.maxX ? cam.x - c.maxX : 0;
      const dz = cam.z < c.minZ ? c.minZ - cam.z : cam.z > c.maxZ ? cam.z - c.maxZ : 0;
      const d = Math.sqrt(dx * dx + dz * dz), hy = c.state === 1 ? 10 : 0, hz = c.state !== 0 ? 15 : 0;
      const state = d > draw + hz ? 0 : d < detail + hy ? 1 : 2;
      if (state !== c.state) { c.state = state; c.near.visible = state === 1; c.far.visible = state === 2; if (c.mid.visible) c.mid.visible = false; }
    }
  }

  const api = {
    stats, chunks,
    get material() { return material; },
    get farMaterial() { return farMaterial || material; },
    setNight(v) { nightOverride = v; },

    async init() {
      if (built) return;
      surf = await loadSurfaces();
      if (disposed) { if (surf) { surf.albedo.dispose(); surf.normal.dispose(); surf = null; } return; }
      const t0 = performance.now();
      const photo = !!surf, q = game.quality || {};
      stats.photo = photo;
      nightRef = own;
      tiles = createFacadeTexture(isLowEnd(q) ? 128 : 256, photo);
      let aniso = 4;
      try { aniso = Math.min(q.lambert ? 1 : isLowEnd(q) ? 2 : 8, game.renderer.capabilities.getMaxAnisotropy()); } catch (e) { aniso = 1; }
      tiles.anisotropy = aniso;
      if (surf) { surf.albedo.anisotropy = aniso; surf.normal.anisotropy = Math.min(aniso, 4); }
      material = makeMaterial(photo);
      farMaterial = makeMaterial(photo, true);
      group = new THREE.Group(); group.name = 'buildings'; group.matrixAutoUpdate = false;

      const layout = data.layout, list = layout.buildings, b0 = layout.bounds, map = new Map();
      const physics = game.physics && !game.physics.isStub ? game.physics : null;
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (!(b.w > 0 && b.d > 0 && b.height > 0)) continue;
        const key = Math.floor((b.x - b0.minX) / CHUNK) + 1000 * Math.floor((b.z - b0.minZ) / CHUNK);
        let c = map.get(key);
        if (!c) { c = { near: new MeshWriter(photo), mid: new MeshWriter(photo), far: new MeshWriter(photo, 256) }; map.set(key, c); }
        genBuilding(c.near, b, true);
        const tm = performance.now();
        genBuilding(c.mid, b, 'mid');
        stats.midMs += performance.now() - tm;
        genBuilding(c.far, b, false);
        stats.buildings++;
        if (physics) {
          const h = colliderHeight(b);
          bodies.push(physics.addStaticBox({ position: [b.x, h / 2, b.z], halfExtents: [b.w / 2, h / 2, b.d / 2], yaw: b.yaw }));
        }
      }
      for (const c of map.values()) {
        const near = toMesh(c.near, true), mid = toMesh(c.mid, true, farMaterial), far = toMesh(c.far, false, farMaterial);
        if (!near || !far || !mid) continue;
        const bb = near.geometry.boundingBox;
        near.visible = false; mid.visible = false; far.visible = false;
        group.add(near, mid, far);
        chunks.push({ near, mid, far, minX: bb.min.x, maxX: bb.max.x, minZ: bb.min.z, maxZ: bb.max.z, state: 0 });
        stats.triangles += c.near.ni / 3; stats.midTriangles += c.mid.ni / 3; stats.farTriangles += c.far.ni / 3;
      }
      stats.chunks = chunks.length; stats.colliders = bodies.length;
      game.scene.add(group);
      built = true;
      api.update(0);
      stats.initMs = Math.round(performance.now() - t0);
    },

    update() {
      if (!built) return;
      const src = resolveNight();
      own.value = nightOverride !== null ? nightOverride : src.value;
      if ((tick++ & 3) !== 0 && tick > 1) return;                 // LOD selection every 4th frame
      const lod = game.lod;
      if (lod && !lod.isStub && typeof lod.manages === 'function' && lod.manages('buildings')) return;
      legacyLod();
    },

    legacyLod() { legacyLod(); },

    dispose() {
      disposed = true;
      if (group) { if (group.parent) group.parent.remove(group); for (const c of chunks) { c.near.geometry.dispose(); c.mid.geometry.dispose(); c.far.geometry.dispose(); } }
      chunks.length = 0;
      if (material) material.dispose();
      if (farMaterial) farMaterial.dispose();
      if (tiles) tiles.dispose();
      if (surf) { surf.albedo.dispose(); surf.normal.dispose(); }
      const physics = game.physics && !game.physics.isStub ? game.physics : null;
      if (physics) for (const body of bodies) physics.removeBody(body);
      bodies.length = 0;
      material = farMaterial = tiles = surf = group = null; built = false;
    },
  };
  return api;
}
