// Harness-only FLAT test world: a faithful copy of the original src/world/world.js test ground (600 m grey grid at
// y = 0, boundary walls, eight 10 m reference blocks at (±30, ±30) and further out), flagged isStub like it was.
// The unit-style entries written before the real city landed (character, combat, pickups, input, ui, vehicle models,
// audio, player fakes, smoke) import THIS instead of src/world/world.js, which is now the real İstanbul city — there
// the origin lies in the middle of the Boğaz (water), so their positions would be meaningless.
// In-city behaviour is covered by the full-game entries (qa_*.js, *_city.js, *_real.js, player_full.js: bootAll).
import * as THREE from 'three';

export function createFlatWorld(game) {
  const world = {
    name: 'world', isStub: true, flat: true,
    size: { minX: -300, maxX: 300, minZ: -300, maxZ: 300 },
    init() {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d');
      g.fillStyle = '#3a3d42'; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#55595f'; g.lineWidth = 2; g.strokeRect(0, 0, 256, 256);
      g.strokeStyle = '#484c52'; g.lineWidth = 1;
      for (let i = 64; i < 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const S = 600;
      tex.repeat.set(S / 10, S / 10);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
      ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.name = 'stub-ground';
      game.scene.add(ground);
      game.physics.addStaticBox({ position: [0, -5, 0], halfExtents: [S / 2 + 2, 5, S / 2 + 2] });
      for (const [x, z, hx, hz] of [[S / 2 + 1, 0, 1, S / 2], [-S / 2 - 1, 0, 1, S / 2], [0, S / 2 + 1, S / 2, 1], [0, -S / 2 - 1, S / 2, 1]]) {
        game.physics.addStaticBox({ position: [x, 2, z], halfExtents: [hx, 4, hz] });
      }
      const mat = new THREE.MeshStandardMaterial({ color: 0x8d99a6, roughness: 0.8 });
      const geo = new THREE.BoxGeometry(10, 10, 10);
      for (const [x, z] of [[30, 30], [-30, 30], [30, -30], [-30, -30], [120, 140], [-140, 90], [-110, -150], [150, -120]]) {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, 5, z); m.castShadow = m.receiveShadow = true;
        game.scene.add(m);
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
