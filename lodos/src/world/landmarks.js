// landmarks — the unique silhouettes of İstanbul, built from layout.landmarks / bridges / decks / areas:
// six domed mosques with 2–6 minarets (floodlit at night), the Galata Kulesi, Kız Kulesi on its islet (detailed: quay wall,
// parapet, base building, tower, balcony with railing colliders, lantern room, lead dome, flag, café tables, landing jetty
// dressing + the moored shuttle launch, a second launch at the Üsküdar pier head; objects.maidenSite = gameplay anchors),
// both suspension bridges' towers, main cables, hangers and anchorages (Boğaz Köprüsü + Fatih Sultan Mehmet Köprüsü;
// cable lights cycle colours at night, aviation lights blink), the Rumeli Hisarı and Anadolu Hisarı fortresses
// (floodlit stone, wall / tower colliders), the Fenerbahçe lighthouse, the Çamlıca TV tower on the eastern hills, the Kapalıçarşı domes, two ferries that shuttle across the strait
// (Üsküdar ⇄ Beşiktaş, Kadıköy ⇄ Eminönü), Ahırkapı lighthouse with a rotating night beam, the Dolmabahçe clock tower
// with working dials, the Haydarpaşa quay cranes and container stacks, gasworks tanks, the Kadıköy stadium, fountains,
// the port gate, moored yachts, sailboats and fishing boats; Lodos Havalimanı (runway / taxiway / apron paint, edge,
// threshold and approach lights, control tower, perimeter fence, cargo gate) and Poyraz Askeri Bölgesi (razor-wire fence with
// "ASKERİ BÖLGE — GİRİLMEZ" plates, gate checkpoint, watchtowers, helipad, motor pool, firing range, parade ground) — the
// flat site meshes use a separate material instance (not in lodMeshes()); wave 3 fill: small neighbourhood mosques (shared geometry
// per size), wind turbines on the Black Sea plateau (instanced towers, spinning instanced rotors) and power-line pylons with
// sagging wires (instanced, site material). Geometry: landmarkGeo.js (merged, vertex-coloured, night
// glow attribute). createLandmarks(game, data) → { init, update(dt), dispose } — world/world.js calls it.
// Static box / cylinder colliders (moving ferries have none). Billboards are drawn by props.js.
// Moody pass: the landmark material draws coursed ashlar masonry (world-space courses, mortar joints, block tones, rain
// streaks, damp foot) on vertices with aux ≤ −1 (landmarkGeo STONE_AUX(glow)): Galata Kulesi (rebuilt in detail:
// plinth + porch, slit windows, string courses, corbelled gallery, arched drum, lead cone), mosque halls / drums /
// minarets / courtyard walls, Rumeli + Anadolu Hisarı walls and towers.
//
// Extras: landmarks.stats { meshes, triangles, colliders, containers, boats, mosques, ferries },
//         landmarks.wheelSpeed (legacy), landmarks.ferrySpeed (m/s, default 7.5),
//         landmarks.material (the shared vertex-coloured landmark material), landmarks.lodMeshes() → the static meshes
//         drawn with it (no instancing, no moving parts) that core/lod.js gives simplified far meshes / HLOD proxies
//         (it toggles their visible flag while game.lod.manages('landmarks')),
//         landmarks.objects { lighthouse, beam (first ones), lighthouses, beams, clock, mosques, galata, maiden, bridge,
//         cables (first bridge), cablesAll, fortresses, tv, ferries … }.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { smoothstep } from '../core/util.js';
import { Geo } from './propGeo.js';
import { coastX, hillHeight, ISLAND } from './layoutCoast.js';
import {
  LIGHTHOUSE, FERRIS, CRANE, TANK, GATE, ANCHOR_LAT, gateHalf, MAIDEN, buildShuttleStop,
  buildLighthouse, buildBeam, buildClockTower, buildDials, buildFerrisBase, buildFerrisWheel, buildGondola, buildCrane, buildContainer,
  buildRadioTower, buildOilTank, buildStadium, buildFountain, buildGate, buildYacht, buildSailboat, buildFishingBoat, buildFerry,
  buildMosque, buildGalataTower, buildMaidenTower, buildBridgeTower, buildBridgeCables, buildAnchorage, buildTvTower, buildBazaar, buildFortress,
  buildControlTower, buildWatchtower, buildFence, buildAirfield, buildMilitaryGround, buildWindTower, buildRotor, buildPylon, buildWires,
} from './landmarkGeo.js';

const TAU = Math.PI * 2, SEA = -0.5;
/** uv rects of the four rows of the sign texture (row 0 at the top). */
const SIGN_UV = [0, 1, 2, 3].map((i) => [0, 1 - (i + 1) / 4, 1, 1 - i / 4]);
const CONTAINER_COLORS = [0xb5432e, 0x2f5f8f, 0x3c7a4e, 0xd08a2a, 0x7d8388, 0x8c2f39, 0x1f6f78, 0xc9c4b4, 0x4a4f6e];
const CABIN_COLORS = [0xd9412f, 0xf2c230, 0x2d6fb8, 0x2f9a78, 0xe8793a, 0xf5f2ea];
const BOAT_COLORS = [0x2d6fb8, 0xd9412f, 0xf5f2ea, 0x2f9a78, 0xf2c230];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _c = new THREE.Color();

const DIAL_VERT = `varying vec2 vUv;
#include <common>
#include <fog_pars_vertex>
void main() { vUv = uv; vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`;
const DIAL_FRAG = `varying vec2 vUv; uniform float uHour; uniform float uMinute; uniform float uNight;
#include <common>
#include <fog_pars_fragment>
float hand( vec2 p, float a, float len, float w ) { vec2 d = vec2( sin( a ), cos( a ) ); float t = clamp( dot( p, d ), -0.1, len ); return 1.0 - smoothstep( w * 0.7, w, length( p - d * t ) ); }
void main() {
  vec2 p = ( vUv - 0.5 ) * 2.0; float r = length( p );
  if ( r > 1.0 ) discard;
  vec3 col = vec3( 0.94, 0.9, 0.8 );
  float tick = abs( fract( atan( p.x, p.y ) / 6.2831853 * 12.0 + 0.5 ) - 0.5 );
  col = mix( col, vec3( 0.1, 0.09, 0.08 ), step( tick, 0.045 ) * step( 0.66, r ) * step( r, 0.84 ) );
  col = mix( col, vec3( 0.1, 0.09, 0.08 ), max( hand( p, uHour, 0.5, 0.075 ), hand( p, uMinute, 0.76, 0.05 ) ) );
  col = mix( col, vec3( 0.1, 0.09, 0.08 ), 1.0 - smoothstep( 0.07, 0.09, r ) );
  col = mix( col, vec3( 0.55, 0.42, 0.18 ), smoothstep( 0.88, 0.9, r ) );
  gl_FragColor = vec4( col * mix( 0.9, 2.3, uNight ), 1.0 );
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
}`;

// Masonry on the landmark material (aux ≤ −1, landmarkGeo STONE_AUX): coursed ashlar in world space (course ≈ 0.6 m,
// running bond; vertical joints follow the dominant horizontal axis of the face normal), per-block tone, mortar joints,
// rain streaks and soot, a damp darker foot. Night glow = −aux − 1 on stone, aux otherwise.
const LM_STONE_PARS = `
float lmHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`;
const LM_STONE = `
float lmStone = clamp(-vAux, 0.0, 1.0);
float lmGlow = vAux < 0.0 ? max(0.0, -vAux - 1.0) : vAux;
if (lmStone > 0.01) {
  vec3 ln = normalize(vLmN);
  float lu = abs(ln.x) > abs(ln.z) ? vLmW.z : vLmW.x;
  float lcy = vLmW.y / 0.62, lrow = floor(lcy);
  float lbu = lu / 1.25 + lrow * 0.5, lfy = fract(lcy), lfx = fract(lbu);
  float lside = 1.0 - smoothstep(0.55, 0.8, abs(ln.y));
  float lj = (1.0 - smoothstep(0.0, 0.07, lfy) * smoothstep(1.0, 0.93, lfy) * smoothstep(0.0, 0.04, lfx) * smoothstep(1.0, 0.96, lfx)) * lside;
  float lid = lmHash(vec2(floor(lbu), lrow));
  float lstreak = lmHash(vec2(floor(lu * 2.3), 7.0)) * smoothstep(0.0, 1.0, fract(vLmW.y * 0.045 + lmHash(vec2(floor(lu * 2.3), 3.0))));
  float lsh = (0.84 + 0.26 * lid) * (1.0 - 0.32 * lj) * (1.0 - 0.22 * lstreak * lside);
  lsh *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 6.0, vLmW.y - 0.0)) * lside;
  diffuseColor.rgb *= mix(1.0, lsh, lmStone);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(0.97, 0.98, 1.0), 0.25 * lmStone);
}
`;

export function createLandmarks(game, data) {
  const { layout, nav } = data;
  const meshes = [], disposables = [], bodies = [], boats = [], fleetMeshes = [], ferryList = [];
  const stats = { meshes: 0, triangles: 0, colliders: 0, containers: 0, boats: 0, mosques: 0, ferries: 0 };
  const objects = {};
  let night = { value: 0 }, mat = null, siteMat = null, beamMat = null, blinkMat = null, signMat = null, dialMat = null, cableMat = null;
  let wheel = null, gondolas = null, wheelAngle = 0, clock = 10.17, ready = false, t = 0, turbineList = null;
  const lmOf = (type) => layout.landmarks.filter((l) => l.type === type);
  const ground = (x, z) => Math.max(0, layout.heightAt(x, z));
  const toWorld = (l, lx, lz) => [l.x + lx * Math.cos(l.yaw) + lz * Math.sin(l.yaw), l.z - lx * Math.sin(l.yaw) + lz * Math.cos(l.yaw)];

  function add(obj, parent) {
    (parent || game.scene).add(obj);
    obj.traverse((o) => { if (o.isMesh) { const g = o.geometry; stats.triangles += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1); stats.meshes++; meshes.push(o); } });
    return obj;
  }
  function mesh(geometry, x, y, z, yaw, material = mat, cast = true) {
    disposables.push(geometry);
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z); m.rotation.y = yaw || 0; m.updateMatrix(); m.matrixAutoUpdate = false;
    m.castShadow = cast && !!game.quality.shadows; m.receiveShadow = true;
    return m;
  }
  const physicsOk = () => game.physics && !game.physics.isStub;
  // colliders go through world.streaming.colliders (built only near the player); stand-alone: straight into physics
  const reg = () => { const w = game.world; return w && !w.isStub && w.streaming && w.streaming.colliders ? w.streaming.colliders : null; };
  function staticBox(o) {
    const r = reg();
    if (r) { r.add({ box: o.halfExtents, x: o.position[0], y: o.position[1], z: o.position[2], yaw: o.yaw || 0 }); return null; }
    return game.physics.addStaticBox(o);
  }
  function staticCyl(o) {
    const r = reg();
    if (r) { r.add({ cyl: [o.radius, o.height], x: o.position[0], y: o.position[1], z: o.position[2] }); return null; }
    return game.physics.addStaticCylinder(o);
  }
  function box(l, lx, lz, hx, hy, hz, y = 0) {
    if (!physicsOk()) return;
    const [x, z] = toWorld(l, lx, lz);
    bodies.push(staticBox({ position: [x, y + hy, z], halfExtents: [hx, hy, hz], yaw: l.yaw })); stats.colliders++;
  }
  /** Vertical cylinder standing on y (base). */
  function cyl(x, z, radius, height, y = 0) {
    if (!physicsOk()) return;
    bodies.push(staticCyl({ position: [x, y + height / 2, z], radius, height })); stats.colliders++;
  }

  function makeMaterials() {
    mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = night;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aux;\nvarying float vAux;\nvarying vec3 vLmW;\nvarying vec3 vLmN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux; vLmW = (modelMatrix * vec4(transformed, 1.0)).xyz; vLmN = mat3(modelMatrix) * objectNormal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAux;\nvarying vec3 vLmW;\nvarying vec3 vLmN;\nuniform float uNight;\n' + LM_STONE_PARS)
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + LM_STONE)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * lmGlow * ( 0.12 + uNight * 2.4 );');
    };
    beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, opacity: 0 });
    blinkMat = new THREE.MeshBasicMaterial({ color: 0x300000 });
    dialMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uHour: { value: 0 }, uMinute: { value: 0 }, uNight: { value: 0 } }]),
      vertexShader: DIAL_VERT, fragmentShader: DIAL_FRAG, fog: true,
    });
    // separate instance for the flat airfield / military ground + fences (not a landmark silhouette: kept out of lodMeshes)
    siteMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    siteMat.onBeforeCompile = mat.onBeforeCompile;
    disposables.push(mat, beamMat, blinkMat, dialMat, siteMat);
  }

  // ------------------------------------------------------------------------------------------- builders
  function lighthouse(l) {
    const y = ground(l.x, l.z);
    const lh = add(mesh(buildLighthouse(), l.x, y, l.z, l.yaw));
    const beam = new THREE.Mesh(buildBeam(130), beamMat);
    disposables.push(beam.geometry);
    beam.position.set(l.x, y + LIGHTHOUSE.lampY, l.z); beam.rotation.order = 'YXZ'; beam.rotation.x = 0.035; beam.renderOrder = 5; beam.visible = false;
    add(beam);
    if (!objects.lighthouse) { objects.lighthouse = lh; objects.beam = beam; }
    (objects.lighthouses || (objects.lighthouses = [])).push(lh); (objects.beams || (objects.beams = [])).push(beam);
    cyl(l.x, l.z, LIGHTHOUSE.radius, 24, y); cyl(l.x, l.z, 5.6, 2.2, y); box(l, -7.6, 0.5, 3.5, 1.9, 2.6, y);   // + the plinth
  }
  function clockTower(l) {
    const y = ground(l.x, l.z);
    objects.clock = add(mesh(buildClockTower(), l.x, y, l.z, l.yaw));
    objects.dials = add(mesh(buildDials(), l.x, y, l.z, l.yaw, dialMat, false));
    box(l, 0, 0, 2.8, 11, 2.8, y); box(l, 0, 0, 4, 0.5, 4, y);
  }
  function ferris(l) {
    const y = ground(l.x, l.z), group = new THREE.Group();
    group.position.set(l.x, y, l.z); group.rotation.y = l.yaw; group.updateMatrix();
    group.add(mesh(buildFerrisBase(), 0, 0, 0, 0));
    wheel = mesh(buildFerrisWheel(), 0, FERRIS.hubY, 0, 0); wheel.matrixAutoUpdate = true;
    wheel.geometry.computeBoundingSphere();
    group.add(wheel);
    const gg = buildGondola(); disposables.push(gg);
    gondolas = new THREE.InstancedMesh(gg, mat, FERRIS.cabins);
    gondolas.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FERRIS.cabins * 3), 3);
    for (let i = 0; i < FERRIS.cabins; i++) { _c.set(CABIN_COLORS[i % CABIN_COLORS.length]); gondolas.setColorAt(i, _c); }
    gondolas.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, FERRIS.hubY, 0), FERRIS.radius + 5); gondolas.castShadow = !!game.quality.shadows;
    group.add(gondolas);
    objects.ferris = add(group); objects.wheel = wheel;
    for (const z of [-3.9, 3.9]) for (const x of [-10.5, 10.5]) box(l, x, z, 0.7, 2.2, 0.7);
    box(l, -11.5, 7.2, 2.6, 1.8, 1.8);
    updateWheel(0);
  }
  function updateWheel(dt) {
    if (!wheel) return;
    wheelAngle = (wheelAngle + dt * landmarks.wheelSpeed) % TAU;
    wheel.rotation.z = wheelAngle;
    for (let i = 0; i < FERRIS.cabins; i++) {
      const a = wheelAngle + (i / FERRIS.cabins) * TAU;
      _e.set(0, 0, Math.sin(t * 0.8 + i * 1.7) * 0.035);
      _m.compose(_p.set(Math.cos(a) * FERRIS.radius, FERRIS.hubY + Math.sin(a) * FERRIS.radius, 0), _q.setFromEuler(_e), _s);
      gondolas.setMatrixAt(i, _m);
    }
    gondolas.instanceMatrix.needsUpdate = true;
  }
  function cranes(list, blink) {
    if (!list.length) return;
    const g = buildCrane(); disposables.push(g);
    const im = new THREE.InstancedMesh(g, mat, list.length), tints = [0xe8793a, 0x2d6fb8, 0xe8793a, 0xf2c230];
    list.forEach((l, i) => {
      _e.set(0, l.yaw, 0); _m.compose(_p.set(l.x, ground(l.x, l.z), l.z), _q.setFromEuler(_e), _s); im.setMatrixAt(i, _m); im.setColorAt(i, _c.set(tints[i % tints.length]));
      for (const [lx, lz] of CRANE.legs) box(l, lx, lz, 1.3, 7, 2.1, ground(l.x, l.z));
      const [bx, bz] = toWorld(l, 0, 3); blink.box(0.9, 0.9, 0.9, bx, CRANE.top + 0.6, bz, 0xffffff);
    });
    im.computeBoundingSphere(); im.castShadow = !!game.quality.shadows; im.receiveShadow = true;
    objects.cranes = add(im);
  }
  function containers() {
    const yards = layout.areas.filter((a) => a.type === 'container_yard');
    if (!yards.length) return;
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 64;
    const c = cv.getContext('2d'); c.fillStyle = '#e6e6e6'; c.fillRect(0, 0, 128, 64);
    for (let x = 0; x < 128; x += 8) { c.fillStyle = '#b9b9b9'; c.fillRect(x, 3, 3, 58); c.fillStyle = '#f6f6f6'; c.fillRect(x + 3, 3, 2, 58); }
    c.strokeStyle = '#8f8f8f'; c.lineWidth = 4; c.strokeRect(1, 1, 126, 62);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const cmat = new THREE.MeshLambertMaterial({ map: tex }), geo = buildContainer(), CAP = 1800;
    disposables.push(tex, cmat, geo);
    const im = new THREE.InstancedMesh(geo, cmat, CAP), rng = new RNG(layout.seed ^ 0xc0ffee);
    const pois = layout.pois.filter((p) => p.type !== 'package');
    let n = 0;
    const L20 = 6.06, H = 2.59, W = 2.44, bay = L20 * 2 + 0.3, rows = 4, pitch = W + 0.16, depth = rows * pitch, aisle = 8.5;
    for (const a of yards) {
      let bays = a.fill ? 2 : 1e9;                     // neighbourhood storage lots (vacant-lot fill): a few stacks only
      for (let bz = -a.d / 2 + 7; bz + depth <= a.d / 2 - 7; bz += depth + aisle) {
        let k = 0;
        for (let bx = -a.w / 2 + 7; bx + bay <= a.w / 2 - 7; bx += bay + (++k % 3 === 0 ? 7 : 0.6)) {
          if (bays-- <= 0) break;
          const cx = a.x + bx + bay / 2, cz = a.z + bz + depth / 2, r = rng.next(), base = rng.int(1, 3);
          if (r < 0.18 || layout.isRoad(cx, cz) || layout.isWater(cx, cz)) continue;
          const road = nav.nearestRoad(cx, cz, 40);
          if (road && road.dist < road.edge.width / 2 + road.edge.sidewalk + bay / 2 + 1) continue;
          if (pois.some((p) => Math.abs(p.x - cx) < bay / 2 + 6 && Math.abs(p.z - cz) < depth / 2 + 6)) continue;
          for (let row = 0; row < rows; row++) {
            const levels = base + (rng.chance(0.35) ? 1 : 0) - (rng.chance(0.15) ? 1 : 0), z = a.z + bz + (row + 0.5) * pitch;
            // one collider per row at the row's real stack height (was: one box per stack at the base height)
            if (levels > 0 && physicsOk()) { bodies.push(staticBox({ position: [cx, levels * H / 2, z], halfExtents: [bay / 2, levels * H / 2, pitch / 2] })); stats.colliders++; }
            for (let lv = 0; lv < levels && n < CAP - 2; lv++) {
              const long = rng.chance(0.45);
              for (let h = 0; h < (long ? 1 : 2); h++) {
                const x = long ? cx : cx + (h ? 1 : -1) * (L20 / 2 + 0.08);
                _m.compose(_p.set(x, lv * H, z), _q.identity(), _s.set(long ? 2.02 : 1, 1, 1)); im.setMatrixAt(n, _m); _s.set(1, 1, 1);
                im.setColorAt(n++, _c.set(rng.pick(CONTAINER_COLORS)).multiplyScalar(rng.range(0.8, 1.05)));
              }
            }
          }
        }
      }
    }
    im.count = n; im.computeBoundingSphere(); im.castShadow = !!game.quality.shadows; im.receiveShadow = true;
    stats.containers = n;
    objects.containers = add(im);
  }
  function radioTower(l, blink) {
    const y = ground(l.x, l.z);
    objects.radio = add(mesh(buildRadioTower(), l.x, y, l.z, l.yaw));
    blink.box(1.0, 1.0, 1.0, l.x, y + l.size + 0.6, l.z, 0xffffff).box(0.8, 0.8, 0.8, l.x + 2.3, y + 43.6, l.z + 2.3, 0xffffff).box(0.8, 0.8, 0.8, l.x - 1.6, y + 63.6, l.z - 1.6, 0xffffff);
    box(l, 0, 0, 4.4, 9, 4.4, y); box(l, 7.5, 0, 3, 1.6, 2.3, y);
  }
  function tanks(list) {
    if (!list.length) return;
    const cx = list.reduce((s, l) => s + l.x, 0) / list.length, cz = list.reduce((s, l) => s + l.z, 0) / list.length, g = new Geo();
    const bands = [0x2d6fb8, 0xb8322a, 0x2d6fb8, 0xd08a2a];
    list.forEach((l, i) => { buildOilTank(g, l.x - cx, l.z - cz, bands[i % 4]); cyl(l.x, l.z, TANK.radius + 0.2, TANK.height); });
    for (let i = 0; i < list.length; i++) { const a = list[i], b = list[(i + 1) % list.length]; g.beam([a.x - cx, 0.6, a.z - cz], [b.x - cx, 0.6, b.z - cz], 0.5, 0x8b9197); }
    objects.tanks = add(mesh(g.build(), cx, ground(cx, cz), cz, 0));
  }
  function stadium(l, signs) {
    const w = l.w || 130, d = l.d || 100, y = ground(l.x, l.z);
    objects.stadium = add(mesh(buildStadium(w, d, l.size), l.x, y, l.z, l.yaw));
    const N = 20, A = w / 2 - 2, B = d / 2 - 2;
    for (let i = 0; i < N; i++) {
      const a = ((i + 0.5) / N) * TAU, tx = -A * Math.sin(a), tz = B * Math.cos(a), len = Math.hypot(tx, tz) * (TAU / N) / 2 + 0.8;
      if (physicsOk()) { const [x, z] = toWorld(l, Math.cos(a) * A, Math.sin(a) * B); const sh = Math.max(20, (l.size || 28)) / 2; bodies.push(staticBox({ position: [x, y + sh, z], halfExtents: [2.2, sh, len], yaw: l.yaw + Math.atan2(tx, tz) })); stats.colliders++; }
    }
    for (const s of [-1, 1]) { const [x, z] = toWorld(l, s * (w / 2 + 0.35), 0); signs.quad(38, 4.75, x, y + l.size * 0.56, z, 0xffffff, { ry: l.yaw + s * Math.PI / 2, uv: SIGN_UV[1] }); }
  }
  function fountain(l) {
    const g = new Geo(); buildFountain(g, 0, 0, l.radius, l.size);
    add(mesh(g.build(), l.x, ground(l.x, l.z), l.z, l.yaw));
    const fy = ground(l.x, l.z);
    cyl(l.x, l.z, l.radius - 0.3, 1.0, fy); cyl(l.x, l.z, 2.2, 2.3, fy); cyl(l.x, l.z, 0.6, Math.max(2.5, (l.size || 4) - 0.8), fy);   // basin, bowl, column
  }
  function gate(l, signs) {
    const r = nav.nearestRoad(l.x, l.z, 30), width = r ? r.edge.width : 9, hx = gateHalf(width), y = ground(l.x, l.z);
    objects.gate = add(mesh(buildGate(width), l.x, y, l.z, l.yaw));
    for (const s of [-1, 1]) { box(l, s * hx, 0, 0.6, 3.7, 0.6); const [x, z] = toWorld(l, 0, s * 0.68); signs.quad(Math.min(hx * 2 - 0.6, 15), 1.25, x, y + GATE.beamY + 0.75, z, 0xffffff, { ry: l.yaw + (s > 0 ? 0 : Math.PI), uv: SIGN_UV[l.sign === 'military' ? 3 : l.sign === 'airport' ? 2 : 0] }); }
    box(l, hx + 2.7, 0, 1.5, 1.4, 1.5);
  }
  // ------------------------------------------------------------------------------------------- airport + military zone
  function controlTower(l) {
    const y = ground(l.x, l.z);
    objects.controlTower = add(mesh(buildControlTower(l.size), l.x, y, l.z, l.yaw));
    const h = l.size || 48;
    box(l, 0, 0, 9, 4.5, 6, y); cyl(l.x, l.z, 3.4, h - 10, y); cyl(l.x, l.z, 6.8, 7.4, y + h - 10);   // base, shaft, cab
  }
  function watchtowers() {
    const list = lmOf('watchtower'); if (!list.length) return;
    const g = buildWatchtower(list[0].size); disposables.push(g);
    const im = new THREE.InstancedMesh(g, siteMat, list.length);
    list.forEach((l, i) => { const gy = ground(l.x, l.z); _m.compose(_p.set(l.x, gy, l.z), _q.setFromEuler(_e.set(0, l.yaw, 0)), _s.set(1, 1, 1)); im.setMatrixAt(i, _m); cyl(l.x, l.z, 2.4, l.size - 3.6, gy); cyl(l.x, l.z, 2.4, 3.6, gy + l.size - 3.6); });   // legs + cabin
    im.castShadow = !!game.quality.shadows; im.receiveShadow = true; im.computeBoundingSphere();
    objects.watchtowers = add(im);
  }
  /** Wind turbines (wave 3 fill): instanced towers + instanced rotors spun in update(); a cylinder collider per tower. */
  function windTurbines() {
    const list = lmOf('wind_turbine'); if (!list.length) return;
    const hub = list[0].size || 58, tg = buildWindTower(hub), rg = buildRotor(); disposables.push(tg, rg);
    const towers = new THREE.InstancedMesh(tg, mat, list.length), rotors = new THREE.InstancedMesh(rg, mat, list.length);
    list.forEach((l, i) => {
      const gy = ground(l.x, l.z);
      _m.compose(_p.set(l.x, gy, l.z), _q.setFromEuler(_e.set(0, l.yaw, 0)), _s.set(1, 1, 1)); towers.setMatrixAt(i, _m);
      cyl(l.x, l.z, 2.1, hub, gy);
    });
    for (const im of [towers, rotors]) { im.castShadow = !!game.quality.shadows; im.receiveShadow = true; }
    towers.computeBoundingSphere();
    objects.turbines = add(towers); objects.rotors = add(rotors);
    turbineList = list.map((l, i) => ({ x: l.x + Math.sin(l.yaw) * 4.4, y: ground(l.x, l.z) + hub + 0.8, z: l.z + Math.cos(l.yaw) * 4.4, yaw: l.yaw, phase: i * 1.7 }));
    spinRotors(0);
    rotors.computeBoundingSphere();
  }
  function spinRotors(time) {
    const im = objects.rotors; if (!im || !turbineList) return;
    for (let i = 0; i < turbineList.length; i++) {
      const r = turbineList[i];
      _m.compose(_p.set(r.x, r.y, r.z), _q.setFromEuler(_e.set(0, r.yaw, (time * 1.1 + r.phase) % TAU, 'YXZ')), _s.set(1, 1, 1)); im.setMatrixAt(i, _m);
    }
    im.instanceMatrix.needsUpdate = true;
  }
  /** Power-line pylons (wave 3 fill): instanced lattice towers, one merged wire mesh per line, a box collider each. */
  function pylons() {
    const list = lmOf('pylon'); if (!list.length) return;
    const h = list[0].size || 30, g = buildPylon(h); disposables.push(g);
    const im = new THREE.InstancedMesh(g, siteMat, list.length);
    const lines = new Map();
    list.forEach((l, i) => {
      const gy = ground(l.x, l.z);
      _m.compose(_p.set(l.x, gy, l.z), _q.setFromEuler(_e.set(0, l.yaw, 0)), _s.set(1, 1, 1)); im.setMatrixAt(i, _m);   // arms across the line
      box({ x: l.x, z: l.z, yaw: l.yaw }, 0, 0, 2.6, h * 0.3, 2.6, gy);
      let a = lines.get(l.line); if (!a) lines.set(l.line, (a = [])); a.push({ x: l.x, y: gy, z: l.z, yaw: l.yaw, index: l.index });
    });
    im.castShadow = !!game.quality.shadows; im.receiveShadow = true; im.computeBoundingSphere();
    objects.pylons = add(im);
    objects.wires = [];
    for (const a of lines.values()) { a.sort((p, q) => p.index - q.index); objects.wires.push(add(mesh(buildWires(a, h), 0, 0, 0, 0, siteMat, false))); }
  }
  /** Long thin static boxes along fence runs. */
  function fenceColliders(runs, height) {
    if (!physicsOk()) return;
    for (const f of runs) {
      const len = Math.hypot(f.bx - f.ax, f.bz - f.az); if (len < 0.5) continue;
      bodies.push(staticBox({ position: [(f.ax + f.bx) / 2, height / 2, (f.az + f.bz) / 2], halfExtents: [0.2, height / 2, len / 2], yaw: Math.atan2(f.bx - f.ax, f.bz - f.az) })); stats.colliders++;
    }
  }
  function siteMesh(geometry, cast = false) { const m = mesh(geometry, 0, 0, 0, 0, siteMat, cast); return add(m); }
  function airports() {
    objects.airports = [];
    for (const ap of layout.airports || []) {
      objects.airports.push(siteMesh(buildAirfield(ap)), siteMesh(buildFence(ap.fenceRuns, { height: 2.8 }), true));
      fenceColliders(ap.fenceRuns, 2.8);
    }
  }
  function militaryBases(signs) {
    objects.military = [];
    for (const mb of layout.militaryBases || []) {
      objects.military.push(siteMesh(buildMilitaryGround(mb)), siteMesh(buildFence(mb.fenceRuns, { height: 3.2, post: 6, wires: 5, razor: true, color: 0x7d8466 }), true));
      fenceColliders(mb.fenceRuns, 3.6);
      const r = mb.range; if (physicsOk()) { bodies.push(staticBox({ position: [r.x + r.w / 2 + 3, 3, r.z], halfExtents: [5, 3, r.d / 2 + 4] })); stats.colliders++; }
      const posts = new Geo();
      for (const sg of mb.signs) {                   // "ASKERİ BÖLGE — GİRİLMEZ" plates on the outside of the fence
        const fx = Math.sin(sg.yaw), fz = Math.cos(sg.yaw);
        signs.quad(3.2, 0.4, sg.x + fx * 0.08, 1.75, sg.z + fz * 0.08, 0xffffff, { ry: sg.yaw, uv: SIGN_UV[3] });
        posts.box(3.4, 0.56, 0.05, sg.x, 1.75, sg.z, 0xb3261e, { ry: sg.yaw });
      }
      // gate checkpoint: lowered barrier arm stripes + concrete blocks forming a chicane outside the gate
      const gt = mb.gate, gx = Math.sin(gt.yaw), gz = Math.cos(gt.yaw), rx = gz, rz = -gx;
      posts.beam([gt.barrier.x + rx * (gt.width / 2 - 0.4), 1.05, gt.barrier.z + rz * (gt.width / 2 - 0.4)], [gt.barrier.x - rx * (gt.width / 2 - 2.2), 1.05, gt.barrier.z - rz * (gt.width / 2 - 2.2)], 0.14, 0xf4f4ee);
      for (const k of [-1, 1]) posts.box(1.0, 0.9, 2.2, gt.x - gx * 16 + rx * k * (gt.width / 2 - 1.2), 0.45, gt.z - gz * 16 + rz * k * (gt.width / 2 - 1.2) + 0, 0xc9c4b6, { ry: gt.yaw });
      objects.military.push(siteMesh(posts.build()));
    }
  }

  // ------------------------------------------------------------------------------------------- İstanbul
  function mosques() {
    const list = lmOf('mosque'); objects.mosques = [];
    const cache = new Map();                                       // neighbourhood mosques of the vacant-lot fill share geometries
    for (const l of list) {
      const ck = `${l.dome}|${l.minarets}|${l.court}`;
      let m = cache.get(ck); if (!m) { m = buildMosque(l.dome, l.minarets, l.court); cache.set(ck, m); }
      const y = ground(l.x, l.z);
      objects.mosques.push(add(mesh(m.geometry, l.x, y, l.z, l.yaw)));
      // prayer hall body up to the drum, then the dome as a cylinder (one box to the dome top left invisible corners)
      const dr = l.dome || m.hall.half * 0.5, hb = Math.max(4, m.hall.height - dr * 1.25);
      box(l, 0, m.hall.z, m.hall.half, hb * 0.5, m.hall.half, y);
      { const [hx, hz] = toWorld(l, 0, m.hall.z); cyl(hx, hz, dr * 1.02, m.hall.height - hb, y + hb); }
      for (const q of m.minarets) { const [x, z] = toWorld(l, q.x, q.z); cyl(x, z, q.r * 1.3, q.h, y); }
      const c = m.court, hw = c.w / 2, hd = c.d / 2, seg = (c.w - c.gate) / 4;
      for (const s of [-1, 1]) {
        box(l, s * hw, 0, 0.45, c.wallH / 2, hd, y);
        for (const zz of [-hd, hd]) box(l, s * (c.gate / 2 + seg), zz, seg, c.wallH / 2, 0.45, y);
      }
    }
    stats.mosques = list.length;
  }
  function galata(l) {
    const y = ground(l.x, l.z);
    objects.galata = add(mesh(buildGalataTower(), l.x, y, l.z, l.yaw));
    // plinth + shaft, corbels + gallery, upper drum, cone, entrance porch
    cyl(l.x, l.z, 9.6, 3.6, y); cyl(l.x, l.z, 8.75, 42, y + 3.6); cyl(l.x, l.z, 9.7, 2.4, y + 45.6); cyl(l.x, l.z, 7.7, 8.4, y + 48); cyl(l.x, l.z, 4.2, 11.2, y + 56.4);
    box(l, 0, 9.0, 2.8, 2.7, 1.2, y);
  }
  /**
   * Kız Kulesi: the whole islet is one mesh in the islet frame (MAIDEN: origin = islet centre, local +Z = west).
   * Colliders: base building, tower shaft, balcony floor + railing (so nobody walks off the top by accident), lantern
   * room, the islet parapet (with its openings), café tables. objects.maidenSite = world-space gameplay anchors:
   * { door { x, y, z, nx, nz, yaw } (ground-floor door, yaw = facing out), top { x, y, z, yaw } (balcony arrival),
   *   hatch { x, y, z, r } (lantern-room door on the balcony), stop { x, y, z, yaw } (shuttle stop on the jetty head),
   *   uskudar { x, y, z, yaw } (shuttle stop on the Üsküdar ferry pier) | null, balconyY, centre { x, z } }.
   */
  function maiden(l) {
    const F = { x: ISLAND.x, z: ISLAND.z, yaw: -Math.PI / 2 }, M = MAIDEN, T = M.tower, B = M.bld, bh = M.balcony.half, by = M.balcony.y;
    objects.maiden = add(mesh(buildMaidenTower(), F.x, 0, F.z, F.yaw));
    box(F, 0, (B.z0 + B.z1) / 2, (B.x1 - B.x0) / 2, B.h / 2, (B.z1 - B.z0) / 2, 0);
    box(F, T.x, T.z, T.half, T.top / 2, T.half, 0);
    box(F, T.x, T.z, bh, 0.25, bh, by - 0.5);
    for (const s of [-1, 1]) { box(F, T.x, T.z + s * (bh - 0.1), bh, 0.7, 0.12, by); box(F, T.x + s * (bh - 0.1), T.z, 0.12, 0.7, bh, by); }
    { const [x, z] = toWorld(F, T.x, T.z); cyl(x, z, M.oct.r * 0.97, M.oct.y1 - by + 0.4, by); }
    const pr = M.R - 0.2, n = 44, half = pr * Math.sin(Math.PI / n) + 0.02;
    const inGap = (a) => M.gaps.some(([c, h]) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))) < h);
    if (physicsOk()) {
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * TAU;
        if (inGap(a)) continue;
        const [x, z] = toWorld(F, Math.sin(a) * pr, Math.cos(a) * pr);
        bodies.push(staticBox({ position: [x, 0.5, z], halfExtents: [half, 0.5, 0.22], yaw: F.yaw + a + Math.PI / 2 })); stats.colliders++;
      }
    }
    for (const [tx, tzz] of M.tables) { const [x, z] = toWorld(F, tx, tzz); cyl(x, z, 0.55, 0.8, 0); }
    box(F, M.boat.x, M.boat.z, 3.8, 0.7, 1.25, -1.0);                                   // the moored launch (boats bump it)
    const W = (lx, lz, y, lyaw) => { const [x, z] = toWorld(F, lx, lz); return { x, y, z, yaw: (lyaw || 0) + F.yaw }; };
    const door = W(M.door.x, M.door.z, 0.05, Math.PI);
    door.nx = Math.sin(door.yaw); door.nz = Math.cos(door.yaw);
    const hatch = W(M.hatch.x, M.hatch.z, by); hatch.r = M.hatch.r;
    const site = { centre: { x: F.x, z: F.z }, door, top: W(M.arrive.x, M.arrive.z, by + 0.05, M.arrive.yaw), hatch, balconyY: by,
      stop: W(M.stop.x, M.stop.z, 0.05, Math.PI / 2), uskudar: null };
    // the Üsküdar end of the shuttle: south edge of the ferry pier head, the launch moored alongside
    const head = layout.decks.find((d) => d.id === 'ferry_head');
    if (head) {
      const [sx, sz] = toWorld(head, head.w / 2 - 2.2, 0), [bx, bz] = toWorld(head, head.w / 2 + 1.6, 0);   // bx/bz: the launch
      if (layout.isWater(bx, bz)) {
        objects.maidenShuttle = add(mesh(buildShuttleStop(3.8, 0, 0), sx, 0, sz, head.yaw));
        site.uskudar = { x: sx, y: 0.05, z: sz, yaw: head.yaw + Math.PI };
        if (physicsOk()) { bodies.push(staticBox({ position: [bx, -0.3, bz], halfExtents: [1.25, 0.7, 3.8], yaw: head.yaw })); stats.colliders++; }
      }
    }
    objects.maidenSite = site;
  }
  function bogaz(blink) {
    objects.bridge = []; objects.cablesAll = [];
    for (const br of layout.bridges || []) {
      const deckAt = (x) => layout.heightAt(x, br.z);
      for (const t of br.towers) {
        objects.bridge.push(add(mesh(buildBridgeTower(br.towerHeight, br.legOffset, deckAt(t.x)), t.x, 0, t.z, Math.PI / 2)));
        for (const s of [-1, 1]) {
          if (physicsOk()) { bodies.push(staticBox({ position: [t.x, br.towerHeight / 2, t.z + s * br.legOffset], halfExtents: [1.8, br.towerHeight / 2, 2.4] })); stats.colliders++; }
          blink.box(1.0, 1.0, 1.0, t.x, br.towerHeight + 1.2, t.z + s * br.legOffset, 0xffffff);
        }
      }
      for (const x of br.anchors) {
        objects.bridge.push(add(mesh(buildAnchorage(), x, 0, br.z, Math.PI / 2)));
        for (const s of [-1, 1]) if (physicsOk()) { bodies.push(staticBox({ position: [x, 4.5, br.z + s * ANCHOR_LAT], halfExtents: [8, 4.5, 5.5] })); stats.colliders++; }
      }
      const cg = buildBridgeCables(br, deckAt, br.width / 2 + 0.75);
      disposables.push(cg);
      if (!cableMat) { cableMat = new THREE.MeshLambertMaterial({ vertexColors: true }); disposables.push(cableMat); }
      const cm = new THREE.Mesh(cg, cableMat); cm.matrixAutoUpdate = false; cm.castShadow = !!game.quality.shadows;
      objects.cablesAll.push(add(cm));
    }
    objects.cables = objects.cablesAll[0] || null;
  }
  /** Rumeli Hisarı / Anadolu Hisarı: merged stone mesh + box colliders per wall run and cylinders per tower. */
  function fortress(l) {
    const rot = Math.abs(Math.sin(l.yaw)) > 0.5, lw = rot ? (l.d || 60) : (l.w || 60), ld = rot ? (l.w || 60) : (l.d || 60);
    const f = buildFortress(l.key === 'rumeli' ? 'rumeli' : 'anadolu', lw, ld), y = ground(l.x, l.z);
    (objects.fortresses || (objects.fortresses = [])).push(add(mesh(f.geometry, l.x, y, l.z, l.yaw)));
    if (!physicsOk()) return;
    for (const w of f.walls) {
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az); if (len < 0.5) continue;
      const [x, z] = toWorld(l, (w.ax + w.bx) / 2, (w.az + w.bz) / 2);
      bodies.push(staticBox({ position: [x, y + w.h / 2, z], halfExtents: [w.t / 2, w.h / 2, len / 2], yaw: l.yaw + Math.atan2(w.bx - w.ax, w.bz - w.az) })); stats.colliders++;
    }
    for (const t of f.towers) { const [x, z] = toWorld(l, t.x, t.z); cyl(x, z, t.r, t.h, y); }
  }
  function tvTower(l, blink) {
    const y = l.y || hillHeight(l.x, l.z, layout.bounds);
    objects.tv = add(mesh(buildTvTower(l.size), l.x, y, l.z, l.yaw, mat, false));
    // base, shaft and the two pods (was: no collider at all)
    const h = l.size || 220, shaft = h * 0.72;
    cyl(l.x, l.z, 11, 10, y); cyl(l.x, l.z, 7.5, shaft, y);
    cyl(l.x, l.z, 11, 15, y + shaft * 0.62 - 3); cyl(l.x, l.z, 13, 20, y + shaft - 7); cyl(l.x, l.z, 2.4, h - shaft, y + shaft + 13);
    blink.box(2.4, 2.4, 2.4, l.x, y + l.size + 1, l.z, 0xffffff).box(1.6, 1.6, 1.6, l.x + 5, y + l.size * 0.55, l.z, 0xffffff);
  }
  function bazaar(l) {
    const y = ground(l.x, l.z);
    objects.bazaar = add(mesh(buildBazaar(l.w, l.d), l.x, y, l.z, l.yaw));
    box(l, 0, 0, l.w / 2, 4, l.d / 2, y); box(l, 0, 0, l.w / 2 - 1.5, 1.0, l.d / 2 - 1.5, y + 8);   // + the dome field
  }
  /** Ferries shuttling between pier heads: dock point = head centre + head axis · (d/2 + 6.5). */
  function ferries() {
    objects.ferries = [];
    for (const [a, b, ph] of [['ferry_head', 'besiktas_head', 0], ['kadikoy_head', 'eminonu_head', 0.45]]) {
      const A = layout.decks.find((d) => d.id === a), B = layout.decks.find((d) => d.id === b);
      if (!A || !B) continue;
      const dock = (d) => [d.x + Math.sin(d.yaw) * (d.d / 2 + 6.5), d.z + Math.cos(d.yaw) * (d.d / 2 + 6.5)];
      const p0 = dock(A), p1 = dock(B), len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const m = mesh(buildFerry(), p0[0], SEA, p0[1], 0); m.matrixAutoUpdate = true;
      add(m); objects.ferries.push(m);
      const f = { mesh: m, p0, p1, len, phase: ph, x: p0[0], z: p0[1], yaw: 0, ph: ph * 7, roll: 0.008 };
      ferryList.push(f); boats.push(f);
    }
    stats.ferries = ferryList.length;
    moveFerries(0);
  }
  function moveFerries(dt) {
    const v = landmarks.ferrySpeed, dwell = 22;
    for (const f of ferryList) {
      const travel = f.len / v, cycle = 2 * (travel + dwell);
      f.phase = ((f.phase * cycle + dt) % cycle) / cycle;
      let t = f.phase * cycle, from = f.p0, to = f.p1;
      if (t > travel + dwell) { t -= travel + dwell; from = f.p1; to = f.p0; }
      const k = t < dwell ? 0 : smoothstep(0, 1, (t - dwell) / travel);
      f.x = from[0] + (to[0] - from[0]) * k; f.z = from[1] + (to[1] - from[1]) * k;
      f.yaw = Math.atan2(to[0] - from[0], to[1] - from[1]);
      f.mesh.position.x = f.x; f.mesh.position.z = f.z;
    }
  }
  function fleet() {
    const rng = new RNG(layout.seed ^ 0xb0a7), q = !!game.quality.shadows;
    const lists = { yacht: [], sail: [], fish: [] };
    for (const j of layout.decks.filter((d) => d.type === 'jetty')) {
      for (const s of [-1, 1]) for (let lx = -j.w / 2 + 4; lx <= j.w / 2 - 3; lx += 7.6) {
        const kind = rng.chance(0.5) ? 'yacht' : 'sail', off = j.d / 2 + (kind === 'yacht' ? 6.3 : 5.3);
        const [x, z] = toWorld(j, lx, s * off), [fx, fz] = toWorld(j, lx, s * (off + 5));
        if (rng.chance(0.2) || !layout.isWater(x, z) || !layout.isWater(fx, fz)) continue;
        const yaw = j.yaw + (s > 0 ? 0 : Math.PI);
        lists[kind].push({ x, z, yaw, ph: rng.range(0, TAU), tint: 0xffffff });
        if (physicsOk()) { bodies.push(staticBox({ position: [x, 0.2, z], halfExtents: [1.7, 1.4, kind === 'yacht' ? 5.4 : 4.4], yaw })); stats.colliders++; }
      }
    }
    for (let z = -1300; z < 600; z += 82) {
      const x = coastX(z) - rng.range(60, 120), zz = z + rng.range(-20, 20);
      if (layout.waterDepthAt(x, zz) < 2 || layout.decks.some((d) => Math.hypot(d.x - x, d.z - zz) < Math.max(d.w, d.d) / 2 + 14) || Math.hypot(x - 112, zz - 40) < 60) continue;
      const fyaw = rng.range(0, TAU);
      lists.fish.push({ x, z: zz, yaw: fyaw, ph: rng.range(0, TAU), tint: rng.pick(BOAT_COLORS) });
      if (physicsOk()) { bodies.push(staticBox({ position: [x, 0.2, zz], halfExtents: [1.5, 1.3, 3.6], yaw: fyaw })); stats.colliders++; }
    }
    for (const [name, build] of [['yacht', buildYacht], ['sail', buildSailboat], ['fish', buildFishingBoat]]) {
      const list = lists[name]; if (!list.length) continue;
      const g = build(); disposables.push(g);
      const im = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((b, i) => { im.setColorAt(i, _c.set(b.tint)); b.im = im; b.i = i; b.roll = name === 'sail' ? 0.05 : 0.03; boats.push(b); });
      im.castShadow = q; im.receiveShadow = true;
      add(im); fleetMeshes.push(im);
    }
    stats.boats = boats.length;
    objects.fleet = fleetMeshes;     // core/culling.js: moored boats are culled as clusters of boxes
    bob();
    for (const im of fleetMeshes) { im.computeBoundingSphere(); im.boundingSphere.radius += 2; }
  }
  function bob() {
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i], y = SEA + Math.sin(t * 0.9 + b.ph) * (b.mesh ? 0.05 : 0.09);
      const roll = Math.sin(t * 0.7 + b.ph * 1.7) * b.roll, pitch = Math.sin(t * 0.55 + b.ph) * b.roll * 0.6;
      if (b.mesh) { b.mesh.position.y = y; b.mesh.rotation.set(pitch, b.yaw, roll, 'YXZ'); continue; }
      _e.set(pitch, b.yaw, roll, 'YXZ'); _m.compose(_p.set(b.x, y, b.z), _q.setFromEuler(_e), _s);
      b.im.setMatrixAt(b.i, _m); b.im.instanceMatrix.needsUpdate = true;
    }
  }
  function signMesh(signs) {
    if (!signs.triangles) return;
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 512;
    const c = cv.getContext('2d');
    const row = (y, bg, fg, text) => { c.fillStyle = bg; c.fillRect(0, y, 1024, 128); c.strokeStyle = fg; c.lineWidth = 6; c.strokeRect(8, y + 8, 1008, 112); c.fillStyle = fg; let fs = 84; c.font = `900 ${fs}px "Arial Narrow", Arial, sans-serif`; while (fs > 40 && c.measureText(text).width > 960) { fs -= 4; c.font = `900 ${fs}px "Arial Narrow", Arial, sans-serif`; } c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 512, y + 68); };
    row(0, '#17324d', '#f2ead0', 'HAYDARPAŞA LİMANI'); row(128, '#f1eee6', '#1f4f8a', 'KADIKÖY STADYUMU');
    row(256, '#1f4f8a', '#f2f2ee', 'LODOS HAVALİMANI'); row(384, '#b3261e', '#f7f3e8', 'ASKERİ BÖLGE — GİRİLMEZ');
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    signMat = new THREE.MeshBasicMaterial({ map: tex });
    disposables.push(tex, signMat);
    objects.signs = add(mesh(signs.build(), 0, 0, 0, 0, signMat, false));
  }

  // ------------------------------------------------------------------------------------------- lifecycle
  function init() {
    const t0 = performance.now(), sky = game.sky;
    if (sky && !sky.isStub && sky.uniforms && sky.uniforms.night) night = sky.uniforms.night;
    makeMaterials();
    const blink = new Geo(), signs = new Geo();
    const steps = [
      () => lmOf('lighthouse').forEach(lighthouse), () => lmOf('clock_tower').forEach(clockTower), () => lmOf('ferris_wheel').slice(0, 1).forEach(ferris),
      () => cranes(lmOf('crane'), blink), containers, () => lmOf('radio_tower').forEach((l) => radioTower(l, blink)), () => tanks(lmOf('oil_tank')),
      () => lmOf('stadium').forEach((l) => stadium(l, signs)), () => lmOf('fountain').forEach(fountain), () => lmOf('gate').forEach((l) => gate(l, signs)),
      mosques, () => lmOf('galata_tower').forEach(galata), () => lmOf('maiden_tower').forEach(maiden), () => bogaz(blink), () => lmOf('fortress').forEach(fortress),
      () => lmOf('tv_tower').forEach((l) => tvTower(l, blink)), () => lmOf('bazaar').forEach(bazaar), fleet, ferries,
      () => lmOf('control_tower').forEach(controlTower), watchtowers, airports, () => militaryBases(signs), windTurbines, pylons,
    ];
    for (const step of steps) { try { step(); } catch (err) { game._report?.('landmarks', 'build', err); } }
    if (blink.triangles) objects.blink = add(mesh(blink.build(), 0, 0, 0, 0, blinkMat, false));
    signMesh(signs);
    ready = true;
    landmarks.initMs = Math.round(performance.now() - t0);
    update(0);
  }

  function update(dt) {
    if (!ready) return;
    t += dt;
    const sky = game.sky, n = night.value, on = smoothstep(0.3, 0.6, n);
    const hour = sky && !sky.isStub && Number.isFinite(sky.timeOfDay) ? sky.timeOfDay : (clock = (clock + dt / 3600) % 24);
    dialMat.uniforms.uHour.value = ((hour % 12) / 12) * TAU; dialMat.uniforms.uMinute.value = (hour % 1) * TAU; dialMat.uniforms.uNight.value = on;
    if (objects.beams) { for (let i = 0; i < objects.beams.length; i++) { const b = objects.beams[i]; b.visible = on > 0.02; b.rotation.y = (t * 0.5 + i * 1.3) % TAU; } beamMat.opacity = on * 0.22; }
    updateWheel(dt);
    if (ferryList.length) moveFerries(dt);
    if (turbineList) spinRotors(t);
    bob();
    if (cableMat) { const h = (t * 0.015) % 1; _c.setHSL(h, 0.75, 0.55); cableMat.emissive.copy(_c).multiplyScalar(on * 0.9); }
    const lit = on > 0.2 && (t % 1.5) < 0.75;
    blinkMat.color.setRGB(lit ? 5 : 0.22, lit ? 0.25 : 0.01, lit ? 0.15 : 0.01);
    if (signMat) signMat.color.setScalar(0.8 + on * 0.7);
  }

  const landmarks = {
    name: 'landmarks', stats, objects, wheelSpeed: 0.07, ferrySpeed: 7.5, initMs: 0,
    init, update,
    get material() { return mat; },
    lodMeshes() {
      const ferr = new Set(objects.ferries || []);
      return meshes.filter((m) => m.material === mat && !m.isInstancedMesh && m.matrixAutoUpdate === false && m.parent === game.scene && !ferr.has(m));
    },
    dispose() {
      ready = false;
      for (const o of [objects.lighthouse, objects.beam, objects.clock, objects.dials, objects.ferris, objects.cranes, objects.containers, objects.radio, objects.tanks, objects.stadium, objects.gate, objects.galata, objects.maiden, objects.maidenShuttle, objects.cables, objects.tv, objects.bazaar, objects.blink, objects.signs, objects.controlTower, objects.watchtowers, objects.turbines, objects.rotors, objects.pylons, ...(objects.wires || []), ...(objects.airports || []), ...(objects.military || []), ...(objects.mosques || []), ...(objects.bridge || []), ...(objects.ferries || []), ...(objects.fortresses || []), ...(objects.cablesAll || []), ...(objects.lighthouses || []), ...(objects.beams || [])]) if (o && o.parent) o.parent.remove(o);
      ferryList.length = 0;
      for (const m of meshes) { if (m.parent) m.parent.remove(m); if (m.isInstancedMesh) m.dispose(); }
      for (const d of disposables) d.dispose();
      if (physicsOk()) for (const b of bodies) game.physics.removeBody(b);
      meshes.length = 0; bodies.length = 0; boats.length = 0;
    },
  };
  return landmarks;
}
