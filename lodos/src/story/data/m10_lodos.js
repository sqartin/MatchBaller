// 10 — "Lodos": finale in the storm. Chase Baron from Beşiktaş over the Boğaz bridge to Kız Kulesi, final confrontation, epilogue.
import { DENIZ, RIZA, BARON, TEKIN, riza, baron, tekin, gang, stand, talkShot, ramBonus } from './_cast.js';

export default {
  id: 'lodos', title: 'Lodos', giver: TEKIN, reward: 20000, start: 'clock_square',
  brief: 'Fırtına bastırdı, Baron kaçıyor. Köprüden Kız Kulesi\'ne kadar peşini bırakma.',
  async run(m) {
    const square = m.poi('clock_square'), isle = m.poi('lighthouse'), garage = m.poi('garage');
    m.setTime(19.5, true);
    m.setWeather('storm', 5);
    m.density(0.15, 0.1);
    m.wanted.suppress(true);
    m.music('finale');
    const mine = m.spawnVehicle('sport', m.offset(square, 0, 9), { color: 0x2d5f8a, plate: '34 LDS 10' });
    const limo = m.spawnVehicle('suv', m.along(square, isle, 110), { color: 0x0e0f12, plate: 'BARON 1', mode: 'physics', health: 3000, locked: true });
    const boss = baron(m, limo, { health: 400, weapon: 'pistol', accuracy: 0.45, behavior: 'idle', vehicle: limo, seat: 0 });
    const tail = m.spawnVehicle('sedan', m.along(square, isle, 80), { color: 0x14161a, mode: 'physics', health: 500, locked: true, driver: { preset: 'gang_b', team: 'gang', seed: 9 } });
    ramBonus(m, [tail], 34);
    if (!m.isRetry) await m.title();
    await m.phone([
      { who: TEKIN, text: 'Karaca. Defterlerin kopyası masamda. Bu sefer çekmeceye sığmadı.', emotion: 'calm', intensity: 0.5 },
      { who: DENIZ, text: 'Yani Baron\'u alıyorsunuz.', emotion: 'calm', intensity: 0.4 },
      { who: TEKIN, text: 'Alacaktım. Biri haber uçurmuş; Kız Kulesi\'nin önündeki teknesine gidiyor. Bu fırtınada ekiplerim köprüyü kırk dakikadan önce tutamaz.', emotion: 'urgent', intensity: 0.6 },
      { who: DENIZ, text: 'Benden ne istiyorsunuz Komiser?', emotion: 'worried', intensity: 0.3 },
      { who: TEKIN, text: 'Resmî olarak hiçbir şey. Gayriresmî olarak: Boğaz Köprüsü\'nde hız sınırı bu gece uygulanmıyor.', emotion: 'sarcastic', intensity: 0.35 },
    ]);
    m.objective('Bir araca bin');
    await m.until(() => m.player.inVehicle, { solve: () => m.seatPlayer(mine) });
    const drv = m.driver(limo);
    drv.goto(isle, { speed: 20, obey: false, arriveRadius: 14 });
    const td = m.driver(tail); if (td) td.chase(m.player, { aggression: 0.8, speed: 26 });
    const mark = m.blip(limo, { type: 'enemy', marker: 'arrow', color: 0xff5a5f, height: 3 });
    m.objective('Baron\'un Bozkır\'ını Kız Kulesi\'ne kadar kovala');
    let lost = 0;
    const off = m.every((dt) => {
      if (limo.health < 1500) limo.health = 1500;               // armoured: the chase always ends at the lighthouse
      const d = m.dist(m.player.position, limo);
      m.counter('Mesafe', `${Math.round(d)} m`);
      lost = d > 270 ? lost + dt : 0;
    });
    const offLost = m.failIf(() => lost > 12, 'Baron teknesine ulaştı. Lodos onu da aldı götürdü.');
    m.aside(async () => { await m.wait(12); await m.dialogue([
      { who: DENIZ, text: 'Zırhlı Bozkır. Tabii ki zırhlı.', emotion: 'sarcastic', intensity: 0.6 },
      { who: TEKIN, text: 'Durdurmaya çalışma, sadece gözden kaçırma. Kız Kulesi\'nde yol biter.', emotion: 'urgent', intensity: 0.6 },
    ]); });
    await m.until(() => drv.arrived === true || m.dist(limo, isle) < 18, { solve: () => {
      limo.teleport(isle.x, m.groundY(isle.x, isle.z) + 0.5, isle.z, isle.yaw);
      const b = m.offset(isle, 0, -28);
      if (m.player.vehicle) m.player.vehicle.teleport(b.x, m.groundY(b.x, b.z) + 0.5, b.z, b.yaw);
    } });
    off(); offLost(); drv.stop(); mark.remove(); m.counter('Mesafe', null);
    if (tail.alive) { const d = m.driver(tail); if (d) d.stop(); }
    // ---- the lighthouse
    boss.exitVehicle();
    await m.wait(1.5);
    const bs = stand(m, isle, 4, 6);
    if (boss.character) { if (boss.character.vehicle) boss.character.exitVehicle('right'); boss.character.teleport(bs.x, m.groundY(bs.x, bs.z), bs.z, bs.yaw); boss.character.invulnerable = true; }
    const men = [[3, -2, 'smg'], [6, 12, 'rifle'], [2, 16, 'smg']].map((s, i) => gang(m, stand(m, isle, s[0], s[1]), i, { weapon: s[2], health: 100, accuracy: 0.4, behavior: 'idle' }));
    await m.cutscene([
      talkShot(boss, [
        { who: BARON, text: 'Karaca\'nın çocuğu. Baban da inatçıydı. O da bir tamirhane uğruna gitti sayılır.', emotion: 'threatening', intensity: 0.7 },
        { who: DENIZ, text: 'Babam borcundan gitti. Borcu da sanaydı.', emotion: 'angry', intensity: 0.7 },
        { who: BARON, text: 'Bu şehirde herkes bana borçlu evlat. Lodos bile benden izin alıp eser.', emotion: 'threatening', intensity: 0.9 },
      ], { from: [1.2, 1.5, 3.4], move: [-0.12, 0, 0] }),
    ]);
    if (boss.character) boss.character.invulnerable = false;
    let beaten = false;
    m.every(() => {
      const c = boss.character;
      if (!beaten && c && c.health <= 160) { beaten = true; c.invulnerable = true; boss.setBehavior('cower'); m.say(BARON, 'Yeter! Yeter… Dur.'); }  // emotion: scared 0.9
    });
    const pack = m.hostiles([...men, boss]);
    pack.attack();
    m.objective('Baron\'u ve adamlarını durdur');
    await m.until(() => beaten && men.every((n) => !n.alive), { solve: () => {
      for (const n of men) if (n.alive && n.character) n.character.kill({ source: m.player.character, type: 'bullet' });
      if (boss.character && !beaten) boss.character.health = 150;
    } });
    m.objective(null);
    const cop = tekin(m, stand(m, isle, 3, 2), { behavior: 'idle' });
    m.spawnVehicle('police', m.offset(isle, -2.5, -8), { mode: 'parked' });
    m.setWeather('rain', 10);
    await m.cutscene([
      talkShot(cop, [
        { who: BARON, text: 'Tekin… Sen de mi? Sana kaç maaş ödedim ben?', emotion: 'angry', intensity: 0.7 },
        { who: TEKIN, text: 'On bir. Hepsi dosyada Haldun Bey. Kendi el yazımla.', emotion: 'calm', intensity: 0.7 },
      ], { from: [2.4, 1.7, 5], fov: 44 }),
      talkShot(cop, [
        { who: TEKIN, text: 'Karaca. Sen bu gece burada değildin. Ben geldiğimde her şey böyleydi. Anlaştık mı?', emotion: 'calm', intensity: 0.5 },
        { who: DENIZ, text: 'Ben zaten hiç dönmedim Komiser.', emotion: 'tired', intensity: 0.5 },
        { who: TEKIN, text: 'Güzel. Dönmemiş biri için fena iş çıkardın.', emotion: 'warm', intensity: 0.4 },
      ]),
    ]);
    // ---- epilogue
    await m.fade(1, 1.2);
    m.setWeather('clear', 2); m.setTime(6.6, true);
    m.putPlayer(m.offset(garage, 2.5, -1));
    const usta = riza(m, stand(m, garage, 5, 2));
    m.music('calm');
    await m.wait(0.8);
    m.fade(0, 1.6);
    await m.cutscene([
      { at: garage, from: [-6, 3.5, -12], lookUp: 2, fov: 48, move: [0.4, 0, 0.3], seconds: 4, lines: [
        { who: RIZA, text: 'Tapu geri geldi. Postayla. İçinde bir de not: "Garanti kapsamında." Selin\'in yazısı.', emotion: 'warm', intensity: 0.7 },
      ] },
      talkShot(usta, [
        { who: DENIZ, text: 'Dükkân senin usta.', emotion: 'warm', intensity: 0.6 },
        { who: RIZA, text: 'Bizim. Tabelaya adını yazdırdım. Yanlış yazmışlar, "Deniz Kraca". Düzelttirmedim, indirimli oldu.', emotion: 'laughing', intensity: 0.7 },
        { who: RIZA, text: 'Lodos dindi. İstanbul\'da lodos esince herkesin maskesi düşer derler. Seninki düşmedi, çünkü hiç takmamışsın.', emotion: 'warm', intensity: 0.6 },
        { who: DENIZ, text: 'Çay var mı?', emotion: 'warm', intensity: 0.4 },
        { who: RIZA, text: 'Demliyorum. Sen şu Sardalya\'nın balatalarına bak.', emotion: 'warm', intensity: 0.5 },
      ]),
    ]);
    await m.banner({ kind: 'info', title: 'LODOS', subtitle: 'Bir Deniz Karaca hikâyesi  ·  Oynadığın için teşekkürler', seconds: 7 });
  },
};
