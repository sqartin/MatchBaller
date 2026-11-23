// PLACEHOLDER terrain — replaced by the real implementation (ground, roads, sidewalks, markings, beach, quays, bridge, boundary).
// INTERFACE: createTerrain(game, data) → { init(): void|Promise, update(dt), dispose() }   (data = createWorldData())
import * as THREE from 'three';
export function createTerrain(game, data) {
  return {
    init() {
      const s = data.size, w = s.maxX - s.minX + 400, d = s.maxZ - s.minZ + 400;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.95 }));
      m.rotation.x = -Math.PI / 2; m.position.set((s.minX + s.maxX) / 2, 0, (s.minZ + s.maxZ) / 2); m.receiveShadow = true;
      game.scene.add(m);
      game.physics.addGroundPlane(0);
    },
    update() {}, dispose() {},
  };
}
