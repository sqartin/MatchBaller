// Forest frame cost only (boot, dense forest view, trailhead): see forest_offroad.js.
//   node tools/harness.mjs tests/harness/forest_perf.js --seconds 900 --mobile --quality potato
globalThis.__forestPerfOnly = true;
await import('./forest_offroad.js');
