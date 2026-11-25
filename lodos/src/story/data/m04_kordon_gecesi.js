// 4 — "Boğaz Gecesi" (id kordon_gecesi): night street race along the Anatolian shore (Moda → Haydarpaşa → Üsküdar → Moda) with checkpoints against three AI racers.
import { DENIZ, SELIN, selin, stand, talkShot } from './_cast.js';
import { buildCheckpoints, runRace } from '../race.js';

export default {
  id: 'kordon_gecesi', title: 'Boğaz Gecesi', giver: SELIN, reward: 1500, start: 'beach_club',
  brief: 'Ayda bir gece Anadolu yakasının sahil yolunda ışıklar "arızalanır". Yarışı kazan, Baron\'un yeğeninin parasını al.',
  async run(m) {
    const club = m.poi('beach_club');
    m.setTime(22.4, true);
    m.density(0.2, 0.4);
    m.wanted.suppress(true);
    const sel = selin(m, stand(m, club, 5, 2));
    const car = m.spawnVehicle('sport', m.offset(club, -2.4, 0), { color: 0xd9482b, plate: '34 PYZ 04', critical: 'Poyraz GT pert. Selin\'e bunu sen söyleyeceksin.' });
    await m.intro([
      talkShot(sel, [
        { who: SELIN, text: 'Boğaz Gecesi. Ayda bir, belediyenin ışıkları "arızalanır", Moda\'dan Üsküdar\'a bütün sahil yolu piste döner.', emotion: 'excited', intensity: 0.5 },
        { who: DENIZ, text: 'Ve sen beni buraya manzara için çağırmadın.', emotion: 'sarcastic', intensity: 0.5 },
        { who: SELIN, text: 'Birincilik ödülünü Baron\'un yeğeni koyuyor. Parayı ondan almak hoşuma gider. Poyraz GT senin, ödülün yarısı benim.', emotion: 'amused', intensity: 0.6 },
        { who: DENIZ, text: 'Arabanın geri kalanı?', emotion: 'sarcastic', intensity: 0.4 },
        { who: SELIN, text: 'Çizilirse o da senin.', emotion: 'amused', intensity: 0.5 },
      ]),
    ]);
    await m.title();
    await m.enter(car, 'Poyraz GT\'ye bin');
    const checkpoints = buildCheckpoints(m, [car, 'stadium_or_terminal', 'port_gate', 'safehouse', 'race_5', 'beach_club'], 170);
    const res = await runRace(m, {
      checkpoints, vehicle: car, failOnLoss: true, lossReason: 'Moda\'da ikinci olana kimse çay ısmarlamaz.',
      rivals: [
        { type: 'muscle', color: 0xe0a526, skill: 0.6, name: 'Yeğen' },
        { type: 'sport', color: 0x2d5f8a, skill: 0.56 },
        { type: 'sedan', color: 0xf4f5f7, skill: 0.5 },
      ],
    });
    m.objective(null); m.music(null);
    await m.phone([
      { who: SELIN, text: 'Yeğenin suratını görmeliydin. Amcasına telefon ediyor, ağlamaklı.', emotion: 'laughing', intensity: 0.8 },
      { who: DENIZ, text: `${Math.round(res.time)} saniye. Poyraz fena değilmiş.`, emotion: 'excited', intensity: 0.4 },
      { who: SELIN, text: 'Para temiz, araba neredeyse temiz. Bu arada artık seni bu şehirde tanıyorlar; yarış arayan seni bulur.', emotion: 'warm', intensity: 0.5 },
    ]);
    m.notify('Sokak yarışları açıldı: haritadaki yarış noktalarına git.', 7);
  },
};
