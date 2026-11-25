// Landing-only variant of aircraft_flight.js (airborne start near the ferry pier → pick a clear road → approach → land → exit).
//   node tools/harness.mjs tests/harness/aircraft_land.js --seconds 900
globalThis.__AIR_ONLY_LAND = true;
await import('./aircraft_flight.js');
