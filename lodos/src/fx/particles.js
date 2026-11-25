// fx — every transient visual effect of the game: particles, bullet tracers, tyre skid marks, surface decals and
// pooled light flashes. Draw calls: alpha particles + additive particles (shared shader, premultiplied blend)
// + skid ribbon + decals = at most 4, whatever is happening on screen.
// Helpers: fxAtlas.js (procedural sprite sheets), fxPresets.js (tuned look per type), skid.js, decals.js, tracers.js.
//
// Contract (ARCHITECTURE.md "fx"): emit, emitter, tracer, skid, endSkid, decal, flash.
//   emit(type, { position, velocity?, normal?, count?, scale?, color? })
//       types: smoke exhaust tire_smoke dust sparks muzzle hit_puff debris glass fire explosion water_splash leaves
//       normal = emit axis (default up; pass the barrel direction for 'muzzle', the surface normal for impacts),
//       velocity = velocity of the emitting thing (partly inherited), count = main-layer particles (default per type),
//       scale = size multiplier, color = tint (hex | THREE.Color) for the types that take one (dust, debris, sparks…).
//       emit('explosion') also fires its own light flash. Unknown types / NaN positions are ignored.
//   emitter(type, { position, rate, scale?, velocity?, normal?, color? })
//       → { position (Vector3, move it), velocity (Vector3), normal (Vector3), rate (main particles / s), scale,
//           color, active, stop() }
//   flash(position, color, intensity, seconds)   intensity 1 ≈ a pistol muzzle flash, ~8 a grenade. Always shows
//       an additive flare; lights come from a pool of game.quality.dynamicLights PointLights that stay in the scene
//       at zero intensity (a constant light count never triggers shader recompiles).
//
// Beyond the contract
//   fx.types               names accepted by emit / emitter
//   fx.stats               { particles, alpha, additive, emitters, lights, skidSegments, decals, capacity } (refreshed in update)
//   fx.clear()             remove every particle, skid mark, decal and flash (teleports, mission restarts); emitters keep running
//   fx.setAmbient(v|null)  override the 0..1 light level used for smoke / dust / decals (null = follow game.sky)
//   fx.dispose()
// Smoke, dust, debris and decals are dimmed and tinted by the ambient light (game.sky.nightFactor / hemi / lightning)
// so nothing glows at night; smoke is carried by game.sky.wind.
// Distance LOD (core/lod.js): emit / emitter spawn counts are multiplied by game.lod.fxFactor(position) (1 near,
// fading to 0 between fxNear and fxFar × drawDistance: far bursts cost nothing); decals fade out by view distance.
import * as THREE from 'three';
import { GRAVITY } from '../core/config.js';
import { createParticleAtlas, SPRITE, ATLAS_COLS, ATLAS_ROWS } from './fxAtlas.js';
import { FX_TYPES, FX_TYPE_NAMES } from './fxPresets.js';
import { createSkid } from './skid.js';
import { createDecals } from './decals.js';
import { createTracers } from './tracers.js';

const S = 32;                  // floats per simulated particle
// px py pz | vx vy vz | age life | grav drag | size0 size1 | rot spin | cA rgb | cB rgb | alpha fadeIn | frame kind
// | stretch floorY bounce lit fadePow len drift twinkle
const I_AGE = 6, I_LIFE = 7, I_GRAV = 8, I_DRAG = 9, I_S0 = 10, I_S1 = 11, I_ROT = 12, I_SPIN = 13, I_CA = 14, I_CB = 17,
  I_ALPHA = 20, I_FADEIN = 21, I_FRAME = 22, I_KIND = 23, I_STRETCH = 24, I_FLOOR = 25, I_BOUNCE = 26, I_LIT = 27,
  I_FADEPOW = 28, I_LEN = 29, I_DRIFT = 30, I_TWINKLE = 31;
const G = 16;                  // floats per drawn instance: pos+size | colour | rot frame kind floor | axis pad
const TAU = Math.PI * 2;
const MAX_UNITS_PER_FRAME = 48;
const CANDELA = 28;            // PointLight intensity of flash(…, 1, …)

const VERT = /* glsl */`
attribute vec4 aPos;                  // xyz, size
attribute vec4 aCol;                  // linear rgb (HDR for additive), alpha
attribute vec4 aRot;                  // rotation, frame, kind (additive + 2 * mode), floor height
attribute vec3 aAxis;                 // half-length vector of stretched particles (world)
varying vec2 vUv;
varying vec4 vCol;
varying vec3 vFx;                     // additive, top-light shade, ground fade
#include <fog_pars_vertex>
void main() {
  float mode = floor(aRot.z * 0.5 + 0.01);
  float additive = aRot.z - mode * 2.0;
  vec2 c = position.xy;
  float size = aPos.w;
  float cs = cos(aRot.x), sn = sin(aRot.x);
  vec2 rc = vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y);
  vec4 mvPosition = viewMatrix * vec4(aPos.xyz, 1.0);
  float ground = 1.0, shade = 0.0, gain = 1.0;
  if (mode < 0.5) {
    // camera-facing billboard; fades where it would cut into the ground and when it is about to cross the lens
    gain = smoothstep(0.35, 1.5, -mvPosition.z);
    mvPosition.xy += rc * size;
    float wy = aPos.y + (rc.x * viewMatrix[1][0] + rc.y * viewMatrix[1][1]) * size;
    ground = (wy - aRot.w) / (size * 0.3 + 0.02);
    shade = rc.y * 2.0;
  } else if (mode < 1.5) {
    // streak: long axis follows the velocity, width never drops below about one pixel
    vec3 av = (viewMatrix * vec4(aAxis, 0.0)).xyz;
    float l = length(av.xy);
    vec2 d = l > 0.00001 ? av.xy / l : vec2(0.0, 1.0);
    float w = max(size, -mvPosition.z * 0.0022);
    gain = sqrt(size / w);
    mvPosition.xyz += av * (c.y * 2.0);
    mvPosition.xy += (vec2(-d.y, d.x) * c.x + d * c.y) * w;
  } else {
    // flat on the ground plane (shock waves, ripples)
    mvPosition = viewMatrix * vec4(aPos.xyz + vec3(rc.x, 0.0, rc.y) * size, 1.0);
  }
  float col = mod(aRot.y, ${ATLAS_COLS.toFixed(1)});
  float row = floor(aRot.y / ${ATLAS_COLS.toFixed(1)} + 0.01);
  vUv = (vec2(col, row) + vec2(c.x + 0.5, 0.5 - c.y)) * vec2(${(1 / ATLAS_COLS).toFixed(4)}, ${(1 / ATLAS_ROWS).toFixed(4)});
  vCol = vec4(aCol.rgb, aCol.a * gain);
  vFx = vec3(additive, shade, ground);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vCol;
varying vec3 vFx;
#include <fog_pars_fragment>
void main() {
  vec4 tx = texture2D(uAtlas, vUv);
  float a = tx.r * vCol.a * clamp(vFx.z, 0.0, 1.0);
  float lit = 1.0 - vFx.x;
  // additive: G is the white-hot core.  lit: G is lumpy density, plus a soft light-from-above gradient
  float tone = mix(1.0 + 0.9 * tx.g, (0.72 + 0.5 * tx.g) * (1.0 + 0.28 * vFx.y), lit);
  // additive light is weighted BEFORE tone mapping (as it is in a linear HDR target): soft edges keep their hue,
  // only the core burns out to white
  gl_FragColor = vec4(vCol.rgb * tone * mix(a, 1.0, lit), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float keep = 1.0;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor * lit);
    keep = 1.0 - fogFactor * vFx.x;                     // additive light simply dies out in the haze
  #endif
  gl_FragColor = vec4(gl_FragColor.rgb * mix(1.0, a, lit) * keep, a * lit);   // premultiplied: one blend mode for both batches
}`;

const _c = new THREE.Color();
const UP = Object.freeze({ x: 0, y: 1, z: 0 });

export function createFx(game) {
  const scene = game.scene;
  const lightUniform = { value: new THREE.Color(1, 1, 1) };
  const stats = { particles: 0, alpha: 0, additive: 0, emitters: 0, lights: 0, skidSegments: 0, decals: 0, capacity: 0 };

  // ------------------------------------------------------------------ GPU side
  let atlas = null, material = null, skid = null, decals = null;
  const quad = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const quadIndex = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const batches = [null, null];        // [alpha, additive] → { mesh, array, buffer, range }

  let N = 0, P = null, head = 0, density = 1;
  let ready = false;

  function makeBatch(name, order) {
    const mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
    mesh.name = name;
    mesh.frustumCulled = false;        // particles surround the camera; two draw calls, culling would cost more than it saves
    mesh.renderOrder = order;
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, array: null, buffer: null, range: { start: 0, count: 0 } };
  }

  function buildBatch(b) {
    b.mesh.geometry.dispose();
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    geo.setIndex(new THREE.BufferAttribute(quadIndex, 1));
    b.array = new Float32Array(N * G);
    b.buffer = new THREE.InstancedInterleavedBuffer(b.array, G, 1);
    b.buffer.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(b.buffer, 4, 0));
    geo.setAttribute('aCol', new THREE.InterleavedBufferAttribute(b.buffer, 4, 4));
    geo.setAttribute('aRot', new THREE.InterleavedBufferAttribute(b.buffer, 4, 8));
    geo.setAttribute('aAxis', new THREE.InterleavedBufferAttribute(b.buffer, 3, 12));
    geo.instanceCount = 0;
    b.mesh.geometry = geo;
    b.mesh.visible = false;
  }

  function buildPool() {
    N = Math.max(64, game.quality.particlesMax | 0);
    P = new Float32Array(N * S);
    head = 0;
    density = Math.min(1.1, Math.max(0.5, Math.sqrt(N / 1400)));
    buildBatch(batches[0]);
    buildBatch(batches[1]);
    stats.capacity = N;
  }

  // ------------------------------------------------------------------ light flashes
  const lights = [];                   // { light, t, dur, peak }
  function buildLights() {
    const want = Math.max(0, game.quality.dynamicLights | 0); // potato: 0 = no point lights at all (the flare sprite still shows)
    while (lights.length > want) {
      const s = lights.pop();
      scene.remove(s.light);
      s.light.dispose();
    }
    while (lights.length < want) {
      const light = new THREE.PointLight(0xffffff, 0, 10, 2);
      light.name = 'fx-flash';
      light.position.set(0, -1000, 0);
      scene.add(light);
      lights.push({ light, t: 1, dur: 0, peak: 0 });
    }
  }

  function lightFlash(x, y, z, r, g, b, intensity, seconds) {
    const peak = intensity * CANDELA;
    let best = null, bestNow = Infinity;
    for (let i = 0; i < lights.length; i++) {
      const s = lights[i];
      const cur = s.t >= s.dur ? 0 : s.light.intensity;
      if (cur < bestNow) { bestNow = cur; best = s; }
    }
    if (!best || bestNow > peak * 0.6) return;       // every light is busy with something brighter: the flare alone carries it
    best.t = 0; best.dur = seconds; best.peak = peak;
    best.light.color.setRGB(r, g, b);
    best.light.position.set(x, y, z);
    best.light.distance = Math.min(45, 4 + 7 * Math.sqrt(intensity));
    best.light.intensity = peak;
  }

  function updateLights(dt) {
    let active = 0;
    for (let i = 0; i < lights.length; i++) {
      const s = lights[i];
      if (s.t >= s.dur) continue;
      s.t += dt;
      if (s.t >= s.dur) { s.light.intensity = 0; continue; }
      const k = 1 - s.t / s.dur;
      s.light.intensity = s.peak * k * k;
      active++;
    }
    stats.lights = active;
  }

  // ------------------------------------------------------------------ ambient light + wind
  let ambientOverride = -1, windX = 0.5, windZ = 0.3;
  function updateAmbient() {
    const sky = game.sky;
    let level = 1, tr = 1, tg = 1, tb = 1;
    if (sky) {
      const night = sky.nightFactor;
      if (typeof night === 'number' && night === night) level = 1 - 0.87 * Math.min(1, Math.max(0, night));
      const bolt = sky.lightning;
      if (typeof bolt === 'number' && bolt > 0) level += bolt * 0.7;
      const hemi = sky.hemi;
      if (hemi && hemi.isLight) {
        const c = hemi.color, m = Math.max(c.r, c.g, c.b, 0.001);
        tr = 0.55 + 0.45 * c.r / m; tg = 0.55 + 0.45 * c.g / m; tb = 0.55 + 0.45 * c.b / m;
      }
      const w = sky.wind;
      if (w && typeof w.x === 'number' && w.x === w.x && w.z === w.z) {
        windX = Math.max(-12, Math.min(12, w.x)); windZ = Math.max(-12, Math.min(12, w.z));
      }
    }
    if (ambientOverride >= 0) level = ambientOverride;
    lightUniform.value.setRGB(level * tr, level * tg, level * tb);
  }

  // ------------------------------------------------------------------ spawning
  // emit context (module-level scalars: no allocation per burst)
  let ex = 0, ey = 0, ez = 0, ax = 0, ay = 1, az = 0, t1x = 1, t1y = 0, t1z = 0, t2x = 0, t2y = 0, t2z = 1;
  let bvx = 0, bvy = 0, bvz = 0, eScale = 1, eSpeed = 1, eFloor = 0, hasTint = false, tr = 1, tg = 1, tb = 1;

  function setContext(p, velocity, normal, scale, color) {
    ex = p.x; ey = p.y; ez = p.z;
    if (!(ex + ey + ez === ex + ey + ez)) return false;          // NaN / undefined
    ax = 0; ay = 1; az = 0;
    if (normal) {
      const l = Math.hypot(normal.x, normal.y, normal.z);
      if (l > 1e-5 && l === l) { ax = normal.x / l; ay = normal.y / l; az = normal.z / l; }
    }
    if (ay > 0.99 || ay < -0.99) { t1x = 1; t1y = 0; t1z = 0; } else {
      const l = Math.hypot(az, ax);
      t1x = az / l; t1y = 0; t1z = -ax / l;
    }
    t2x = ay * t1z - az * t1y; t2y = az * t1x - ax * t1z; t2z = ax * t1y - ay * t1x;
    bvx = 0; bvy = 0; bvz = 0;
    if (velocity && velocity.x + velocity.y + velocity.z === velocity.x + velocity.y + velocity.z) { bvx = velocity.x; bvy = velocity.y; bvz = velocity.z; }
    eScale = scale > 0 && scale < 50 ? scale : 1;
    eSpeed = Math.sqrt(eScale);
    hasTint = color !== undefined && color !== null;
    if (hasTint) { _c.set(color); tr = _c.r; tg = _c.g; tb = _c.b; }
    let floor = 0;
    const world = game.world;
    if (world && typeof world.heightAt === 'function') {
      const h = world.heightAt(ex, ez);
      if (typeof h === 'number' && h === h) floor = h;
    }
    eFloor = ey < floor - 0.4 ? ey - 1 : floor;
    return true;
  }

  function spawnOne(s, preAge) {
    const o = head * S;
    head = (head + 1) % N;
    const ct = s.cosMax - Math.random() * (s.cosMax - s.cosMin);
    const st = Math.sqrt(Math.max(0, 1 - ct * ct));
    const ph = Math.random() * TAU, cp = Math.cos(ph) * st, sp = Math.sin(ph) * st;
    const dx = ax * ct + t1x * cp + t2x * sp, dy = ay * ct + t1y * cp + t2y * sp, dz = az * ct + t1z * cp + t2z * sp;
    const speed = (s.speed[0] + Math.random() * (s.speed[1] - s.speed[0])) * eSpeed;
    const up = (s.up[0] + Math.random() * (s.up[1] - s.up[0])) * eSpeed;
    const vx = dx * speed + bvx * s.inherit, vy = dy * speed + up + bvy * s.inherit, vz = dz * speed + bvz * s.inherit;
    let jx = 0, jy = 0, jz = 0;
    if (s.jit > 0) {
      const jr = s.jit * eScale;
      jx = (Math.random() * 2 - 1) * jr; jy = (Math.random() * 2 - 1) * jr * s.jitY; jz = (Math.random() * 2 - 1) * jr;
    }
    const lift = s.lift * eScale;
    const px = ex + ax * lift + jx + vx * preAge, py = ey + ay * lift + jy + vy * preAge, pz = ez + az * lift + jz + vz * preAge;
    P[o] = px; P[o + 1] = py; P[o + 2] = pz;
    P[o + 3] = vx; P[o + 4] = vy; P[o + 5] = vz;
    const delay = s.delay ? s.delay[0] + Math.random() * (s.delay[1] - s.delay[0]) : 0;
    P[o + I_AGE] = preAge - delay;
    P[o + I_LIFE] = s.life[0] + Math.random() * (s.life[1] - s.life[0]);
    P[o + I_GRAV] = s.grav; P[o + I_DRAG] = s.drag;
    const size = (s.size[0] + Math.random() * (s.size[1] - s.size[0])) * eScale;
    P[o + I_S0] = size;
    P[o + I_S1] = size * (s.grow[0] + Math.random() * (s.grow[1] - s.grow[0]));
    P[o + I_ROT] = (Math.random() * 2 - 1) * s.rot;
    P[o + I_SPIN] = (Math.random() * 2 - 1) * s.spin;
    const v = 1 + (Math.random() * 2 - 1) * s.vary;
    if (hasTint && s.tint) {
      const a = v * s.tintA, b = v * s.tintB;
      P[o + I_CA] = tr * a; P[o + I_CA + 1] = tg * a; P[o + I_CA + 2] = tb * a;
      P[o + I_CB] = tr * b; P[o + I_CB + 1] = tg * b; P[o + I_CB + 2] = tb * b;
    } else {
      const cA = s.cA, cB = s.cB;
      let r = cA[0], g = cA[1], b = cA[2], r2 = cB[0], g2 = cB[1], b2 = cB[2];
      if (s.cAlt) {
        const k = Math.random(), alt = s.cAlt;
        r += (alt[0] - r) * k; g += (alt[1] - g) * k; b += (alt[2] - b) * k;
        if (cB === cA) { r2 = r; g2 = g; b2 = b; }
      }
      P[o + I_CA] = r * v; P[o + I_CA + 1] = g * v; P[o + I_CA + 2] = b * v;
      P[o + I_CB] = r2 * v; P[o + I_CB + 1] = g2 * v; P[o + I_CB + 2] = b2 * v;
    }
    P[o + I_ALPHA] = s.alpha; P[o + I_FADEIN] = s.fadeIn;
    P[o + I_FRAME] = s.frame; P[o + I_KIND] = s.kind;
    P[o + I_STRETCH] = s.stretch; P[o + I_FLOOR] = eFloor; P[o + I_BOUNCE] = s.bounce; P[o + I_LIT] = s.lit ? 1 : 0;
    P[o + I_FADEPOW] = s.fadePow; P[o + I_LEN] = s.len * eScale; P[o + I_DRIFT] = s.drift; P[o + I_TWINKLE] = s.twinkle;
  }

  function spawnLayers(def, mult, preAge) {
    const layers = def.layers;
    const cap = N >> 1;
    for (let i = 0; i < layers.length; i++) {
      const s = layers[i];
      const want = s.n * mult * (s.n > 2 ? density : 1);       // hero sprites (flash, shock ring) are never thinned out
      let n = Math.floor(want);
      if (Math.random() < want - n) n++;
      if (n > cap) n = cap;
      for (let k = 0; k < n; k++) spawnOne(s, preAge);
    }
  }

  /** Raw additive particle (flares, tracers). mode 0 billboard, 1 streak along (dx,dy,dz)·speed. */
  function spawnRaw(frame, mode, x, y, z, vx, vy, vz, life, size0, size1, len, r, g, b) {
    if (!ready) return;
    const o = head * S;
    head = (head + 1) % N;
    P.fill(0, o, o + S);
    P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = vx; P[o + 4] = vy; P[o + 5] = vz;
    P[o + I_LIFE] = life; P[o + I_S0] = size0; P[o + I_S1] = size1;
    P[o + I_CA] = r; P[o + I_CA + 1] = g; P[o + I_CA + 2] = b;
    P[o + I_CB] = r * 0.6; P[o + I_CB + 1] = g * 0.45; P[o + I_CB + 2] = b * 0.3;
    P[o + I_ALPHA] = 1; P[o + I_FRAME] = frame; P[o + I_KIND] = 1 + 2 * mode;
    P[o + I_FLOOR] = -1e4; P[o + I_FADEPOW] = 0.7; P[o + I_LEN] = len;
    P[o + I_ROT] = mode === 0 ? Math.random() * TAU : 0;
  }

  function spawnStreak(x, y, z, dx, dy, dz, speed, life, halfLength, width, r, g, b) {
    spawnRaw(SPRITE.SPARK, 1, x, y, z, dx * speed, dy * speed, dz * speed, life, width, width, halfLength, r, g, b);
  }

  // ------------------------------------------------------------------ public: emit / emitter / flash
  function emit(type, opts) {
    if (!ready || !opts || !opts.position) return;
    const def = FX_TYPES[type];
    if (!def) return;
    if (!setContext(opts.position, opts.velocity, opts.normal, opts.scale, opts.color)) return;
    const count = opts.count;
    const k = distFactor(ex, ey, ez);
    const mult = (count > 0 && count < 1e4 ? count / def.unit : 1) * k;
    if (k > 0) spawnLayers(def, mult, 0);
    if (type === 'explosion') lightFlash(ex, ey + 1.2 * eScale, ez, 1, 0.62, 0.3, 9 * eScale, 0.55);
  }

  const emitters = [];
  function stopEmitter() {
    this.active = false;
    const i = emitters.indexOf(this);
    if (i >= 0) { emitters[i] = emitters[emitters.length - 1]; emitters.pop(); }
  }

  /** Distance LOD multiplier from game.lod (1 without it). */
  function distFactor(x, y, z) {
    const l = game.lod;
    return l && !l.isStub && typeof l.fxFactor === 'function' ? l.fxFactor(x, y, z) : 1;
  }

  function emitter(type, opts) {
    const o = opts || {};
    const h = {
      type: FX_TYPES[type] ? type : 'smoke',
      position: new THREE.Vector3(), velocity: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0),
      rate: o.rate > 0 ? o.rate : 10, scale: o.scale > 0 ? o.scale : 1, color: o.color !== undefined ? o.color : null,
      active: true, stop: stopEmitter,
      _prev: new THREE.Vector3(), _acc: 0, _fresh: true,
    };
    if (o.position) h.position.copy(o.position);
    if (o.velocity) h.velocity.copy(o.velocity);
    if (o.normal) h.normal.copy(o.normal);
    emitters.push(h);
    return h;
  }

  const _ep = { x: 0, y: 0, z: 0 };
  function updateEmitters(dt) {
    for (let i = emitters.length - 1; i >= 0; i--) {
      const h = emitters[i];
      const p = h.position, q = h._prev;
      if (h._fresh) { q.copy(p); h._fresh = false; }
      if (h.active && h.rate > 0 && ready) {
        const def = FX_TYPES[h.type] || FX_TYPES.smoke;
        h._acc += Math.min(h.rate, 2000) * dt;
        let units = Math.floor(h._acc);
        h._acc -= units;
        if (units > MAX_UNITS_PER_FRAME) units = MAX_UNITS_PER_FRAME;
        const dk = distFactor(p.x, p.y, p.z);
        if (dk <= 0) units = 0;
        const mult = dk / def.unit;
        for (let k = 0; k < units; k++) {
          const f = Math.random();                    // spread along the path travelled this frame: no clumps at speed
          _ep.x = q.x + (p.x - q.x) * f; _ep.y = q.y + (p.y - q.y) * f; _ep.z = q.z + (p.z - q.z) * f;
          if (setContext(_ep, h.velocity, h.normal, h.scale, h.color)) spawnLayers(def, mult, (1 - f) * dt);
        }
      } else {
        h._acc = 0;
      }
      q.copy(p);
    }
    stats.emitters = emitters.length;
  }

  function flash(position, color, intensity, seconds) {
    if (!ready || !position) return;
    const x = position.x, y = position.y, z = position.z;
    if (!(x + y + z === x + y + z)) return;
    const k = intensity > 0 ? Math.min(40, intensity) : 1;
    const dur = seconds > 0 ? Math.min(5, Math.max(0.03, seconds)) : 0.08;
    _c.set(color !== undefined && color !== null ? color : 0xffc27a);
    lightFlash(x, y, z, _c.r, _c.g, _c.b, k, dur);
    const gain = 2.2 + Math.min(6, k) * 0.7;
    const size = 0.25 + 0.75 * Math.sqrt(k);
    spawnRaw(SPRITE.FLARE, 0, x, y, z, 0, 0, 0, dur, size, size * 1.5, 0, _c.r * gain + 0.3, _c.g * gain + 0.3, _c.b * gain + 0.3);
  }

  // ------------------------------------------------------------------ simulation + instance upload
  function simulate(dt) {
    const A = batches[0].array, B = batches[1].array;
    const lr = lightUniform.value.r, lg = lightUniform.value.g, lb = lightUniform.value.b;
    const g = GRAVITY * dt;
    let na = 0, nb = 0, live = 0;
    for (let i = 0, o = 0; i < N; i++, o += S) {
      const life = P[o + I_LIFE];
      if (life <= 0) continue;
      const age = P[o + I_AGE] + dt;
      P[o + I_AGE] = age;
      if (age >= life) { P[o + I_LIFE] = 0; continue; }
      live++;
      if (age < 0) continue;                             // staged: waiting for its cue
      let px = P[o], py = P[o + 1], pz = P[o + 2], vx = P[o + 3], vy = P[o + 4], vz = P[o + 5];
      vy -= g * P[o + I_GRAV];
      const drift = P[o + I_DRIFT];
      if (drift > 0) {
        const k = drift * dt < 1 ? drift * dt : 1;
        vx += (windX - vx) * k; vz += (windZ - vz) * k;
      }
      const drag = P[o + I_DRAG];
      if (drag > 0) { const f = 1 / (1 + drag * dt); vx *= f; vy *= f; vz *= f; }
      px += vx * dt; py += vy * dt; pz += vz * dt;
      if (px !== px || py !== py || pz !== pz) { P[o + I_LIFE] = 0; live--; continue; }
      const t = age / life;
      const s0 = P[o + I_S0];
      const size = s0 + (P[o + I_S1] - s0) * t * (2 - t);
      const bounce = P[o + I_BOUNCE];
      if (bounce > 0) {
        const fl = P[o + I_FLOOR] + size * 0.3;
        if (py < fl && vy < 0) {
          py = fl;
          if (vy > -1.3) { vy = 0; vx *= 0.8; vz *= 0.8; P[o + I_SPIN] *= 0.7; }      // settle and skid to rest
          else { vy = -vy * bounce; vx *= 0.62; vz *= 0.62; P[o + I_SPIN] *= 0.6; }
        }
      }
      P[o] = px; P[o + 1] = py; P[o + 2] = pz; P[o + 3] = vx; P[o + 4] = vy; P[o + 5] = vz;
      const rot = P[o + I_ROT] + P[o + I_SPIN] * dt;
      P[o + I_ROT] = rot;

      const fp = P[o + I_FADEPOW];
      let alpha = P[o + I_ALPHA] * (fp === 1 ? 1 - t : Math.pow(1 - t, fp));
      const fi = P[o + I_FADEIN];
      if (t < fi) alpha *= t / fi;
      const tw = P[o + I_TWINKLE];
      if (tw > 0) { const w = Math.sin(rot * tw + i); alpha *= 0.3 + 0.7 * (w < 0 ? -w : w); }

      const kind = P[o + I_KIND];
      const additive = kind % 2 >= 1;
      const out = additive ? B : A;
      const q = (additive ? nb++ : na++) * G;
      out[q] = px; out[q + 1] = py; out[q + 2] = pz; out[q + 3] = size;
      let r = P[o + I_CA], gg = P[o + I_CA + 1], b = P[o + I_CA + 2];
      r += (P[o + I_CB] - r) * t; gg += (P[o + I_CB + 1] - gg) * t; b += (P[o + I_CB + 2] - b) * t;
      if (P[o + I_LIT] > 0) { r *= lr; gg *= lg; b *= lb; }
      out[q + 4] = r; out[q + 5] = gg; out[q + 6] = b; out[q + 7] = alpha;
      out[q + 8] = rot; out[q + 9] = P[o + I_FRAME]; out[q + 10] = kind; out[q + 11] = P[o + I_FLOOR];
      if (kind >= 2 && kind < 4) {
        const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const k = speed > 1e-4 ? P[o + I_STRETCH] + P[o + I_LEN] / speed : 0;
        out[q + 12] = vx * k; out[q + 13] = vy * k; out[q + 14] = vz * k;
      } else {
        out[q + 12] = 0; out[q + 13] = 0; out[q + 14] = 0;
      }
    }
    upload(batches[0], na);
    upload(batches[1], nb);
    stats.particles = live; stats.alpha = na; stats.additive = nb;
  }

  function upload(b, count) {
    b.mesh.geometry.instanceCount = count;
    b.mesh.visible = count > 0;
    if (count === 0) return;
    b.range.count = count * G;
    b.buffer.updateRanges.length = 0;
    b.buffer.updateRanges.push(b.range);
    b.buffer.needsUpdate = true;
  }

  // ------------------------------------------------------------------ lifecycle
  const offs = [];
  function rebuild() {
    buildPool();
    buildLights();
    skid.rebuild();
    decals.rebuild();
  }

  function init() {
    atlas = createParticleAtlas();
    material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uAtlas: { value: null } }]),
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,    // streaks / ground rings wind either way
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      premultipliedAlpha: true,
    });
    material.uniforms.uAtlas.value = atlas;
    batches[0] = makeBatch('fx-particles-alpha', 10);
    batches[1] = makeBatch('fx-particles-additive', 11);
    skid = createSkid(game);
    decals = createDecals(game, lightUniform);
    buildPool();
    buildLights();
    ready = true;
    offs.push(game.events.on('quality:changed', rebuild));
    offs.push(game.events.on('app:contextrestored', () => { if (atlas) atlas.needsUpdate = true; }));
  }

  function update(dt) {
    if (!ready) return;
    const d = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    updateAmbient();
    updateEmitters(d);
    updateLights(d);
    simulate(d);
    const time = game.time.elapsed;
    skid.update(time);
    decals.update(time);
    stats.skidSegments = skid.segments;
    stats.decals = decals.count;
  }

  function clear() {
    if (!ready) return;
    P.fill(0);
    head = 0;
    upload(batches[0], 0);
    upload(batches[1], 0);
    for (let i = 0; i < lights.length; i++) { lights[i].t = lights[i].dur; lights[i].light.intensity = 0; }
    skid.clear();
    decals.clear();
  }

  function dispose() {
    if (!ready) return;
    ready = false;
    for (const off of offs) off();
    offs.length = 0;
    for (const b of batches) { scene.remove(b.mesh); b.mesh.geometry.dispose(); }
    for (const s of lights) { scene.remove(s.light); s.light.dispose(); }
    lights.length = 0;
    emitters.length = 0;
    skid.dispose();
    decals.dispose();
    material.dispose();
    atlas.dispose();
    P = null;
  }

  const tracerImpl = createTracers(spawnStreak);

  return {
    name: 'fx',
    types: FX_TYPE_NAMES,
    stats,
    init, update, dispose, clear,
    emit, emitter, flash,
    tracer(from, to, color) { if (ready) tracerImpl(from, to, color); },
    skid(key, position, width, intensity) { if (ready) skid.skid(key, position, width, intensity); },
    endSkid(key) { if (ready) skid.endSkid(key); },
    decal(type, position, normal, size) { if (ready) decals.decal(type, position, normal, size); },
    setAmbient(v) { ambientOverride = typeof v === 'number' && v >= 0 ? Math.min(2, v) : -1; },
  };
}
