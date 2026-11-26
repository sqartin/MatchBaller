// Body shape line-up (entities/bodyShape.js): Deniz thin / normal / fat / muscular side by side, realistic skin and
// procedural body, front + side views.   node tools/harness.mjs tests/harness/fit_body.js --seconds 120
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createFlatWorld as createWorld } from './flatWorld.js';
import { girthProfile, applyShape } from '../../src/entities/bodyShape.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, characters: createCharacters }, { start: false });
const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
const cam = game.camera;
const look = (p, t, fov = 30) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); };
const shapes = [['thin', 0, 0], ['normal', 12, 6], ['fat', 100, 10], ['muscle', 8, 100], ['both', 70, 100]];
const chars = shapes.map(([, ], i) => game.characters.create({ preset: 'player', seed: 1, position: [(i - 2) * 1.1, 0, 0], yaw: 0, kind: 'player', team: 'player', physics: false }));
for (let i = 0; i < 60 && chars.some((c) => !c.skin); i++) { game.advance(0.1); await new Promise((r) => setTimeout(r, 100)); }
const R = { skins: chars.map((c) => !!c.skin) };
chars.forEach((c, i) => applyShape(c, girthProfile(shapes[i][1], shapes[i][2])));
const shot = async (name) => { for (let i = 0; i < 3; i++) game.advance(1 / 30); game.render(1 / 60); await __shot(name); };
look([0, 1.1, 9], [0, 0.95, 0], 30); await shot('lineup_front');
chars.forEach((c) => c.teleport(c.position.x, 0, 0, Math.PI / 2));
look([0, 1.1, 9], [0, 0.95, 0], 30); await shot('lineup_side');
chars.forEach((c) => c.skin && c.skin.setNear(false));
chars.forEach((c) => c.teleport(c.position.x, 0, 0, 0));
look([0, 1.1, 9], [0, 0.95, 0], 30); await shot('lineup_proc_front');
chars.forEach((c) => c.teleport(c.position.x, 0, 0, Math.PI / 2));
look([0, 1.1, 9], [0, 0.95, 0], 30); await shot('lineup_proc_side');
R.errors = game.errors.map((e) => String(e.message || e));
window.__harnessResult = R;
window.__harnessDone = true;
