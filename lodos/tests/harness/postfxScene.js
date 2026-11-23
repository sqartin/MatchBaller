// Shared test content for the postfx harness entries: a small street with everything the image pipeline has to
// judge — a sun-lit white wall (must NOT glow), emissive strips of rising intensity, coloured neon in a dark alley,
// lit windows, headlights, a far HDR "sun", sparkling glitter, and a smooth sky gradient (banding check).
import * as THREE from 'three';

export const CAMERA = { position: [0, 3.4, -19], lookAt: [0.6, 4.2, 8] };
export const STRIP_INTENSITIES = [0.5, 1, 2, 4, 8, 16];

export function buildPostfxScene(game) {
  const scene = game.scene;
  const boot = document.getElementById('boot-screen');
  if (boot) boot.style.display = 'none';      // the shell's display:flex beats the [hidden] attribute set by bootWith
  const group = new THREE.Group();
  group.name = 'postfx-test';
  scene.add(group);
  const probes = {};
  const box = (w, h, d, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; group.add(m); return m;
  };
  const emissive = (hex, intensity) => new THREE.MeshStandardMaterial({ color: 0x050505, emissive: hex, emissiveIntensity: intensity, roughness: 0.6 });

  // --- sky backdrop: scene-referred gradient, tone-mapped like any lit material
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color(0x1f62c4) }, uHorizon: { value: new THREE.Color(0xcfe6f7) }, uGain: { value: 1 } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform float uGain; varying vec3 vDir;
      void main() {
        float h = clamp(normalize(vDir).y, 0.0, 1.0);
        gl_FragColor = vec4(mix(uHorizon, uTop, pow(h, 0.5)) * uGain, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.frustumCulled = false; sky.renderOrder = -10;
  group.add(sky);
  scene.background = null;
  if (scene.fog) scene.fog.color.set(0xb7d3e6);

  // --- left: white wall in full sun (the classic false-bloom offender)
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.92 });
  box(1, 8, 26, white, -9.5, 4, 4);
  probes.whiteWall = new THREE.Vector3(-9, 4.6, 0);

  // --- back: dark wall carrying the calibrated strips
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.85 });
  box(15, 9, 1, dark, -1, 4.5, 15.5);
  STRIP_INTENSITIES.forEach((k, i) => {
    const x = -6 + (i % 3) * 4.4, y = 2.4 + Math.floor(i / 3) * 3.6;
    box(1.8, 0.6, 0.12, emissive(0xffffff, k), x, y, 14.95);
    probes[`strip${k}`] = new THREE.Vector3(x, y, 14.9);
    probes[`halo${k}`] = new THREE.Vector3(x, y + 0.62, 14.9);
  });
  probes.darkWall = new THREE.Vector3(5.6, 8.4, 14.9);

  // --- right: alley of dark boxes with neon tubes
  box(6, 11, 12, dark, 11, 5.5, 2);
  box(6, 7, 9, new THREE.MeshStandardMaterial({ color: 0x5a5148, roughness: 0.8 }), 11, 3.5, 13.5);
  box(1.2, 1.2, 1.2, new THREE.MeshStandardMaterial({ color: 0x3b2f24, roughness: 0.9 }), 6.9, 0.6, 3);
  box(1.4, 0.9, 1.1, new THREE.MeshStandardMaterial({ color: 0x1d2a33, roughness: 0.9 }), 7.2, 0.45, 6.4);
  const neon = [[0xff2bd6, 5.2], [0x18e8ff, 4.4], [0xffb23e, 3.6], [0x2a4bff, 2.8], [0xff2a2a, 2.0]];
  neon.forEach(([hex, y], i) => {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.6, 8), emissive(hex, 5));
    tube.rotation.x = Math.PI / 2; tube.position.set(7.9, y, 1 + (i % 2) * 0.6); group.add(tube);
  });
  probes.neonMagentaHalo = new THREE.Vector3(7.9, 5.55, 1);
  probes.neonBlueHalo = new THREE.Vector3(7.9, 3.1, 1.6);

  // --- lit windows on the far alley building
  const winGeo = new THREE.PlaneGeometry(0.9, 1.2);
  const winMat = emissive(0xffc98a, 3);
  const windows = new THREE.InstancedMesh(winGeo, winMat, 10);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, 0)), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  let n = 0;
  for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
    if ((row * 5 + col * 3) % 4 === 1 || n >= 10) continue;
    p.set(7.97, 2.2 + row * 1.9, 10.2 + col * 1.6); m4.compose(p, q, s); windows.setMatrixAt(n++, m4);
  }
  windows.count = n; group.add(windows);

  // --- a parked "car" with headlights facing the camera
  box(1.9, 0.75, 4.2, new THREE.MeshStandardMaterial({ color: 0x0f3d52, roughness: 0.35, metalness: 0.6 }), 2.6, 0.7, 5);
  box(1.6, 0.6, 2.0, new THREE.MeshStandardMaterial({ color: 0x0b1820, roughness: 0.2, metalness: 0.4 }), 2.6, 1.35, 5.2);
  for (const dx of [-0.65, 0.65]) {
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.14, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 13, 11) }));
    lamp.rotation.y = Math.PI; lamp.position.set(2.6 + dx, 0.78, 2.88); group.add(lamp);
  }
  probes.headlightHalo = new THREE.Vector3(2.6, 0.78, 2.85);

  // --- far HDR sun and a field of tiny glitter sparkles (sun glint on water)
  const sun = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 52, 38), fog: false }));
  sun.position.set(-70, 78, 260); group.add(sun);
  const glitter = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.22, 0.22), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 9, 8) }), 60);
  const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  for (let i = 0; i < 60; i++) {
    const a = Math.sin(i * 12.9898) * 43758.5453, b = Math.sin(i * 78.233) * 12345.678;
    p.set(-6 + (a - Math.floor(a)) * 10, 0.12, 16.5 + (b - Math.floor(b)) * 30 - 46); m4.compose(p, flat, s); glitter.setMatrixAt(i, m4);
  }
  group.add(glitter);

  // --- a patch that writes NaN (uniform 0/0) to prove the chain is robust; hidden unless a test shows it
  const nan = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), new THREE.ShaderMaterial({
    uniforms: { uZero: { value: 0 } },
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uZero; void main() { gl_FragColor = vec4(vec3(uZero / uZero), 1.0); }',
  }));
  nan.rotation.y = Math.PI / 2; nan.position.set(-8.98, 3, 6); nan.visible = false; group.add(nan);
  probes.nanPatch = nan.position.clone();
  probes.nanNeighbour = new THREE.Vector3(-8.98, 3, 3.6);

  const lights = [];
  scene.traverse((o) => { if (o.isDirectionalLight || o.isHemisphereLight) lights.push({ light: o, base: o.intensity }); });

  return {
    group, probes, nan, sky,
    /** Dim the neutral rig and darken the sky so emitters carry the picture. */
    setNight(on) {
      for (const l of lights) l.light.intensity = l.base * (on ? (l.light.isDirectionalLight ? 0.06 : 0.1) : 1);
      sky.material.uniforms.uTop.value.set(on ? 0x02040a : 0x1f62c4);
      sky.material.uniforms.uHorizon.value.set(on ? 0x101c33 : 0xcfe6f7);
      if (scene.fog) scene.fog.color.set(on ? 0x0b1322 : 0xb7d3e6);
    },
  };
}

const _v = new THREE.Vector3();
const _px = new Uint8Array(4);
/** Read the displayed sRGB pixel under a world position. Call right after a render, in the same task. */
export function readProbe(game, worldPos, out = [0, 0, 0]) {
  const gl = game.renderer.getContext();
  _v.copy(worldPos).project(game.camera);
  const x = Math.round((_v.x * 0.5 + 0.5) * gl.drawingBufferWidth), y = Math.round((_v.y * 0.5 + 0.5) * gl.drawingBufferHeight);
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, _px);
  out[0] = _px[0]; out[1] = _px[1]; out[2] = _px[2];
  return out;
}
/** Mean of a (2r+1)² block: robust against grain when comparing looks. */
export function readProbeAvg(game, worldPos, r = 2) {
  const gl = game.renderer.getContext();
  _v.copy(worldPos).project(game.camera);
  const n = 2 * r + 1;
  const x = Math.round((_v.x * 0.5 + 0.5) * gl.drawingBufferWidth) - r, y = Math.round((_v.y * 0.5 + 0.5) * gl.drawingBufferHeight) - r;
  const buf = new Uint8Array(n * n * 4);
  gl.readPixels(x, y, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const out = [0, 0, 0];
  for (let i = 0; i < n * n; i++) { out[0] += buf[i * 4]; out[1] += buf[i * 4 + 1]; out[2] += buf[i * 4 + 2]; }
  return out.map((v) => +(v / (n * n)).toFixed(1));
}
