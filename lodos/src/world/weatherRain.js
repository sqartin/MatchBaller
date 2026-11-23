// Rain streaks: ONE instanced draw call. Drops live in a box that wraps around the camera (world-anchored lattice,
// so driving through the rain feels right), every drop is a thin camera-facing quad stretched along its velocity
// relative to the camera (wind slant + the "rain rushes at the windscreen" effect at speed).
//
// API
//   createRain({ count }) → rain
//   rain.mesh                      add to the scene (hidden while dry)
//   rain.setCount(n)               rebuild for a new budget (game.quality.rainDrops)
//   rain.update(dt, intensity 0..1, wind: Vector3, camera, pixelAngle, color: Color)
//   rain.dispose()
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { clamp } from '../core/util.js';

const BOX_X = 30, BOX_Y = 17, BOX_Z = 30;
const AHEAD = 9;            // the box is pushed forward so most drops are in view
const FALL_SPEED = 11.5;    // m/s

const VERT = /* glsl */`
attribute vec4 aSeed;
uniform vec3 uBox;
uniform vec3 uOffset;
uniform vec3 uShift;
uniform vec3 uStreak;
uniform vec3 uParams;      // x width (m), y opacity, z radians per pixel
varying vec2 vUv;
varying float vAlpha;
void main() {
  vec3 local = mod(aSeed.xyz * uBox + uOffset, uBox) - 0.5 * uBox;
  vec3 rel = local + uShift + uStreak * ((position.y - 0.5) * (0.65 + 0.7 * aSeed.w));
  float dist = length(rel);
  vec3 side = cross(uStreak, rel);
  side *= inversesqrt(max(dot(side, side), 1e-6));
  float w = max(uParams.x, dist * uParams.z * 0.7);
  vec3 wp = cameraPosition + rel + side * (position.x * w);
  vUv = vec2(position.x * 2.0, position.y);
  vec3 e = abs(local) / (0.5 * uBox);
  float edge = 1.0 - smoothstep(0.78, 1.0, max(e.x, max(e.y, e.z)));
  vAlpha = uParams.y * edge * smoothstep(0.5, 2.5, dist) * sqrt(uParams.x / w) * (0.55 + 0.45 * aSeed.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const FRAG = /* glsl */`
uniform vec3 uColor;
varying vec2 vUv;
varying float vAlpha;
void main() {
  float a = (1.0 - abs(vUv.x)) * smoothstep(0.0, 0.7, vUv.y) * smoothstep(1.0, 0.86, vUv.y) * vAlpha;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function buildGeometry(count) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const rng = new RNG(0x7a1d09);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = rng.next();
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = 0;
  return g;
}

export function createRain({ count }) {
  let max = Math.max(1, count | 0);
  const uniforms = {
    uBox: { value: new THREE.Vector3(BOX_X, BOX_Y, BOX_Z) },
    uOffset: { value: new THREE.Vector3() },
    uShift: { value: new THREE.Vector3() },
    uStreak: { value: new THREE.Vector3(0, -1, 0) },
    uParams: { value: new THREE.Vector3(0.014, 0, 0.002) },
    uColor: { value: new THREE.Color(0.6, 0.65, 0.7) },
  };
  const material = new THREE.ShaderMaterial({
    name: 'rain', uniforms, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const mesh = new THREE.Mesh(buildGeometry(max), material);
  mesh.name = 'rain';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 50;
  mesh.visible = false;
  mesh.castShadow = false; mesh.receiveShadow = false;

  const fall = new THREE.Vector3();      // accumulated drop travel, wrapped to the box
  const camVel = new THREE.Vector3();
  const lastCam = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const vel = new THREE.Vector3();
  let hasLast = false;
  const wrap = (v, size) => v - Math.floor(v / size) * size;

  const rain = {
    mesh,
    setCount(n) {
      n = Math.max(1, n | 0);
      if (n === max) return;
      max = n;
      mesh.geometry.dispose();
      mesh.geometry = buildGeometry(max);
    },

    update(dt, intensity, wind, camera, pixelAngle, color) {
      const cam = camera.position;
      // smoothed camera velocity (ignoring teleports)
      if (hasLast && dt > 0) {
        const dx = cam.x - lastCam.x, dy = cam.y - lastCam.y, dz = cam.z - lastCam.z;
        if (dx * dx + dy * dy + dz * dz < 25 * 25 * dt * dt * 36) {
          const k = 1 - Math.exp(-6 * dt);
          camVel.x += (dx / dt - camVel.x) * k; camVel.y += (dy / dt - camVel.y) * k; camVel.z += (dz / dt - camVel.z) * k;
        } else camVel.set(0, 0, 0);
      }
      lastCam.copy(cam); hasLast = true;

      if (!(intensity > 0.01)) { mesh.visible = false; return; }
      mesh.visible = true;
      mesh.geometry.instanceCount = Math.max(1, Math.round(max * Math.min(1, intensity * 1.15)));

      // drops only pick up part of the wind speed: a gale slants the rain, it does not turn it horizontal
      const ws = Math.hypot(wind.x, wind.z);
      const wk = ws > 1e-3 ? Math.min(ws, 3 + ws * 0.35) / ws : 0;
      vel.set(wind.x * wk, -FALL_SPEED * (0.9 + 0.25 * intensity), wind.z * wk);
      fall.x = wrap(fall.x + vel.x * dt, BOX_X);
      fall.y = wrap(fall.y + vel.y * dt, BOX_Y);
      fall.z = wrap(fall.z + vel.z * dt, BOX_Z);

      camera.getWorldDirection(fwd);
      fwd.y = 0;
      const fl = fwd.length();
      if (fl > 1e-3) fwd.multiplyScalar(AHEAD / fl); else fwd.set(0, 0, 0);
      uniforms.uShift.value.set(fwd.x, 1.5, fwd.z);
      uniforms.uOffset.value.set(
        wrap(fall.x - cam.x - fwd.x, BOX_X),
        wrap(fall.y - cam.y - 1.5, BOX_Y),
        wrap(fall.z - cam.z - fwd.z, BOX_Z),
      );

      // streak = velocity relative to the camera × shutter time
      const vx = vel.x - clamp(camVel.x, -28, 28) * 0.7;
      const vy = vel.y - clamp(camVel.y, -10, 10) * 0.7;
      const vz = vel.z - clamp(camVel.z, -28, 28) * 0.7;
      const sp = Math.hypot(vx, vy, vz) || 1;
      const len = clamp(sp * 0.055, 0.5, 1.5);
      uniforms.uStreak.value.set((vx / sp) * len, (vy / sp) * len, (vz / sp) * len);
      uniforms.uParams.value.set(0.013, 0.34 + 0.26 * intensity, pixelAngle);
      uniforms.uColor.value.copy(color);
    },

    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
  return rain;
}
