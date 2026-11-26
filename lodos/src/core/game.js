// Core orchestrator: renderer, scene, main loop, system registry, settings, quality.
// Systems plug in through src/systems.js. See ARCHITECTURE.md for the contract.
// Mobile performance (wave 3), additions to the API:
//   game.gpuInfo                  unmasked GPU renderer string ('' when the browser hides it)
//   game.autoQuality              true while settings.quality === 'auto' (the governor may change the preset)
//   game.setAutoQuality(name)     governor entry: switch the preset WITHOUT leaving 'auto' and persist it as
//                                 settings.autoQuality (next launch starts there). Ignored unless quality is 'auto'.
//   game.deviceQuality            the preset detectQualityName() picked for this device (governor's ceiling on phones)
//   quality.maxPixels caps the drawing buffer; quality.maxSubsteps caps fixed steps per frame.
//   After init() the decoded source images of the photographic texture sets are released (assets.releaseTextures).
import * as THREE from 'three';
import { Events } from './events.js';
import { Save } from './save.js';
import { RNG } from './rng.js';
import { createAssets } from './assets.js';
import { createProfiler } from './profiler.js';
import {
  QUALITY, QUALITY_ORDER, DEFAULT_SETTINGS, FIXED_DT, MAX_SUBSTEPS, SAVE_KEY, SETTINGS_KEY, VERSION, detectQualityName,
} from './config.js';

const HOOKS = ['fixedUpdate', 'update', 'lateUpdate', 'frameUpdate'];

export class Game {
  /**
   * @param {{canvas: HTMLCanvasElement, uiRoot: HTMLElement, root?: HTMLElement}} opts
   */
  constructor({ canvas, uiRoot, root }) {
    this.version = VERSION;
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.root = root || canvas.parentElement || document.body;
    this.events = new Events();
    this.save = new Save(SAVE_KEY);
    this._settingsStore = new Save(SETTINGS_KEY);
    this.settings = { ...DEFAULT_SETTINGS, ...this._settingsStore.data };
    this.rng = new RNG((Date.now() ^ 0x5f3759df) >>> 0);

    const ua = navigator.userAgent || '';
    this.isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
    this.isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Mac/i.test(ua));

    this.time = { elapsed: 0, realElapsed: 0, dt: 0, realDt: 0, frame: 0, scale: 1, alpha: 0 };
    this.mode = 'boot';      // 'boot' | 'menu' | 'play' | 'cutscene'
    this.paused = false;
    this.ready = false;
    this.errors = [];        // runtime errors caught in system hooks (tests assert this stays empty)
    this.systems = [];
    this._hooks = { fixedUpdate: [], update: [], lateUpdate: [], frameUpdate: [] };
    this._acc = 0;
    this._last = 0;
    this._raf = 0;
    this._errSeen = new Set();
    this.renderScale = 1;    // adaptive multiplier on top of quality.renderScale (owned by fx/postfx perf governor)
    this.stats = { fps: 60, frameMs: 16.7, drawCalls: 0, triangles: 0 };
    this._fpsAcc = 0; this._fpsN = 0;
    this.profiler = createProfiler(); // per-system CPU ms (core/profiler.js), off unless enabled

    this._createRenderer();
    this.gpuInfo = this._gpuString();
    this.deviceQuality = detectQualityName(this.gpuInfo);
    this.quality = this._resolveQuality();
    this._applyRendererQuality();
    this.assets = createAssets(this); // photographic textures / skies / models (assets/manifest.json), optional

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a1a26);
    this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 2500);
    this.camera.position.set(0, 6, -14);
    this.camera.lookAt(0, 1, 0);
    this.scene.add(this.camera);
    this.viewport = { width: 1, height: 1, aspect: 1, pixelRatio: 1 };

    this._frameBound = (t) => this._frame(t);
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', () => {
      this._last = 0;
      this.events.emit('app:visibility', { hidden: document.hidden });
    });
    // Host shell (Android app): activity pause / resume / hardware back button
    window.addEventListener('lodos:host', (e) => {
      const what = e && e.detail;
      if (what === 'pause') this.events.emit('app:visibility', { hidden: true });
      else if (what === 'resume') { this._last = 0; this.events.emit('app:visibility', { hidden: false }); }
      else if (what === 'back') this.events.emit('app:back');
    });
    this.resize();
  }

  // ---------------------------------------------------------------- renderer / quality
  _resolveQuality() {
    let name = this.settings.quality;
    if (!QUALITY[name]) name = QUALITY[this.settings.autoQuality] ? this.settings.autoQuality : (this.deviceQuality || detectQualityName(this.gpuInfo));
    const q = { ...QUALITY[name] };
    // user view distance (settings "Görüş mesafesi"): full fog at v metres, nothing drawn beyond (q.viewCap)
    const v = Number(this.settings.viewDistance);
    if (v > 0) {
      q.drawDistance = Math.max(20, v);
      q.detailDistance = Math.min(q.detailDistance, Math.max(15, Math.round(v * 0.6)));
      q.viewCap = true;
      // nothing beyond the fog is seen: fewer cars / people / parked cars to simulate (CPU), fewer particles
      const k = v <= 60 ? 0.35 : v <= 150 ? 0.6 : v <= 250 ? 0.8 : 1;
      if (k < 1) {
        for (const f of ['trafficMax', 'parkedMax', 'pedsMax']) q[f] = Math.max(2, Math.round(q[f] * k));
        q.particlesMax = Math.round(q.particlesMax * Math.max(0.5, k));
      }
    }
    return q;
  }

  get autoQuality() { return !QUALITY[this.settings.quality]; }

  /** Governor entry (fx/postfxGovernor.js): change the preset while staying on 'auto'; persisted for the next launch. */
  setAutoQuality(name) {
    if (!QUALITY[name] || !this.autoQuality) return false;
    if (this.settings.autoQuality !== name) { this.settings.autoQuality = name; this._settingsStore.set('autoQuality', name); }
    if (this.quality && this.quality.name === name) return false;
    this.setQuality('auto');
    this.events.emit('settings:changed', { key: 'autoQuality', value: name });
    return true;
  }

  _gpuString() {
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
    } catch (e) { return ''; }
  }

  _applyRendererQuality() {
    const q = this.quality, r = this.renderer;
    r.shadowMap.enabled = !!q.shadows;
    // soft PCF costs 4x the taps of plain PCF: phones get the plain one (the atmosphere chunk softens the edge anyway)
    r.shadowMap.type = this.isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    r.shadowMap.needsUpdate = true;
  }

  _createRenderer() {
    // antialias is fixed at context creation; no preset uses the default framebuffer's MSAA (the composer tiers
    // resolve their own), so the context is created before the preset is known (the GPU string feeds detection)
    const r = new THREE.WebGLRenderer({
      canvas: this.canvas, antialias: false, alpha: false, stencil: false, depth: true,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = false;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.info.autoReset = false;
    this.renderer = r;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.events.emit('app:contextlost');
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.events.emit('app:contextrestored');
    });
  }

  /** Change a setting, persist it, notify listeners. */
  setSetting(key, value) {
    if (this.settings[key] === value) return;
    // choosing "Otomatik" again restarts from the device default (forget what the governor settled on)
    if (key === 'quality' && value === 'auto' && this.settings.autoQuality) { this.settings.autoQuality = ''; this._settingsStore.set('autoQuality', ''); }
    this.settings[key] = value;
    this._settingsStore.set(key, value);
    if (key === 'quality') this.setQuality(value);
    if (key === 'viewDistance') this.setQuality(this.settings.quality);
    this.events.emit('settings:changed', { key, value });
  }

  /** Apply a quality preset ('auto' resolves by device). Emits 'quality:changed'. */
  setQuality(name) {
    this.settings.quality = name;
    this.quality = this._resolveQuality();
    this._applyRendererQuality();
    this.renderScale = 1;
    this.resize();
    this.events.emit('quality:changed', this.quality);
  }

  /** Adaptive resolution multiplier (0.5..1), applied on top of the preset. */
  setRenderScale(s) {
    s = Math.max(0.5, Math.min(1, s));
    if (Math.abs(s - this.renderScale) < 0.01) return;
    this.renderScale = s;
    this.resize();
  }

  resize() {
    const el = this.root;
    const w = Math.max(1, Math.floor(el.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.floor(el.clientHeight || window.innerHeight));
    const q = this.quality;
    let pr = Math.min(window.devicePixelRatio || 1, q.pixelRatioMax) * q.renderScale * this.renderScale;
    // hard pixel budget (big tablets, 3x phones on medium+): never shade more than quality.maxPixels per frame
    if (q.maxPixels > 0 && w * h * pr * pr > q.maxPixels) pr = Math.sqrt(q.maxPixels / (w * h));
    const v = this.viewport;
    v.width = w; v.height = h; v.aspect = w / h; v.pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = v.aspect;
    this.camera.updateProjectionMatrix();
    this.events.emit('resize', v);
  }

  // ---------------------------------------------------------------- systems
  /** Register a system under game[name]. Order of registration = order of update. */
  addSystem(name, sys) {
    if (!sys) return;
    this[name] = sys;
    if (!sys.name) { try { sys.name = name; } catch (e) { /* frozen */ } }
    this.systems.push(sys);
    for (const h of HOOKS) if (typeof sys[h] === 'function') this._hooks[h].push(sys);
  }

  /** Call init() of every system in order. Reports progress through 'loading:progress'. */
  async init() {
    const tA = performance.now();
    await this.assets.ready;
    this.profiler.initMs.assets = Math.round(performance.now() - tA);
    const n = this.systems.length;
    for (let i = 0; i < n; i++) {
      const sys = this.systems[i];
      this.events.emit('loading:progress', { progress: i / n, label: sys.name });
      if (typeof sys.init === 'function') {
        const t0 = performance.now();
        try { await sys.init(); } catch (err) { this._report(sys.name, 'init', err); }
        this.profiler.initMs[sys.name] = Math.round(performance.now() - t0);
      }
      // yield so the loading bar can paint
      if (i % 2 === 1) await new Promise((res) => setTimeout(res, 0));
    }
    this.events.emit('loading:progress', { progress: 1, label: '' });
    // the texture arrays (terrain / buildings) are built: drop the decoded source photos (tens of MB on a phone)
    try { if (this.assets && typeof this.assets.releaseTextures === 'function') this.assets.releaseTextures(); } catch (e) { /* optional */ }
    this.ready = true;
    this.events.emit('game:ready');
  }

  _report(sysName, hook, err) {
    const key = `${sysName}.${hook}:${err && err.message}`;
    if (this._errSeen.has(key)) return;
    this._errSeen.add(key);
    this.errors.push({ system: sysName, hook, message: String(err && err.message), stack: String(err && err.stack) });
    console.error(`[game] ${sysName}.${hook} failed:`, err);
  }

  _call(hook, arg) {
    const list = this._hooks[hook];
    if (this.profiler.enabled) { this._callProf(hook, list, arg); return; }
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      try { s[hook](arg); } catch (err) { this._report(s.name, hook, err); }
    }
  }

  _callProf(hook, list, arg) {
    const prof = this.profiler;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const t0 = performance.now();
      try { s[hook](arg); } catch (err) { this._report(s.name, hook, err); }
      const keys = s._profKeys || (s._profKeys = {});
      prof.rec(keys[hook] || (keys[hook] = s.name + '.' + hook), performance.now() - t0);
    }
  }

  // ---------------------------------------------------------------- state
  setMode(mode) {
    if (mode === this.mode) return;
    const prev = this.mode;
    this.mode = mode;
    this.events.emit('game:mode', { mode, prev });
  }

  setPaused(p) {
    p = !!p;
    if (p === this.paused) return;
    this.paused = p;
    this.events.emit('game:paused', { paused: p });
  }

  // ---------------------------------------------------------------- loop
  start() {
    if (this._raf) return;
    this._last = 0;
    this._raf = requestAnimationFrame(this._frameBound);
  }

  stop() {
    cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  _frame(nowMs) {
    this._raf = requestAnimationFrame(this._frameBound);
    const now = nowMs / 1000;
    let realDt = this._last ? now - this._last : FIXED_DT;
    this._last = now;
    if (realDt <= 0) return;
    if (realDt > 0.25) realDt = FIXED_DT;   // returning from a hidden tab
    // fps stats (real time)
    this._fpsAcc += realDt; this._fpsN++;
    if (this._fpsAcc >= 0.5) {
      this.stats.fps = this._fpsN / this._fpsAcc;
      this.stats.frameMs = (this._fpsAcc / this._fpsN) * 1000;
      this._fpsAcc = 0; this._fpsN = 0;
    }
    this.tick(Math.min(realDt, 1 / 15), true);
  }

  /** One frame. Exposed so tests can drive the simulation deterministically. */
  tick(realDt, render = true) {
    const t = this.time;
    const prof = this.profiler.enabled ? this.profiler : null;
    if (prof) prof.frameBegin();
    t.realDt = realDt; t.realElapsed += realDt; t.frame++;
    this._call('frameUpdate', realDt);
    if (!this.paused) {
      const dt = realDt * t.scale;
      t.dt = dt; t.elapsed += dt;
      this._acc += dt;
      let n = 0;
      const physics = this.physics;
      const canStep = physics && typeof physics.stepFixed === 'function';
      const maxSub = this.quality.maxSubsteps > 0 ? this.quality.maxSubsteps : MAX_SUBSTEPS;
      while (this._acc >= FIXED_DT && n < maxSub) {
        this._call('fixedUpdate', FIXED_DT);
        if (canStep) {
          const t0 = prof ? performance.now() : 0;
          try { physics.stepFixed(FIXED_DT); } catch (err) { this._report('physics', 'stepFixed', err); }
          if (prof) prof.rec('physics.step', performance.now() - t0);
        }
        this._acc -= FIXED_DT; n++;
      }
      if (this._acc >= FIXED_DT) this._acc = 0; // could not keep up: drop the backlog (slow motion instead of spiral)
      t.alpha = this._acc / FIXED_DT;
      if (canStep && typeof physics.interpolate === 'function') {
        try { physics.interpolate(t.alpha); } catch (err) { this._report('physics', 'interpolate', err); }
      }
      this._call('update', dt);
      this._call('lateUpdate', dt);
    } else {
      t.dt = 0;
    }
    if (render) {
      const t0 = prof ? performance.now() : 0;
      this.render(realDt);
      if (prof) prof.rec('render(js)', performance.now() - t0);
    }
    if (prof) prof.frameEnd();
  }

  render(realDt) {
    if (this.contextLost) return;
    const r = this.renderer;
    r.info.reset();
    // CPU frustum / occlusion culling (core/culling.js) hides objects for this render only
    const cull = this.culling && !this.culling.isStub && typeof this.culling.beforeRender === 'function' ? this.culling : null;
    if (cull) cull.beforeRender();
    try {
      if (this.postfx && typeof this.postfx.render === 'function') this.postfx.render(realDt);
      else r.render(this.scene, this.camera);
    } catch (err) { this._report('postfx', 'render', err); }
    finally { if (cull) cull.afterRender(); }
    this.stats.drawCalls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;
  }

  /** Test helper: run the simulation for `seconds` at a fixed 60 Hz without waiting for real time. */
  advance(seconds, { render = false } = {}) {
    const frames = Math.max(1, Math.round(seconds / FIXED_DT));
    for (let i = 0; i < frames; i++) this.tick(FIXED_DT, false);
    if (render) this.render(FIXED_DT);
  }
}

export { QUALITY_ORDER };
