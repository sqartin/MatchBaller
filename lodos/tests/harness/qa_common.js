// Shared helpers for the integration / bug-sweep play-tests (tests/harness/qa_*.js). Full game via bootAll.boot().
//   const Q = await bootQA();  Q.game, Q.run(sec, until?), Q.shot(label), Q.check(name, ok, info), Q.R (result)
//   Q.drive({ moveX, moveY, throttle, brake, steer, handbrake })   override the input axes (persist until changed)
//   Q.tap(action) / Q.hold(action, on)                              inject actions on top of the real input system
//   Q.watch()   per-frame watchdog: NaN positions, slow frames (> 50 ms real), object growth (scene / bodies / lists)
//   Q.finish()  collects game.errors + watchdog findings into R and ends the harness run
import * as THREE from 'three';
import { boot } from '../../src/debug/bootAll.js';

export async function bootQA({ start = false } = {}) {
  try { localStorage.removeItem('lodos.game.v1'); } catch (e) { /* none */ }
  const t0 = performance.now();
  const game = await boot({ start });
  { const b = document.getElementById('boot-screen'); if (b) { b.hidden = true; b.style.display = 'none'; } }
  const R = { fails: [], notes: {}, bootMs: Math.round(performance.now() - t0), stubs: Object.keys(game).filter((k) => game[k] && game[k].isStub === true) };
  const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } return !!ok; };
  const mc = new MessageChannel();
  const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
  // ---- input injection (runs after input.frameUpdate, before the player reads the axes)
  const axes = { moveX: null, moveY: null, throttle: null, brake: null, steer: null, handbrake: null };
  const held = new Set(), taps = new Set(), now = new Set();
  const input = game.input;
  const rp = input.pressed.bind(input), rd = input.down.bind(input);
  input.pressed = (a) => now.has(a) || rp(a);
  input.down = (a) => held.has(a) || now.has(a) || rd(a);
  const W = { on: false, slow: [], nan: [], maxFrame: 0, frames: 0, samples: [] };
  let lastT = performance.now();
  game.addSystem('qaInject', {
    frameUpdate() {
      now.clear(); for (const a of taps) now.add(a); taps.clear();
      for (const k in axes) if (axes[k] !== null) input[k] = axes[k];
    },
    lateUpdate() {
      if (!W.on) return;
      W.frames++;
      const p = game.player && game.player.position;
      if (p && !(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) && W.nan.length < 8) W.nan.push('player ' + game.time.elapsed.toFixed(1));
      const vl = game.vehicles && game.vehicles.list;
      if (vl) for (let i = 0; i < vl.length; i++) { const q = vl[i].position; if (!(Number.isFinite(q.x) && Number.isFinite(q.y)) && W.nan.length < 8) W.nan.push('vehicle ' + vl[i].type); }
      const cl = game.characters && game.characters.list;
      if (cl) for (let i = 0; i < cl.length; i++) { const q = cl[i].position; if (!(Number.isFinite(q.x) && Number.isFinite(q.y)) && W.nan.length < 8) W.nan.push('char ' + cl[i].name); }
      const c = game.camera.position;
      if (!(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z)) && W.nan.length < 8) W.nan.push('camera');
    },
  });
  const drive = (o) => { for (const k in o) if (k in axes) axes[k] = o[k]; };
  const release = () => { for (const k in axes) axes[k] = null; held.clear(); };
  const tap = (a) => taps.add(a);
  const hold = (a, on = true) => { if (on) held.add(a); else held.delete(a); };
  /** Advance in 0.1 s slices (fixed 60 Hz inside), yielding so promise-driven scripts run. Measures real ms per slice. */
  let renderTick = 0;
  async function run(sec, until) {
    for (let t = 0; t < sec; t += 0.1) {
      const a = performance.now();
      game.advance(0.1);
      const ms = (performance.now() - a) / 6;
      // optional: render every N slices (globalThis.__qaRenderEvery) so render-time systems (culling, postfx) run too
      if (globalThis.__qaRenderEvery && (++renderTick % globalThis.__qaRenderEvery) === 0) game.render(0.1);        // 6 fixed frames per slice: average logic cost per frame
      if (W.on) { if (ms > W.maxFrame) W.maxFrame = ms; if (ms > 50 && W.slow.length < 20) W.slow.push([Math.round(game.time.elapsed), Math.round(ms), W.label || '']); }
      await yieldNow(); await yieldNow();
      if (until && until()) return true;
    }
    return until ? !!until() : true;
  }
  const shot = async (label) => { for (let i = 0; i < 3; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 40)); } await window.__shot(label); };
  function census() {
    let objs = 0; const gs = new Set(), ms = new Set();
    game.scene.traverse((o) => { objs++; if (o.geometry) gs.add(o.geometry); if (o.material) { if (Array.isArray(o.material)) for (const m of o.material) ms.add(m); else ms.add(o.material); } });
    return {
      t: Math.round(game.time.elapsed), objs, bodies: game.physics.world ? game.physics.world.bodies.length : 0,
      veh: game.vehicles.list ? game.vehicles.list.length : 0, chars: game.characters.list ? game.characters.list.length : 0,
      npcs: game.npcs.list ? game.npcs.list.length : 0, police: game.police.units ? game.police.units.length : 0,
      sceneGeos: gs.size, sceneMats: ms.size, geos: game.renderer.info.memory.geometries, tex: game.renderer.info.memory.textures, calls: game.renderer.info.render.calls,
      heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null,
    };
  }
  const watch = (label) => { W.on = true; W.label = label || ''; };
  function finish() {
    R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 20);
    R.watch = { frames: W.frames, maxFrameMs: Math.round(W.maxFrame), slow: W.slow, nan: W.nan };
    check('zero game errors', game.errors.length === 0, R.errors);
    check('no NaN positions', W.nan.length === 0, W.nan);
    window.__harnessResult = R; window.__harnessDone = true;
  }
  /** Teleport the player on foot to (x, z), out of any vehicle. */
  function putFoot(x, z, yaw = 0) {
    const p = game.player;
    if (p.inVehicle) p.exitVehicle({ instant: true });
    const y = game.world.surfaceY ? game.world.surfaceY(x, z) : game.world.heightAt(x, z);
    p.teleport(x, y + 0.05, z, yaw);
  }
  const closeMenus = () => { if (game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide(); if (game.paused) game.setPaused(false); };
  const V = new THREE.Vector3();
  return { game, R, check, run, shot, drive, release, tap, hold, census, watch, finish, putFoot, closeMenus, yieldNow, V, W };
}
