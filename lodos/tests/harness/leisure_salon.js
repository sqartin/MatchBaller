// Barber + tattoo parlour: venues, rooms, chair session (mirror camera + panel), buy / preview / persist through save.
//   node tools/harness.mjs tests/harness/leisure_salon.js --seconds 400 --mobile
import * as THREE from 'three';
import { bootLeisure } from './leisure_common.js';

const { game, run, shot, R, check } = await bootLeisure();
const pl = game.player, sal = game.salon, it = game.activities.interiors;
game.flow.newGame && (await Promise.race([game.flow.newGame(), new Promise((r) => setTimeout(r, 4000))]));
game.flow.finish && game.flow.finish();
await run(1);
if (game.missions.active) game.missions.abort();
pl.addMoney(20000 - pl.money);
await game.characters.skins.ready;
await run(2, () => pl.character && pl.character.skin);
check('venues', sal.venues.list.length === 5, sal.venues.list.map((v) => v.id));
async function enterVenue(id) {
  const v = sal.venues.byId(id);
  pl.teleport(v.x, 0, v.z, v.yaw + Math.PI);
  await run(3, () => it.inside);
  return it.inside;
}
async function sitChair() {
  const s = it.spec.spots.find((q) => q.id === 'koltuk'), a = it.anchor;
  pl.teleport(a.x + s.x, a.y + 0.05, a.z + s.z, 0);
  await run(0.4);
  await window.__key('KeyE', 'down'); await run(0.15); await window.__key('KeyE', 'up'); await run(0.6);
  return !!sal.session;
}
// ---- barber
check('enter barber', await enterVenue('berber_kadikoy'));
await run(1.2);
{ const a = it.anchor; game.cameraRig.cinematic({ position: [a.x + 3.5, a.y + 2.4, a.z - 3.4], lookAt: [a.x - 1, a.y + 1.0, a.z + 2.5], fov: 62, blend: 0 }); await run(0.5); await shot('barber_room'); game.cameraRig.endCinematic(0); }
check('barber chair session', await sitChair());
await run(1.0); await shot('barber_mirror');
const items = sal.shop.items || [];
// preview a few styles through the panel selection (live preview), then buy fade + beard + colour
const sel = (id) => { const list = sal.items('barber'); const i = list.findIndex((x) => x.id === id); sal.shop.select(i); };
sel('hair:uzun'); await run(0.6); await shot('barber_preview_uzun');
sel('hair:kivircik'); await run(0.6); await shot('barber_preview_kivircik');
let m0 = pl.money;
let r1 = sal.buy('barber', 'hair:fade'); await run(0.3);
let r2 = sal.buy('barber', 'beard:sakal'); await run(0.3);
check('barber buy charges', r1.ok && r2.ok && pl.money === m0 - 120 - 140, { r1, r2, d: pl.money - m0 });
await run(0.6); await shot('barber_fade_sakal');
r1 = sal.buy('barber', 'hair:kel'); r2 = sal.buy('barber', 'beard:biyik'); await run(0.6); await shot('barber_kel_biyik');
r1 = sal.buy('barber', 'hair:topuz'); r2 = sal.buy('barber', 'color:siyah'); sal.buy('barber', 'beard:keci'); await run(0.6); await shot('barber_topuz_keci');
r1 = sal.buy('barber', 'hair:kisa'); sal.buy('barber', 'beard:kirli'); sal.buy('barber', 'color:kumral'); await run(0.6); await shot('barber_kisa_kirli');
check('already-owned card is disabled', sal.buy('barber', 'hair:kisa').ok === false);
sal.shop.close(); await run(0.8);
check('session closed', !sal.session && !pl.frozen);
const saved = game.save.get('style');
check('style saved', saved && saved.hair === 'kisa' && saved.beard === 'kirli' && saved.color === 'kumral', saved);
it.exit(); await run(1.5);
// ---- tattoo
check('enter tattoo', await enterVenue('dovme_moda'));
await run(1.0);
{ const a = it.anchor; game.cameraRig.cinematic({ position: [a.x - 3.0, a.y + 2.3, a.z - 3.4], lookAt: [a.x + 1, a.y + 1.0, a.z + 2.0], fov: 62, blend: 0 }); await run(0.5); await shot('tattoo_room'); game.cameraRig.endCinematic(0); }
check('tattoo chair session', await sitChair());
await run(1.0); await shot('tattoo_chair');
m0 = pl.money;
const t1 = sal.buy('tattoo', 'tat:lale:onkol_sol'), t2 = sal.buy('tattoo', 'tat:nazar:onkol_sag'), t3 = sal.buy('tattoo', 'tat:marti:kol_sol'), t4 = sal.buy('tattoo', 'tat:anne:kol_sag');
check('tattoos charged', t1.ok && t2.ok && t3.ok && t4.ok && pl.money === m0 - 350 - 300 - 400 - 250, { d: pl.money - m0 });
await run(1.0); await shot('tattoo_done');
// close-up on the arms
{ const c = pl.character, p = c.position; game.cameraRig.cinematic({ position: [p.x - Math.sin(c.yaw) * -1.4 + 0.6, p.y + 1.3, p.z + Math.cos(c.yaw) * 1.4], lookAt: [p.x, p.y + 0.8, p.z], fov: 45, blend: 0 }); await run(0.4); await shot('tattoo_arms'); }
sal.shop.close(); await run(0.6);
const s2 = game.save.get('style');
check('tattoos saved', s2 && s2.tattoos.onkol_sol === 'lale' && s2.tattoos.kol_sag === 'anne', s2);
it.exit(); await run(1.5);
// ---- persistence: wipe the in-memory style, then "continue" from the save → re-applied
sal.setStyle({}, false);
check('style wiped', sal.style.hair === 'dogal');
game.events.emit('flow:continued', {});
await run(0.5);
check('style restored from save', sal.style.hair === 'kisa' && sal.style.tattoos.onkol_sag === 'nazar', sal.style);
const st = pl.character._styleState;
check('styled meshes on the player', !!(st && st.group && st.decal && st.paint), st && Object.keys(st).filter((k) => st[k]));
// outfit change (skin rebuild) keeps the style
game.activities.wardrobe.owned.push('yazlik'); game.activities.wardrobe.equip('yazlik');
await run(3, () => pl.character.skin && pl.character.skin.spec.body === 'sm04');
await run(0.5);
const st2 = pl.character._styleState;
check('style survives an outfit change', !!(st2 && st2.group && st2.decal && st2.skin === pl.character.skin));
{ const c = pl.character, p = c.position; game.cameraRig.cinematic({ position: [p.x + Math.sin(c.yaw) * 2.2, p.y + 1.4, p.z + Math.cos(c.yaw) * 2.2], lookAt: [p.x, p.y + 1.1, p.z], fov: 45, blend: 0 }); await run(0.4); await shot('street_tank_tattoos'); }
R.errors = game.errors.map((e) => `${e.system}.${e.hook}: ${e.message}`);
check('no system errors', game.errors.length === 0, R.errors);
window.__harnessResult = R;
window.__harnessDone = true;
