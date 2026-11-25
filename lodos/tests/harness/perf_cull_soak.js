// 5-minute QA soak (tests/harness/qa_soak.js) with a render every 0.3 s of game time so core/culling.js (occlusion,
// props cell compaction, shadow wrapper) runs throughout the soak; adds culling stats to the result.
//   node tools/harness.mjs tests/harness/perf_cull_soak.js --seconds 2400 --mobile --quality medium
globalThis.__qaSoakSeconds = 300;
globalThis.__qaRenderEvery = 3;
await import('./qa_soak.js');
