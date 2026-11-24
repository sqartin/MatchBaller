// Light shafts ("god rays") for fx/postfx.js: a cheap screen-space radial blur toward the sun, at bloom resolution.
//   One pass, no depth: the sky dome writes alpha 0 into the HDR scene buffer (world/skyDome.js) and everything drawn
//   over it writes 1, so `bright sky pixels` = (1 - alpha) × exposed luminance above a threshold. Marching from every
//   pixel toward the sun's screen position and accumulating that mask turns gaps between buildings, palms, the ferry
//   and cloud edges into beams, with the sun's own colour. Interleaved-gradient jitter + a decaying weight hides the
//   small tap count. Output is exposed scene-referred light that the final pass adds before tone mapping.
//
// API: new RaysPass({ size, taps })   size = short side in px (≤ half resolution), taps = march samples
//      sunUv (Vector2, screen uv of the sun; may lie off screen), strength (0 = skip the pass), exposure, threshold
//      texture · width / height · setSize(fullW, fullH) · dispose()
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const _clear = new THREE.Color();

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */`
uniform sampler2D tDiffuse;
uniform vec2 uSun;          // sun position in uv
uniform float uExposure;
uniform float uThreshold;
uniform float uAspect;      // width / height
varying vec2 vUv;

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

vec3 skyLight(vec2 uv) {
  vec4 c = textureLod(tDiffuse, uv, 0.0);
  vec3 v = c.rgb * uExposure;
  float s = v.r + v.g + v.b;
  if (isnan(s) || isinf(s)) return vec3(0.0);
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
  // only the sky (alpha 0) feeds the shafts; screen edges are faded so nothing streaks in from outside
  vec2 e = min(uv, 1.0 - uv);
  float edge = smoothstep(0.0, 0.04, min(e.x, e.y));
  return min(v * k, vec3(24.0)) * (1.0 - clamp(c.a, 0.0, 1.0)) * edge;
}

void main() {
  vec2 d = uSun - vUv;
  // never march further than ~0.7 of the screen: off-screen suns still throw beams in from the edge
  float len = length(d * vec2(uAspect, 1.0));
  d *= min(1.0, 0.7 / max(len, 1e-4));
  vec2 stepv = d / float(TAPS);
  vec2 uv = vUv + stepv * ign(gl_FragCoord.xy);
  vec3 acc = vec3(0.0);
  float w = 1.0, wsum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    acc += skyLight(uv) * w;
    wsum += w;
    w *= DECAY;
    uv += stepv;
  }
  // longer beams for pixels close to the sun, fading with distance from it
  float fall = 1.0 / (1.0 + len * len * 16.0);
  gl_FragColor = vec4(acc / wsum * fall, 1.0);
}`;

export class RaysPass extends Pass {
  constructor({ size = 200, taps = 12 } = {}) {
    super();
    this.needsSwap = false;
    this.size = Math.max(32, size | 0);
    this.taps = Math.max(4, Math.min(32, taps | 0));
    this.sunUv = new THREE.Vector2(0.5, 0.5);
    this.strength = 0;
    this.exposure = 1;
    this.threshold = 1.0;
    this.width = 0;
    this.height = 0;
    this._rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    this._rt.texture.name = 'Rays';
    this._mat = new THREE.ShaderMaterial({
      name: 'PostfxRays',
      defines: { TAPS: this.taps, DECAY: (Math.pow(0.35, 1 / this.taps)).toFixed(5) },
      uniforms: {
        tDiffuse: { value: null }, uSun: { value: this.sunUv }, uExposure: { value: 1 }, uThreshold: { value: 1 }, uAspect: { value: 1 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    this._quad = new FullScreenQuad(this._mat);
    this._cleared = false;
  }

  get texture() { return this._rt.texture; }

  setSize(w, h) {
    const k = Math.min(0.5, this.size / Math.max(1, Math.min(w, h)));
    this.width = Math.max(1, Math.round(w * k));
    this.height = Math.max(1, Math.round(h * k));
    this._rt.setSize(this.width, this.height);
    this._mat.uniforms.uAspect.value = w / Math.max(1, h);
    this._cleared = false;
  }

  render(renderer, writeBuffer, readBuffer) {
    if (!(this.strength > 0.001)) {
      // keep a black texture for the final pass instead of stale beams
      if (!this._cleared) {
        renderer.getClearColor(_clear); const a = renderer.getClearAlpha();
        renderer.setRenderTarget(this._rt); renderer.setClearColor(0x000000, 1); renderer.clear(true, false, false);
        renderer.setClearColor(_clear, a);
        this._cleared = true;
      }
      return;
    }
    this._cleared = false;
    const u = this._mat.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.uExposure.value = this.exposure;
    u.uThreshold.value = this.threshold;
    renderer.setRenderTarget(this._rt);
    this._quad.render(renderer);
  }

  dispose() {
    this._rt.dispose();
    this._mat.dispose();
    // the FullScreenQuad geometry is shared by every pass in three/addons: never dispose it here
  }
}
