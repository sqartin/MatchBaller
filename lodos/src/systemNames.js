// Canonical system order (init order = update order). Shared by systems.js and the harness boot.
export const SYSTEM_NAMES = Object.freeze([
  'input', 'audio', 'physics', 'world', 'sky', 'fx', 'markers', 'vehicles', 'aircraft', 'characters', 'combat', 'pickups',
  'player', 'aiDrivers', 'traffic', 'peds', 'npcs', 'wanted', 'police', 'military', 'missions', 'activities', 'casino', 'salon', 'dating', 'modShop', 'property', 'jobs', 'races', 'stadium', 'fitness', 'gym', 'gear',
  'cameraRig', 'lod', 'culling', 'ui', 'postfx', 'flow', 'devmenu', 'debug',
]);
