// QA perf: cost of physics.stepFixed (and its broadphase) in the real city.  node tools/harness.mjs tests/harness/qa_physperf.js --seconds 400
import { bootQA } from './qa_common.js';
const Q = await bootQA();
const { game, R, run } = Q;
const w = game.physics.world, bp = w.broadphase;
const st = { step: 0, stepMax: 0, bp: 0, bpMax: 0, n: 0 };
const step = game.physics.stepFixed;
game.physics.stepFixed = (h) => { const t = performance.now(); step(h); const d = performance.now() - t; st.step += d; st.n++; if (d > st.stepMax) st.stepMax = d; };
const cp = bp.collisionPairs.bind(bp);
bp.collisionPairs = (a, b, c) => { const t = performance.now(); const r = cp(a, b, c); const d = performance.now() - t; st.bp += d; if (d > st.bpMax) st.bpMax = d; return r; };
const parts = {};
const wrapT = (obj, name, key) => { const fn = obj[name].bind(obj); obj[name] = (...a) => { const t = performance.now(); const r = fn(...a); parts[key] = (parts[key] || 0) + performance.now() - t; return r; }; };
wrapT(w.narrowphase, 'getContacts', 'narrow'); wrapT(w.solver, 'solve', 'solver');
wrapT(w, 'emitContactEvents', 'contactEvents');
const origDispatch = w.dispatchEvent.bind(w);
w.dispatchEvent = (e) => { const t = performance.now(); const r = origDispatch(e); const k = 'ev_' + e.type; parts[k] = (parts[k] || 0) + performance.now() - t; return r; };
const snap = (label) => { R.notes[label] = { stepAvg: +(st.step / Math.max(1, st.n)).toFixed(2), stepMax: +st.stepMax.toFixed(1), bpAvg: +(st.bp / Math.max(1, st.n)).toFixed(2), bpMax: +st.bpMax.toFixed(1), bodies: w.bodies.length, statics: w.bodies.filter((b) => b.type === 2).length, axis: bp.axisIndex, parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, +(v / Math.max(1, st.n)).toFixed(2)])), contacts: w.contacts.length }; for (const k in parts) parts[k] = 0; Object.assign(st, { step: 0, stepMax: 0, bp: 0, bpMax: 0, n: 0 }); };
try {
  game.flow.startup({}); await run(1); snap('menu');
  game.flow.newGame(); await run(8); snap('newGame');
  if (game.missions.active) game.missions.abort();
  await run(1); Q.closeMenus();
  game.wanted.setLevel(4); for (let i = 0; i < 12; i++) { game.player.heal(100); await run(1); } snap('wanted4');
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
