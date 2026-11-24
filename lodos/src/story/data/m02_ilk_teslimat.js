// 2 — "İlk Teslimat": timed fragile delivery from the garage to Selin's boat workshop (cargo breaks with vehicle damage).
import { DENIZ, RIZA, SELIN, riza, selin, stand, talkShot } from './_cast.js';

export default {
  id: 'ilk_teslimat', title: 'İlk Teslimat', giver: RIZA, reward: 600, start: 'garage',
  brief: 'Bir enjeksiyon pompası ve bir kasa ev turşusu. İkisi de köprünün öbür yakasına, Moda\'daki marinaya tek parça varacak.',
  async run(m) {
    const garage = m.poi('garage'), marina = m.poi('marina_workshop');
    m.wanted.cap(2);
    const usta = riza(m, stand(m, garage, 5, 2));
    const truck = m.spawnVehicle('pickup', m.offset(garage, 0, 9), { color: 0x9aa3ab, plate: '34 TRS 02', critical: 'Kamyonet de gitti, turşu da. Rıza Usta\'nın annesi mezarında dönüyor.' });
    await m.intro([
      talkShot(usta, [
        { who: RIZA, text: 'Moda\'da, Kalamış marinasında Selin Aksoy diye biri var. Tekne tamircisi. En azından tabelada öyle yazıyor.' },
        { who: RIZA, text: 'Yörük\'ün kasasında siparişi duruyor: yenilenmiş bir enjeksiyon pompası. Yanında da annemin tarifinden bir kasa turşu.' },
        { who: DENIZ, text: 'Hangisi daha kırılgan?' },
        { who: RIZA, text: 'Pompa sigortalı. Turşu değil.' },
      ]),
    ]);
    await m.title();
    await m.enter(truck, 'Yörük kamyonete bin');
    let load = 100;
    m.on('vehicle:damaged', (e) => { if (e && e.vehicle === truck) load = Math.max(0, load - e.amount / 4.5); });
    m.every(() => m.counter('Yük', `%${Math.ceil(load)}`));
    m.failIf(() => load <= 0, 'Turşular asfaltta. Pompa da pek iyi görünmüyor.');
    const timer = m.timer(340, 'Teslimat', { reason: 'Geç kaldın. Selin Aksoy geç kalanlarla çalışmaz.' });
    m.music('tension');
    m.aside(async () => {
      await m.wait(18);
      await m.phone([
        { who: SELIN, text: 'Deniz Karaca? Rıza Usta\'nın çırağı. Ben Selin. Pompam nerede?' },
        { who: DENIZ, text: 'Yolda. Turşularla birlikte.' },
        { who: SELIN, text: 'Turşu mu? Rıza Usta beni seviyor galiba. Süren işliyor; köprüde sirkeyi sarsma.' },
      ]);
    });
    const sel = selin(m, stand(m, marina, 5, 2));
    await m.reach(marina, 7, { inVehicle: truck, stop: 4, text: 'Yükü kırmadan Moda\'daki tekne atölyesine götür' });
    timer.stop();
    m.objective(null); m.music(null);
    const intact = load >= 80;
    await m.cutscene([
      talkShot(sel, [
        { who: SELIN, text: intact ? 'Tam vaktinde. Kavanozlar da tek parça. Rallicilerin hepsi böyle nazik mi sürer?' : 'Vaktinde geldin. Kavanozların yarısı gelmemiş ama. Kasadan sirke damlıyor.' },
        { who: DENIZ, text: intact ? 'Sadece yük turşuysa.' : 'Yol bozuktu.' },
        { who: SELIN, text: 'Bu şehirde nazik sürülmesi gereken çok yük var. Çoğu da turşu değil.' },
        { who: SELIN, text: 'Baron\'un muhasebecisi yarın akşam bir bagaj dolusu evrak taşıyacak. Onu uzaktan izleyecek biri lazım. Bir düşün.' },
      ]),
    ]);
    if (intact) { m.bonus(150); m.notify('Hasarsız teslimat primi: +150 ₺'); }
  },
};
