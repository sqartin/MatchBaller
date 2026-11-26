// Barber / tattoo styling on the realistic player skin: close-ups of every hairstyle, beards, colours and tattoos.
//   node tools/harness.mjs tests/harness/salon_style.js --seconds 300 [--quality potato]
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';
import { createCharacters } from '../../src/entities/characters.js';
import { setOutfit } from '../../src/entities/characterModel.js';
import { createStyler } from '../../src/entities/charStyle.js';
import { OUTFITS } from '../../src/gameplay/activitiesShops.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, characters: createCharacters }, { start: false });
const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
const C = game.characters, cam = game.camera;
const R = { errors: [] };
const look = (p, t, fov = 30) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); };
const shot = async (name) => { styler.update(); game.render(1 / 60); game.render(1 / 60); await window.__shot(name); };
const until = async (fn, n = 300) => { for (let i = 0; i < n && !fn(); i++) { game.advance(1 / 30); await new Promise((r) => setTimeout(r, 30)); } };
await C.skins.ready;
const styler = createStyler(game);
const p = C.create({ preset: 'player', kind: 'player', team: 'player', position: [0, 0, 0], yaw: 0 });
await until(() => p.skin);
game.advance(0.5);
const hp = () => p.head(new THREE.Vector3());
const face = async (name, side = 0) => {
  const h = hp();
  const a = side * 0.9;
  look([h.x + Math.sin(a) * 1.05, h.y + 0.05, h.z + Math.cos(a) * 1.05], [h.x, h.y - 0.02, h.z], 22);
  await shot(name);
};
await face('base_front'); await face('base_side', 1.6);
const t0 = performance.now();
for (const [hair, beard, color] of [['kisa', 'yok', 'dogal'], ['fade', 'kirli', 'dogal'], ['uzun', 'sakal', 'dogal'], ['kel', 'biyik', 'dogal'], ['topuz', 'keci', 'siyah'], ['kivircik', 'yok', 'kizil'], ['kisa', 'sakal', 'sari'], ['dogal', 'biyik', 'kir']]) {
  styler.apply(p, { hair, beard, color });
  game.advance(0.1);
  await face(`${hair}_${beard}_${color}_f`);
  await face(`${hair}_${beard}_${color}_s`, 1.7);
  if (hair === 'uzun' || hair === 'topuz') await face(`${hair}_${beard}_${color}_b`, 3.14);
}
R.buildMs = Math.round(performance.now() - t0);
// tattoos on a tank top (sm04) and a tee
styler.apply(p, { hair: 'fade', beard: 'kirli', color: 'dogal', tattoos: { onkol_sol: 'lale', onkol_sag: 'nazar', kol_sol: 'marti', kol_sag: 'anne', gogus: 'kurt', sirt: 'bogaz' } });
setOutfit(p, OUTFITS.find((o) => o.id === 'yazlik').look);
await until(() => p.skin && p.skin.spec.body === 'sm04');
game.advance(0.4);
styler.update();
look([0, 1.2, 2.2], [0, 1.15, 0], 38); await shot('tattoo_tank_front');
look([1.6, 1.2, 1.2], [0, 1.15, 0], 38); await shot('tattoo_tank_left');
look([-1.6, 1.2, 1.2], [0, 1.15, 0], 38); await shot('tattoo_tank_right');
look([0, 1.3, -2.2], [0, 1.2, 0], 38); await shot('tattoo_tank_back');
setOutfit(p, OUTFITS.find((o) => o.id === 'beyaz').look);
await until(() => p.skin && p.skin.spec.body === 'm16');
game.advance(0.4);
look([0.9, 1.2, 2.0], [0, 1.1, 0], 38); await shot('tattoo_tee');
setOutfit(p, null);
await until(() => p.skin && p.skin.spec.body === 'm07');
game.advance(0.4);
look([0.9, 1.2, 2.0], [0, 1.1, 0], 38); await shot('tattoo_jacket_hidden');
// walking (animation follows)
p.move(0, 1, 1.6); game.advance(0.6);
{ const q = p.position; look([q.x + 1.2, 1.5, q.z + 1.6], [q.x, 1.4, q.z], 30); } await shot('walk_hair');
R.stats = styler.stats;
R.errors = game.errors.map((e) => String(e.error || e.message || e));
window.__harnessResult = R;
window.__harnessDone = true;
