// Weapon grip check. Run: node tools/harness.mjs tests/harness/combat_grip.js --seconds 30
// Four characters in the aim pose, one per firearm, seen from the side and from the front (tune WEAPON_GRIP with this).
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { createCombat, FIREARM_IDS } from '../../src/gameplay/combat.js';
import { real, pickCharacters, pickFx, pickAudio, hideBoot } from './combat_fakes.js';

const game = await bootWith({ audio: pickAudio, physics: createPhysics, world: createWorld, fx: pickFx, characters: pickCharacters, combat: createCombat },
  { camera: { position: [-4.2, 1.5, 1.2], lookAt: [0, 1.25, 1.6] }, start: false });
hideBoot();
const R = { real: { ...real }, muzzleAhead: {} };
const origin = new THREE.Vector3();
const cast = FIREARM_IDS.map((id, i) => {
  const c = game.characters.create({ preset: i % 2 ? 'gang_a' : 'player', team: 'gang', kind: 'npc', position: [0, 0, i * 1.1], yaw: 0 });
  const inv = game.combat.createInventory(c);
  inv.give(id, 30);
  if (typeof c.setAim === 'function') c.setAim(true, 0);
  return [id, c, inv];
});
game.advance(1.5);
for (const [id, c, inv] of cast) {
  c.muzzle(origin);
  R.muzzleAhead[id] = { attached: !!inv.model && inv.model.parent === c.rightHand, muzzleY: Math.round((origin.y - c.position.y) * 100) / 100 };
}
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await __shot(label); };
await shot('grip_side');
game.camera.position.set(1.6, 1.5, 4.6); game.camera.lookAt(0, 1.25, 1.6);
await shot('grip_front');
R.ok = game.errors.length === 0 && Object.values(R.muzzleAhead).every((m) => m.attached);
window.__harnessResult = R;
window.__harnessDone = true;
