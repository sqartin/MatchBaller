// QA perf: wraps every system hook with a timer, then new game → mission 1 intro → free drive, and reports the systems
// behind logic frames over 50 ms (worst single calls + totals per phase).
//   node tools/harness.mjs tests/harness/qa_perf.js --seconds 600 [--mobile --quality medium]
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, run, drive, release } = Q;
const acc = new Map();          // "sys.hook" → { total, max, n, maxT }
let phase = 'boot';
const HOOKS = ['fixedUpdate', 'update', 'lateUpdate', 'frameUpdate'];
for (const sys of game.systems) {
  for (const h of HOOKS) {
    if (typeof sys[h] !== 'function') continue;
    const fn = sys[h].bind(sys), key = sys.name + '.' + h;
    sys[h] = (a) => { const t = performance.now(); try { return fn(a); } finally { const d = performance.now() - t; let o = acc.get(key); if (!o) acc.set(key, o = { total: 0, max: 0, n: 0, maxT: 0, phase: '' }); o.total += d; o.n++; if (d > o.max) { o.max = d; o.maxT = Math.round(game.time.elapsed * 10) / 10; o.phase = phase; } } };
  }
}
// hooks were captured in game._hooks at addSystem time: rebuild them from the wrapped methods
for (const h of HOOKS) if (game._hooks && game._hooks[h]) game._hooks[h] = game.systems.filter((s) => typeof s[h] === 'function');
const report = (label) => {
  const rows = [...acc.entries()].map(([k, o]) => [k, Math.round(o.total), +o.max.toFixed(1), o.maxT, o.phase]).sort((a, b) => b[1] - a[1]).slice(0, 12);
  R.notes[label] = rows; acc.clear();
};
Q.watch('perf');
try {
  game.flow.startup({}); await run(1); report('menu');
  phase = 'newGame'; game.flow.newGame(); await run(8); report('newGame_0_8s');
  phase = 'intro'; await run(10); report('intro_8_18s');
  if (game.missions.active) game.missions.abort();
  await run(1); Q.closeMenus();
  phase = 'drive';
  const v = game.vehicles.nearest(game.player.position, 80, (x) => x.alive && x.mode === 'parked');
  if (v) { game.player.enterVehicle(v, { instant: true }); drive({ throttle: 1 }); }
  await run(15); release(); report('drive_15s');
  phase = 'wanted5'; game.wanted.setLevel(5); for (let i = 0; i < 20; i++) { game.player.heal(100); await run(1); } report('wanted5_20s');
  R.notes.slow = Q.W.slow;
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
