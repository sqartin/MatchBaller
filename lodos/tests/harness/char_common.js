// Shared boot for the character harness entries: physics + flat test world + vehicles + characters.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import * as CANNON from 'cannon-es';
import { createCharacters, WALK, RUN, SPRINT } from '../../src/entities/characters.js';

export { THREE, WALK, RUN, SPRINT };
export async function bootChars() {
  const game = await bootWith({ physics: createPhysics, world: createWorld, characters: createCharacters }, { start: false, mode: 'play' });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  const cam = game.camera;
  const look = (p, t, fov = 35) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); };
  const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(name); };
  const box = (x, y, z, hx, hy, hz, yaw = 0, color = 0xb9a58a) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    m.position.set(x, y, z); m.rotation.y = yaw; m.castShadow = m.receiveShadow = true; game.scene.add(m);
    return game.physics.addStaticBox({ position: [x, y, z], halfExtents: [hx, hy, hz], yaw });
  };
  // Stand-in sedan that follows the "vehicles" contract (the real vehicle modules are still in flux): open-top so
  // the seated poses are visible; seat / door layout mirrors vehicleHandling.js.
  const spawnCar = (x, z, yaw = 0, color = 0x2f5d8a) => {
    const def = { id: 'sedan', length: 4.6, width: 1.82, height: 1.45, seats: 4 };
    const group = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.3 }), dark = new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.8 });
    const add = (w, h, l, px, py, pz, m = paint) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m); o.position.set(px, py, pz); o.castShadow = true; group.add(o); return o; };
    add(1.82, 0.14, 4.6, 0, 0.3, 0); add(1.82, 0.5, 1.3, 0, 0.6, 1.65); add(1.82, 0.5, 1.0, 0, 0.6, -1.8);
    add(0.06, 0.5, 2.3, 0.88, 0.6, -0.15); add(0.06, 0.5, 2.3, -0.88, 0.6, -0.15);
    for (const sx of [0.4, -0.4]) for (const sz of [0, -0.87]) { add(0.5, 0.12, 0.5, sx, 0.47, sz, dark); add(0.5, 0.6, 0.1, sx, 0.78, sz - 0.3, dark); }
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.02, 6, 16), dark); wheel.position.set(0.4, 0.95, 0.48); wheel.rotation.x = -0.4; group.add(wheel);
    for (const wx of [0.8, -0.8]) for (const wz of [1.37, -1.37]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 14).rotateZ(Math.PI / 2), dark); w.position.set(wx, 0.32, wz); group.add(w); }
    game.scene.add(group);
    const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Box(new CANNON.Vec3(0.91, 0.3, 2.3)) });
    body.collisionFilterGroup = game.physics.groups.VEHICLE; body.collisionFilterMask = game.physics.masks.VEHICLE;
    const seats = [[0.4, 0.53, 0], [-0.4, 0.53, 0], [0.4, 0.53, -0.87], [-0.4, 0.53, -0.87]], taken = [null, null, null, null];
    const v = {
      kind: 'vehicle', def, group, body, position: group.position, yaw, velocity: new THREE.Vector3(), speed: 0, alive: true,
      controls: { throttle: 0, brake: 0, steer: 0, handbrake: false }, driver: null, occupants: [], seatCount: 4,
      sync() { v.occupants.length = 0; for (const o of taken) if (o) v.occupants.push(o); v.driver = taken[0]; },
      setDriver(e) { if (e) { const i = taken.indexOf(e); if (i > 0) taken[i] = null; } taken[0] = e || null; v.sync(); },
      addOccupant(e, seat) { let s = -1; if (seat >= 0 && seat < 4 && !taken[seat]) s = seat; else for (let i = 1; i < 4; i++) if (!taken[i]) { s = i; break; } if (s < 0) return -1; const c = taken.indexOf(e); if (c >= 0) taken[c] = null; taken[s] = e; v.sync(); return s; },
      removeOccupant(e) { const i = taken.indexOf(e); if (i >= 0) { taken[i] = null; v.sync(); } },
      doorPosition(side, out) { return out.set(side === 'right' ? -1.53 : 1.53, 0, 0).applyQuaternion(group.quaternion).add(group.position); },
      seatPosition(i, out) { const s = seats[Math.max(0, Math.min(3, i | 0))]; return out.set(s[0], s[1], s[2]).applyQuaternion(group.quaternion).add(group.position); },
      /** Kinematic drive: call before every tick. */
      drive(vx, vz, h = 1 / 60) { v.velocity.set(vx, 0, vz); body.velocity.set(vx, 0, vz); group.position.x += vx * h; group.position.z += vz * h; body.position.set(group.position.x, 0.45, group.position.z); },
      despawn() { game.physics.removeBody(body); game.scene.remove(group); v.alive = false; game.events.emit('vehicle:despawned', { vehicle: v }); },
    };
    group.position.set(x, 0, z); group.rotation.y = yaw; group.updateMatrixWorld(true);
    body.position.set(x, 0.45, z); body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    game.physics.addBody(body, { entity: v });
    return v;
  };
  return { game, look, shot, box, spawnCar, C: game.characters };
}
export const r2 = (v) => Math.round(v * 100) / 100;
