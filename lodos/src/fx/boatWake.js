// Boat wakes: a foam ribbon on the sea behind every moving boat near the camera (≤ SLOTS boats, ≤ PTS points each),
// all in ONE dynamic mesh / draw call. The ribbon widens and fades with age (V-shaped wash), dims at night.
// Owned by the vehicles system (vehicles.wake); boats call track() every frame from their fx update.
//
// API
//   createBoatWake(game) → wake
//   wake.track(vehicle, waterY, speed)   record the stern position (a new point every STEP metres while moving)
//   wake.update(dt)                       age the points, rebuild the ribbon vertices (zero allocations)
//   wake.mesh, wake.dispose()
import * as THREE from 'three';

const SLOTS = 6, PTS = 40, STEP = 1.1, LIFE = 7;

const VERT = /* glsl */`
attribute float aFade;
attribute float aSide;
varying float vFade;
varying float vSide;
varying vec2 vXZ;
void main() {
  vFade = aFade; vSide = aSide; vXZ = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAG = /* glsl */`
uniform float uLight;
uniform float uTime;
varying float vFade;
varying float vSide;
varying vec2 vXZ;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  // foam streaks: two V-wash bands near the edges, broken turbulent foam in the middle, fading with age
  float e = abs(vSide);
  float n = vnoise(vXZ * 1.7 + uTime * 0.15) * 0.6 + vnoise(vXZ * 4.3 - uTime * 0.3) * 0.4;
  float band = smoothstep(0.55, 0.82, e) * (1.0 - smoothstep(0.86, 1.0, e));
  float mid = (1.0 - smoothstep(0.0, 0.45, e)) * 0.55;
  float foam = smoothstep(0.38, 0.72, n * (band + mid) * 1.6);
  float a = vFade * foam;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vec3(0.9, 0.95, 0.97) * uLight, a * 0.8);
}`;

export function createBoatWake(game) {
  const nV = SLOTS * PTS * 2;
  const pos = new Float32Array(nV * 3), fade = new Float32Array(nV), side = new Float32Array(nV);
  for (let i = 0; i < nV; i++) side[i] = i % 2 === 0 ? -1 : 1;
  const idx = [];
  for (let s = 0; s < SLOTS; s++) for (let p = 0; p < PTS - 1; p++) {
    const a = (s * PTS + p) * 2, b = a + 2;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aFade', new THREE.BufferAttribute(fade, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, uniforms: { uLight: { value: 1 }, uTime: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'boat-wake'; mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.visible = false;
  game.scene.add(mesh);

  // slot state: points ring (x, z, y, width, age), head index, count, owner
  const slots = [];
  for (let s = 0; s < SLOTS; s++) slots.push({ v: null, x: new Float32Array(PTS), z: new Float32Array(PTS), y: new Float32Array(PTS), w: new Float32Array(PTS), age: new Float32Array(PTS).fill(LIFE), head: -1, n: 0, idle: 99 });

  function slotFor(v) {
    let free = null;
    for (const s of slots) { if (s.v === v) return s; if (!free && (s.v === null || s.idle > LIFE + 1)) free = s; }
    if (free) { free.v = v; free.head = -1; free.n = 0; free.idle = 0; free.age.fill(LIFE); }
    return free;
  }

  const wake = {
    mesh,
    track(v, waterY, speed) {
      const s = slotFor(v);
      if (!s) return;
      s.idle = 0;
      if (speed < 1.5) return;
      const f = v.forward, L = v.def.length * 0.5;
      const x = v.position.x - f.x * L, z = v.position.z - f.z * L;
      if (s.head >= 0) {
        const dx = x - s.x[s.head], dz = z - s.z[s.head];
        if (dx * dx + dz * dz < STEP * STEP) return;
      }
      s.head = (s.head + 1) % PTS; s.n = Math.min(PTS, s.n + 1);
      s.x[s.head] = x; s.z[s.head] = z; s.y[s.head] = waterY + 0.03; s.age[s.head] = 0;
      s.w[s.head] = v.def.width * 0.45 * Math.min(1, speed / 12 + 0.3);
    },
    update(dt) {
      let any = false;
      const night = game.sky && !game.sky.isStub ? +game.sky.nightFactor || 0 : 0;
      mat.uniforms.uLight.value = 1 - 0.78 * night;
      mat.uniforms.uTime.value = game.time.elapsed % 1000;
      for (let si = 0; si < SLOTS; si++) {
        const s = slots[si];
        s.idle += dt;
        const base = si * PTS * 2;
        if (s.v && s.v.alive === false) s.v = null;
        for (let k = 0; k < PTS; k++) {
          // k = 0 newest … PTS − 1 oldest
          const i = s.head < 0 ? -1 : (s.head - k + PTS) % PTS;
          const o = (base + k * 2) * 3;
          if (i < 0 || k >= s.n || s.age[i] >= LIFE) {
            fade[base + k * 2] = fade[base + k * 2 + 1] = 0;
            // collapse onto the previous vertex so dead quads have no area
            const p = k > 0 ? o - 6 : o;
            pos[o] = pos[p]; pos[o + 1] = pos[p + 1]; pos[o + 2] = pos[p + 2]; pos[o + 3] = pos[p + 3]; pos[o + 4] = pos[p + 4]; pos[o + 5] = pos[p + 5];
            continue;
          }
          const j = k + 1 < s.n ? (i - 1 + PTS) % PTS : i, h = k > 0 ? (i + 1) % PTS : i;
          let dx = s.x[h] - s.x[j], dz = s.z[h] - s.z[j];
          const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
          const a = s.age[i], w = s.w[i] * (1 + a * 0.55);
          const fd = (1 - a / LIFE) * Math.min(1, a * 4 + 0.25);
          pos[o] = s.x[i] - dz * w; pos[o + 1] = s.y[i]; pos[o + 2] = s.z[i] + dx * w;
          pos[o + 3] = s.x[i] + dz * w; pos[o + 4] = s.y[i]; pos[o + 5] = s.z[i] - dx * w;
          fade[base + k * 2] = fade[base + k * 2 + 1] = fd;
          any = true;
        }
        for (let k = 0; k < PTS; k++) s.age[k] = Math.min(LIFE, s.age[k] + dt);
        if (s.idle > LIFE + 1) s.v = null;
      }
      mesh.visible = any;
      if (any) { geo.attributes.position.needsUpdate = true; geo.attributes.aFade.needsUpdate = true; }
    },
    dispose() {
      game.scene.remove(mesh); geo.dispose(); mat.dispose();
    },
  };
  return wake;
}
