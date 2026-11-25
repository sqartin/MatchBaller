// 3 — "Gölge": tail the accountant's car from Dolmabahçe Meydanı (Beşiktaş) across the Boğaz bridge to warehouse 13 without being noticed or losing it.
import { DENIZ, SELIN, selin, baron, gang, stand, talkShot } from './_cast.js';

export default {
  id: 'golge', title: 'Gölge', giver: SELIN, reward: 900, start: 'marina_workshop',
  brief: 'Baron\'un muhasebecisini Beşiktaş\'taki Dolmabahçe Meydanı\'ndan itibaren izle. Ne çok yakın, ne çok uzak.',
  async run(m) {
    const marina = m.poi('marina_workshop'), square = m.poi('clock_square'), depot = m.poi('warehouse_13');
    m.setTime(18.6);
    m.wanted.cap(1);
    const sel = selin(m, stand(m, marina, 5, 2));
    const mine = m.spawnVehicle('sedan', m.offset(marina, 0, 9), { color: 0x6f7780 });
    const target = m.spawnVehicle('sedan', m.along(square, depot, 14), { color: 0x14161a, plate: '34 VRL 13', mode: 'physics', locked: true,
      driver: { preset: 'civilian', team: 'civilian', seed: 77 }, critical: 'Muhasebecinin arabası yandı. Evraklar da.' });
    await m.intro([
      talkShot(sel, [
        { who: SELIN, text: 'Siyah Meltem, plakası VRL 13. Dolmabahçe\'deki saat kulesinin dibindeki kahvede her akşam aynı masada oturur, sonra evrakları bir yere götürür.', emotion: 'calm', intensity: 0.4 },
        { who: DENIZ, text: 'Nereye?', emotion: 'calm', intensity: 0.3 },
        { who: SELIN, text: 'Bilsem seni çağırmazdım. Gri Meltem senin; şehrin en sıkıcı arabası, kimse dönüp bakmaz.', emotion: 'sarcastic', intensity: 0.5 },
        { who: SELIN, text: 'Dibine girme, fark eder. Fazla da kopma, kaybedersin. İlişkiler gibi düşün.', emotion: 'amused', intensity: 0.5 },
      ]),
    ]);
    await m.title();
    m.objective('Bir araca bin');
    await m.until(() => m.player.inVehicle, { solve: () => m.seatPlayer(mine) });
    await m.reach(target, 45, { inVehicle: true, text: 'Dolmabahçe Meydanı\'ndaki siyah Meltem\'i bul', solveBehind: 30 });
    const drv = m.driver(target);
    drv.goto(depot, { speed: 12, obey: true, arriveRadius: 10 });
    const mark = m.blip(target, { type: 'enemy', marker: 'arrow', color: 0xffb23e, height: 2.4 });
    m.objective('Muhasebeciyi fark ettirmeden izle');
    m.music('tension');
    let heat = 0, lost = 0, warned = false, grace = 5;
    const off = m.every((dt) => {
      const d = m.dist(m.player.position, target);
      grace -= dt;
      if (grace < 0) heat += (d < 11 ? 30 : d < 21 ? 11 : -7) * dt;
      heat = Math.max(0, Math.min(100, heat));
      if (d > 125) { lost += dt; if (!warned) { warned = true; m.notify('Arayı çok açtın, kaybediyorsun!'); } } else { lost = 0; warned = false; }
      m.counter('Şüphe', `%${Math.round(heat)}`);
    });
    m.failIf(() => heat >= 100, 'Fark edildin. Muhasebeci gaza bastı, evraklar gitti.');
    m.failIf(() => lost > 10, 'İzini kaybettin. Siyah Meltem İstanbul trafiğine karıştı.');
    m.aside(async () => {
      await m.wait(20);
      await m.phone([
        { who: SELIN, text: 'Nasıl gidiyor?', emotion: 'calm', intensity: 0.4 },
        { who: DENIZ, text: 'Köprüye çıktı, sinyal vermeden şerit değiştiriyor. Muhasebeci olduğuna emin misin?', emotion: 'sarcastic', intensity: 0.5 },
        { who: SELIN, text: 'Baron\'un muhasebecisi. Kurallar onlara ayrı işler.', emotion: 'sarcastic', intensity: 0.4 },
      ]);
    });
    await m.until(() => drv.arrived === true || m.dist(target, depot) < 14, { solve: () => {
      target.teleport(depot.x, m.groundY(depot.x, depot.z) + 0.5, depot.z, depot.yaw);
      const b = m.offset(depot, 0, -42);
      if (m.player.vehicle) m.player.vehicle.teleport(b.x, m.groundY(b.x, b.z) + 0.5, b.z, b.yaw);
    } });
    off(); mark.remove(); drv.stop(); m.counter('Şüphe', null);
    const boss = baron(m, stand(m, depot, 5, 6), { behavior: 'idle' });
    gang(m, stand(m, depot, 6, 9), 0, { behavior: 'idle' }); gang(m, stand(m, depot, 6, 3), 1, { behavior: 'idle' });
    await m.cutscene([
      { at: boss.character || depot, from: [2, 2.2, 15], lookUp: 1.4, fov: 26, move: [0.25, 0, 0], lines: [
        { who: SELIN, text: 'Gördün mü? Gri takım elbiseli. Haldun Vural. Nam-ı diğer Baron.', emotion: 'whisper', intensity: 0.6 },
        { who: DENIZ, text: 'Muhasebecisini depoda mı karşılıyor?', emotion: 'whisper', intensity: 0.5 },
        { who: SELIN, text: 'Haydarpaşa\'da on üç numaralı depo. Resmî kayıtlarda boş. Gayriresmî kayıtlarda… işte onu öğreneceğiz.', emotion: 'whisper', intensity: 0.5 },
        { who: SELIN, text: 'Fotoğrafı aldım. Şimdi kimse plakanı ezberlemeden uzaklaş.', emotion: 'urgent', intensity: 0.6 },
      ] },
    ]);
    await m.reach('port_gate', 9, { text: 'Liman Kapısı\'ndan sessizce çık' });
  },
};
