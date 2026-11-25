// 6 — "Sıcak Araba": steal the marked supercar from Baron's yalı in Beylerbeyi, lose a 3-star wanted level, deliver it to the respray.
import { DENIZ, SELIN, gang, stand } from './_cast.js';

export default {
  id: 'sicak_araba', title: 'Sıcak Araba', giver: SELIN, reward: 2500, start: 'safehouse',
  brief: 'Baron\'un yeğeninin sarı Fırtına\'sını Beylerbeyi\'ndeki yalıdan al, polisi atlat, Gökkuşağı Oto Boya\'ya götür.',
  async run(m) {
    const home = m.poi('safehouse'), villa = m.poi('baron_villa'), shop = m.poi('respray');
    m.reserve('respray');
    m.spawnVehicle('sedan', m.offset(home, 0, 9), { color: 0x6f7780 });
    const car = m.spawnVehicle('super', m.offset(villa, 0, 7), { color: 0xf2c500, plate: 'BARON 2', critical: 'Fırtına hurdaya döndü. Geçiş kartları da onunla birlikte.' });
    const guards = m.hostiles([gang(m, stand(m, villa, 4, 3), 0), gang(m, stand(m, villa, 5, 12), 1)], { blips: false });
    if (!m.isRetry) await m.title();
    await m.phone([
      { who: SELIN, text: 'Baron\'un yeğeni kaybettiği yarışı hazmedememiş. Yeni oyuncağıyla Beylerbeyi\'ndeki yalıda hava atıyor: sarı bir Fırtına.', emotion: 'amused', intensity: 0.5 },
      { who: DENIZ, text: 'Ve sen o oyuncağı istiyorsun.', emotion: 'sarcastic', intensity: 0.4 },
      { who: SELIN, text: 'Torpido gözünde amcasının Haydarpaşa Limanı geçiş kartları var. Arabayı al, Gökkuşağı Oto Boya\'ya götür. Rengi değişsin, kartlar bana gelsin.', emotion: 'calm', intensity: 0.4 },
      { who: DENIZ, text: 'Yalının korumaları?', emotion: 'worried', intensity: 0.3 },
      { who: SELIN, text: 'İki kişi. Biri sürekli telefonda. Öbürü maalesef değil.', emotion: 'sarcastic', intensity: 0.5 },
    ]);
    await m.reach(villa, 60, { text: 'Beylerbeyi\'ndeki Baron\'un Yalısı\'na git' });
    m.aside(async () => { await m.until(() => m.dist(m.player.position, villa) < 24); guards.attack(); });
    await m.enter(car, 'Sarı Fırtına\'yı çal');
    const alarm = m.game.audio.loop ? m.game.audio.loop('alarm', { position: car.position, volume: 0.8 }) : null;
    m.onCleanup(() => { if (alarm && alarm.stop) alarm.stop(0.2); });
    m.wanted.set(3);
    m.music('chase');
    m.objective('Polisi atlat');
    m.aside(async () => {
      await m.wait(3);
      await m.phone([
        { who: SELIN, text: 'Alarm doğrudan Emniyet\'e bağlıymış. Küçük bir ayrıntı. Kusura bakma.', emotion: 'amused', intensity: 0.4 },
        { who: DENIZ, text: 'Küçük ayrıntı arkamda üç ekip arabası olarak duruyor Selin.', emotion: 'angry', intensity: 0.6 },
        { who: SELIN, text: 'Boyahaneye polisle girme. Usta misafir sevmez.', emotion: 'urgent', intensity: 0.5 },
      ]);
      if (alarm && alarm.stop) alarm.stop(1.5);
    });
    await m.wanted.untilClear();
    m.music('tension');
    await m.reach(shop, 6, { inVehicle: car, stop: 3, text: 'Fırtına\'yı Gökkuşağı Oto Boya\'ya götür', when: () => m.wanted.level === 0, whenText: 'Önce polisi atlat.' });
    m.objective(null);
    m.freeze(true);
    await m.fade(1, 0.5);
    car.repair(); car.setColor(0x2d5f8a);
    try { m.game.audio.play('reload'); } catch (e) { /* optional */ }
    await m.wait(1.2);
    await m.fade(0, 0.7);
    m.freeze(false); m.music(null);
    await m.phone([
      { who: SELIN, text: 'Mavi. Cesur seçim. Kartlar torpidoda mı?', emotion: 'amused', intensity: 0.4 },
      { who: DENIZ, text: 'Kartlar, bir güneş gözlüğü ve yarım simit.', emotion: 'sarcastic', intensity: 0.4 },
      { who: SELIN, text: 'Simit senin. Haydarpaşa\'nın kapıları artık bize de açık.', emotion: 'warm', intensity: 0.5 },
    ]);
  },
};
