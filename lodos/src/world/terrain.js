// STUB — replaced by the real implementation: ground, roads, sidewalks, markings, beach, quays, bridge, boundary hills + their colliders.
// INTERFACE: createTerrain(game, data) → { init(): void|Promise, update(dt), dispose() }
//   data = createWorldData() from world/worldData.js ({ layout, nav, heightAt, isWater, surfaceAt, ... } — pure data, no meshes).
//   world/world.js creates the four city builders in this order: terrain, buildings, props, landmarks; calls init() once and update(dt) every frame.
export function createTerrain(game, data) {
  return { init() {}, update() {}, dispose() {} };
}
