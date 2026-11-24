// Cheap screen-space ambient occlusion for fx/postfx.js (high / ultra only): contact darkening where walls meet the
// street, under cars, in window recesses and between props.
//   AO pass   half resolution, reads the scene's resolved depth texture, reconstructs view-space positions, takes
//             AO_TAPS samples on a per-pixel-rotated spiral of a fixed WORLD radius (the radius shrinks with distance,
//             so far geometry costs the same and never darkens in big blotches) and accumulates the alchemy-style
//             obscurance  max(0, v·n − bias·z) / (v·v + ε); normals come from depth derivatives
//   blur pass half resolution, 4 bilinear taps (= 4×4 box) weighted by depth similarity, so edges stay crisp
//   The final pass multiplies the HDR scene by mix(1, ao, uAO) before bloom / tone mapping; the sky (depth 1) is 1.
//
// API: new AOPass({ taps, radius })   radius in metres;  strength (0 = pass skipped, texture white)
//      camera (PerspectiveCamera, set by postfx each frame) · texture · width / height · setSize(w, h) · dispose()
// Needs readBuffer.depthTexture (postfx attaches a DepthTexture to the scene target when AO is on).
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const _clear = new THREE.Color();

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const AO_FRAG = /* glsl */`
uniform sampler2D tDepth;
uniform mat4 uProjInv;
uniform vec4 uProj;          // x = P[0][0], y = P[1][1] (focal lengths), z radius (m), w bias
uniform vec2 uTexel;         // 1 / depth size
varying vec2 vUv;

vec3 viewPos(vec2 uv) {
  // reconstruct at the centre of the depth texel actually fetched (nearest filtering), or grazing planes band
  uv = (floor(uv / uTexel) + 0.5) * uTexel;
  float d = textureLod(tDepth, uv, 0.0).x;
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  float d0 = textureLod(tDepth, vUv, 0.0).x;
  if (d0 >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv);
  vec3 N = normalize(cross(dFdx(P), dFdy(P)));
  float z = -P.z;
  // screen radius (uv) of the world radius at this depth, capped so close-ups do not sample the whole screen
  vec2 rad = vec2(uProj.x, uProj.y) * (uProj.z / max(z, 0.1)) * 0.5;
  rad = min(rad, vec2(0.12));
  if (rad.y < uTexel.y * 1.5) { gl_FragColor = vec4(1.0); return; }
  float ang = ign(gl_FragCoord.xy) * 6.2831853;
  float sum = 0.0;
  for (int i = 0; i < AO_TAPS; i++) {
    float t = (float(i) + 0.5) / float(AO_TAPS);
    float a = ang + float(i) * 2.39996323;
    vec2 o = vec2(cos(a), sin(a)) * rad * (t * t * 0.85 + 0.15);
    vec3 v = viewPos(vUv + o) - P;
    float vv = dot(v, v);
    // samples far behind / in front (silhouettes) do not count
    float range = 1.0 - smoothstep(uProj.z * uProj.z * 2.0, uProj.z * uProj.z * 6.0, vv);
    sum += max(dot(v, N) - uProj.w * z, 0.0) / (vv + 0.05) * range;
  }
  float ao = clamp(1.0 - 1.6 * uProj.z * sum / float(AO_TAPS), 0.0, 1.0);
  gl_FragColor = vec4(vec3(ao), 1.0);
}`;

const BLUR_FRAG = /* glsl */`
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uTexel;          // 1 / AO size
uniform vec2 uNearFar;
varying vec2 vUv;
float lin(float d) { float n = uNearFar.x, f = uNearFar.y; return (2.0 * n * f) / (f + n - (d * 2.0 - 1.0) * (f - n)); }
void main() {
  float z0 = lin(textureLod(tDepth, vUv, 0.0).x);
  float s = 0.0, w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i == 0 || i == 3 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0) * uTexel;
    float z = lin(textureLod(tDepth, vUv + o, 0.0).x);
    float k = 1.0 / (1.0 + abs(z - z0) * 8.0 / max(z0, 0.5));
    s += textureLod(tAO, vUv + o, 0.0).r * k; w += k;
  }
  gl_FragColor = vec4(vec3(s / max(w, 1e-4)), 1.0);
}`;

function target(name) {
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
  rt.texture.name = name;
  return rt;
}

export class AOPass extends Pass {
  constructor({ taps = 8, radius = 1.2 } = {}) {
    super();
    this.needsSwap = false;
    this.taps = Math.max(4, Math.min(16, taps | 0));
    this.radius = radius;
    this.bias = 0.004;
    this.strength = 0;
    this.camera = null;
    this.width = 0; this.height = 0;
    this._a = target('AO.raw');
    this._b = target('AO.blur');
    this._ao = new THREE.ShaderMaterial({
      name: 'PostfxAO', defines: { AO_TAPS: this.taps },
      uniforms: { tDepth: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Vector4() }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: VERT, fragmentShader: AO_FRAG, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    this._blur = new THREE.ShaderMaterial({
      name: 'PostfxAOBlur',
      uniforms: { tAO: { value: this._a.texture }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uNearFar: { value: new THREE.Vector2(0.3, 2500) } },
      vertexShader: VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    this._quad = new FullScreenQuad(this._ao);
    this._white = false;
  }

  get texture() { return this._b.texture; }

  setSize(w, h) {
    this.width = Math.max(1, Math.round(w / 2)); this.height = Math.max(1, Math.round(h / 2));
    this._a.setSize(this.width, this.height); this._b.setSize(this.width, this.height);
    this._ao.uniforms.uTexel.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    this._blur.uniforms.uTexel.value.set(1 / this.width, 1 / this.height);
    this._white = false;
  }

  render(renderer, writeBuffer, readBuffer) {
    const depth = readBuffer && readBuffer.depthTexture;
    const cam = this.camera;
    if (!(this.strength > 0.001) || !depth || !cam || !cam.isPerspectiveCamera) {
      if (!this._white) {
        renderer.getClearColor(_clear); const a = renderer.getClearAlpha();
        renderer.setRenderTarget(this._b); renderer.setClearColor(0xffffff, 1); renderer.clear(true, false, false);
        renderer.setClearColor(_clear, a);
        this._white = true;
      }
      return;
    }
    this._white = false;
    const u = this._ao.uniforms, e = cam.projectionMatrix.elements;
    u.tDepth.value = depth;
    u.uProjInv.value.copy(cam.projectionMatrixInverse);
    u.uProj.value.set(e[0], e[5], this.radius, this.bias);
    this._quad.material = this._ao;
    renderer.setRenderTarget(this._a);
    this._quad.render(renderer);
    const b = this._blur.uniforms;
    b.tDepth.value = depth;
    b.uNearFar.value.set(cam.near, cam.far);
    this._quad.material = this._blur;
    renderer.setRenderTarget(this._b);
    this._quad.render(renderer);
  }

  dispose() {
    this._a.dispose(); this._b.dispose(); this._ao.dispose(); this._blur.dispose();
  }
}
