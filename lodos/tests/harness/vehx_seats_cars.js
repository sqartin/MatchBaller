// Seat fit of the downloaded traffic cars: node tools/harness.mjs tests/harness/vehx_seats_cars.js --seconds 300
window.__TYPES = ['hatch', 'sedan', 'taxi', 'police', 'suv', 'pickup', 'super', 'van', 'otobus'];
window.__SPACING = 16;
window.__XRAY = true;
window.__CLOSE = ['hatch', 'sedan', 'suv', 'van'];
await import('./vehx_seats.js');
