// STUB — replaced by the real implementation: all buildings (facades, roofs, night windows, signs, colliders).
// INTERFACE: createBuildings(game, data) → { init(): void|Promise, update(dt), dispose() }
//   data = createWorldData() from world/worldData.js ({ layout, nav, heightAt, isWater, surfaceAt, ... } — pure data, no meshes).
//   world/world.js creates the four city builders in this order: terrain, buildings, props, landmarks; calls init() once and update(dt) every frame.
export function createBuildings(game, data) {
  return { init() {}, update() {}, dispose() {} };
}
