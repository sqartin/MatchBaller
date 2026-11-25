// 9 — "Büyük İş": heist getaway driver. Pick up the crew, wait at the office, lose a 4-star wanted level, deliver them.
import { DENIZ, RIZA, SELIN, riza, selin, stand, board } from './_cast.js';

export default {
  id: 'buyuk_is', title: 'Büyük İş', giver: SELIN, reward: 8000, start: 'safehouse',
  brief: 'Vural Holding\'in kasası bu gece el değiştiriyor. Ekibi topla, bekle, sonra kimse yakalayamasın.',
  async run(m) {
    const home = m.poi('safehouse'), square = m.poi('clock_square'), stadium = m.poi('stadium_or_terminal'), marina = m.poi('marina_workshop');
    const office = m.along(home, 'police_station', 270);
    m.setTime(23.2, true);
    const suv = m.spawnVehicle('suv', m.offset(home, 0, 9), { color: 0x23262b, plate: '34 BZK 09', critical: 'Kaçış arabası gitti. Kaçış da.' });
    const sel = selin(m, stand(m, square, 4, 2), { critical: 'Selin vuruldu. Plan onunla birlikte bitti.' });
    const usta = riza(m, stand(m, stadium, 4, 2), { critical: 'Rıza Usta\'yı kaybettin. Bunu kimse affetmez.' });
    m.give('rifle', 150);
    if (!m.isRetry) await m.title();
    await m.phone([
      { who: SELIN, text: 'Vural Holding\'in Üsküdar\'daki ofisi. Kasada Baron\'un "emeklilik fonu" var. Bu gece o fon el değiştiriyor.', emotion: 'excited', intensity: 0.35 },
      { who: DENIZ, text: 'Ekip kim?', emotion: 'calm', intensity: 0.3 },
      { who: SELIN, text: 'Ben, sen ve o kasayı açabilecek tek kişi: yirmi yıl önce onu monte eden usta.', emotion: 'amused', intensity: 0.5 },
      { who: SELIN, text: 'Bozkır\'ı al. Önce beni karşı yakadan, Dolmabahçe Meydanı\'ndan; sonra ustayı Kadıköy Stadyumu\'nun önünden.', emotion: 'calm', intensity: 0.5 },
    ]);
    await m.enter(suv, 'Bozkır\'a bin');
    await m.reach(square, 7, { inVehicle: suv, stop: 3, text: 'Köprüden geç, Selin\'i Dolmabahçe Meydanı\'ndan al' });
    await board(m, sel, suv, 1);
    await m.reach(stadium, 7, { inVehicle: suv, stop: 3, text: 'Rıza Usta\'yı Kadıköy Stadyumu\'nun önünden al' });
    await board(m, usta, suv, 2);
    m.aside(() => m.dialogue([
      { who: RIZA, text: 'Ben bu yaşta soygun mu yapacağım?', emotion: 'annoyed', intensity: 0.6 },
      { who: SELIN, text: 'Soygun değil usta. Garanti kapsamında bakım.', emotion: 'amused', intensity: 0.5 },
      { who: RIZA, text: 'Garanti on yıl önce bitti.', emotion: 'annoyed', intensity: 0.4 },
      { who: SELIN, text: 'O zaman ücretli bakım. Ücreti de kasadan alacağız.', emotion: 'amused', intensity: 0.6 },
    ]));
    await m.reach(office, 7, { inVehicle: suv, stop: 3, text: 'Vural Holding\'in ofisine sür' });
    m.wanted.suppress(true);
    const door = stand(m, office, 7, 0);
    for (const n of [sel, usta]) { n.exitVehicle(); n.goTo(door, { run: true }); }
    await m.wait(3.5);
    for (const n of [sel, usta]) if (n.character) { if (n.character.vehicle) n.character.exitVehicle('right'); n.character.teleport(door.x, m.groundY(door.x, door.z), door.z, door.yaw); n.character.setVisible(false); n.setBehavior('idle'); }
    m.objective('Motoru çalışır tut, ekibi bekle');
    m.music('tension');
    let left = 26;
    const off = m.every((dt) => { left -= dt; m.counter('Kasa', `${Math.max(0, Math.ceil(left))} sn`); });
    const offFail = m.failIf(() => m.dist(m.player.position, office) > 45, 'Kaçış şoförü kaçmaz. En azından ekipsiz kaçmaz.');
    m.aside(() => m.dialogue([
      { who: RIZA, text: 'Kilit benim kilidim ama biri şifreyi değiştirmiş.', emotion: 'whisper', intensity: 0.5 },
      { who: SELIN, text: 'Deneyecek kaç kombinasyon var?', emotion: 'whisper', intensity: 0.5 },
      { who: RIZA, text: 'Bir milyon. Ama Baron\'un doğum gününü biliyorum. Adam her şeye kendi adını verir.', emotion: 'whisper', intensity: 0.4 },
      { who: SELIN, text: 'Açıldı. Usta, seni öpebilirim.', emotion: 'excited', intensity: 0.7 },
      { who: RIZA, text: 'Çantaları taşı yeter.', emotion: 'annoyed', intensity: 0.4 },
    ]));
    await m.until(() => left <= 0, { solve: () => { left = 0; } });
    off(); m.counter('Kasa', null);
    const alarm = m.game.audio.loop ? m.game.audio.loop('alarm', { position: door, volume: 0.9 }) : null;
    m.onCleanup(() => { if (alarm && alarm.stop) alarm.stop(0.2); });
    for (const n of [sel, usta]) if (n.character) n.character.setVisible(true);
    m.objective('Ekip geliyor, hazır ol');
    await board(m, sel, suv, 1);
    await board(m, usta, suv, 2);
    offFail();
    m.wanted.suppress(false);
    m.wanted.set(4);
    m.music('chase');
    m.objective('Dört yıldız. Polisi atlat');
    m.say(SELIN, 'Bas Deniz! Çantalar bende, usta bende, siren arkamızda!');  // emotion: excited 0.9
    m.aside(async () => { await m.wait(9); if (alarm && alarm.stop) alarm.stop(2); await m.dialogue([
      { who: RIZA, text: 'Yavaş! Bu arabanın rotlarını ben değiştirmedim, güvenmiyorum!', emotion: 'scared', intensity: 0.8 },
      { who: DENIZ, text: 'Usta, arkamızda dört ekip var.', emotion: 'urgent', intensity: 0.6 },
      { who: RIZA, text: 'Onların rotlarına hiç güvenmiyorum.', emotion: 'sarcastic', intensity: 0.5 },
    ]); });
    await m.wanted.untilClear();
    m.music('tension');
    await m.reach(marina, 7, { inVehicle: suv, stop: 3, text: 'Ekibi Moda\'daki tekne atölyesine götür', when: () => m.wanted.level === 0, whenText: 'Polisi atölyeye taşıma.' });
    m.objective(null); m.music(null);
    await m.dialogue([
      { who: SELIN, text: 'Baron\'un emeklilik fonu artık bizim sigortamız. Defterlerin kopyası da yarın sabah Komiser\'in masasında.', emotion: 'amused', intensity: 0.5 },
      { who: RIZA, text: 'Ben eve gidiyorum. Tansiyon ilacımı almadım, bir de banka soydum.', emotion: 'tired', intensity: 0.7 },
      { who: DENIZ, text: 'Ofisti usta.', emotion: 'amused', intensity: 0.4 },
      { who: RIZA, text: 'Daha beter.', emotion: 'tired', intensity: 0.6 },
    ]);
  },
};
