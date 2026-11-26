// Dating: meet Aylin, a restaurant date (walk in together, sit, order, eat, take her home), a drive date (she rides,
// live rating), phone call + appointment, rewards at thresholds, perks.
//   node tools/harness.mjs tests/harness/leisure_date.js --seconds 600 --mobile
import { bootLeisure } from './leisure_common.js';

const { game, run, shot, R, check } = await bootLeisure();
const pl = game.player, dt = game.dating, it = game.activities.interiors;
game.flow.newGame && (await Promise.race([game.flow.newGame(), new Promise((r) => setTimeout(r, 4000))]));
game.flow.finish && game.flow.finish();
await run(1);
if (game.missions.active) game.missions.abort();
pl.addMoney(5000 - pl.money);
await game.characters.skins.ready;
const ay = dt.partners.find((p) => p.id === 'aylin');
check('homes located', dt.partners.every((p) => p.home), dt.partners.map((p) => p.home && [Math.round(p.home.x), Math.round(p.home.z)]));
const behind = (p, d = 1.7) => { const h = p.home; pl.teleport(h.x + Math.sin(h.yaw) * d, 0, h.z + Math.cos(h.yaw) * d, h.yaw + Math.PI); };
const portrait = async (p, name) => {
  const ch = p.npc.character, q = ch.position, y = ch.yaw;
  game.cameraRig.cinematic({ position: [q.x + Math.sin(y) * 2.4 + Math.cos(y) * 0.6, q.y + 1.55, q.z + Math.cos(y) * 2.4 - Math.sin(y) * 0.6], lookAt: [q.x, q.y + 1.15, q.z], fov: 40, blend: 0 });
  await run(0.3); await shot(name); game.cameraRig.endCinematic(0);
};
// ---- meet
behind(ay);
await run(2.5, () => ay.npc && ay.npc.character.skin);
check('Aylin spawned at home', !!ay.npc);
await run(1.0);
await shot('date_meet_aylin');
await window.__key('KeyE', 'down'); await run(0.15); await window.__key('KeyE', 'up'); await run(1.0);
check('met by interacting', ay.met && ay.meter >= 5, { met: ay.met, meter: ay.meter });
await portrait(ay, 'date_met_dialogue');
// the other partners' looks (distinct avatars)
R.avatars = {};
for (const p of dt.partners) { behind(p, 2.6); await run(10, () => p.npc && p.npc.character.skin); await run(0.5); R.avatars[p.id] = p.npc && p.npc.character.skin && p.npc.character.skin.spec.body; await portrait(p, 'partner_' + p.id); }
check('distinct partner avatars', new Set(Object.values(R.avatars)).size === 4, R.avatars);
// ---- restaurant date
behind(ay); await run(2);
const m0 = ay.meter;
check('date starts', dt.startDate('aylin', 'yemek'));
check('plan yemek → lokanta venue', dt.date && dt.date.venue && dt.date.venue.room === 'lokanta');
const v = dt.date.venue, c = ay.npc.character;
pl.teleport(v.x + v.door.nx * 3, 0, v.z + v.door.nz * 3, v.yaw + Math.PI);
c.teleport(v.x + v.door.nx * 4 + 1, 0, v.z + v.door.nz * 4, v.yaw + Math.PI);
await run(1.5);
await shot('date_at_lokanta_door');
pl.teleport(v.x, 0, v.z, v.yaw + Math.PI);
await run(3, () => dt.date && dt.date.phase === 'inside');
check('both inside the lokanta', it.inside && dt.date.phase === 'inside' && Math.abs(c.position.y - pl.position.y) < 3, { phase: dt.date && dt.date.phase });
await run(1.0); await shot('date_lokanta_inside');
check('act at the table', dt.act());
await run(1.2); await shot('date_restaurant_menu');
check('menu open', dt.ui.chooseOpen);
const money0 = pl.money;
dt.ui.pick('levrek');
check('meal paid', pl.money === money0 - 420, pl.money - money0);
await run(1.5); await shot('date_restaurant_eating');
await run(3.0);
check('meal done → leave', dt.date.phase === 'leave', dt.date.phase);
it.exit(); await run(2.0);
check('back outside → take her home', !it.inside && dt.date.phase === 'home' && Math.hypot(c.position.x - pl.position.x, c.position.z - pl.position.z) < 6, { phase: dt.date.phase });
behind(ay, 4); c.teleport(ay.home.x + 1, 0, ay.home.z, 0);
await run(2.0, () => !dt.date);
check('date completed, meter up', !dt.date && ay.meter > m0 && ay.dates === 1, { m0, meter: ay.meter });
R.afterDinner = ay.meter;
// ---- drive date
await run(1.5);
check('drive date starts', dt.startDate('aylin', 'gezinti'));
const road = game.world.nav.nearestRoad(-400, 0, 800);
const car = game.vehicles.spawn('sedan', { position: [road.x, 0.6, road.z], yaw: road.yaw, mode: 'physics' });
const sx = Math.cos(road.yaw), sz = -Math.sin(road.yaw);      // the car's side
pl.teleport(road.x + sx * 2.6, 0, road.z + sz * 2.6, road.yaw); c.teleport(road.x - sx * 3.2, 0, road.z - sz * 3.2, road.yaw);
await run(0.6);
pl.enterVehicle(car, { instant: true });
await run(15, () => c.vehicle === car);
check('partner rides along', c.vehicle === car, { veh: !!c.vehicle });
await run(0.5);
check('drive phase', dt.date && dt.date.phase === 'drive', dt.date && dt.date.phase);
await window.__key('KeyW', 'down');
for (let i = 0; i < 170 && dt.date && dt.date.phase === 'drive'; i++) {
  await run(0.5);
  if (i % 8 === 3) await window.__key('KeyW', 'up');
  if (i % 8 === 6) await window.__key('KeyW', 'down');
  if (i === 20) await shot('date_drive');
}
await window.__key('KeyW', 'up');
check('drive rated → home', dt.date && dt.date.phase === 'home', dt.date && dt.date.phase);
R.driveScore = dt.date && dt.date.score;
await shot('date_drive_done');
// park at her place
car.teleport(ay.home.x + 4, 0.6, ay.home.z + 4, 0); await run(3, () => !dt.date);
check('drive date completed', !dt.date && ay.dates === 2, { dates: ay.dates, meter: ay.meter });
if (pl.inVehicle) pl.exitVehicle({ instant: true });
await run(1);
// ---- club date with Zeynep (dance minigame)
const ze = dt.partners.find((p) => p.id === 'zeynep');
behind(ze, 1.7); await run(2.5, () => ze.npc);
check('club date starts', dt.startDate('zeynep', 'dans') && dt.date.venue && dt.date.venue.room === 'club');
{
  const kv = dt.date.venue, zc = ze.npc.character;
  pl.teleport(kv.x + kv.door.nx * 3, 0, kv.z + kv.door.nz * 3, kv.yaw + Math.PI); zc.teleport(kv.x + kv.door.nx * 4 + 1, 0, kv.z + kv.door.nz * 4, 0);
  await run(1);
  pl.teleport(kv.x, 0, kv.z, kv.yaw + Math.PI);
  await run(3, () => dt.date && dt.date.phase === 'inside');
  await run(1); await shot('date_club_inside');
  check('dance starts', dt.act() && dt.ui.danceOpen);
  await run(2.5); await shot('date_club_dance');
  dt.ui.danceSim(0.8); await run(0.5);
  check('dance done → leave', dt.date.phase === 'leave');
  it.exit(); await run(2);
  behind(ze, 4); zc.teleport(ze.home.x + 1, 0, ze.home.z, 0);
  await run(2, () => !dt.date);
  check('club date completed', !dt.date && ze.dates === 1 && ze.meter > 5, { meter: ze.meter });
}
// ---- phone call → appointment
check('call rings', dt.call('aylin') && dt.ui.callOpen);
await shot('date_phone_call');
dt.ui.answer(true);
check('appointment set', !!dt.appointment && dt.appointment.p === ay);
behind(ay, 2); await run(1.5, () => !!dt.date);
check('appointment → date', !!dt.date && dt.date.kept);
dt.endDate(false, 'cancel');
// ---- rewards: push the meter over thresholds with a completed date
ay.meter = 74; const owned0 = game.activities.wardrobe.owned.length;
dt.startDate('aylin', 'kahve'); dt.date.score = 1; dt.endDate(true);
check('rewards up to perk', ay.rewards.includes('outfit') && ay.rewards.includes('car') && ay.rewards.includes('perk') && game.activities.wardrobe.owned.includes('kordon') && owned0 > 0, { rewards: ay.rewards, meter: ay.meter });
check('perk: half price at the barber', game.salon.items('barber').find((x) => x.id === 'hair:fade').price === 60);
await run(2);
check('gift car parked at her place', !!(ay.carV && ay.carV.alive !== false));
const saved = game.save.get('dating');
check('dating saved', saved && saved.partners.aylin.met && saved.partners.aylin.rewards.length >= 3, saved && saved.partners.aylin);
R.meter = ay.meter;
R.errors = game.errors.map((e) => `${e.system}.${e.hook}: ${e.message}`);
check('no system errors', game.errors.length === 0, R.errors);
window.__harnessResult = R;
window.__harnessDone = true;
