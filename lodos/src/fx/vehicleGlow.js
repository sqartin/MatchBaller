// Vehicle lamp glow: soft additive halos at the headlights (night), tail / brake lights and blinking indicators of
// every vehicle near the camera — ONE instanced draw call for all of them (camera-facing quads, view-angle fade so a
// headlight flares when it points at you and fades from the side / behind). Complements the emissive lamp texels on
// the models and the road light pools (fx/cityLights.js cones + vehicleModelMaterials beam quads).
// Owned by the vehicles system (vehicles.glow).
//
// API
//   createVehicleGlow(game) → glow
//   glow.update(vehicles, night, time)    reads vehicle._lamp = { head, brake, indL, indR } (set by vehicles.js) and the
//                                         model anchors (headlights / taillights); zero allocations
//   glow.mesh, glow.count, glow.dispose()
import * as THREE from 'three';

const MAX = 120, RANGE = 110;

const VERT = /* glsl */`
attribute vec3 iPos;
attribute vec3 iCol;
attribute vec4 iDir;     // xyz lamp facing (world), w = size
varying vec3 vCol;
varying vec2 vUv;
void main() {
  vec3 toCam = normalize(cameraPosition - iPos);
  float face = iDir.x == 0.0 && iDir.y == 0.0 && iDir.z == 0.0 ? 1.0 : smoothstep(-0.15, 0.75, dot(iDir.xyz, toCam));
  vCol = iCol * face;
  vUv = uv;
  vec4 mv = viewMatrix * vec4(iPos + toCam * 0.35, 1.0);
  float d = -mv.z;
  // keep a minimum on-screen size far away (lamps stay visible as points), shrink close up
  float s = iDir.w * clamp(d * 0.04, 0.6, 1.8);
  mv.xy += position.xy * s;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
varying vec3 vCol;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = dot(p, p);
  float core = exp(-r * 14.0), halo = exp(-r * 3.2) * 0.35;
  // a faint horizontal streak (anamorphic-ish) on the bright core
  float streak = exp(-p.y * p.y * 220.0) * (1.0 - abs(p.x)) * 0.25;
  float a = (core + halo + streak) * (1.0 - smoothstep(0.55, 1.0, r));    // fade to 0 before the quad edge
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol * a, 1.0);
}`;

const _v = new THREE.Vector3(), _d = new THREE.Vector3();

export function createVehicleGlow(game) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index; geo.setAttribute('position', base.attributes.position); geo.setAttribute('uv', base.attributes.uv);
  const P = new Float32Array(MAX * 3), Cc = new Float32Array(MAX * 3), D = new Float32Array(MAX * 4);
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iCol', new THREE.InstancedBufferAttribute(Cc, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iDir', new THREE.InstancedBufferAttribute(D, 4).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'vehicle-glow'; mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.visible = false;
  game.scene.add(mesh);
  let n = 0;

  function add(v, a, r, g, b, size, fx, fz, back) {
    if (n >= MAX) return;
    _v.copy(a).applyQuaternion(v.group.quaternion).add(v.position);
    P[n * 3] = _v.x; P[n * 3 + 1] = _v.y; P[n * 3 + 2] = _v.z;
    Cc[n * 3] = r; Cc[n * 3 + 1] = g; Cc[n * 3 + 2] = b;
    _d.set(0, -0.05, back ? -1 : 1).applyQuaternion(v.group.quaternion);
    D[n * 4] = fx ? _d.x : 0; D[n * 4 + 1] = fx ? _d.y : 0; D[n * 4 + 2] = fx ? _d.z : 0; D[n * 4 + 3] = size;
    void fz;
    n++;
  }

  const glow = {
    mesh,
    get count() { return n; },
    update(list, night, time) {
      n = 0;
      const cam = game.camera.position;
      const nightK = Math.min(1, Math.max(0, (night - 0.15) / 0.5));
      for (let i = 0; i < list.length && n < MAX - 6; i++) {
        const v = list[i], L = v._lamp;
        if (!L || !v.alive || !v.group.visible || v._lod >= 2) continue;
        const dx = v.position.x - cam.x, dz = v.position.z - cam.z;
        if (dx * dx + dz * dz > RANGE * RANGE) continue;
        const A = v.model.anchors;
        if (!A) continue;
        if (L.head && nightK > 0) {
          const k = 0.7 + 1.2 * nightK, sz = 0.3 + 0.32 * nightK;
          for (let j = 0; j < A.headlights.length; j++) add(v, A.headlights[j], 1.0 * k, 0.93 * k, 0.8 * k, sz, true, 0, false);
        }
        const tail = (L.head ? 0.35 : 0) + (L.brake ? 1.1 : 0);
        if (tail > 0) {
          const k = tail * (0.45 + 0.8 * nightK), sz = 0.32 + 0.3 * (L.brake ? 1 : 0) + 0.25 * nightK;
          for (let j = 0; j < A.taillights.length; j++) add(v, A.taillights[j], 1.0 * k, 0.07 * k, 0.04 * k, sz, true, 0, true);
        }
        if (L.indL || L.indR) {
          const k = 0.9 + 0.8 * nightK;
          for (let j = 0; j < A.taillights.length; j++) {
            const t = A.taillights[j], left = t.x > 0;
            if ((left && L.indL) || (!left && L.indR)) add(v, t, 1.0 * k, 0.45 * k, 0.05 * k, 0.3, false, 0, true);
          }
          for (let j = 0; j < A.headlights.length; j++) {
            const t = A.headlights[j], left = t.x > 0;
            if ((left && L.indL) || (!left && L.indR)) add(v, t, 1.0 * k, 0.45 * k, 0.05 * k, 0.3, false, 0, false);
          }
        }
      }
      geo.instanceCount = n;
      mesh.visible = n > 0;
      if (n) { geo.attributes.iPos.needsUpdate = true; geo.attributes.iCol.needsUpdate = true; geo.attributes.iDir.needsUpdate = true; }
      void time;
    },
    dispose() { game.scene.remove(mesh); geo.dispose(); base.dispose(); mat.dispose(); },
  };
  return glow;
}
