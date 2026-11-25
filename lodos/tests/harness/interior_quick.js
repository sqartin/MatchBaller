// Quick subset of interior_city.js: one kind, day shots only.  INTERIOR_KIND via --name suffix is not available, edit here.
//   node tools/harness.mjs tests/harness/interior_quick.js --seconds 400
window.__INTERIOR_OPTS = { only: 'gun', quick: true };
await import('./interior_city.js');
