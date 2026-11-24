// Same tour with game.assets forced unavailable: the procedural fallback of every prop.
window.__NO_ASSETS = true;
await import('./prop_city.js');
