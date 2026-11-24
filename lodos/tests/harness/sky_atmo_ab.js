// sky_atmo.js with legacy/new A/B pairs (elevated + street views).
window.__ab = true;
window.__views = ['high', 'west'];
window.__scenes = (window.__scenes || null);
await import('./sky_atmo.js');
