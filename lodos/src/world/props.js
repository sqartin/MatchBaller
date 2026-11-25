// props — street furniture, vegetation, traffic lights and knockable props of LODOS (İstanbul).
// createProps(game, data) → { init, update(dt), dispose } (called by world/world.js; data = createWorldData()).
// Helpers: propPlace.js (deterministic placement), propGeo.js (procedural geometry), propAtlas.js (signs / ads).
//
// How it renders: every prop kind is ONE InstancedMesh that holds only the instances inside a window around the
// camera (re-filled when the camera has moved 12 m; cell-sorted source buffers, no per-frame work). When the
// photographic models are available (game.assets) the nearest instances of a kind are drawn with the Poly Haven
// model instead (second InstancedMesh per model part, capped by count and by a per-quality triangle budget); the
// procedural geometry stays as the distance LOD and as the fallback without assets.
// Colliders are pooled static boxes that follow the focus (player or camera, 46 m): trees, traffic lights, shelters,
// fences, barriers are solid; lamps, signs, bins, benches, hydrants, cones and loose clutter are knockable: a vehicle
// (or heavy dynamic body) hitting one faster than its threshold turns the instance into a pooled dynamic body
// (group PROP) for ~14 s, the vehicle keeps its momentum, fx + audio 'prop_hit' play, and the prop respawns once
// the camera is far away.
//
// API beyond the contract (world.props)
//   counts                     instances per kind (whole city)       stats { visible, near, nearTriangles, live, colliders, meshes }
//   find(kind, x, z, maxDist)  → { index, x, y, z } | null           nearest standing instance of a kind (REUSED object)
//   knock(kind, index, velocity?) → bool                              knock a prop over from script
//   refresh()                  re-fill the instance window now        usesModels: bool, modelsReady: Promise<bool>
//   initMs, timing { place, build, models }   (models arrive in the background after init)
//   signalHeads                [{ x, z, node, edge }] of every traffic-light pole
//   broadleafGeometry(src, sxz, sy, crownMul, trunkMul) (module export) → oak / beech variants of a tree geometry
//   kinds 'oak' / 'beech' (wave 3 forests): broadleaf stands, same veg material / hi LOD / impostors as the other trees;
//                              potato keeps every other tree of the big forest kinds (oak, beech, pine, plane > 1500)
//   usesTrees, treesReady: Promise<bool>   baked photographic trees (world/treeModels.js, assets/trees): when they load
//                              (background, after init) every vegetation kind switches to 2–4 variants × near / mid
//                              mesh LODs (InstancedMesh per variant per LOD; the closest instances get the near LOD,
//                              TREE_LOD per quality) and one textured crossed-quad impostor batch 'treeImpTex'; the
//                              procedural geometry stays as the fallback without assets.
//   groundCover { tufts }      grass tufts around the camera (world/groundCover.js), present once the trees have loaded
//   cull(culling | null, occlude) called by core/culling.js before every render: the instance window is kept in CPU
//                              staging buffers and only instances whose 32 m cell is on screen (frustum; occlusion for
//                              meshes that cast no shadow; casters use the sun-swept box) are uploaded, count =
//                              visible. null = show the whole window (culling off / absent).
//   → event 'prop:knocked' { kind, position, by (entity|null), speed }   (payload reused)
// LOD (wave 3, core/lod.js): trees (palm, pine, cypress, olive, plane) beyond game.lod.treeImpostorDist() are drawn as
//   crossed-quad impostors (trunk + crown polygon, per-kind size / crown colour baked into the instance matrix / tint)
//   — ONE InstancedMesh 'treeImp' for every tree kind; each kind's visible radius is also capped where the prop would
//   cover fewer than game.lod.profile.pxMin pixels (game.lod.tinyPropDist(size)): bollards, cones, bags … vanish first.
// Fog pass (wave 3): no hard pops at the tree ranges — vegetation / baked tree / impostor materials dither out (screen-
//   door, treeModels.js patchLodFade) over 0.72 … 1 × the far radius (− 14 m: the window is rebuilt every 12 m), and
//   baked trees crossfade mesh ↔ impostor over impostorDist ± 12 % on high / ultra (both copies are drawn inside that
//   band, with complementary dither patterns; too many extra triangles for the mobile presets). Additive light pools fade with the fog and the far radius.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { clamp, smoothstep } from '../core/util.js';
import { placeProps } from './propPlace.js';
import { buildFurniture, buildVegetation, buildSign, buildBillboard, buildPoster, TL_HEADS } from './propGeo.js';
import { createPropAtlas, createRadialTexture } from './propAtlas.js';
import { loadTreeModels, patchLodFade } from './treeModels.js';
import { createGroundCover } from './groundCover.js';

const CELL = 32;
const ALIVE = 0, LIVE = 1, DEAD = 2;
const MAX_LIVE = 24, LIVE_SECONDS = 14, RESPAWN_SECONDS = 40, RESPAWN_DIST = 150, COLLIDER_RADIUS = 46;
const NEAR_BUDGET = { potato: 6000, low: 14000, medium: 30000, high: 70000, ultra: 110000 };
// baked trees (treeModels.js): variants per species, near-LOD radius (m), near-LOD trees in total (closest first)
const TREE_LOD = { potato: { V: 2, nearR: 22, max: 10 }, low: { V: 3, nearR: 28, max: 16 }, medium: { V: 4, nearR: 34, max: 24 }, high: { V: 4, nearR: 45, max: 36 }, ultra: { V: 4, nearR: 55, max: 48 } };

// mat: solid | veg | atlas | glow | pool | shadow.  far: true = visible to the far radius (tall things), false = detail radius.
// col: static box half extents [hx, hy, hz].  knock: { mass, speed (m/s threshold), fx }.  model: photographic near LOD.
const K = (o) => o;
const KINDS = {
  lamp: K({ geo: 'lamp', mesh: 'lamp', far: true, col: [0.14, 3.0, 0.14], knock: { mass: 70, speed: 6, fx: 'sparks' }, model: { id: 'street_lamp_01', parts: [0], cap: 10, r: 44 } }),
  lampOld: K({ geo: 'lamp', mesh: 'lamp', far: true, col: [0.12, 1.9, 0.12], knock: { mass: 45, speed: 6, fx: 'sparks' }, model: { id: 'street_lamp_01', parts: [0], cap: 10, r: 44 } }),
  lampTall: K({ geo: 'lampTall', far: true, col: [0.2, 4, 0.2] }),
  glow: K({ geo: 'glow', mat: 'glow', far: true }),
  pool: K({ geo: 'groundQuad', mat: 'pool', far: true }),
  shadow: K({ geo: 'groundQuad', mat: 'shadow' }),
  tlPole: K({ geo: 'tlPole', far: true, col: [0.13, 2.8, 0.13] }),
  sign: K({ geo: 'sign', mat: 'atlas', col: [0.06, 1.35, 0.06], knock: { mass: 14, speed: 5, fx: 'sparks' } }),
  poster: K({ geo: 'poster', mat: 'atlas', col: [0.7, 1.25, 0.1] }),
  billboard: K({ geo: 'billboard', mat: 'atlas', far: true, col: [3.9, 4, 0.35] }),
  busStop: K({ geo: 'busStop', far: true, col: [1.85, 1.25, 0.75] }),
  bench: K({ geo: 'bench', gscale: 1 / 1.45, col: [0.82, 0.4, 0.3], knock: { mass: 38, speed: 6, fx: 'debris' }, model: { id: 'painted_wooden_bench', parts: [0], cap: 6 } }),
  seat: K({ geo: 'seat', col: [1.7, 0.24, 0.3], model: { id: 'modular_street_seating', parts: [1, 2], s: 0.8, cap: 2, r: 30 } }),
  bin: K({ geo: 'bin', col: [0.27, 0.45, 0.27], knock: { mass: 12, speed: 5, fx: 'sparks' }, model: { id: 'metal_trash_can', parts: [0], cap: 6 } }),
  bollard: K({ geo: 'bollard', col: [0.09, 0.46, 0.09] }),
  hydrant: K({ geo: 'hydrant', col: [0.15, 0.36, 0.15], knock: { mass: 30, speed: 6, fx: 'sparks', water: true }, model: { id: 'fire_hydrant', parts: [0], cap: 4 } }),
  planter: K({ geo: 'planter', col: [0.65, 0.3, 0.65] }),
  pot: K({ geo: 'pot', col: [0.33, 0.28, 0.33], knock: { mass: 9, speed: 3, fx: 'debris' }, model: { id: 'planter_pot_clay', parts: [0], cap: 8 } }),
  table: K({ geo: 'table', col: [0.36, 0.37, 0.36], knock: { mass: 12, speed: 3, fx: 'debris' }, model: { id: 'outdoor_table_chair_set_01', parts: [1], cap: 5, r: 30 } }),
  chair: K({ geo: 'chair', col: [0.28, 0.44, 0.28], knock: { mass: 4, speed: 1.5 }, model: { id: 'plastic_monobloc_chair_01', parts: [0], cap: 10, r: 30 } }),
  parasol: K({ geo: 'parasol', tint: true, col: [0.08, 1.15, 0.08], knock: { mass: 6, speed: 2, fx: 'debris' } }),
  beachSet: K({ geo: 'beachSet', tint: true, far: true }),
  fence: K({ geo: 'fence', col: [1.5, 1.0, 0.07] }),
  barrier: K({ geo: 'barrier', col: [0.98, 0.52, 0.27], model: { id: 'concrete_road_barrier_02', parts: [0], s: 1.25, cap: 14, r: 50 } }),
  cone: K({ geo: 'cone', col: [0.16, 0.35, 0.16], knock: { mass: 2.5, speed: 1.5 } }),
  ubox: K({ geo: 'ubox', col: [0.27, 0.58, 0.22], model: { id: 'utility_box_01', parts: [0], cap: 4 } }),
  barrelA: K({ geo: 'barrelA', col: [0.28, 0.44, 0.28], knock: { mass: 22, speed: 4, fx: 'sparks' }, model: { id: 'Barrel_01', parts: [0], cap: 6 } }),
  barrelB: K({ geo: 'barrelB', col: [0.31, 0.46, 0.31], knock: { mass: 24, speed: 4, fx: 'sparks' }, model: { id: 'barrel_03', parts: [0], cap: 6 } }),
  wbarrel: K({ geo: 'wbarrel', col: [0.36, 0.45, 0.36], knock: { mass: 35, speed: 5, fx: 'debris' }, model: { id: 'wooden_barrels_01', parts: [0], cap: 3 } }),
  crate: K({ geo: 'crate', col: [0.39, 0.34, 0.87], knock: { mass: 16, speed: 4, fx: 'debris' }, model: { id: 'wooden_crate_02', parts: [0], cap: 6 } }),
  pcrate: K({ geo: 'pcrate', col: [0.32, 0.16, 0.26], knock: { mass: 2.5, speed: 1.5, stack: true }, model: { id: 'plastic_crate_02', parts: [0], cap: 8 } }),
  tyre: K({ geo: 'tyre', col: [0.37, 0.1, 0.37], knock: { mass: 9, speed: 2.5, stack: true }, model: { id: 'old_tyre', parts: [0], rx: Math.PI / 2, cap: 12 } }),
  bag: K({ geo: 'bag', col: [0.26, 0.26, 0.26], knock: { mass: 5, speed: 1.5 }, model: { id: 'trashbag', parts: [0], cap: 6 } }),
  covcar: K({ geo: 'covcar', far: true, col: [0.87, 0.66, 2.12], model: { id: 'covered_car', parts: [0], cap: 3, r: 60 } }),
  aircon: K({ geo: 'aircon', model: { id: 'exterior_aircon_unit', parts: [0], cap: 4 } }),
  seclight: K({ geo: 'seclight', model: { id: 'security_light', parts: [0], cap: 6 } }),
  palm: K({ geo: 'palm', mat: 'veg', hi: 12, far: true, tint: true, col: [0.24, 3, 0.24] }),
  pine: K({ geo: 'pine', mat: 'veg', hi: 12, far: true, tint: true, col: [0.24, 2.8, 0.24] }),
  cypress: K({ geo: 'cypress', mat: 'veg', hi: 12, far: true, tint: true, col: [0.34, 3, 0.34] }),
  olive: K({ geo: 'olive', mat: 'veg', hi: 12, far: true, tint: true, col: [0.3, 1.1, 0.3] }),
  plane: K({ geo: 'plane', mat: 'veg', hi: 12, far: true, tint: true, col: [0.3, 2.4, 0.3] }),
  // broadleaf forest stands (Belgrad, Polonezköy …): derived from the plane-tree geometry in props.js (see broadleaf())
  oak: K({ geo: 'oak', mat: 'veg', hi: 12, far: true, tint: true, col: [0.32, 2.2, 0.32] }),
  beech: K({ geo: 'beech', mat: 'veg', hi: 12, far: true, tint: true, col: [0.27, 2.6, 0.27] }),
  shrub: K({ geo: 'shrub', mat: 'veg', hi: 12, tint: true }),
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();
const _c = new THREE.Color(), _v = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _yAxis = new CANNON.Vec3(0, 1, 0);
const LENS_ON = [[4.2, 0.35, 0.25], [3.6, 2.1, 0.2], [0.3, 3.4, 0.9]], LENS_OFF = [[0.16, 0.02, 0.02], [0.14, 0.09, 0.01], [0.02, 0.13, 0.05]];
const STATE_ID = { red: 0, yellow: 1, green: 2 };
// city-light emitters per owner kind (linear colour, intensity in scene units at the light, radius m, spot cone cosines:
// lamps point down with a wide soft cone so the pavement / road gets the pool and upper floors only a little)
const LAMP_LIGHT = {
  lamp: { r: 1.0, g: 0.78, b: 0.52, i: 20, radius: 17, cosO: -0.25, cosI: 0.5 },          // modern warm-white LED
  lampOld: { r: 1.0, g: 0.56, b: 0.22, i: 17, radius: 14, cosO: -0.25, cosI: 0.5 },       // sodium
  lampTall: { r: 1.0, g: 0.64, b: 0.32, i: 24, radius: 22, cosO: -0.3, cosI: 0.4 },      // avenue mast, sodium-ish
  seclight: { r: 0.82, g: 0.9, b: 1.0, i: 10, radius: 11, cosO: -0.2, cosI: 0.4 },        // wall floodlight, cool
  poster: { r: 0.78, g: 0.84, b: 1.0, i: 1.6, radius: 6, y: 1.3, out: 0.5, reach: 70 },
  billboard: { r: 0.9, g: 0.9, b: 1.0, i: 3.5, radius: 15, y: 5.5, out: 1.5, reach: 140 },
};
const LIT_KINDS = ['poster', 'billboard'];

/** Broadleaf variant of a tree geometry: crown (upper 45 %) scaled sideways / vertically and recoloured, trunk tinted. */
export function broadleafGeometry(src, sxz, sy, crownMul, trunkMul) {
  const g = src.clone();
  if (!g.boundingBox) g.computeBoundingBox();
  const top = g.boundingBox.max.y, P = g.attributes.position, C = g.attributes.color;
  for (let i = 0; i < P.count; i++) {
    const y = P.getY(i), crown = y > top * 0.42;
    const k = crown ? sxz : 1 + (sxz - 1) * 0.5;
    P.setXYZ(i, P.getX(i) * k, crown ? top * 0.42 + (y - top * 0.42) * sy : y, P.getZ(i) * k);
    if (C) { const m = crown ? crownMul : trunkMul; C.setXYZ(i, Math.min(1, C.getX(i) * m[0]), Math.min(1, C.getY(i) * m[1]), Math.min(1, C.getZ(i) * m[2])); }
  }
  P.needsUpdate = true; if (C) C.needsUpdate = true;
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

export function createProps(game, data) {
  const { layout, nav } = data;
  const b = layout.bounds, nx = Math.ceil((b.maxX - b.minX) / CELL), nz = Math.ceil((b.maxZ - b.minZ) / CELL), nCells = nx * nz;
  const cellOf = (x, z) => clamp(Math.floor((z - b.minZ) / CELL), 0, nz - 1) * nx + clamp(Math.floor((x - b.minX) / CELL), 0, nx - 1);
  const kinds = {}, kindList = [], meshes = {}, meshList = [], disposables = [], offs = [];
  const live = [], restores = [], hits = [], waters = [], bodyFree = {}, colliderKinds = [];
  const stats = { visible: 0, near: 0, nearTriangles: 0, live: 0, colliders: 0, meshes: 0 };
  const uniforms = { time: { value: 0 }, wind: { value: new THREE.Vector3(2.5, 0, 1.2) }, night: { value: 0 }, lodFade: null };
  const found = { index: -1, x: 0, y: 0, z: 0 };
  const poolNear = { value: 0 };
  // wave 3 fog pass: distance dither fades (treeModels.js patchLodFade) — x..y far end of the tree radius, z..w the
  // mesh → impostor crossfade band; light pools: x..y the same far fade, z..w fog near / far (additive glow fades
  // into the fog like the lit surfaces do)
  const lodFade = { value: new THREE.Vector4(0, 0, 0, 0) }, poolFar = { value: new THREE.Vector4(0, 0, 0, 0) };
  let xIn2 = Infinity, xOut2 = -1;
  uniforms.lodFade = lodFade;
  const knockEvent = { kind: '', position: new THREE.Vector3(), by: null, speed: 0 };
  const last = { x: 1e9, z: 1e9, cx: 1e9, cz: 1e9 };
  let ownClock = true, dirty = true, colDirty = true, stamp = 1, signalT = 0, radiusFar = 300, radiusNear = 130, nearBudget = 42000;
  let impRec = null, impR2 = Infinity, groundCover = null, nearTreeMax = 0, treeMaxBuilt = 0;
  const treeKinds = [];
  let lens = null, lensMats = null, lensState = null, visPoles = null, nVisPoles = 0, glowMat = null, poolMat = null, ready = false, disposed = false;

  // ------------------------------------------------------------------------------------------- materials
  function makeMaterials(atlas, radial) {
    const solid = new THREE.MeshLambertMaterial({ vertexColors: true });
    const veg = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    veg.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uniforms.time; sh.uniforms.uWind = uniforms.wind;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aux;\nuniform float uTime;\nuniform vec3 uWind;')
        .replace('#include <project_vertex>', `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  float swPh = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
#else
  float swPh = 0.0;
#endif
  float swW = length( uWind.xz );
  vec2 swD = swW > 0.01 ? uWind.xz / swW : vec2( 1.0, 0.0 );
  float swA = aux * clamp( 0.05 + 0.03 * swW, 0.0, 0.55 );
  float swS = sin( uTime * 1.25 + swPh ) * 0.6 + sin( uTime * 2.7 + swPh * 1.7 + mvPosition.y * 0.6 ) * 0.4;
  mvPosition.xz += swD * ( swS * swA + swA * 0.6 ) + vec2( -swD.y, swD.x ) * ( sin( uTime * 1.9 + swPh * 2.3 ) * swA * 0.35 );
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;`);
      patchLodFade(sh, lodFade, 'far');
    };
    const atlasMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: atlas.texture, alphaTest: 0.5 });
    atlasMat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = uniforms.night;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aux;\nattribute vec4 aUv;\nattribute float aLit;\nvarying float vAux;\nvarying float vLit;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = uv * aUv.zw + aUv.xy;\nvAux = aux;\nvLit = aLit;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAux;\nvarying float vLit;\nuniform float uNight;')
        .replace('#include <map_fragment>', 'vec4 pTexel = texture2D( map, vMapUv );\nfloat pTex = step( 0.75, vAux );\ndiffuseColor.rgb *= mix( vec3( 1.0 ), pTexel.rgb, pTex );\ndiffuseColor.a *= mix( 1.0, pTexel.a, step( 0.25, vAux ) );')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pTexel.rgb * pTex * vLit * uNight * 1.1;');
    };
    glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    poolMat = new THREE.MeshBasicMaterial({ map: radial, color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false });
    // the painted pools hand over to the real city lights (fx/cityLights.js) near the camera: they stay as the cheap
    // distant look only (uPoolNear = 0 → everywhere, as before, when the clustered lights are off)
    poolMat.onBeforeCompile = (sh) => {
      sh.uniforms.uPoolNear = poolNear; sh.uniforms.uPoolFar = poolFar;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vPoolD;\nvarying float vPoolR;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvPoolD = -mvPosition.z;\nvPoolR = length( mvPosition.xyz );');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vPoolD;\nvarying float vPoolR;\nuniform float uPoolNear;\nuniform vec4 uPoolFar;')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= smoothstep( uPoolNear * 0.8, uPoolNear, vPoolD );\nif ( uPoolFar.y > uPoolFar.x ) diffuseColor.a *= 1.0 - smoothstep( uPoolFar.x, uPoolFar.y, vPoolR );\nif ( uPoolFar.w > uPoolFar.z ) diffuseColor.a *= 1.0 - smoothstep( uPoolFar.z, uPoolFar.w, vPoolR );');
    };
    poolMat.customProgramCacheKey = () => 'lodos-prop-pool';
    const shadow = new THREE.MeshBasicMaterial({ map: radial, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const mats = { solid, veg, atlas: atlasMat, glow: glowMat, pool: poolMat, shadow };
    for (const k in mats) disposables.push(mats[k]);
    return mats;
  }

  function addMesh(key, geometry, material, cap, o = {}) {
    const im = new THREE.InstancedMesh(geometry, material, Math.max(1, cap));
    im.name = 'prop:' + key;
    im.frustumCulled = true; im.boundingSphere = new THREE.Sphere(); im.count = 0; im.visible = false; im.matrixAutoUpdate = false;
    im.castShadow = !!o.cast; im.receiveShadow = o.receive !== false;
    if (o.order) im.renderOrder = o.order;
    if (o.tint) { im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3).fill(1), 3); }
    game.scene.add(im);
    const c1 = Math.max(1, cap);
    const rec = {
      key, im, cap: c1, n: 0, tris: (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3, parts: [im], uv: null, lit: null, x0: 0, x1: 0, z0: 0, z1: 0, pad: 26,
      // CPU staging of the instance window (see cull()): matrices, tint, atlas uv / lit, 32 m cell (-1 = live prop), staging → GPU slot
      stM: new Float32Array(c1 * 16), stC: o.tint ? new Float32Array(c1 * 3) : null, stUv: null, stLit: null, cell: new Int32Array(c1), gpuOf: new Int32Array(c1), hash: 0, shown: 0,
    };
    meshes[key] = rec; meshList.push(rec);
    return rec;
  }

  // ------------------------------------------------------------------------------------------- build
  async function init() {
    const t0 = performance.now(), q = game.quality;
    radiusNear = q.detailDistance || 130; radiusFar = clamp((q.drawDistance || 480) * 0.5, 150, 400);
    nearBudget = NEAR_BUDGET[q.name] || 30000;
    const sky = game.sky;
    if (sky && !sky.isStub && sky.uniforms) { uniforms.time = sky.uniforms.time; uniforms.wind = sky.uniforms.wind; uniforms.night = sky.uniforms.night; ownClock = false; }
    const placed = placeProps(data, { density: q.propDensity ?? 1, vegetation: q.vegetation ?? 1 });
    // potato: the dense woods place ~20k trees; keep every other tree of the forest kinds (impostors / near budget stay cheap)
    if (q.lambert) for (const k of ['oak', 'beech', 'pine', 'plane']) { const a = placed.items[k]; if (a && a.length > 1500) placed.items[k] = a.filter((it, i) => (i & 1) === 0); }
    props.timing.place = Math.round(performance.now() - t0);
    const atlas = createPropAtlas(), radial = createRadialTexture();
    disposables.push(atlas.texture, radial);
    const mats = makeMaterials(atlas, radial);
    const geos = { ...buildFurniture(), ...buildVegetation(false), sign: buildSign(), billboard: buildBillboard(), poster: buildPoster() };
    const geosHi = buildVegetation(true);
    // oak: wide, low, dark-green crown on a stout trunk; beech: taller, narrower, fresher green, smooth grey trunk
    for (const set of [geos, geosHi]) if (set.plane) {
      set.oak = broadleafGeometry(set.plane, 1.3, 0.82, [0.62, 0.78, 0.5], [0.9, 0.85, 0.8]);
      set.beech = broadleafGeometry(set.plane, 0.92, 1.12, [0.9, 1.08, 0.62], [1.15, 1.15, 1.2]);
    }
    for (const k in geos) disposables.push(geos[k]);
    for (const k in geosHi) disposables.push(geosHi[k]);
    const realShadows = !!q.shadows, vegShadows = realShadows && (q.shadowDistance || 0) >= 100;

    // per-kind source buffers, sorted by cell
    const perm = {};
    for (const name in KINDS) {
      const src = placed.items[name]; if (!src || !src.length) continue;
      const def = KINDS[name], n = src.length;
      const order = src.map((it, i) => i).sort((i, j) => cellOf(src[i].x, src[i].z) - cellOf(src[j].x, src[j].z));
      const inv = new Int32Array(n); order.forEach((o, i) => { inv[o] = i; }); perm[name] = inv;
      const kd = {
        name, def, n, src: order.map((i) => src[i]), mats: new Float32Array(n * 16), px: new Float32Array(n), py: new Float32Array(n), pz: new Float32Array(n), yaw: new Float32Array(n),
        state: new Uint8Array(n), deadAt: def.knock ? new Float32Array(n) : null, cellStart: new Uint32Array(nCells + 1), tint: def.tint ? new Float32Array(n * 3) : null,
        uv: def.mat === 'atlas' ? new Float32Array(n * 4) : null, lit: def.mat === 'atlas' ? new Float32Array(n) : null, ownK: null, ownI: null,
        bodyOf: def.col ? new Int16Array(n).fill(-1) : null, seen: def.col ? new Uint32Array(n) : null, bodies: [], free: [], far: null, near: null,
        radius: def.far ? radiusFar : radiusNear, nearR: 0,
      };
      for (let i = 0; i < n; i++) {
        const it = kd.src[i];
        _e.set(0, it.yaw, 0); _m.compose(_p.set(it.x, it.y, it.z), _q.setFromEuler(_e), _s.set(it.sx, it.sy, it.sz)); _m.toArray(kd.mats, i * 16);
        kd.px[i] = it.x; kd.py[i] = it.y; kd.pz[i] = it.z; kd.yaw[i] = it.yaw; kd.cellStart[cellOf(it.x, it.z) + 1]++;
        if (kd.tint) { _c.set(it.tint ?? 0xffffff); kd.tint[i * 3] = _c.r; kd.tint[i * 3 + 1] = _c.g; kd.tint[i * 3 + 2] = _c.b; }
        if (kd.uv) { const r = atlas.rect(it.uv); kd.uv.set(r, i * 4); kd.lit[i] = it.lit || 0; }
      }
      for (let c = 0; c < nCells; c++) kd.cellStart[c + 1] += kd.cellStart[c];
      if (name === 'tlPole') { tlNodeArr = Int32Array.from(kd.src, (it) => it.node); tlEdgeArr = Int32Array.from(kd.src, (it) => it.edge); }
      kinds[name] = kd; kindList.push(kd);
      if (def.col) colliderKinds.push(kd);
    }
    for (const kd of kindList) {
      if (!kd.src[0].ok) continue;
      kd.ownK = new Array(kd.n); kd.ownI = new Int32Array(kd.n);
      for (let i = 0; i < kd.n; i++) { const it = kd.src[i]; kd.ownK[i] = kinds[it.ok] || null; kd.ownI[i] = perm[it.ok] ? perm[it.ok][it.oi] : 0; }
    }
    for (const kd of kindList) kd.src = null;

    // far (procedural) meshes: kinds that share a `mesh` key share one InstancedMesh
    for (const kd of kindList) {
      const def = kd.def, key = def.mesh || kd.name;
      let rec = meshes[key];
      if (!rec) {
        let cap = 0; for (const o of kindList) if ((o.def.mesh || o.name) === key) cap += o.n;
        let g = geos[def.geo];
        if (def.gscale) { g = g.clone(); g.scale(def.gscale, def.gscale, def.gscale); disposables.push(g); }
        const mat = mats[def.mat || 'solid'], isVeg = def.mat === 'veg';
        rec = addMesh(key, g, mat, cap, { tint: def.tint, cast: isVeg ? vegShadows && kd.name !== 'shrub' : realShadows && (kd.name === 'busStop' || kd.name === 'covcar' || (vegShadows && !def.mat && !!def.far)), receive: !def.mat || isVeg || def.mat === 'atlas', order: def.mat === 'pool' ? 3 : def.mat === 'shadow' ? 2 : 0 });
        if (def.mat === 'atlas') {
          rec.uv = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); rec.lit = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
          rec.stUv = new Float32Array(cap * 4); rec.stLit = new Float32Array(cap);
          g.setAttribute('aUv', rec.uv); g.setAttribute('aLit', rec.lit);
        }
      }
      kd.far = rec;
      // close-up vegetation LOD (denser crowns, real shadows)
      if (def.hi && geosHi[def.geo]) { kd.near = addMesh('hi_' + kd.name, geosHi[def.geo], mats.veg, def.hi, { tint: true, cast: realShadows }); kd.nearR = 42; kd.nearFree = true; }
    }
    // far tree impostors (crossed quads), one InstancedMesh for every tree kind
    {
      let cap = 0; const trees = kindList.filter((kd) => kd.def.mat === 'veg' && kd.name !== 'shrub');
      for (const kd of trees) cap += kd.n;
      if (cap) {
        const ig = impostorGeometry(); disposables.push(ig);
        impRec = addMesh('treeImp', ig, mats.veg, cap, { tint: true, cast: false });
        for (const kd of trees) {
          const g = geos[kd.def.geo]; if (!g.boundingBox) g.computeBoundingBox();
          const bb = g.boundingBox, P = g.attributes.position, C = g.attributes.color, top = bb.max.y;
          let r = 0, gg = 0, bl = 0, n = 0;
          if (C) for (let i = 0; i < P.count; i++) if (P.getY(i) > top * 0.45) { r += C.getX(i); gg += C.getY(i); bl += C.getZ(i); n++; }
          kd.imp = impRec; kd.impW = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.92; kd.impH = top;
          kd.impC = n ? [r / n, gg / n, bl / n] : [0.35, 0.5, 0.3];
        }
      }
    }
    applyRadii();
    // traffic-light lenses (6 per pole: two heads × red / yellow / green)
    const tl = kinds.tlPole;
    if (tl) {
      lens = new THREE.InstancedMesh(geos.tlLens, new THREE.MeshBasicMaterial({ color: 0xffffff }), tl.n * 6);
      disposables.push(lens.material);
      lens.frustumCulled = false; lens.count = 0; lens.matrixAutoUpdate = false;
      lens.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(tl.n * 18), 3);
      game.scene.add(lens);
      lensMats = new Float32Array(tl.n * 96); lensState = new Int8Array(tl.n).fill(-1); visPoles = new Int32Array(tl.n);
      for (let i = 0; i < tl.n; i++) {
        _e.set(0, tl.yaw[i], 0); _q.setFromEuler(_e);
        let k = 0;
        for (const [hx, hy] of TL_HEADS) for (let l = 0; l < 3; l++, k++) {
          _v.set(hx, hy + 0.32 - l * 0.32, 0.235).applyQuaternion(_q);
          _m.compose(_p.set(tl.px[i] + _v.x, tl.py[i] + _v.y, tl.pz[i] + _v.z), _q, _one); _m.toArray(lensMats, (i * 6 + k) * 16);
        }
      }
    }
    props.timing.build = Math.round(performance.now() - t0) - props.timing.place;
    const tm = performance.now();
    // photographic near LODs
    // (loaded in the background: init does not wait for the GLBs, the window is re-filled when they arrive)
    const assets = game.assets;
    if (assets && assets.available && assets.modelParts) {
      const jobs = [];
      for (const kd of kindList) {
        const md = kd.def.model; if (!md || !assets.hasModel(md.id)) continue;
        kd.nearKey = 'm_' + md.id;
        if (!meshes[kd.nearKey]) { meshes[kd.nearKey] = { pending: true }; jobs.push(loadModel(kd.nearKey, md, realShadows)); }
      }
      props.modelsReady = Promise.all(jobs).then(() => {
        for (const k in meshes) if (meshes[k].pending) delete meshes[k];
        if (!ready) return false;
        for (const kd of kindList) if (kd.nearKey && meshes[kd.nearKey]) { kd.near = meshes[kd.nearKey]; kd.nearR = Math.min(kd.def.model.r || 36, kd.radius); }
        props.usesModels = kindList.some((kd) => kd.nearKey && kd.near);
        props.timing.models = Math.round(performance.now() - tm);
        stats.meshes = meshList.length + (lens ? 1 : 0);
        dirty = true;
        return props.usesModels;
      });
    }
    // baked photographic trees (background, like the prop models): replace the procedural vegetation LODs when ready
    if (assets && assets.available && assets.trees) {
      props.treesReady = loadTreeModels(game).then((tm) => {
        if (!tm) return false;
        if (disposed || !ready) { for (const t of tm.textures) t.dispose(); return false; }
        applyTrees(tm, realShadows, vegShadows);
        return true;
      }).catch((err) => { console.warn('[props] trees', err); return false; });
    }
    for (const k in placed.counts) props.counts[k] = placed.counts[k];
    if (tl) for (let i = 0; i < tl.n; i++) props.signalHeads.push({ x: tl.px[i], z: tl.pz[i], node: tlNodeArr[i], edge: tlEdgeArr[i] });
    stats.meshes = meshList.length + (lens ? 1 : 0);
    offs.push(game.events.on('quality:changed', () => { applyRadii(); dirty = true; }));
    offs.push(game.events.on('lod:changed', () => { applyRadii(); dirty = true; }));
    allocCull();
    { const cl = game.sky && !game.sky.isStub && game.sky.cityLights; if (cl && cl.addProvider) offs.push(cl.addProvider(collectLights)); }
    ready = true;
    props.initMs = Math.round(performance.now() - t0);
    update(0);
  }

  async function loadModel(key, md, cast) {
    let parts = null;
    try { parts = await game.assets.modelParts(md.id); } catch (err) { parts = null; }
    if (!parts || !parts.length || disposed) return;
    const sel = md.parts.map((i) => parts[i]).filter(Boolean);
    if (!sel.length) return;
    const box = new THREE.Box3(), tmp = new THREE.Box3(), geoms = [];
    for (const p of sel) {
      const g = p.geometry.clone();
      if (md.rx) g.rotateX(md.rx);
      if (md.ry) g.rotateY(md.ry);
      if (md.s) g.scale(md.s, md.s, md.s);
      g.computeBoundingBox(); tmp.copy(g.boundingBox); box.union(tmp); geoms.push(g);
    }
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    let rec = null;
    geoms.forEach((g, i) => {
      g.translate(-cx, -box.min.y, -cz); g.computeBoundingSphere(); disposables.push(g);
      const r = addMesh(i ? key + '_' + i : key, g, sel[i].material, md.cap, { cast });
      if (i) { rec.parts.push(r.im); rec.tris += r.tris; delete meshes[r.key]; meshList.pop(); } else rec = r;
    });
    meshes[key] = rec;
  }

  /** Per-kind visible radius: preset radii, capped by the screen-size threshold of game.lod (tiny props vanish first). */
  function applyRadii() {
    const q = game.quality || {}, lod = game.lod && !game.lod.isStub && typeof game.lod.tinyPropDist === 'function' ? game.lod : null;
    radiusNear = q.detailDistance || 130; radiusFar = clamp((q.drawDistance || 480) * 0.5, 150, 400);
    if (treeKinds.length) {          // baked trees follow the preset within what was built at load time
      const TL = TREE_LOD[q.name] || TREE_LOD.medium;
      nearTreeMax = Math.min(treeMaxBuilt, TL.max);
      for (const kd of treeKinds) { kd.V = Math.min(kd.Vmax, TL.V); kd.nearR = kd.name === 'shrub' ? TL.nearR * 0.5 : TL.nearR; }
    }
    for (const kd of kindList) {
      const base = kd.def.far ? radiusFar : radiusNear;
      if (!lod) { kd.radius = base; continue; }
      if (kd.size === undefined) {
        const g = kd.far && kd.far.im.geometry; let sz = 1;
        if (g) { if (!g.boundingBox) g.computeBoundingBox(); const b2 = g.boundingBox; sz = Math.max(b2.max.x - b2.min.x, b2.max.y - b2.min.y, b2.max.z - b2.min.z); }
        kd.size = sz;
      }
      kd.radius = Math.min(base, Math.max(24, lod.tinyPropDist(kd.size)));
    }
  }
  /** Crossed vertical quads: trunk strip (y 0 … 0.34) + hexagonal crown (0.26 … 1), unit width / height. */
  function impostorGeometry() {
    const pos = [], nor = [], col = [], aux = [], idx = [];
    const crown = [[0, 0.26], [0.34, 0.36], [0.5, 0.62], [0.36, 0.9], [0, 1], [-0.36, 0.9], [-0.5, 0.62], [-0.34, 0.36]];
    for (const [cx, cz] of [[1, 0], [0, 1]]) {
      const v = (u, y, c) => { pos.push(u * cx, y, u * cz); nor.push(0, 1, 0); col.push(c, c * 0.86, c * 0.72); aux.push(0); return pos.length / 3 - 1; };
      const a = v(-0.05, 0, 0.55), b = v(0.05, 0, 0.55), c = v(0.05, 0.34, 0.55), d = v(-0.05, 0.34, 0.55);
      idx.push(a, b, c, a, c, d);
      const ctr = pos.length / 3; pos.push(0, 0.62, 0); nor.push(0, 1, 0); col.push(1, 1, 1); aux.push(0);
      const first = pos.length / 3;
      for (const [u, y] of crown) { pos.push(u * cx, y, u * cz); nor.push(0, 1, 0); col.push(1, 1, 1); aux.push(0); }
      for (let k = 0; k < crown.length; k++) idx.push(ctr, first + k, first + (k + 1) % crown.length);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aux', new THREE.Float32BufferAttribute(aux, 1));
    g.setIndex(idx); g.computeBoundingSphere();
    return g;
  }
  /** copyTo for the impostor batch: per-kind width / height scale and crown colour × instance tint. */
  function copyImp(kd, i) {
    const rec = kd.imp, s = rec.n;
    if (s >= rec.cap) return -1;
    const src = kd.mats, o = i * 16, dst = rec.stM, d = s * 16, w = kd.impW, h = kd.impH;
    for (let k = 0; k < 16; k++) dst[d + k] = src[o + k];
    for (let k = 0; k < 3; k++) { dst[d + k] *= w; dst[d + 4 + k] *= h; dst[d + 8 + k] *= w; }
    const c = rec.stC, t = kd.tint;
    c[s * 3] = kd.impC[0] * (t ? t[i * 3] : 1); c[s * 3 + 1] = kd.impC[1] * (t ? t[i * 3 + 1] : 1); c[s * 3 + 2] = kd.impC[2] * (t ? t[i * 3 + 2] : 1);
    const x = src[o + 12], z = src[o + 14];
    if (x < rec.x0) rec.x0 = x; if (x > rec.x1) rec.x1 = x; if (z < rec.z0) rec.z0 = z; if (z > rec.z1) rec.z1 = z;
    const cc = cellOf(x, z);
    rec.cell[s] = cc;
    if (!touched[cc]) { touched[cc] = 1; winCells[nWin++] = cc; }
    rec.n = s + 1;
    return s;
  }

  /** Swap the procedural vegetation of every species the tree pack has for its variant meshes (near / mid) + the
   *  textured impostor batch. Instances pick variant i % V; the near LOD takes the closest instances (see rebuild). */
  function applyTrees(tm, realShadows, vegShadows) {
    const q = game.quality || {}, TL = TREE_LOD[q.name] || TREE_LOD.medium;
    nearTreeMax = treeMaxBuilt = TL.max;
    const mat = tm.treeMaterial(uniforms), impMat = tm.impostorMaterial(uniforms);
    disposables.push(mat, mat.customDepthMaterial, impMat, ...tm.textures);
    let impCap = 0;
    const trees = kindList.filter((kd) => kd.def.mat === 'veg' && tm.species[kd.name]);
    for (const kd of trees) {
      const vars = tm.species[kd.name].variants.slice(0, TL.V), nv = vars.length;
      for (const rec of [kd.far, kd.near]) if (rec && !rec.dropped && !trees.some((o) => o !== kd && (o.far === rec || o.near === rec))) dropRec(rec);
      kd.V = nv; kd.Vmax = nv;
      // mid meshes sized for 2 variants: a later downgrade (quality governor) may use fewer variants than built
      kd.farV = vars.map((vv, j) => addMesh(`tm_${kd.name}_${j}`, vv.mid, mat, Math.ceil(kd.n / Math.min(nv, 2)) + 1, { tint: true, cast: vegShadows && kd.name !== 'shrub' }));
      kd.nearV = vars.map((vv, j) => addMesh(`tn_${kd.name}_${j}`, vv.near, mat, TL.max, { tint: true, cast: realShadows && kd.name !== 'shrub' }));
      kd.far = kd.farV[0]; kd.near = null; kd.size = undefined;
      kd.nearSel = new Uint32Array(kd.n);
      treeKinds.push(kd);
      if (kd.imp) { impCap += kd.n; kd.impV = vars.map((vv) => ({ w: vv.width, h: vv.height, uv: vv.imp })); }
    }
    if (impCap) {
      const g = tm.impostorGeometry(); disposables.push(g);
      const rec = addMesh('treeImpTex', g, impMat, impCap, { tint: true, cast: false });
      rec.uv = new THREE.InstancedBufferAttribute(new Float32Array(impCap * 4), 4); rec.lit = new THREE.InstancedBufferAttribute(new Float32Array(impCap), 1);
      rec.stUv = new Float32Array(impCap * 4); rec.stLit = new Float32Array(impCap);
      g.setAttribute('aImp', rec.uv);
      for (const kd of trees) if (kd.impV) kd.imp = rec;
    }
    props.usesTrees = true;
    // grass tufts on the grass ground around the camera (forest floor, parks)
    if (tm.grassRect && layout.surfaceAt) {
      const hy = typeof layout.surfaceY === 'function' ? layout.surfaceY.bind(layout) : layout.heightAt.bind(layout);
      // density follows the trees: tufts where a 32 m cell holds ≥ 2 trees (forests, groves; mown city lawns stay clean)
      const treeN = new Uint16Array(nCells);
      for (const kd of trees) if (kd.name !== 'shrub') for (let i = 0; i < kd.n; i++) { const c = cellOf(kd.px[i], kd.pz[i]); if (treeN[c] < 65535) treeN[c]++; }
      const densityAt = (x, z) => clamp((treeN[cellOf(x, z)] - 1) / 5, 0, 1);
      groundCover = createGroundCover(game, { material: mat, rect: tm.grassRect, surfaceAt: layout.surfaceAt.bind(layout), heightAt: hy, isRoad: layout.isRoad ? layout.isRoad.bind(layout) : null, densityAt });
      props.groundCover = groundCover.stats;
    }
    applyRadii();
    stats.meshes = meshList.length + (lens ? 1 : 0);
    dirty = true;
  }
  function dropRec(rec) {
    rec.dropped = true;
    const i = meshList.indexOf(rec); if (i >= 0) meshList.splice(i, 1);
    if (meshes[rec.key] === rec) delete meshes[rec.key];
    for (const im of rec.parts) { game.scene.remove(im); im.dispose(); }
  }
  /** copyTo for the textured impostor batch: per-variant width / height, atlas cell of the variant's two views. */
  function copyImpV(kd, i) {
    const rec = kd.imp, s = rec.n;
    if (s >= rec.cap) return -1;
    const iv = kd.impV[i % kd.V], src = kd.mats, o = i * 16, dst = rec.stM, d = s * 16, w = iv.w, h = iv.h;
    for (let k = 0; k < 16; k++) dst[d + k] = src[o + k];
    for (let k = 0; k < 3; k++) { dst[d + k] *= w; dst[d + 4 + k] *= h; dst[d + 8 + k] *= w; }
    const c = rec.stC, t = kd.tint;
    c[s * 3] = t ? t[i * 3] : 1; c[s * 3 + 1] = t ? t[i * 3 + 1] : 1; c[s * 3 + 2] = t ? t[i * 3 + 2] : 1;
    const u = rec.stUv, uv = iv.uv; u[s * 4] = uv[0]; u[s * 4 + 1] = uv[1]; u[s * 4 + 2] = uv[2]; u[s * 4 + 3] = uv[3]; rec.stLit[s] = 0;
    const x = src[o + 12], z = src[o + 14];
    if (x < rec.x0) rec.x0 = x; if (x > rec.x1) rec.x1 = x; if (z < rec.z0) rec.z0 = z; if (z > rec.z1) rec.z1 = z;
    const cc = cellOf(x, z);
    rec.cell[s] = cc;
    if (!touched[cc]) { touched[cc] = 1; winCells[nWin++] = cc; }
    rec.n = s + 1;
    return s;
  }

  // ------------------------------------------------------------------------------------------- instance window
  function copyTo(rec, kd, i, isLive) {
    const s = rec.n;
    if (s >= rec.cap) return -1;
    const src = kd.mats, o = i * 16, dst = rec.stM, d = s * 16;
    for (let k = 0; k < 16; k++) dst[d + k] = src[o + k];
    if (kd.tint && rec.stC) { const c = rec.stC; c[s * 3] = kd.tint[i * 3]; c[s * 3 + 1] = kd.tint[i * 3 + 1]; c[s * 3 + 2] = kd.tint[i * 3 + 2]; }
    if (rec.stUv && kd.uv) { const u = rec.stUv; u[s * 4] = kd.uv[i * 4]; u[s * 4 + 1] = kd.uv[i * 4 + 1]; u[s * 4 + 2] = kd.uv[i * 4 + 2]; u[s * 4 + 3] = kd.uv[i * 4 + 3]; rec.stLit[s] = kd.lit[i]; }
    const x = src[o + 12], z = src[o + 14];
    if (x < rec.x0) rec.x0 = x; if (x > rec.x1) rec.x1 = x; if (z < rec.z0) rec.z0 = z; if (z > rec.z1) rec.z1 = z;
    const c = isLive ? -1 : cellOf(x, z);
    rec.cell[s] = c;
    if (c >= 0 && !touched[c]) { touched[c] = 1; winCells[nWin++] = c; }
    rec.n = s + 1;
    return s;
  }

  // ------------------------------------------------------------------------------------------- culling (core/culling.js)
  let cullOn = false, visMain = null, visCast = null, occN = null, cellY0 = null, cellY1 = null, touched = null, winCells = null, nWin = 0;
  function allocCull() {
    visMain = new Uint8Array(nCells).fill(1); visCast = new Uint8Array(nCells).fill(1); occN = new Uint8Array(nCells);
    touched = new Uint8Array(nCells); winCells = new Int32Array(nCells);
    cellY0 = new Float32Array(nCells).fill(1e9); cellY1 = new Float32Array(nCells).fill(-1e9);
    for (const kd of kindList) for (let i = 0; i < kd.n; i++) {
      const c = cellOf(kd.px[i], kd.pz[i]), y = kd.py[i];
      if (y < cellY0[c]) cellY0[c] = y; if (y > cellY1[c]) cellY1[c] = y;
    }
  }
  const castsNow = (rec) => rec.im.castShadow && game.renderer.shadowMap.enabled;
  function visHash(rec) {
    const vis = castsNow(rec) ? visCast : visMain, cell = rec.cell;
    let h = 0;
    for (let s = 0; s < rec.n; s++) { const c = cell[s]; if (c < 0 || vis[c]) h = (Math.imul(h, 31) + s + 1) | 0; }
    return h;
  }
  /** Upload the visible part of the staging window to the GPU instance buffers (count = visible). */
  function compact(rec) {
    const vis = !cullOn ? null : castsNow(rec) ? visCast : visMain, cell = rec.cell, st = rec.stM, parts = rec.parts, np = parts.length;
    const col = rec.stC && rec.im.instanceColor ? rec.im.instanceColor.array : null, uv = rec.stUv ? rec.uv.array : null, lit = rec.stLit ? rec.lit.array : null;
    let k = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, h = 0;
    for (let s = 0; s < rec.n; s++) {
      const c = cell[s];
      if (vis && c >= 0 && !vis[c]) { rec.gpuOf[s] = -1; continue; }
      if (vis) h = (Math.imul(h, 31) + s + 1) | 0;
      const o = s * 16, d = k * 16;
      for (let p = 0; p < np; p++) { const dst = parts[p].instanceMatrix.array; for (let e = 0; e < 16; e++) dst[d + e] = st[o + e]; }
      if (col) { col[k * 3] = rec.stC[s * 3]; col[k * 3 + 1] = rec.stC[s * 3 + 1]; col[k * 3 + 2] = rec.stC[s * 3 + 2]; }
      if (uv) { uv[k * 4] = rec.stUv[s * 4]; uv[k * 4 + 1] = rec.stUv[s * 4 + 1]; uv[k * 4 + 2] = rec.stUv[s * 4 + 2]; uv[k * 4 + 3] = rec.stUv[s * 4 + 3]; lit[k] = rec.stLit[s]; }
      const x = st[o + 12], z = st[o + 14];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
      rec.gpuOf[s] = k++;
    }
    rec.hash = vis ? h : 0; rec.shown = k;
    // one bounding sphere around the uploaded instances (+ margin for tumbling props) lets three cull whole kinds
    const bx = (x0 + x1) / 2, bz = (z0 + z1) / 2, br = Math.hypot(x1 - x0, z1 - z0) / 2 + rec.pad;
    const n16 = Math.max(1, k) * 16;
    for (let p = 0; p < np; p++) {
      const im = parts[p]; im.count = k; im.visible = k > 0 && (rec.key !== 'pool' || poolMat.opacity > 0.005);
      im.instanceMatrix.clearUpdateRanges(); im.instanceMatrix.addUpdateRange(0, n16); im.instanceMatrix.needsUpdate = true;
      if (k > 0) { im.boundingSphere.center.set(bx, 6, bz); im.boundingSphere.radius = br; }
    }
    if (col) { const a = rec.im.instanceColor; a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(1, k) * 3); a.needsUpdate = true; }
    if (uv) { rec.uv.clearUpdateRanges(); rec.uv.addUpdateRange(0, Math.max(1, k) * 4); rec.uv.needsUpdate = true; rec.lit.clearUpdateRanges(); rec.lit.addUpdateRange(0, Math.max(1, k)); rec.lit.needsUpdate = true; }
  }
  function cull(api, occlude) {
    if (!ready || !visMain) return;
    if (!api) {
      if (cullOn) { cullOn = false; for (let i = 0; i < meshList.length; i++) compact(meshList[i]); }
      return;
    }
    const wasOn = cullOn;
    cullOn = true;
    const shadows = game.renderer.shadowMap.enabled;
    for (let w = 0; w < nWin; w++) {
      const c = winCells[w], cx = c % nx, cz = (c - cx) / nx;
      const x0 = b.minX + cx * CELL - 5, z0 = b.minZ + cz * CELL - 5, y0 = cellY0[c] - 0.5, y1 = cellY1[c] + 16;
      const r = api.testBox(x0, y0, z0, x0 + CELL + 10, y1, z0 + CELL + 10, occlude);
      if (r === 1) { if (occN[c] < 2) occN[c]++; visMain[c] = occN[c] >= 2 ? 0 : 1; } else { occN[c] = 0; visMain[c] = r === 2 ? 0 : 1; }
      visCast[c] = !shadows ? visMain[c] : api.testBoxShadow(x0, y0, z0, x0 + CELL + 10, y1, z0 + CELL + 10) ? 1 : 0;
    }
    for (let i = 0; i < meshList.length; i++) {
      const rec = meshList[i];
      if (!wasOn || rec.n !== rec.shownN || visHash(rec) !== rec.hash) { compact(rec); rec.shownN = rec.n; }
    }
  }

  /** Baked trees: the closest tree instances of all kinds (up to nearTreeMax, shrubs within half the radius) get
   *  the near LOD — marked in kd.nearSel with this rebuild's stamp. */
  let selStamp = 0;
  const SEL = 2048, selI = new Int32Array(SEL), selK = new Int16Array(SEL), selD = new Float32Array(SEL);
  function selectNear(fx, fz) {
    selStamp++;
    let n = 0;
    for (let ki = 0; ki < treeKinds.length; ki++) {
      const kd = treeKinds[ki], R = kd.nearR, N2 = R * R;
      const cx0 = clamp(Math.floor((fx - R - b.minX) / CELL), 0, nx - 1), cx1 = clamp(Math.floor((fx + R - b.minX) / CELL), 0, nx - 1);
      const cz0 = clamp(Math.floor((fz - R - b.minZ) / CELL), 0, nz - 1), cz1 = clamp(Math.floor((fz + R - b.minZ) / CELL), 0, nz - 1);
      for (let cz = cz0; cz <= cz1; cz++) {
        const i0 = kd.cellStart[cz * nx + cx0], i1 = kd.cellStart[cz * nx + cx1 + 1];
        for (let i = i0; i < i1; i++) {
          if (kd.state[i] !== ALIVE) continue;
          const dx = kd.px[i] - fx, dz = kd.pz[i] - fz, d2 = dx * dx + dz * dz;
          if (d2 >= N2) continue;
          if (n === SEL && d2 >= selD[SEL - 1]) continue;
          let j = n < SEL ? n++ : SEL - 1;          // insertion sort by distance (keeps the SEL closest)
          while (j > 0 && selD[j - 1] > d2) { selD[j] = selD[j - 1]; selI[j] = selI[j - 1]; selK[j] = selK[j - 1]; j--; }
          selD[j] = d2; selI[j] = i; selK[j] = ki;
        }
      }
    }
    let taken = 0;
    for (let k = 0; k < n && taken < nearTreeMax; k++) {
      const kd = treeKinds[selK[k]], i = selI[k];
      kd.nearSel[i] = selStamp;
      if (kd.name !== 'shrub') taken++;
    }
  }

  /** Distance fades for this window (see lodFade): the far fade ends 14 m inside the radius (the window is rebuilt
   *  every 12 m of camera travel), the crossfade copies cover the band ± 13 m for the same reason. */
  function setFades(impR) {
    const R = radiusFar, f = lodFade.value;
    f.x = R * 0.72; f.y = R - 14;
    // the crossfade draws both copies of every tree in a ring ~2 × 13 m wide (+25…35 % scene triangles measured on
    // potato / medium): only the strong presets pay for it; the others keep the hard mesh → impostor swap
    const qn = (game.quality && game.quality.name) || '';
    if (treeKinds.length && Number.isFinite(impR) && (qn === 'high' || qn === 'ultra')) {
      const xf = clamp(impR * 0.12, 4, 12);
      f.z = impR - xf; f.w = impR + xf;
      const a = Math.max(0, f.z - 13), b = f.w + 13; xIn2 = a * a; xOut2 = b * b;
    } else { f.z = f.w = 0; xIn2 = Infinity; xOut2 = -1; }
  }

  function rebuild(fx, fz) {
    const now = game.time.elapsed;
    for (let i = 0; i < meshList.length; i++) { const r = meshList[i]; r.n = 0; r.x0 = r.z0 = 1e9; r.x1 = r.z1 = -1e9; }
    for (let w = 0; w < nWin; w++) touched[winCells[w]] = 0;
    nWin = 0;
    nVisPoles = 0;
    { const l = game.lod; const r = l && !l.isStub && typeof l.treeImpostorDist === 'function' ? l.treeImpostorDist() : Infinity; impR2 = r * r; setFades(r); }
    let nearTris = 0, nearCount = 0, visible = 0;
    if (treeKinds.length) selectNear(fx, fz);
    for (let ki = 0; ki < kindList.length; ki++) {
      const kd = kindList[ki], R = kd.radius, R2 = R * R, N2 = kd.near || kd.nearV ? kd.nearR * kd.nearR : -1, isTl = kd === kinds.tlPole;
      const cx0 = clamp(Math.floor((fx - R - b.minX) / CELL), 0, nx - 1), cx1 = clamp(Math.floor((fx + R - b.minX) / CELL), 0, nx - 1);
      const cz0 = clamp(Math.floor((fz - R - b.minZ) / CELL), 0, nz - 1), cz1 = clamp(Math.floor((fz + R - b.minZ) / CELL), 0, nz - 1);
      for (let cz = cz0; cz <= cz1; cz++) {
        const i0 = kd.cellStart[cz * nx + cx0], i1 = kd.cellStart[cz * nx + cx1 + 1];
        for (let i = i0; i < i1; i++) {
          const st = kd.state[i];
          const dx = kd.px[i] - fx, dz = kd.pz[i] - fz, d2 = dx * dx + dz * dz;
          if (st !== ALIVE) {
            if (st === DEAD && d2 > RESPAWN_DIST * RESPAWN_DIST && now - kd.deadAt[i] > RESPAWN_SECONDS) kd.state[i] = ALIVE; else continue;
          }
          if (d2 > R2) continue;
          if (kd.ownK && kd.ownK[i] && kd.ownK[i].state[kd.ownI[i]] !== ALIVE) continue;
          if (kd.imp && d2 > impR2) {
            if (kd.impV) { copyImpV(kd, i); if (d2 < xOut2 && kd.farV) copyTo(kd.farV[i % kd.V], kd, i); } else copyImp(kd, i);
            visible++; continue;
          }
          if (kd.farV) {
            const v = i % kd.V; if (kd.nearSel[i] !== selStamp || copyTo(kd.nearV[v], kd, i) < 0) copyTo(kd.farV[v], kd, i);
            if (d2 > xIn2 && kd.impV) copyImpV(kd, i);   // inside the crossfade band: both copies, complementary dither
            visible++; continue;
          }
          if (d2 < N2 && kd.near.n < kd.near.cap && (kd.nearFree || nearTris + kd.near.tris <= nearBudget)) { copyTo(kd.near, kd, i); if (!kd.nearFree) { nearTris += kd.near.tris; nearCount++; } }
          else copyTo(kd.far, kd, i);
          visible++;
          if (isTl) visPoles[nVisPoles++] = i;
        }
      }
    }
    // dynamic (knocked) props take the slots after the static ones
    for (let i = 0; i < live.length; i++) {
      const lp = live[i], kd = lp.kd;
      lp.rec = kd.near && kd.near.n < kd.near.cap ? kd.near : kd.far;
      lp.slot = copyTo(lp.rec, kd, lp.index, true);
    }
    for (let i = 0; i < meshList.length; i++) { const rec = meshList[i]; compact(rec); rec.shownN = rec.n; }
    if (lens) {
      const dst = lens.instanceMatrix.array;
      for (let v = 0; v < nVisPoles; v++) { const o = visPoles[v] * 96, d = v * 96; for (let k = 0; k < 96; k++) dst[d + k] = lensMats[o + k]; lensState[visPoles[v]] = -1; }
      lens.count = nVisPoles * 6; lens.visible = nVisPoles > 0; lens.instanceMatrix.needsUpdate = true;
      updateSignals();
    }
    stats.visible = visible; stats.near = nearCount; stats.nearTriangles = nearTris;
    last.x = fx; last.z = fz; dirty = false;
  }

  function updateSignals() {
    if (!lens || !nVisPoles) return;
    const t = game.time.elapsed, col = lens.instanceColor.array;
    let changed = false;
    for (let v = 0; v < nVisPoles; v++) {
      const i = visPoles[v];
      const s = STATE_ID[nav.signalState(tlNodeArr[i], tlEdgeArr[i], t)] ?? 0;
      if (lensState[i] === s) continue;
      lensState[i] = s; changed = true;
      for (let h = 0; h < 2; h++) for (let l = 0; l < 3; l++) { const c = l === s ? LENS_ON[l] : LENS_OFF[l], o = (v * 6 + h * 3 + l) * 3; col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2]; }
    }
    if (changed) lens.instanceColor.needsUpdate = true;
  }
  let tlNodeArr = null, tlEdgeArr = null;

  // ------------------------------------------------------------------------------------------- colliders
  function makeStatic(kd) {
    const c = kd.def.col, physics = game.physics;
    const body = physics.addStaticBox({ position: [0, -300, 0], halfExtents: c, material: physics.materials.prop });
    const rec = { body, index: -1, kd, off: null };
    if (kd.def.knock) rec.off = physics.onCollide(body, (info) => onHit(rec, info));
    kd.bodies.push(rec);
    return rec;
  }
  function releaseStatic(rec) {
    if (rec.index >= 0) rec.kd.bodyOf[rec.index] = -1;
    rec.index = -1;
    rec.body.position.set(0, -300, 0); rec.body.aabbNeedsUpdate = true;
    if (game.physics.updateStatic) game.physics.updateStatic(rec.body);
    rec.kd.free.push(rec);
  }
  function refreshColliders(fx, fz) {
    const physics = game.physics;
    if (!physics || physics.isStub) return;
    stamp++;
    const R = COLLIDER_RADIUS, R2 = R * R;
    const cx0 = clamp(Math.floor((fx - R - b.minX) / CELL), 0, nx - 1), cx1 = clamp(Math.floor((fx + R - b.minX) / CELL), 0, nx - 1);
    const cz0 = clamp(Math.floor((fz - R - b.minZ) / CELL), 0, nz - 1), cz1 = clamp(Math.floor((fz + R - b.minZ) / CELL), 0, nz - 1);
    let total = 0;
    for (let ki = 0; ki < colliderKinds.length; ki++) {
      const kd = colliderKinds[ki], c = kd.def.col;
      for (let cz = cz0; cz <= cz1; cz++) {
        const i0 = kd.cellStart[cz * nx + cx0], i1 = kd.cellStart[cz * nx + cx1 + 1];
        for (let i = i0; i < i1; i++) {
          if (kd.state[i] !== ALIVE) continue;
          const dx = kd.px[i] - fx, dz = kd.pz[i] - fz;
          if (dx * dx + dz * dz <= R2) kd.seen[i] = stamp;
        }
      }
      for (let k = 0; k < kd.bodies.length; k++) { const rec = kd.bodies[k]; if (rec.index >= 0 && (kd.seen[rec.index] !== stamp || kd.state[rec.index] !== ALIVE)) releaseStatic(rec); }
      for (let cz = cz0; cz <= cz1; cz++) {
        const i0 = kd.cellStart[cz * nx + cx0], i1 = kd.cellStart[cz * nx + cx1 + 1];
        for (let i = i0; i < i1; i++) {
          if (kd.seen[i] !== stamp) continue;
          total++;
          if (kd.bodyOf[i] >= 0) continue;
          const rec = kd.free.pop() || makeStatic(kd), body = rec.body;
          rec.index = i; kd.bodyOf[i] = kd.bodies.indexOf(rec);
          body.position.set(kd.px[i], kd.py[i] + c[1], kd.pz[i]);
          body.quaternion.setFromAxisAngle(_yAxis, kd.yaw[i]);
          body.aabbNeedsUpdate = true;
          // pooled static box moved: re-register it in the physics static grid (before: the grid kept it at its old
          // place, so a reused collider was invisible to the broadphase / ray casts — "props without a hitbox")
          if (physics.updateStatic) physics.updateStatic(body);
        }
      }
    }
    stats.colliders = total;
    last.cx = fx; last.cz = fz; colDirty = false;
  }

  // ------------------------------------------------------------------------------------------- knocking
  function onHit(rec, info) {
    const other = info.other, kd = rec.kd, i = rec.index;
    if (i < 0 || !other || other.type !== CANNON.Body.DYNAMIC || kd.state[i] !== ALIVE) return;
    for (let h = 0; h < hits.length; h += 6) if (hits[h] === kd && hits[h + 1] === i) return;
    const G = game.physics.groups;
    if (!(other.collisionFilterGroup & (G.VEHICLE | G.PROP))) return;
    const v = other.velocity, sp = Math.hypot(v.x, v.z), kn = kd.def.knock;
    if (sp < kn.speed || other.mass < kn.mass * 2) return;
    // the solver is about to stop the vehicle against this static box: remember its momentum and give it back in update()
    const keepK = clamp(1 - (kn.mass / (kn.mass + other.mass)) * 1.6, 0.8, 1);
    restores.push(other, v.x * keepK, v.y, v.z * keepK, other.angularVelocity.x, other.angularVelocity.y, other.angularVelocity.z);
    // bodies must not be moved in the middle of a physics step (the solver would see a 300 m penetration): knock in update()
    hits.push(kd, i, v.x, v.y, v.z, info.otherEntity || null);
  }

  function getDynamic(kd) {
    const key = kd.name;
    let rec = bodyFree[key] && bodyFree[key].pop();
    if (!rec) {
      const c = kd.def.col, physics = game.physics, kn = kd.def.knock;
      const body = new CANNON.Body({ mass: kn.mass, material: physics.materials.prop, shape: new CANNON.Box(new CANNON.Vec3(c[0], c[1], c[2])) });
      body.collisionFilterGroup = physics.groups.PROP; body.collisionFilterMask = physics.masks.PROP;
      body.linearDamping = 0.08; body.angularDamping = 0.25; body.allowSleep = true; body.sleepSpeedLimit = 0.25; body.sleepTimeLimit = 0.6;
      const entity = { kind: 'prop', team: 'civilian', propKind: key, position: new THREE.Vector3(), velocity: new THREE.Vector3(), health: 1, maxHealth: 1, alive: true, takeDamage() { return 0; } };
      rec = { body, entity, inWorld: false };
      body.userData = { entity };
    }
    return rec;
  }

  function knockOver(kd, i, vx, vy, vz, by, feedback) {
    const physics = game.physics, kn = kd.def.knock;
    if (!kn || kd.state[i] !== ALIVE || !physics || physics.isStub) return false;
    if (live.length >= MAX_LIVE) retire(0);
    kd.state[i] = LIVE;
    if (kd.bodyOf[i] >= 0) releaseStatic(kd.bodies[kd.bodyOf[i]]);
    const c = kd.def.col, dyn = getDynamic(kd), body = dyn.body, sp = Math.hypot(vx, vz);
    body.quaternion.setFromAxisAngle(_yAxis, kd.yaw[i]);
    physics.setPose(body, kd.px[i], kd.py[i] + c[1] + 0.02, kd.pz[i], body.quaternion);
    const k = kn.mass > 30 ? 0.55 : 0.8, inv = sp > 0.01 ? 1 / sp : 0;
    body.velocity.set(vx * k, 1.2 + Math.min(4.5, sp * 0.16), vz * k);
    // tumble forward about the axis perpendicular to the hit direction, a little spin for variety
    const spin = Math.min(7, sp * 0.45) * (c[1] > 1 ? 0.55 : 1);
    body.angularVelocity.set(vz * inv * spin, (i % 5 - 2) * 0.6, -vx * inv * spin);
    if (!dyn.inWorld) { physics.addBody(body, { entity: dyn.entity }); dyn.inWorld = true; }
    body.wakeUp();
    dyn.entity.alive = true;
    live.push({ kd, index: i, dyn, t: 0, rec: null, slot: -1 });
    dirty = true;
    if (kn.stack) {           // a stack falls together
      const c0 = cellOf(kd.px[i], kd.pz[i]);
      for (let j = kd.cellStart[c0]; j < kd.cellStart[c0 + 1]; j++) {
        if (j !== i && kd.state[j] === ALIVE && Math.abs(kd.px[j] - kd.px[i]) < 0.4 && Math.abs(kd.pz[j] - kd.pz[i]) < 0.4 && live.length < MAX_LIVE) knockOver(kd, j, vx * 0.9, vy, vz * 0.9, null, false);
      }
    }
    if (feedback) {
      _v.set(kd.px[i], kd.py[i] + Math.min(c[1], 0.8), kd.pz[i]);
      const fxs = game.fx, vel = knockEvent.position.set(vx * 0.4, 1.5, vz * 0.4);
      if (kn.fx) fxs.emit?.(kn.fx, { position: _v, velocity: vel, count: kn.mass > 30 ? 12 : 7 });
      if (kd.name === 'lamp' || kd.name === 'lampOld') { _p.set(kd.px[i], kd.py[i] + c[1] * 1.7, kd.pz[i]); fxs.emit?.('glass', { position: _p, velocity: vel, count: 8 }); }
      if (kn.water && waters.length < 2) {
        const em = fxs.emitter?.('water_splash', { position: _v, rate: 26, scale: 1.5 });
        if (em && em.stop) waters.push({ em, t: 7 });
      }
      game.audio.play?.('prop_hit', { position: _v, volume: clamp(0.35 + sp / 22 + kn.mass / 160, 0.3, 1), pitch: kn.mass > 30 ? 0.85 : 1.15 });
      knockEvent.kind = kd.name; knockEvent.position.copy(_v); knockEvent.by = by || null; knockEvent.speed = sp;
      game.events.emit('prop:knocked', knockEvent);
    }
    return true;
  }

  function retire(li) {
    const lp = live[li], kd = lp.kd;
    kd.state[lp.index] = DEAD; kd.deadAt[lp.index] = game.time.elapsed;
    const dyn = lp.dyn;
    game.physics.removeBody(dyn.body); dyn.inWorld = false; dyn.entity.alive = false;
    (bodyFree[kd.name] || (bodyFree[kd.name] = [])).push(dyn);
    live.splice(li, 1);
    dirty = true;
  }

  function updateLive(dt, fx, fz) {
    for (let i = 0; i < restores.length; i += 7) {
      const body = restores[i], v = body.velocity;
      if (body.world && v.x * v.x + v.z * v.z < restores[i + 1] * restores[i + 1] + restores[i + 3] * restores[i + 3]) {
        v.set(restores[i + 1], Math.max(v.y, restores[i + 2]), restores[i + 3]);
        body.angularVelocity.set(restores[i + 4], restores[i + 5], restores[i + 6]);
      }
      restores[i] = null;
    }
    restores.length = 0;
    for (let i = 0; i < hits.length; i += 6) { knockOver(hits[i], hits[i + 1], hits[i + 2], hits[i + 3], hits[i + 4], hits[i + 5], true); hits[i] = hits[i + 5] = null; }
    hits.length = 0;
    for (let i = live.length - 1; i >= 0; i--) {
      const lp = live[i], body = lp.dyn.body;
      lp.t += dt;
      const dx = body.position.x - fx, dz = body.position.z - fz;
      if (lp.t > LIVE_SECONDS || dx * dx + dz * dz > 120 * 120 || body.position.y < -30) retire(i);
    }
    for (let i = 0; i < waters.length; i++) { const w = waters[i]; w.t -= dt; if (w.t <= 0) { w.em.stop(); waters.splice(i--, 1); } }
  }
  function drawLive() {
    for (let i = 0; i < live.length; i++) {
      const lp = live[i]; if (lp.slot < 0 || !lp.rec) continue;
      const body = lp.dyn.body, ip = body.interpolatedPosition, iq = body.interpolatedQuaternion, kd = lp.kd, c = kd.def.col, o = lp.index * 16, m = kd.mats;
      // instance scale comes from the source matrix (column lengths); shrink away during the last half second
      const fade = clamp((LIVE_SECONDS - lp.t) * 2, 0.001, 1);
      const sx = Math.hypot(m[o], m[o + 1], m[o + 2]) * fade, sy = Math.hypot(m[o + 4], m[o + 5], m[o + 6]) * fade, sz = Math.hypot(m[o + 8], m[o + 9], m[o + 10]) * fade;
      _q.set(iq.x, iq.y, iq.z, iq.w);
      _v.set(0, -c[1], 0).applyQuaternion(_q);
      _m.compose(_p.set(ip.x + _v.x, ip.y + _v.y, ip.z + _v.z), _q, _s.set(sx, sy, sz));
      _m.toArray(lp.rec.stM, lp.slot * 16);
      const g = lp.rec.gpuOf[lp.slot];
      if (g >= 0) for (let p = 0; p < lp.rec.parts.length; p++) { const im = lp.rec.parts[p]; _m.toArray(im.instanceMatrix.array, g * 16); im.instanceMatrix.addUpdateRange(g * 16, 16); im.instanceMatrix.needsUpdate = true; }
      lp.dyn.entity.position.set(ip.x, ip.y, ip.z); lp.dyn.entity.velocity.set(body.velocity.x, body.velocity.y, body.velocity.z);
    }
    stats.live = live.length;
  }

  // ------------------------------------------------------------------------------------------- city lights (fx/cityLights.js)
  /** Light sources around (fx, fz) for the clustered fake lights: lamp heads, lit posters / billboards, traffic lights. */
  function collectLights(cl, fx, fz, R) {
    if (!ready) return;
    const lv = cl.level;
    const g = kinds.glow;
    if (g && lv > 0.004) {
      const cx0 = clamp(Math.floor((fx - R - b.minX) / CELL), 0, nx - 1), cx1 = clamp(Math.floor((fx + R - b.minX) / CELL), 0, nx - 1);
      const cz0 = clamp(Math.floor((fz - R - b.minZ) / CELL), 0, nz - 1), cz1 = clamp(Math.floor((fz + R - b.minZ) / CELL), 0, nz - 1);
      const R2 = R * R;
      for (let cz = cz0; cz <= cz1; cz++) {
        const i0 = g.cellStart[cz * nx + cx0], i1 = g.cellStart[cz * nx + cx1 + 1];
        for (let i = i0; i < i1; i++) {
          if (g.state[i] !== ALIVE) continue;
          const x = g.px[i], z = g.pz[i], dx = x - fx, dz = z - fz;
          if (dx * dx + dz * dz > R2) continue;
          const ok = g.ownK ? g.ownK[i] : null;
          if (ok && ok.state[g.ownI[i]] !== ALIVE) continue;            // knocked-over lamp: dark
          const L = LAMP_LIGHT[ok ? ok.name : 'lamp'] || LAMP_LIGHT.lamp;
          const k = lv * L.i * (0.9 + 0.2 * (((i * 2654435761) >>> 0) / 4294967296));   // ±10 % per lamp
          cl.spot(x, g.py[i] - 0.12, z, L.r * k, L.g * k, L.b * k, L.radius, 0, -1, 0, L.cosO, L.cosI);
        }
      }
    }
    // lit posters (bus stops, kiosks) and billboards spill cool light on the pavement
    for (const name of LIT_KINDS) {
      const kd = kinds[name]; if (!kd || !kd.lit || lv <= 0.004) continue;
      const S = LAMP_LIGHT[name], RR = Math.min(R, S.reach);
      const cx0 = clamp(Math.floor((fx - RR - b.minX) / CELL), 0, nx - 1), cx1 = clamp(Math.floor((fx + RR - b.minX) / CELL), 0, nx - 1);
      const cz0 = clamp(Math.floor((fz - RR - b.minZ) / CELL), 0, nz - 1), cz1 = clamp(Math.floor((fz + RR - b.minZ) / CELL), 0, nz - 1);
      for (let cz = cz0; cz <= cz1; cz++) {
        const i0 = kd.cellStart[cz * nx + cx0], i1 = kd.cellStart[cz * nx + cx1 + 1];
        for (let i = i0; i < i1; i++) {
          if (kd.state[i] !== ALIVE || !(kd.lit[i] > 0)) continue;
          const x = kd.px[i], z = kd.pz[i], dx = x - fx, dz = z - fz;
          if (dx * dx + dz * dz > RR * RR) continue;
          const k = lv * S.i * kd.lit[i], sy = kd.mats[i * 16 + 5];
          const ux = Math.sin(kd.yaw[i]) * S.out, uz = Math.cos(kd.yaw[i]) * S.out;
          cl.point(x + ux, kd.py[i] + S.y * sy, z + uz, S.r * k, S.g * k, S.b * k, S.radius * Math.max(0.7, Math.min(1.6, sy)));
        }
      }
    }
    // traffic-light glow: the lit lens of every pole in the instance window
    if (lens && nVisPoles) {
      const tl = kinds.tlPole, RT = Math.min(R, 80);
      for (let v = 0; v < nVisPoles; v++) {
        const i = visPoles[v], s = lensState[i];
        if (s < 0) continue;
        const dx = tl.px[i] - fx, dz = tl.pz[i] - fz;
        if (dx * dx + dz * dz > RT * RT) continue;
        const c = LENS_ON[s], ux = Math.sin(tl.yaw[i]) * 0.45, uz = Math.cos(tl.yaw[i]) * 0.45;
        for (let h = 0; h < 2; h++) {
          const o = (i * 6 + h * 3 + s) * 16;
          cl.point(lensMats[o + 12] + ux, lensMats[o + 13], lensMats[o + 14] + uz, c[0] * 0.22, c[1] * 0.22, c[2] * 0.22, 5);
        }
      }
    }
  }

  // ------------------------------------------------------------------------------------------- frame
  function update(dt) {
    if (!ready) return;
    const cam = game.camera.position, pl = game.player;
    const f = pl && !pl.isStub && pl.position ? pl.position : cam;
    if (ownClock) uniforms.time.value += dt;
    updateLive(dt, f.x, f.z);
    if (dirty || (cam.x - last.x) * (cam.x - last.x) + (cam.z - last.z) * (cam.z - last.z) > 144) rebuild(cam.x, cam.z);
    if (colDirty || dirty || (f.x - last.cx) * (f.x - last.cx) + (f.z - last.cz) * (f.z - last.cz) > 36) refreshColliders(f.x, f.z);
    drawLive();
    if (groundCover) groundCover.update(cam.x, cam.z);
    signalT -= dt;
    if (signalT <= 0) { signalT = 0.2; updateSignals(); }
    const on = smoothstep(0.3, 0.62, uniforms.night.value);
    glowMat.color.setRGB(0.82 + on * 3.6, 0.8 + on * 2.5, 0.72 + on * 1.0);
    poolMat.opacity = on * 0.5;
    { const cl = game.sky && !game.sky.isStub && game.sky.cityLights; poolNear.value = cl && cl.stats && cl.stats.lights > 0 && cl.level > 0.004 ? (game.quality.cityLightRange || 120) * 0.75 : 0; }
    { const pf = poolFar.value, fg = game.scene.fog; pf.x = radiusFar * 0.72; pf.y = radiusFar - 14; pf.z = fg && fg.isFog ? fg.near : 0; pf.w = fg && fg.isFog ? fg.far : 0; }
    const pool = meshes.pool; if (pool) pool.im.visible = on > 0.01 && pool.shown > 0;
  }

  const props = {
    name: 'props', counts: {}, stats, signalHeads: [], usesModels: false, modelsReady: Promise.resolve(false), usesTrees: false, treesReady: Promise.resolve(false), initMs: 0, timing: { place: 0, build: 0, models: 0 }, kinds: KINDS,
    init, update, cull,
    refresh() { dirty = true; colDirty = true; update(0); },
    find(kind, x, z, maxDist = 60) {
      const kd = kinds[kind]; if (!kd) return null;
      let best = -1, bd = maxDist * maxDist;
      for (let i = 0; i < kd.n; i++) { if (kd.state[i] !== ALIVE) continue; const dx = kd.px[i] - x, dz = kd.pz[i] - z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = i; } }
      if (best < 0) return null;
      found.index = best; found.x = kd.px[best]; found.y = kd.py[best]; found.z = kd.pz[best]; found.yaw = kd.yaw[best];
      return found;
    },
    knock(kind, index, velocity) {
      const kd = kinds[kind]; if (!kd || !(index >= 0 && index < kd.n)) return false;
      const v = velocity || _v.set(0, 0, 6);
      return knockOver(kd, index, v.x, v.y || 0, v.z, null, true);
    },
    stateOf(kind, index) { const kd = kinds[kind]; return kd ? ['standing', 'knocked', 'gone'][kd.state[index]] : null; },
    dispose() {
      ready = false; disposed = true;
      for (const off of offs) off && off();
      for (let i = live.length - 1; i >= 0; i--) retire(i);
      for (const w of waters) w.em.stop();
      const physics = game.physics;
      for (const kd of colliderKinds) for (const rec of kd.bodies) { if (rec.off) rec.off(); physics.removeBody?.(rec.body); }
      for (const rec of meshList) for (const im of rec.parts) { game.scene.remove(im); im.dispose(); }
      if (lens) { game.scene.remove(lens); lens.dispose(); }
      if (groundCover) groundCover.dispose();
      for (const d of disposables) d.dispose();
      meshList.length = 0; kindList.length = 0; colliderKinds.length = 0;
    },
  };
  return props;
}
