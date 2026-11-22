// STUB test world — a flat reference ground so other modules can be developed in isolation.
// Replaced by the real city (see ARCHITECTURE.md "world").
import * as THREE from 'three';
export function createWorld(game) {
  const world = {
    name: 'world', isStub: true,
    size: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 },
    init() {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = '#3a3d42'; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#55595f'; g.lineWidth = 2; g.strokeRect(0, 0, 256, 256);
      g.strokeStyle = '#484c52'; g.lineWidth = 1;
      for (let i = 64; i < 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(200, 200); tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
      ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.name = 'stub-ground';
      game.scene.add(ground);
      game.physics.addGroundPlane(0);
      // a few reference blocks (10 m cubes) so motion and scale are readable
      const mat = new THREE.MeshStandardMaterial({ color: 0x8d99a6, roughness: 0.8 });
      const geo = new THREE.BoxGeometry(10, 10, 10);
      const spots = [[30, 30], [-30, 30], [30, -30], [-30, -30], [0, 80], [80, 0], [-80, 0], [0, -80]];
      for (const [x, z] of spots) {
        const m = new THREE.Mesh(geo, mat); m.position.set(x, 5, z); m.castShadow = m.receiveShadow = true; game.scene.add(m);
        game.physics.addStaticBox({ position: [x, 5, z], halfExtents: [5, 5, 5] });
      }
    },
    heightAt() { return 0; },
    isWater() { return false; },
    waterDepthAt() { return 0; },
    isRoad() { return true; },
    surfaceAt() { return 'asphalt'; },
    districtAt() { return { id: 'test', name: 'Test Alanı' }; },
    ambientAt() { return { sea: 0, city: 0.5, park: 0 }; },
    poi() { return { name: 'origin', label: 'Merkez', x: 0, z: 0, yaw: 0 }; },
    pois: [],
    getMinimapData() { return { bounds: world.size, roads: [], blocks: [], water: [] }; },
  };
  return world;
}
