// HDR bloom pass used by fx/postfx.js. Same idea as three's UnrealBloomPass (bright-pass → mip chain of separable
// Gaussian blurs → weighted composite) rebuilt for phones:
//   - fixed-size chain (short screen side ≈ `size` px, never above half resolution) so the glow keeps its on-screen
//     radius whatever the device resolution / adaptive render scale is, and costs the same everywhere
//   - 4-tap pre-filter (covers the whole footprint → small emitters do not flicker), soft-knee threshold measured on
//     the EXPOSED max channel (saturated neon blooms, sun-lit white walls do not), firefly clamp, NaN/Inf rejection
//   - linear-sampled Gaussian kernels with baked weights (R fetches for a 2R-1 tap kernel), 3..5 mips
//   - no full-resolution blit: the composite stays in a small target that the final pass samples (`pass.texture`)
//
// API: new BloomPass({ size, mips })  ·  threshold, knee, radius (0 tight .. 1 wide), exposure, maxLuma, white (threshold
//      gain for desaturated emitters, wave 3 lighting pass)
//      texture (composite, already exposed)  ·  width/height/mips  ·  setSize(fullW, fullH)  ·  dispose()
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const PREFILTER_FRAG = /* glsl */`
uniform sampler2D tDiffuse;
uniform vec2 uOffset;       // quarter of a destination texel
uniform float uExposure;
uniform float uThreshold;
uniform float uKnee;
uniform float uMaxLuma;
uniform float uWhite;
varying vec2 vUv;

vec3 bright(vec2 uv) {
  vec3 c = texture2D(tDiffuse, uv).rgb;
  float s = c.r + c.g + c.b;
  if (isnan(s) || isinf(s)) return vec3(0.0);       // a broken material must not smear through the blur chain
  c = max(c, vec3(0.0)) * uExposure;
  float b = max(c.r, max(c.g, c.b));
  // white-ish emitters (sign boards, lit paper, white walls in the sun) need more energy to bloom than coloured light
  // (sodium / LED lamps, neon, tail lights): the threshold rises with min/max channel ratio
  float thr = uThreshold * (1.0 + uWhite * min(c.r, min(c.g, c.b)) / max(b, 1.0e-4));
  float soft = clamp(b - thr + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1.0e-4);
  float amount = min(max(soft, b - thr), uMaxLuma);
  return c * (amount / max(b, 1.0e-4));
}

void main() {
  vec3 sum = bright(vUv + vec2(-uOffset.x, -uOffset.y)) + bright(vUv + vec2(uOffset.x, -uOffset.y))
           + bright(vUv + vec2(-uOffset.x, uOffset.y)) + bright(vUv + uOffset);
  gl_FragColor = vec4(sum * 0.25, 1.0);
}`;

/** Separable Gaussian with bilinear tap pairs (R fetches for 2R-1 taps); weights and offsets are baked into the source. */
function blurFragment(radius) {
  // 3-sigma Gaussian, windowed to reach exactly zero at the kernel edge: a truncated tail shows up as a square
  // halo around very bright sources
  const sigma = radius / 3;
  const cut = Math.exp(-0.5 * radius * radius / (sigma * sigma));
  const g = [];
  let total = 0;
  for (let i = 0; i < radius; i++) { g[i] = Math.exp(-0.5 * i * i / (sigma * sigma)) - cut; total += i === 0 ? g[i] : 2 * g[i]; }
  let body = `  vec3 sum = texture2D(tInput, vUv).rgb * ${(g[0] / total).toFixed(6)};\n`;
  for (let i = 1; i < radius; i += 2) {
    const a = g[i], b = i + 1 < radius ? g[i + 1] : 0;
    const w = (a + b) / total;
    const o = (i * a + (i + 1) * b) / (a + b);
    body += `  sum += (texture2D(tInput, vUv + uDir * ${o.toFixed(6)}).rgb + texture2D(tInput, vUv - uDir * ${o.toFixed(6)}).rgb) * ${w.toFixed(6)};\n`;
  }
  return `uniform sampler2D tInput;\nuniform vec2 uDir;\nvarying vec2 vUv;\nvoid main() {\n${body}  gl_FragColor = vec4(sum, 1.0);\n}`;
}

function compositeFragment(mips) {
  let decl = '', sum = '';
  for (let i = 0; i < mips; i++) {
    decl += `uniform sampler2D tMip${i};\n`;
    sum += `${i ? ' + ' : ''}texture2D(tMip${i}, vUv).rgb * uWeights[${i}]`;
  }
  return `${decl}uniform float uWeights[${mips}];\nvarying vec2 vUv;\nvoid main() {\n  gl_FragColor = vec4(${sum}, 1.0);\n}`;
}

function makeMaterial(name, uniforms, fragmentShader) {
  return new THREE.ShaderMaterial({
    name, uniforms, vertexShader: VERT, fragmentShader,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });
}

function makeTarget(name) {
  const rt = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
  rt.texture.name = name;
  return rt;
}

export class BloomPass extends Pass {
  /** @param {{size?: number, mips?: number}} [opts]  size = short side of the first bloom level in pixels */
  constructor({ size = 224, mips = 3 } = {}) {
    super();
    this.needsSwap = false;
    this.size = Math.max(32, size | 0);
    this.mips = Math.min(5, Math.max(2, mips | 0));
    this.threshold = 1.3;     // exposed scene-referred value where bloom is fully on (the soft knee starts below it)
    this.knee = 0.4;
    this.radius = 0.2;
    this.exposure = 1;
    this.maxLuma = 24;
    this.white = 1.2;         // threshold × (1 + white · min/max channel): white boards bloom less than coloured lights
    this.width = 0;
    this.height = 0;
    this._radiusApplied = -1;
    this._weights = new Array(this.mips).fill(0);

    this._bright = makeTarget('Bloom.bright');
    this._h = [];
    this._v = [];
    this._blur = [];
    this._dirH = [];
    this._dirV = [];
    for (let i = 0; i < this.mips; i++) {
      this._h.push(makeTarget(`Bloom.h${i}`));
      this._v.push(makeTarget(`Bloom.v${i}`));
      this._dirH.push(new THREE.Vector2());
      this._dirV.push(new THREE.Vector2());
      this._blur.push(makeMaterial(`BloomBlur${i}`, { tInput: { value: null }, uDir: { value: this._dirH[i] } }, blurFragment(3 + 2 * i)));
    }
    this._prefilter = makeMaterial('BloomPrefilter', {
      tDiffuse: { value: null }, uOffset: { value: new THREE.Vector2() },
      uExposure: { value: 1 }, uThreshold: { value: 1 }, uKnee: { value: 0.5 }, uMaxLuma: { value: 24 }, uWhite: { value: 1.2 },
    }, PREFILTER_FRAG);
    const cu = { uWeights: { value: this._weights } };
    for (let i = 0; i < this.mips; i++) cu[`tMip${i}`] = { value: this._v[i].texture };
    this._composite = makeMaterial('BloomComposite', cu, compositeFragment(this.mips));
    this._quad = new FullScreenQuad(this._prefilter);
  }

  /** Composite bloom (linear, already multiplied by exposure). Valid after render(). */
  get texture() { return this._h[0].texture; }

  /** @param {number} width full-resolution input width  @param {number} height */
  setSize(width, height) {
    const short = Math.max(1, Math.min(width, height));
    const scale = Math.min(0.5, this.size / short);
    let w = Math.max(8, Math.round(width * scale));
    let h = Math.max(8, Math.round(height * scale));
    this.width = w; this.height = h;
    this._bright.setSize(w, h);
    this._prefilter.uniforms.uOffset.value.set(0.25 / w, 0.25 / h);
    for (let i = 0; i < this.mips; i++) {
      this._h[i].setSize(w, h);
      this._v[i].setSize(w, h);
      this._dirH[i].set(1 / w, 0);
      this._dirV[i].set(0, 1 / h);
      w = Math.max(2, Math.round(w / 2));
      h = Math.max(2, Math.round(h / 2));
    }
  }

  _updateWeights() {
    const n = this.mips, r = Math.min(1, Math.max(0, this.radius));
    let total = 0;
    for (let i = 0; i < n; i++) {
      const f = 1 - 0.8 * (i / (n - 1));
      const w = f + (1.2 - 2 * f) * r;
      this._weights[i] = w; total += w;
    }
    for (let i = 0; i < n; i++) this._weights[i] /= total;
    this._radiusApplied = this.radius;
  }

  render(renderer, writeBuffer, readBuffer) {
    if (this._radiusApplied !== this.radius) this._updateWeights();
    const quad = this._quad;
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1. bright-pass + downsample
    const pu = this._prefilter.uniforms;
    pu.tDiffuse.value = readBuffer.texture;
    pu.uExposure.value = this.exposure;
    pu.uThreshold.value = this.threshold;
    pu.uKnee.value = Math.max(1e-3, Math.min(this.knee, this.threshold));
    pu.uMaxLuma.value = this.maxLuma;
    pu.uWhite.value = this.white;
    quad.material = this._prefilter;
    renderer.setRenderTarget(this._bright);
    renderer.clear(true, false, false);     // every draw covers the target; the clear only spares tile GPUs a load
    quad.render(renderer);

    // 2. blur chain, each level reads the previous (already blurred) one at half its size
    let input = this._bright;
    for (let i = 0; i < this.mips; i++) {
      const m = this._blur[i];
      quad.material = m;
      m.uniforms.tInput.value = input.texture;
      m.uniforms.uDir.value = this._dirH[i];
      renderer.setRenderTarget(this._h[i]);
      renderer.clear(true, false, false);
      quad.render(renderer);
      m.uniforms.tInput.value = this._h[i].texture;
      m.uniforms.uDir.value = this._dirV[i];
      renderer.setRenderTarget(this._v[i]);
      renderer.clear(true, false, false);
      quad.render(renderer);
      input = this._v[i];
    }

    // 3. weighted sum of all levels into the (now free) first horizontal target
    quad.material = this._composite;
    renderer.setRenderTarget(this._h[0]);
    renderer.clear(true, false, false);
    quad.render(renderer);

    pu.tDiffuse.value = null;
    renderer.autoClear = oldAutoClear;
  }

  dispose() {
    this._bright.dispose();
    for (let i = 0; i < this.mips; i++) { this._h[i].dispose(); this._v[i].dispose(); this._blur[i].dispose(); }
    this._prefilter.dispose();
    this._composite.dispose();
    // the fullscreen triangle geometry is shared by every pass in three/addons: it must stay alive
  }
}
