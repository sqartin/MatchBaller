// 1 — "Eve Dönüş": tutorial. Ferry pier → walk to Rıza's old hatchback → drive to the garage.
import { DENIZ, RIZA, riza, stand, talkShot, touch } from './_cast.js';

export default {
  id: 'eve_donus', title: 'Eve Dönüş', giver: RIZA, reward: 250, start: 'ferry_pier',
  brief: 'Beş yıl sonra İstanbul. Üsküdar İskelesi\'ndeki eski Sardalya\'yı al, köprüden geçip Kasımpaşa\'daki tamirhaneye sür.',
  async run(m) {
    const pier = m.poi('ferry_pier'), garage = m.poi('garage');
    m.setTime(17.6); m.setWeather('clear', 0);
    m.wanted.suppress(true);
    const spot = m.along(pier, garage, 75);
    const car = m.spawnVehicle('hatch', m.offset(spot, 2.2, 0), { color: 0x7c8f6a, plate: '34 RZA 61', critical: 'Sardalya hurdaya döndü. Rıza Usta bunu asla unutmayacak.' });
    const usta = riza(m, stand(m, garage, 5, 3));

    await m.intro([
      { at: pier, from: [9, 16, -34], look: m.player, lookUp: 1, fov: 50, move: [0, -0.6, 2.2], seconds: 5.5,
        lines: [{ who: DENIZ, text: 'Beş yıl. Üsküdar vapuru aynı vapur, martılar aynı martılar. Bir tek ben biraz daha borçluyum.', emotion: 'tired', intensity: 0.5 }] },
      { at: m.player, from: [1.1, 1.6, 3.2], lookUp: 1.5, fov: 38,
        lines: [{ who: DENIZ, text: 'İstanbul. Evim. Maalesef.', emotion: 'sarcastic', intensity: 0.5 }] },
    ]);
    await m.title();
    await m.phone([
      { who: RIZA, text: 'Deniz! Vapurdan indin mi? İskelenin ucuna Sardalya\'yı bıraktım. Anahtar güneşlikte.', emotion: 'warm', intensity: 0.7 },
      { who: DENIZ, text: 'Güneşlikte mi? Usta, bu şehirde araba böyle mi bırakılır?', emotion: 'sarcastic', intensity: 0.5 },
      { who: RIZA, text: 'O arabayı çalan iki sokak sonra pişman olup geri getirir. Hadi, yürü.', emotion: 'amused', intensity: 0.5 },
    ]);
    m.notify(touch(m) ? 'Sol çubukla yürü, ekranı sürükleyerek etrafına bak.' : 'WASD ile yürü, fareyle etrafına bak. Shift: koş.', 7);
    await m.reach(car, 7, { onFoot: true, text: 'İskelenin ucundaki Sardalya\'ya yürü', marker: 'arrow' });
    m.notify(touch(m) ? 'Araca yaklaş ve BİN düğmesine dokun.' : 'Araca yaklaş ve F tuşuna bas.', 6);
    await m.enter(car, 'Sardalya\'ya bin');
    m.notify(touch(m) ? 'Sağdaki pedallarla gaz ve fren, sol çubukla direksiyon.' : 'W gaz, S fren, A/D direksiyon, Boşluk el freni.', 7);
    m.aside(async () => {
      await m.wait(14);
      await m.phone([
        { who: RIZA, text: 'Debriyaj biraz yukarıdan kavrar. Fren biraz aşağıdan. Direksiyon da kendi bildiğini okur.', emotion: 'amused', intensity: 0.4 },
        { who: DENIZ, text: 'Yani her şey bıraktığım gibi.', emotion: 'sarcastic', intensity: 0.4 },
        { who: RIZA, text: 'Radyo çalışıyor ama. Onu ben tamir ettim.', emotion: 'warm', intensity: 0.6 },
      ]);
    });
    await m.reach(garage, 7, { inVehicle: car, stop: 4, text: 'Köprüden geç, Rıza Usta\'nın Kasımpaşa\'daki tamirhanesine sür' });
    m.objective(null);
    await m.cutscene([
      talkShot(usta, [
        { who: RIZA, text: 'Bak sen. Beş yılda bir kart atmadın ama arabayı çizmeden getirdin. Önceliklerin belli.', emotion: 'sarcastic', intensity: 0.6 },
        { who: DENIZ, text: 'Dükkân ne durumda usta?', emotion: 'worried', intensity: 0.4 },
        { who: RIZA, text: 'Dükkân ayakta. Ben ayaktayım. Baron denen adam da kapıda, elinde ipotek kâğıdıyla bekliyor.', emotion: 'tired', intensity: 0.6 },
      ]),
      talkShot(usta, [
        { who: DENIZ, text: 'Haldun Vural mı? Haydarpaşa\'daki?', emotion: 'worried', intensity: 0.5 },
        { who: RIZA, text: 'Limanın yarısı onun. Öbür yarısı ona borçlu. Biz ikinci yarıdayız.', emotion: 'sarcastic', intensity: 0.45 },
        { who: RIZA, text: 'Neyse. Yarın iş var. Sardalya sende kalsın; zaten senden başka isteyen yok.', emotion: 'warm', intensity: 0.5 },
      ], { from: [-1.6, 1.7, 4.2], fov: 46 }),
    ]);
  },
};
