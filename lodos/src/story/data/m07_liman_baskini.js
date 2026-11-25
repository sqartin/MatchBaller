// 7 — "Liman Baskını": destroy the smugglers' vans in the container yard, then shake off the police.
import { DENIZ, SELIN, selin, gang, stand, talkShot, ramBonus } from './_cast.js';

export default {
  id: 'liman_baskini', title: 'Liman Baskını', giver: SELIN, reward: 3500, start: 'port_gate',
  brief: 'Haydarpaşa\'daki Konteyner Sahası\'nda dört kaçak yüklü Hamal\'ı havaya uçur ve limandan kaybol.',
  async run(m) {
    const gate = m.poi('port_gate'), yard = m.poi('container_yard');
    m.setTime(21.4);
    const sel = selin(m, stand(m, gate, 5, 2));
    await m.intro([
      talkShot(sel, [
        { who: SELIN, text: 'Geçiş kartları işe yaradı. Konteyner Sahası\'nda dört Hamal var; Baron bu gece onlarla "sigortasız elektronik" taşıyacak.', emotion: 'calm', intensity: 0.4 },
        { who: DENIZ, text: 'Polise haber versek?', emotion: 'worried', intensity: 0.3 },
        { who: SELIN, text: 'Komiser Tekin\'in masasına üç dosya bıraktım. Üçü de çekmecede duruyor. Dördüncüyü sen yazacaksın. Yüksek sesle.', emotion: 'threatening', intensity: 0.4 },
        { who: SELIN, text: 'Arı-45. Vızıltısı kötü, sokması beter. Kamyonetleri uçur, sonra kaybol.', emotion: 'amused', intensity: 0.5 },
      ]),
    ]);
    m.give('smg', 240);
    await m.title();
    await m.reach(yard, 80, { text: 'Konteyner Sahası\'na git' });
    m.wanted.suppress(true);
    m.density(0.2, 0);
    const vans = [-26, -13, 13, 27].map((f, i) => m.spawnVehicle('van', m.offset(yard, 1.2, f), { color: i % 2 ? 0x3b3f45 : 0x8d8f86, health: 330, locked: true }));
    ramBonus(m, vans, 22);
    const marks = new Map(vans.map((v) => [v, m.blip(v, { type: 'enemy', marker: 'arrow', color: 0xff5a5f, height: 3.2 })]));
    const guards = m.hostiles([[5, -20, 'pistol'], [6, -6, 'smg'], [5, 6, 'pistol'], [6, 20, 'smg'], [5, 32, 'pistol']].map((s, i) => gang(m, stand(m, yard, s[0], s[1]), i, { weapon: s[2] })), { blips: false });
    m.aside(async () => { await m.until(() => m.dist(m.player.position, yard) < 45 || vans.some((v) => !v.alive)); guards.attack(); });
    m.objective('Kaçak yüklü Hamal\'ları yok et');
    m.music('chase');
    const left = () => vans.filter((v) => v.alive).length;
    const off = m.every(() => {
      m.counter('Hamal', `${4 - left()}/4`);
      for (const [v, h] of marks) if (!v.alive) { h.remove(); marks.delete(v); }
    });
    await m.until(() => left() === 0, { solve: () => { for (const v of vans) if (v.alive) v.explode(); } });
    off(); m.counter('Hamal', null);
    m.wanted.suppress(false);
    m.wanted.set(3);
    m.say(SELIN, 'Dört üzerinden dört. Haydarpaşa güvenliği bu sefer gerçekten polisi aradı. Kaybol.');  // emotion: urgent 0.7
    m.objective('Polisi atlat ve limandan uzaklaş');
    await m.wanted.untilClear();
    await m.until(() => m.dist(m.player.position, yard) > 220, { solve: () => m.putPlayer('respray') });   // the port gate is only ~150 m from the yard on the İstanbul map
    m.objective(null); m.music(null);
    await m.phone([
      { who: SELIN, text: 'Baron sigortasını arıyor. Sigortası da onu arıyor. Kimse açmıyor.', emotion: 'laughing', intensity: 0.6 },
      { who: DENIZ, text: 'Komiser dördüncü dosyayı okur mu dersin?', emotion: 'sarcastic', intensity: 0.3 },
      { who: SELIN, text: 'Okumak zorunda kalmayacak. Boğaz\'ın iki yakasından da görünüyordu.', emotion: 'amused', intensity: 0.6 },
    ]);
  },
};
