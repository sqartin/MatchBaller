// e2e (built game): the venue fronts (casino, barbers, tattoo parlours, date lokanta + club) in the real city.
//   node tools/e2e.mjs tests/e2e/leisure_fronts.js --name leisure_fronts --mobile --quality potato --timeout 300
await sleep(1200);
const r = { fronts: {} };
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(2500);
game.missions.abort(); await sleep(300);
const step = async (sec) => { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await sleep(0); } };
const venues = [game.casino.venue, ...game.salon.venues.list, ...game.dating.venues.list];
for (const v of venues) {
  const d = v.door;
  game.devmenu.cheats.teleport(d.x + d.nx * 5 + d.nz * 2.5, d.z + d.nz * 5 - d.nx * 2.5, d.yaw + Math.PI);
  await step(2.5);
  game.cameraRig.cinematic({ position: [d.x + d.nx * 9 - d.nz * 3, d.y + 2.6, d.z + d.nz * 9 + d.nx * 3], lookAt: [d.x, d.y + 2.0, d.z], fov: 55, blend: 0 });
  await step(0.4); await sleep(400);
  r.fronts[v.id] = { built: !!v.front, at: [Math.round(d.x), Math.round(d.z)], district: game.world.districtAt(d.x, d.z).name };
  await shot('front_' + v.id);
  game.cameraRig.endCinematic(0);
}
r.errors = game.errors.map((x) => x.system + '.' + x.hook + ':' + x.message).slice(0, 10);
return r;
