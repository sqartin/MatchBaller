// fx/decals — surface decals (bullet holes, scorch marks, oil stains): ONE instanced draw call, quads oriented
// to the surface normal in the vertex shader, procedural atlas, ring buffer of game.quality.decalsMax.
// The oldest decals fade out before their slot is recycled; every decal also fades after DECAL_LIFE seconds.
// Distance LOD: decals fade out between 0.6 × and 1 × drawDistance · game.lod.profile.fxFar (view depth; uniform uFadeFar).
//
//   createDecals(game, lightUniform) → {
//     mesh,
//     decal(type 'bullet'|'scorch'|'oil', position, normal?, size?)    size = diameter in metres
//     update(time), clear(), rebuild(), dispose(),  count, capacity
//   }
// lightUniform: shared { value: THREE.Color } ambient light level (decals are unlit, so they follow day/night).
import * as THREE from 'three';
import { createDecalAtlas, DECAL, DECAL_COLS } from './fxAtlas.js';

const STRIDE = 12;             // centre xyz, size | normal xyz, rotation | frame, birth, alpha, slot
const DECAL_LIFE = 150;        // seconds
const DEFAULT_SIZE = [0.16, 3.2, 1.7];
const ALPHA = [0.95, 0.86, 0.82];
const FADE_IN = [0, 0.12, 0.6];

const VERT = /* glsl */`
attribute vec4 aCenter;
attribute vec4 aNormal;
attribute vec4 aInfo;
uniform float uTime;
uniform float uHead;
uniform float uCap;
uniform float uFadeFar;
varying vec2 vUv;
varying vec2 vInfo;
#include <fog_pars_vertex>
void main() {
  vec3 n = aNormal.xyz;
  vec3 ref = abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t = normalize(cross(ref, n));
  vec3 b = cross(n, t);
  float cs = cos(aNormal.w), sn = sin(aNormal.w);
  vec2 c = position.xy;
  vec2 rc = vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y) * aCenter.w;
  vec3 world = aCenter.xyz + n * 0.012 + t * rc.x + b * rc.y;
  float age = uTime - aInfo.y;
  float fade = 1.0 - smoothstep(${(DECAL_LIFE * 0.85).toFixed(1)}, ${DECAL_LIFE.toFixed(1)}, age);
  float ahead = mod(aInfo.w - uHead + uCap, uCap);
  fade *= clamp(ahead / max(1.0, uCap * 0.15), 0.0, 1.0);
  float fin = aInfo.z < 0.0 ? clamp(age / 0.5, 0.0, 1.0) : 1.0;       // negative alpha = "seep in" (oil)
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  fade *= 1.0 - smoothstep(uFadeFar * 0.6, uFadeFar, -mvPosition.z);   // distance LOD fade (core/lod.js)
  vInfo = vec2(aInfo.x, abs(aInfo.z) * fade * fin);
  vUv = vec2((aInfo.x + position.x + 0.5) / ${DECAL_COLS.toFixed(1)}, 0.5 - position.y);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D uAtlas;
uniform vec3 uLight;
varying vec2 vUv;
varying vec2 vInfo;
#include <fog_pars_fragment>
void main() {
  vec4 tx = texture2D(uAtlas, vUv);
  float a = tx.r * vInfo.y;
  vec3 dark = vec3(0.012, 0.012, 0.013);
  vec3 light = vec3(0.46, 0.44, 0.41);                 // chipped plaster around a bullet hole
  if (vInfo.x > 1.5) { dark = vec3(0.010, 0.009, 0.010); light = vec3(0.07, 0.085, 0.12); }        // oil sheen
  else if (vInfo.x > 0.5) { dark = vec3(0.006, 0.005, 0.005); light = vec3(0.075, 0.06, 0.045); }  // soot
  vec3 col = mix(dark, light, tx.g) * uLight;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  #endif
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createDecals(game, lightUniform) {
  const atlas = createDecalAtlas();
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uHead: { value: 0 }, uCap: { value: 1 }, uFadeFar: { value: 1e5 }, uAtlas: { value: null }, uLight: { value: null },
    }]),
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
  });
  material.uniforms.uAtlas.value = atlas;
  material.uniforms.uLight = lightUniform;

  const quad = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const quadIndex = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
  mesh.name = 'fx-decals';
  mesh.frustumCulled = false;      // instances are anywhere near the player; one draw call, never culled
  mesh.renderOrder = 2;
  mesh.visible = false;
  game.scene.add(mesh);

  let cap = 0, data = null, buffer = null, head = 0, used = 0, now = 0;
  let dirtyMin = Infinity, dirtyMax = -1;
  const range = { start: 0, count: 0 };

  function rebuild() {
    cap = Math.max(4, game.quality.decalsMax | 0);
    data = new Float32Array(cap * STRIDE);
    for (let i = 0; i < cap; i++) data[i * STRIDE + 11] = i;
    mesh.geometry.dispose();
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    geo.setIndex(new THREE.BufferAttribute(quadIndex, 1));
    buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE, 1);
    buffer.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aCenter', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    geo.setAttribute('aNormal', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
    geo.setAttribute('aInfo', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
    geo.instanceCount = 0;
    mesh.geometry = geo;
    material.uniforms.uCap.value = cap;
    head = 0; used = 0;
    dirtyMin = Infinity; dirtyMax = -1;
    mesh.visible = false;
  }

  function decal(type, position, normal, size) {
    if (!data || !position) return;
    const x = position.x, y = position.y, z = position.z;
    if (!(x + y + z === x + y + z)) return;
    const frame = DECAL[type] !== undefined ? DECAL[type] : DECAL.scorch;
    let nx = 0, ny = 1, nz = 0;
    if (normal) {
      const l = Math.hypot(normal.x, normal.y, normal.z);
      if (l > 1e-5 && l === l) { nx = normal.x / l; ny = normal.y / l; nz = normal.z / l; }
    }
    const s = size > 0 && size < 60 ? size : DEFAULT_SIZE[frame];
    const o = head * STRIDE;
    data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = s;
    data[o + 4] = nx; data[o + 5] = ny; data[o + 6] = nz; data[o + 7] = Math.random() * 6.2832;
    data[o + 8] = frame; data[o + 9] = now;
    data[o + 10] = FADE_IN[frame] > 0 ? -ALPHA[frame] : ALPHA[frame];
    if (head < dirtyMin) dirtyMin = head;
    if (head > dirtyMax) dirtyMax = head;
    head = (head + 1) % cap;
    if (used < cap) used++;
  }

  function update(time) {
    now = time;
    if (!data) return;
    const u = material.uniforms;
    u.uTime.value = time;
    u.uHead.value = head;
    { const l = game.lod, q = game.quality || {}; u.uFadeFar.value = l && !l.isStub && l.enabled && l.profile ? Math.max(40, (q.drawDistance || 480) * l.profile.fxFar) : 1e5; }
    if (dirtyMax >= 0) {
      range.start = dirtyMin * STRIDE;
      range.count = (dirtyMax - dirtyMin + 1) * STRIDE;
      buffer.updateRanges.length = 0;
      buffer.updateRanges.push(range);
      buffer.needsUpdate = true;
      dirtyMin = Infinity; dirtyMax = -1;
      mesh.geometry.instanceCount = used;
      mesh.visible = used > 0;
    }
  }

  function clear() {
    head = 0; used = 0;
    dirtyMin = Infinity; dirtyMax = -1;
    mesh.geometry.instanceCount = 0;
    mesh.visible = false;
  }

  function dispose() {
    game.scene.remove(mesh);
    mesh.geometry.dispose();
    material.dispose();
    atlas.dispose();
    data = null;
  }

  rebuild();
  return {
    mesh, decal, update, clear, rebuild, dispose,
    get count() { return used; },
    get capacity() { return cap; },
  };
}
