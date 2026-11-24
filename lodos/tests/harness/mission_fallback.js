// Same end-to-end run as missions.js, but with aiDrivers / npcs stubbed and a fake wanted system: proves the story
// stays playable on the built-in stand-ins (story/actors.js) when an AI system is missing.
//   node tools/harness.mjs tests/harness/mission_fallback.js --seconds 600
window.__FALLBACK = true;
await import('./missions.js');
