// 5 — "Tahsilat": on-foot shootout at warehouse 13, collect the cash, get out of the port.
import { DENIZ, RIZA, riza, gang, stand, talkShot } from './_cast.js';

export default {
  id: 'tahsilat', title: 'Tahsilat', giver: RIZA, reward: 2000, start: 'garage',
  brief: 'Baron\'un tahsilatçıları dükkânın kasasını boşalttı. Para Haydarpaşa\'daki 13 Numaralı Depo\'da sayılıyor.',
  async run(m) {
    const garage = m.poi('garage'), depot = m.poi('warehouse_13');
    const usta = riza(m, stand(m, garage, 5, 2));
    m.spawnVehicle('hatch', m.offset(garage, 0, 9), { color: 0x7c8f6a, plate: '34 RZA 61' });
    await m.intro([
      talkShot(usta, [
        { who: RIZA, text: 'Baron\'un tahsilatçıları dün geldi. Kasadaki parayı "koruma bedeli" diye aldılar. Fiş de kesmediler.', emotion: 'angry', intensity: 0.5 },
        { who: DENIZ, text: 'Para şimdi nerede?', emotion: 'angry', intensity: 0.4 },
        { who: RIZA, text: 'Haydarpaşa\'da, on üç numaralı depoda sayıyorlarmış. Selin öyle diyor. O kız her şeyi biliyor, ürkütücü.', emotion: 'amused', intensity: 0.4 },
      ]),
      talkShot(usta, [
        { who: RIZA, text: 'Al şunu. Kırlangıç. Ben hiç kullanmadım; sen de mecbur kalmadıkça kullanma.', emotion: 'worried', intensity: 0.5 },
        { who: DENIZ, text: 'Mecbur kalacağım gibi duruyor usta.', emotion: 'tired', intensity: 0.4 },
        { who: RIZA, text: 'O zaman ıskalama. Mermi pahalı.', emotion: 'calm', intensity: 0.5 },
      ], { from: [-1.5, 1.7, 4], fov: 46 }),
    ]);
    m.give('pistol', 84);
    await m.title();
    await m.reach(depot, 75, { text: 'Köprüden geç, Haydarpaşa\'daki 13 Numaralı Depo\'ya git' });
    m.wanted.suppress(true);
    m.density(0.3, 0);
    const spots = [[6, -13, 'pistol'], [7, 1, 'pistol'], [6, 13, 'smg'], [9, 7, 'pistol'], [4, -22, 'pistol'], [5, 23, 'smg']];
    const crew = m.hostiles(spots.map((s, i) => gang(m, stand(m, depot, s[0], s[1]), i, { weapon: s[2] })));
    m.objective('Tahsilatçıları etkisiz hale getir');
    m.music('chase');
    const offC = m.every(() => m.counter('Kalan', crew.alive()));
    m.aside(async () => { await m.until(() => m.dist(m.player.position, depot) < 42 || crew.alive() < spots.length); crew.attack(); });
    await crew.untilDead();
    offC(); m.counter('Kalan', null);
    let got = 0;
    const bags = [[7, -3], [8, 4], [6, 10]].map((s) => m.spawnPickup('money', m.offset(depot, s[0], s[1]), { amount: 450, onCollect: () => { got++; } }));
    const marks = bags.filter(Boolean).map((b) => m.blip(b.position, { type: 'pickup', marker: 'ring', radius: 1.4, color: 0x1fd6c7, route: false }));
    m.objective('Parayı topla');
    await m.until(() => got >= bags.filter(Boolean).length, { solve: () => { for (const b of bags) if (b && b.active !== false) m.game.pickups.collect(b); } });
    for (const h of marks) h.remove();
    m.say(DENIZ, 'Üç çanta. Fişini de ben keseyim bari.');  // emotion: sarcastic 0.6
    const backup = m.hostiles([0, 1, 2].map((i) => gang(m, stand(m, depot, 3 + i * 2, 48 + i * 3), i, { weapon: i === 1 ? 'smg' : 'pistol', behavior: 'attack' })));
    backup.attack();
    m.notify('Takviye geliyor! Haydarpaşa Limanı\'ndan çık.');
    await m.reach('port_gate', 10, { text: 'Liman Kapısı\'ndan çık' });
    m.objective(null); m.music(null);
    await m.phone([
      { who: RIZA, text: 'Ses seda yok. Yaşıyor musun?', emotion: 'worried', intensity: 0.7 },
      { who: DENIZ, text: 'Yaşıyorum. Para da tamam. Faiziyle.', emotion: 'tired', intensity: 0.5 },
      { who: RIZA, text: 'Faizi istemem, haramdır. Onu Selin\'e ver, o hayır işlerine harcar. Yani kendine.', emotion: 'amused', intensity: 0.5 },
    ]);
  },
};
