// 8 — "Köprüde Pusu": escort Selin's van from Kasımpaşa over the Boğaz bridge to Kız Kulesi while Baron's cars attack it.
import { DENIZ, RIZA, SELIN, riza, selin, stand, talkShot, ramBonus } from './_cast.js';

export default {
  id: 'koprude_pusu', title: 'Köprüde Pusu', giver: SELIN, reward: 4500, start: 'garage',
  brief: 'Baron\'un defterleri Selin\'in kamyonetinde. Köprüyü geçip Kız Kulesi\'ne varana kadar onu koru.',
  async run(m) {
    const garage = m.poi('garage'), isle = m.poi('lighthouse');
    m.setTime(16.2);
    m.wanted.suppress(true);
    m.density(0.35, 0.6);
    const usta = riza(m, stand(m, garage, 5, 0));
    const sel = selin(m, stand(m, garage, 5, 3));
    const mine = m.spawnVehicle('muscle', m.offset(garage, 0, -9), { color: 0x1c1d21, plate: '34 KRY 08' });
    const van = m.spawnVehicle('van', m.offset(garage, 0, 10), { color: 0xe8e6df, plate: '34 SLN 34', health: 1500, locked: true, critical: 'Kamyonet yandı. Defterler de, Selin\'in sabrı da.' });
    await m.intro([
      talkShot(sel, [
        { who: SELIN, text: 'Depodan çıkan defterler bu kasada. Baron\'un on yıllık muhasebesi. Kız Kulesi\'ndeki eski telsiz odasına saklayacağım.', emotion: 'calm', intensity: 0.5 },
        { who: RIZA, text: 'Kızım, o Hamal\'ın balataları benden yaşlı. Yavaş git.', emotion: 'worried', intensity: 0.5 },
        { who: SELIN, text: 'Yavaş gideceğim. O yüzden Deniz arkamda olacak.', emotion: 'warm', intensity: 0.4 },
      ], { from: [-0.6, 1.6, 4.2], fov: 44 }),
      talkShot(usta, [
        { who: RIZA, text: 'Poyraz 12. Tavşan için almıştım. Tavşanlar şanslıydı. Bunlar olmasın.', emotion: 'sad', intensity: 0.4 },
        { who: DENIZ, text: 'Karayel\'in tamponu da sayılır mı?', emotion: 'sarcastic', intensity: 0.4 },
        { who: RIZA, text: 'Tampon sarf malzemesidir. Sen değilsin.', emotion: 'warm', intensity: 0.6 },
      ]),
    ]);
    m.give('shotgun', 48);
    await m.title();
    if (sel.character) sel.character.enterVehicle(van, 0);
    m.objective('Bir araca bin');
    await m.until(() => m.player.inVehicle, { solve: () => m.seatPlayer(mine) });
    const drv = m.driver(van);
    drv.goto(isle, { speed: 13.5, obey: false, arriveRadius: 12 });
    const total = Math.max(1, m.dist(van, isle));
    const vanMark = m.blip(van, { type: 'friend', marker: 'arrow', color: 0x1fd6c7, height: 3.3 });
    m.objective('Selin\'in kamyonetini köprüden Kız Kulesi\'ne kadar koru');
    m.music('tension');
    const foes = [];
    const beaten = ramBonus(m, foes, 34);
    const ambush = (list) => {
      for (const [type, right, fwd] of list) {
        // behind: back along the road the van came down; ahead: on its route, facing it. Never on top of the player.
        let at = null;
        for (let k = 0; k < 4 && (!at || m.dist(at, m.player.position) < 28); k++) {
          at = fwd > 0 ? m.along(van, isle, fwd + k * 30) : m.offset(m.along(van, garage, -fwd + k * 30), right, 0);
        }
        at.yaw += Math.PI;
        const v = m.spawnVehicle(type, at, { color: 0x14161a, mode: 'physics', health: 420, locked: true, driver: { preset: 'gang_a', team: 'gang', seed: 5 + foes.length } });
        const f = { v, mark: m.blip(v, { type: 'enemy', marker: 'arrow', color: 0xff5a5f, height: 2.6 }), shot: 0 };
        foes.push(v); pack.push(f);
        const d = m.driver(v); if (d) d.chase(van, { aggression: 0.7, speed: 24 });
      }
      m.music('chase');
    };
    const pack = [];
    let away = 0, wave = 0;
    m.every((dt) => {
      const prog = 1 - m.dist(van, isle) / total;
      if (wave === 0 && prog > 0.3) { wave = 1; ambush([['sedan', 0, -55], ['sedan', -3.5, -68]]); m.say(SELIN, 'Aynada iki siyah Meltem. Baron selam yollamış.'); }  // emotion: urgent 0.6
      if (wave === 1 && prog > 0.72) { wave = 2; ambush([['suv', 0, -50], ['sedan', -3.5, -62], ['suv', 0, 95]]); m.say(SELIN, 'Köprünün öbür ucunda bekliyorlar! Pusu bu, Deniz!'); }  // emotion: scared 0.8
      for (const f of pack) {
        if (!f.v.alive || beaten.has(f.v)) { if (f.mark) { f.mark.remove(); f.mark = null; } continue; }
        if (m.dist(f.v, van) < 17) {
          f.shot -= dt;
          if (f.shot <= 0) {
            f.shot = 0.45;
            van.takeDamage(13, { type: 'bullet' });
            try { m.game.audio.play('gun_smg', { position: f.v.position, volume: 0.8 }); m.game.fx.tracer(f.v.position, van.position); } catch (e) { /* optional */ }
          }
        }
      }
      m.counter('Kamyonet', `%${Math.max(0, Math.ceil(van.health / van.maxHealth * 100))}`);
      away = m.dist(m.player.position, van) > 150 ? away + dt : 0;
    });
    m.failIf(() => away > 10, 'Selin\'i yalnız bıraktın. Baron bırakmadı.');
    await m.until(() => drv.arrived === true || m.dist(van, isle) < 16, { solve: () => {
      for (const f of pack) if (f.v.alive) f.v.explode();
      van.teleport(isle.x, m.groundY(isle.x, isle.z) + 0.5, isle.z, isle.yaw);
      const b = m.offset(isle, 0, -16);
      if (m.player.vehicle) m.player.vehicle.teleport(b.x, m.groundY(b.x, b.z) + 0.5, b.z, b.yaw);
    } });
    drv.stop(); vanMark.remove();
    m.objective(null); m.counter('Kamyonet', null); m.music(null);
    await m.cutscene([
      { at: van, from: [5, 2.2, 9], lookUp: 1.4, fov: 42, move: [-0.3, 0, 0], lines: [
        { who: SELIN, text: 'Köprüde pusu. Klasik. Baron\'un hayal gücü de muhasebesi gibi: eksik.', emotion: 'sarcastic', intensity: 0.6 },
        { who: DENIZ, text: 'Defterler?', emotion: 'tired', intensity: 0.4 },
        { who: SELIN, text: 'Tek parça. Senin tampon için aynısını söyleyemem.', emotion: 'amused', intensity: 0.5 },
        { who: SELIN, text: 'Bunları Komiser Tekin\'e götürmeden önce bir sigorta lazım. O sigortanın parası da Baron\'un kendi kasasında duruyor.', emotion: 'calm', intensity: 0.5 },
      ] },
    ]);
  },
};
