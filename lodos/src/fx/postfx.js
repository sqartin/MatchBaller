// postfx — the final image pipeline. See ARCHITECTURE.md ("postfx").
//
// quality.postfx = true  → EffectComposer on HalfFloat targets (MSAA when quality.antialias):
//     RenderPass → BloomPass (fx/postfxBloom.js, only when quality.bloom) → ONE full-resolution pass
//     (fx/postfxShader.js: FXAA when quality.fxaa, speed blur + fringe, bloom, exposure, ACES, grade, vignette,
//     damage, sRGB, grain). renderer.toneMapping is NoToneMapping only while the composer draws.
// quality.postfx = false → renderer.render() with the renderer's own ACES; damage / speed become CSS vignettes in
//     #ui-root and saturation a CSS filter on the canvas, so gameplay feedback survives on low-end phones.
// The adaptive resolution governor (fx/postfxGovernor.js) is sampled from render().
//
// Contract: render(realDt), setDamage(0..1), setSpeed(0..1), setSaturation(0..1.2), setExposure(v) — all smoothed.
// Beyond the contract:
//   setDamage(v)   is a level that releases itself: it fades out ~0.3 s after the last call. Call it once for a hit
//                  flash, or every frame (e.g. with 1 - health / maxHealth) for a sustained pulsing vignette.
//   setSpeed / setSaturation / setExposure are persistent levels (set them back yourself).
//   tune({ bloom, bloomThreshold, bloomWhite (threshold gain for white / desaturated emitters), bloomKnee, bloomRadius, nightBloom, vignette, contrast, tint, grain, saturation })
//                  look parameters (partial update). Bloom threshold is in EXPOSED scene units: anything a material
//                  outputs above ~1.3 / exposure on its brightest channel glows (emissiveIntensity ≥ 2 does).
//   snap()         jump the smoothed values to their targets (hard cuts: respawn, cutscene start)
//   state          live smoothed values { damage, speed, saturation, exposure } (read only)
//   info           { mode: 'composer' | 'direct', bloom, fxaa, msaa, width, height, bloomWidth, bloomHeight, bloomMips }
//   governor       adaptive resolution governor (see fx/postfxGovernor.js)
//   dispose()
// Optional preset fields honoured when present: quality.bloomSize (px, short side), quality.bloomMips (2..5),
//   quality.godRays (bool; default: on for every composer tier, taps per tier below), quality.lensFx (bool: chromatic
//   aberration; default high / ultra), quality.sharpen (0..1.5 extra sharpening; default by tier + render scale).
// Wave 3 look: light shafts toward the sun (fx/postfxRays.js, at bloom resolution, sky-masked through the dome's alpha),
//   a filmic grade per time of day / weather (fx/postfxGrade.js), FXAA-tap sharpening when the internal resolution is
//   below the display's (render scale < 1, phones), lateral chromatic aberration on high / ultra.
//   tune() also takes { rays (0..3 shaft gain), raysThreshold, sharpen (-1 = automatic, 0..1.5), ca (0..0.02),
//   grade (0 neutral .. 1 full time-of-day grade), ao (0..1 SSAO strength, high / ultra) }.
//   Screen-space ambient occlusion (fx/postfxAO.js) on high / ultra (quality.ssao overrides): the scene target then
//   carries a DepthTexture.
//   info gains { rays, raysWidth, raysHeight, ca, ao }.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { clamp, clamp01, damp, smoothstep } from '../core/util.js';
import { injectCSS } from '../ui/theme.js';
import { BloomPass } from './postfxBloom.js';
import { createFinalMaterial } from './postfxShader.js';
import { createGovernor } from './postfxGovernor.js';
import { RaysPass } from './postfxRays.js';
import { createGrade } from './postfxGrade.js';
import { AOPass } from './postfxAO.js';

/** Chain detail per preset: nothing here is defined by config.QUALITY. */
const TIERS = {
  low: { bloomSize: 160, bloomMips: 3, speedTaps: 4, raysSize: 96, raysTaps: 8, ca: false, sharpen: 0.35, aoTaps: 0 },
  medium: { bloomSize: 224, bloomMips: 4, speedTaps: 5, raysSize: 120, raysTaps: 10, ca: false, sharpen: 0.3, aoTaps: 0 },
  high: { bloomSize: 320, bloomMips: 5, speedTaps: 7, raysSize: 200, raysTaps: 16, ca: true, sharpen: 0.12, aoTaps: 8 },
  ultra: { bloomSize: 432, bloomMips: 5, speedTaps: 9, raysSize: 270, raysTaps: 22, ca: true, sharpen: 0.08, aoTaps: 12 },
};
const LOOK_LIMITS = {
  bloom: [0, 3], bloomThreshold: [0.2, 8], bloomWhite: [0, 4], bloomKnee: [0.01, 4], bloomRadius: [0, 1], nightBloom: [0, 2],
  vignette: [0, 1], contrast: [0, 0.6], tint: [0, 1], grain: [0, 0.08], saturation: [0, 1.5],
  rays: [0, 3], raysThreshold: [0.1, 8], sharpen: [-1, 1.5], ca: [0, 0.02], grade: [0, 1], ao: [0, 1],
};
const DAMAGE_HOLD = 0.3;       // s a damage level stays up without being re-asserted
const LAYER_ID = 'postfx-layer';
const CSS_ID = 'postfx-css';
const CSS = `
#${LAYER_ID} { position: absolute; inset: 0; z-index: 1; pointer-events: none; overflow: hidden; contain: strict; }
#${LAYER_ID} > div { position: absolute; inset: 0; display: none; opacity: 0; will-change: opacity; }
#${LAYER_ID} > .postfx-damage { background: radial-gradient(ellipse at center, rgba(140, 4, 8, 0) 34%, rgba(150, 6, 10, 0.4) 68%, rgba(176, 8, 12, 0.9) 100%); }
#${LAYER_ID} > .postfx-speed { background: radial-gradient(ellipse at center, rgba(6, 17, 27, 0) 48%, rgba(6, 17, 27, 0.26) 76%, rgba(6, 17, 27, 0.62) 100%); }
`;

const _size = new THREE.Vector2();
const _sun = new THREE.Vector3();

export function createPostfx(game) {
  const look = {
    bloom: 0.85, bloomThreshold: 1.3, bloomWhite: 1.2, bloomKnee: 0.4, bloomRadius: 0.2, nightBloom: 0.5,
    vignette: 0.26, contrast: 0.1, tint: 1, grain: 0.009, saturation: 1.05,
    rays: 0.35, raysThreshold: 2.4, sharpen: -1, ca: 0.002, grade: 1, ao: 0.7,
  };
  const grade = createGrade();
  let tierSharpen = 0;
  const target = { damage: 0, speed: 0, saturation: 1, exposure: 1 };
  const cur = { damage: 0, speed: 0, saturation: 1, exposure: 1 };
  const info = { mode: 'direct', bloom: false, fxaa: false, msaa: 0, width: 0, height: 0, bloomWidth: 0, bloomHeight: 0, bloomMips: 0, rays: false, raysWidth: 0, raysHeight: 0, ca: false, ao: false };
  const governor = createGovernor(game);

  let composer = null, renderPass = null, bloomPass = null, raysPass = null, aoPass = null, finalPass = null, finalMat = null;
  let built = false, wired = false, sizeDirty = true;
  let damageHold = 0, time = 0, frame = 0;
  let calm = false;                 // prefers-reduced-motion: no pulsing
  const offs = [];
  // CSS fallback (direct path)
  let layer = null, damageEl = null, speedEl = null;
  let damageShown = -1, speedShown = -1, filterShown = '';

  const finite = (v, fallback) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : fallback);
  function approach(a, b, lambda, dt) {
    const v = damp(a, b, lambda, dt);
    return Math.abs(b - v) < 5e-4 ? b : v;
  }

  // ---------------------------------------------------------------- build / teardown
  /** @param {boolean} [abandon] true after a context loss: the GL objects are already gone, deleting them would only spam warnings */
  function teardown(abandon) {
    if (composer && !abandon) {
      // dispose materials and targets one by one: Pass.dispose() would also drop the fullscreen triangle that
      // every pass in three/addons shares
      finalMat.dispose();
      if (bloomPass) bloomPass.dispose();
      if (raysPass) raysPass.dispose();
      if (aoPass) aoPass.dispose();
      if (composer.renderTarget1.depthTexture) composer.renderTarget1.depthTexture.dispose();
      if (composer.renderTarget2.depthTexture) composer.renderTarget2.depthTexture.dispose();
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
      composer.copyPass.material.dispose();
    }
    composer = renderPass = bloomPass = raysPass = aoPass = finalPass = finalMat = null;
  }

  function build(abandon) {
    teardown(abandon);
    built = true;
    const r = game.renderer, q = game.quality || {};
    const hdr = r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float');
    info.mode = 'direct'; info.bloom = false; info.fxaa = false; info.msaa = 0; info.bloomWidth = info.bloomHeight = info.bloomMips = 0;
    info.rays = false; info.raysWidth = info.raysHeight = 0; info.ca = false; info.ao = false;
    if (q.postfx && hdr) {
      const tier = TIERS[q.name] || TIERS.medium;
      const webgl2 = typeof WebGL2RenderingContext !== 'undefined' && r.getContext() instanceof WebGL2RenderingContext;
      const samples = q.antialias && webgl2 ? Math.min(4, r.capabilities.maxSamples | 0) : 0;
      r.getDrawingBufferSize(_size);
      const rt = new THREE.WebGLRenderTarget(Math.max(1, _size.x), Math.max(1, _size.y), {
        type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: false, samples,
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
      });
      rt.texture.name = 'Postfx.scene';
      const aoTaps = q.ssao !== undefined ? (q.ssao ? tier.aoTaps || 8 : 0) : tier.aoTaps;
      if (aoTaps > 0 && webgl2) {
        rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height);
        rt.depthTexture.type = THREE.UnsignedIntType;
        rt.depthTexture.name = 'Postfx.depth';
      }
      composer = new EffectComposer(r, rt);
      composer.setPixelRatio(1);                    // sizes are handled in drawing-buffer pixels
      renderPass = new RenderPass(game.scene, game.camera);
      composer.addPass(renderPass);
      if (q.bloom) {
        bloomPass = new BloomPass({ size: finite(q.bloomSize, tier.bloomSize), mips: finite(q.bloomMips, tier.bloomMips) });
        composer.addPass(bloomPass);
      }
      if (rt.depthTexture) {
        aoPass = new AOPass({ taps: aoTaps, radius: 1.3 });
        composer.addPass(aoPass);
      }
      if (q.godRays !== undefined ? !!q.godRays : true) {
        raysPass = new RaysPass({ size: tier.raysSize, taps: tier.raysTaps });
        composer.addPass(raysPass);
      }
      const ca = q.lensFx !== undefined ? !!q.lensFx : tier.ca;
      tierSharpen = finite(q.sharpen, tier.sharpen);
      finalMat = createFinalMaterial({ fxaa: !!q.fxaa, bloom: !!bloomPass, speedTaps: tier.speedTaps, rays: !!raysPass, ca, ao: !!aoPass });
      finalPass = new ShaderPass(finalMat);
      composer.addPass(finalPass);
      if (bloomPass) finalMat.uniforms.tBloom.value = bloomPass.texture;
      if (raysPass) finalMat.uniforms.tRays.value = raysPass.texture;
      if (aoPass) finalMat.uniforms.tAO.value = aoPass.texture;
      info.rays = !!raysPass; info.ca = ca; info.ao = !!aoPass;
      info.mode = 'composer'; info.bloom = !!bloomPass; info.fxaa = !!q.fxaa; info.msaa = samples;
      info.bloomMips = bloomPass ? bloomPass.mips : 0;
      hideFallback();
    }
    sizeDirty = true;
  }

  function applySize() {
    sizeDirty = false;
    game.renderer.getDrawingBufferSize(_size);
    const w = Math.max(1, _size.x), h = Math.max(1, _size.y);
    info.width = w; info.height = h;
    if (!composer) return;
    composer.setSize(w, h);
    finalMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    if (bloomPass) { info.bloomWidth = bloomPass.width; info.bloomHeight = bloomPass.height; }
    if (raysPass) { info.raysWidth = raysPass.width; info.raysHeight = raysPass.height; }
  }

  /** Screen uv of the sun + how much of it should shaft (0 when behind the camera / far off screen). */
  function sunOnScreen(sky) {
    const cam = game.camera, sv = sky && !sky.isStub ? sky.sunVector : null;
    if (!sv || !(sv.y > -0.05)) return 0;
    const e = cam.matrixWorld.elements;
    const facing = -(e[8] * sv.x + e[9] * sv.y + e[10] * sv.z);       // cos between view direction and the sun
    if (facing < 0.05) return 0;
    _sun.copy(cam.position).addScaledVector(sv, 1000).project(cam);
    if (!(Math.abs(_sun.x) < 50 && Math.abs(_sun.y) < 50)) return 0;
    raysPass.sunUv.set(_sun.x * 0.5 + 0.5, _sun.y * 0.5 + 0.5);
    const off = Math.max(Math.abs(_sun.x), Math.abs(_sun.y));            // 1 = at the screen edge
    return smoothstep(0.2, 0.6, facing) * (1 - smoothstep(0.9, 1.5, off));
  }

  function wire() {
    if (wired) return;
    wired = true;
    const ev = game.events;
    offs.push(ev.on('resize', () => { sizeDirty = true; governor.hold(0.5); }));
    offs.push(ev.on('quality:changed', () => { build(); governor.reset(); }));
    offs.push(ev.on('settings:changed', (e) => { if (e && e.key === 'adaptiveResolution') governor.setEnabled(!!e.value); }));
    offs.push(ev.on('app:contextrestored', () => { build(true); governor.reset(); }));
    offs.push(ev.on('app:visibility', () => governor.hold(1)));
    try { calm = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { calm = false; }
  }

  // ---------------------------------------------------------------- CSS fallback (direct path)
  function ensureFallback() {
    if (layer || !game.uiRoot) return;
    injectCSS(CSS_ID, CSS);
    layer = document.createElement('div');
    layer.id = LAYER_ID;
    layer.setAttribute('aria-hidden', 'true');
    damageEl = document.createElement('div'); damageEl.className = 'postfx-damage';
    speedEl = document.createElement('div'); speedEl.className = 'postfx-speed';
    layer.append(speedEl, damageEl);
    game.uiRoot.prepend(layer);
    damageShown = speedShown = 0;
  }

  function setLayer(el, shown, value) {
    const v = Math.round(clamp01(value) * 50) / 50;
    if (v === shown) return shown;
    if (v <= 0) el.style.display = 'none';
    else { if (shown <= 0) el.style.display = 'block'; el.style.opacity = String(v); }
    return v;
  }

  function setCanvasFilter(saturation) {
    const s = Math.round(saturation * 25) / 25;
    const f = s === 1 ? '' : `saturate(${s})`;
    if (f === filterShown) return;
    filterShown = f;
    if (game.canvas) game.canvas.style.filter = f;
  }

  function hideFallback() {
    if (layer) { damageShown = setLayer(damageEl, damageShown, 0); speedShown = setLayer(speedEl, speedShown, 0); }
    setCanvasFilter(1);
  }

  // ---------------------------------------------------------------- per frame
  function step(dt) {
    time += dt;
    frame = (frame + 1) & 1023;
    if (damageHold > 0) damageHold -= dt;
    else if (target.damage > 0) { target.damage = damp(target.damage, 0, 3, dt); if (target.damage < 0.004) target.damage = 0; }
    cur.damage = approach(cur.damage, target.damage, target.damage > cur.damage ? 24 : 5, dt);
    cur.speed = approach(cur.speed, target.speed, 5, dt);
    cur.saturation = approach(cur.saturation, target.saturation, 3.5, dt);
    cur.exposure = approach(cur.exposure, target.exposure, 3, dt);
  }

  function damagePulse() {
    if (calm) return 0.9;
    const s = 0.5 + 0.5 * Math.sin(time * 9.4);
    return 0.76 + 0.24 * s * s;
  }

  function nightFactor() {
    const sky = game.sky;
    const n = sky && !sky.isStub ? sky.nightFactor : 0;
    return typeof n === 'number' && n === n ? clamp01(n) : 0;
  }

  function renderComposer(r, dt) {
    const u = finalMat.uniforms;
    if (!(dt > 0 && dt < 1)) dt = 1 / 60;
    const base = r.toneMappingExposure;
    const exposure = (base > 0 && base < 1e6 ? base : 1) * cur.exposure;
    u.uExposure.value = exposure;
    u.uSaturation.value = cur.saturation * look.saturation;
    u.uDamage.value = cur.damage * damagePulse();
    u.uSpeed.value = cur.speed;
    grade.update(game.sky, dt);
    const gk = look.grade;
    u.uContrast.value = clamp(look.contrast + grade.contrast * gk, 0, 0.6);
    u.uGain.value.set(1, 1, 1).lerp(grade.gain, gk);
    u.uLift.value.copy(grade.lift).multiplyScalar(gk);
    u.uGradeSat.value = 1 + (grade.saturation - 1) * gk;
    // sharpen what the render scale (quality preset × adaptive governor) blurs away; never on a full-res desktop frame
    const scale = clamp(finite((game.quality && game.quality.renderScale) || 1, 1) * finite(game.renderScale, 1), 0.3, 1);
    u.uSharpen.value = look.sharpen >= 0 ? look.sharpen : Math.min(1.2, tierSharpen + (1 - scale) * 1.6);
    u.uCA.value = look.ca;
    if (aoPass) {
      aoPass.camera = game.camera;
      aoPass.strength = look.ao;
      u.uAO.value = look.ao;
    }
    if (raysPass) {
      const k = look.rays * grade.rays * sunOnScreen(game.sky);
      raysPass.strength = k;
      raysPass.exposure = exposure;
      raysPass.threshold = look.raysThreshold;
      u.uRays.value = k;
    }
    u.uTint.value = look.tint;
    u.uVignette.value = look.vignette;
    u.uGrain.value = look.grain;
    u.uSeed.value.set(((frame * 0.754877666) % 1) * 113, ((frame * 0.569840291) % 1) * 127);
    if (bloomPass) {
      const on = look.bloom > 0.002;
      bloomPass.enabled = on;
      bloomPass.exposure = exposure;
      bloomPass.threshold = look.bloomThreshold;
      bloomPass.white = look.bloomWhite;
      bloomPass.knee = look.bloomKnee;
      bloomPass.radius = look.bloomRadius;
      u.uBloom.value = on ? look.bloom * (1 + look.nightBloom * nightFactor()) : 0;
    }
    renderPass.scene = game.scene;
    renderPass.camera = game.camera;
    // the final pass tone-maps and encodes itself: keep the renderer from doing either a second time
    const toneMapping = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    try { composer.render(dt); } finally { r.toneMapping = toneMapping; }
  }

  function renderDirect(r) {
    const base = r.toneMappingExposure;
    if (cur.exposure !== 1 && base > 0 && base < 1e6) r.toneMappingExposure = base * cur.exposure;
    try {
      r.setRenderTarget(null);
      r.render(game.scene, game.camera);
    } finally { r.toneMappingExposure = base; }
    const active = cur.damage > 0 || cur.speed > 0;
    if (active) ensureFallback();
    if (layer) {
      damageShown = setLayer(damageEl, damageShown, cur.damage * damagePulse());
      speedShown = setLayer(speedEl, speedShown, cur.speed * 0.85);
    }
    setCanvasFilter(cur.saturation);
  }

  const postfx = {
    name: 'postfx',
    governor,
    state: cur,
    info,

    init() {
      wire();
      build();
    },

    /** Draw one frame. realDt = real seconds since the previous frame (drives smoothing and the governor). */
    render(realDt) {
      if (!wired) wire();
      if (!built) build();
      const r = game.renderer;
      governor.sample(realDt);
      step(realDt > 0 && realDt < 1 ? Math.min(realDt, 0.1) : 1 / 60);
      if (sizeDirty) applySize();
      if (composer) renderComposer(r, realDt > 0 ? realDt : 1 / 60);
      else renderDirect(r);
    },

    /** Red pulsing damage vignette, 0..1. Releases itself ~0.3 s after the last call. */
    setDamage(v) {
      target.damage = clamp01(finite(v, 0));
      damageHold = DAMAGE_HOLD;
    },

    /** Speed effect, 0..1: radial blur + chromatic fringe toward the screen edges. */
    setSpeed(v) { target.speed = clamp01(finite(v, 0)); },

    /** Colour saturation, 0 (grey) .. 1 (neutral) .. 1.2; 'wasted' uses 0.1. */
    setSaturation(v) { target.saturation = clamp(finite(v, 1), 0, 1.5); },

    /** Exposure multiplier on top of renderer.toneMappingExposure (owned by sky). */
    setExposure(v) { target.exposure = clamp(finite(v, 1), 0.05, 8); },

    /** Jump every smoothed value to its target: use on hard cuts (respawn, cutscene start) to avoid a visible fade. */
    snap() {
      cur.damage = target.damage; cur.speed = target.speed; cur.saturation = target.saturation; cur.exposure = target.exposure;
    },

    /** Partial update of the look parameters (see header). Unknown keys and non-numbers are ignored. */
    tune(params) {
      if (!params) return look;
      for (const key in LOOK_LIMITS) {
        const v = params[key];
        if (typeof v === 'number' && v === v) look[key] = clamp(v, LOOK_LIMITS[key][0], LOOK_LIMITS[key][1]);
      }
      return look;
    },

    dispose() {
      for (let i = 0; i < offs.length; i++) offs[i]();
      offs.length = 0;
      wired = false;
      teardown();
      built = false;
      setCanvasFilter(1);
      if (layer) { layer.remove(); layer = damageEl = speedEl = null; }
      const st = document.getElementById(CSS_ID);
      if (st) st.remove();
      info.mode = 'direct'; info.bloom = false; info.fxaa = false; info.msaa = 0;
    },
  };
  return postfx;
}
