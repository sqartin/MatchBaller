// Shared helpers for the gear_* harness entries (parachute / jetpack / bicycle): full game boot, stepping, shots, checks.
import { boot } from '../../src/debug/bootAll.js';

export async function setup() {
  try { localStorage.clear(); } catch (e) { /* none */ }
  const game = await boot({ start: false });
  const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
  const mc = new MessageChannel();
  const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
  async function run(sec, until, step = 0.1) {
    for (let t = 0; t < sec; t += step) { game.advance(step); await yieldNow(); if (until && until()) return true; }
    return until ? !!until() : true;
  }
  const shot = async (label) => { for (let i = 0; i < 3; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 60)); } await window.__shot(label); };
  const R = { fails: [], n: {} };
  const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } else console.log('[ok] ' + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); return ok; };
  // input injection: stick axes / vehicle pedals override (like qa_common)
  const axes = { moveX: null, moveY: null, throttle: null, brake: null, steer: null };
  game.addSystem('gearInject', { frameUpdate() { for (const k in axes) if (axes[k] !== null) game.input[k] = axes[k]; } });
  const press = async (code, hold = 0.1) => { await window.__key(code, 'down'); await run(hold); await window.__key(code, 'up'); await run(0.1); };
  const { flow, player } = game;
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  try { game.missions.abort(); } catch (e) { /* none */ }
  await run(0.5); if (game.ui.menus.isOpen) game.ui.menus.hide();
  try { game.devmenu.cheats.setPoliceOff(true); } catch (e) { /* none */ }
  const pos = () => player.position.toArray().map((v) => Math.round(v * 10) / 10);
  return { game, player, run, shot, check, R, axes, press, pos, yieldNow };
}

export function finish(game, R) {
  R.errors = game.errors.slice(0, 8).map((e) => String(e && (e.error && e.error.message || e.message || e)));
  R.ok = R.fails.length === 0 && game.errors.length === 0;
  window.__harnessResult = R;
  window.__harnessDone = true;
}
