// Showroom wrapper for the common traffic cars (window.__IDS list): node tools/harness.mjs tests/harness/vehx_cars.js --seconds 300
window.__IDS = window.__IDS || 'hatch,sedan,taxi,police,suv,police_suv,pickup,super,van,swat,otobus,yildirim,sport,muscle,truck';
window.__ENDS = true;
window.__COLORS = window.__COLORS || { hatch: 0xa8201c, sedan: 0x2a5f93, suv: 0x254a38, pickup: 0xc2a878, super: 0xe9b40c, van: 0xf1f1ee };
await import('./vehx_show.js');
