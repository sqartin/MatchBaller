// Özel oda testi: oda kur, kodla katıl, dostluk maçı (kupa değişmez), rövanş.
// Kullanım: node scripts/e2e-room.mjs   (sunucu açık olmalı)
import { io } from 'socket.io-client';
const URL = process.env.URL || 'http://localhost:3000';
const uid = () => Math.random().toString(36).slice(2);
const mk = name => new Promise(r => { const s = io(URL); s.on('connect', () => s.emit('auth', { guestId: 'e2e-' + name + uid(), name }, () => r(s))); });
const call = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const once = (s, ev) => new Promise(r => s.once(ev, r));
const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };

const a = await mk('Oda'), b = await mk('Arkadas'), c = await mk('Ucuncu');
const room = await call(a, 'room:create', { mode: 'cc' });
ok(room.ok && /^[A-Z0-9]{5}$/.test(room.code), `oda kuruldu: ${room.code}`);
ok((await call(a, 'room:join', { code: room.code })).error === 'room_self', 'kendi odasına katılamaz');
ok((await call(b, 'room:join', { code: 'ZZZZZ' })).error === 'room_not_found', 'yanlış kod reddedildi');

const fa = once(a, 'match:found'), fb = once(b, 'match:found');
let pick = once(a, 'round:pick');
const j = await call(b, 'room:join', { code: room.code.toLowerCase() });
const [ma, mb] = await Promise.all([fa, fb]);
ok(j.ok && ma.friendly && mb.friendly && ma.mode === 'cc' && ma.opponent.name === 'Arkadas', `kodla katıldı (küçük harf de olur), dostluk maçı: ${ma.opponent.name} - ${mb.opponent.name}`);
ok((await call(c, 'room:join', { code: room.code })).error === 'room_not_found', 'kod bir kez kullanılır');

const endA = once(a, 'match:end'), endB = once(b, 'match:end');
for (let round = 1; round <= 3; round++) {
  await pick;
  await call(a, 'pick', { id: 'Q8682' });
  const st = once(b, 'round:start');
  await call(b, 'pick', { id: 'Q9616' });
  await st;
  const re = once(a, 'round:end');
  await call(a, 'guess', { text: 'Antonio Rüdiger' });
  await re;
  pick = once(a, 'round:pick');
}
const [ea, eb] = await Promise.all([endA, endB]);
ok(ea.result === 'win' && ea.friendly && !ea.progress && !ea.bonus && eb.result === 'loss', `maç bitti ${ea.score.me}-${ea.score.opp}, dostluk: kupa değişmedi (${ea.me.trophies})`);

const offer = once(b, 'rematch:offer');
ok((await call(a, 'rematch', {})).ok, 'A rövanş istedi');
const o = await offer;
ok(o.name === 'Oda', `B'ye rövanş teklifi geldi: ${o.name}`);
const ra = once(a, 'match:found');
await call(b, 'rematch', {});
const r2 = await ra;
ok(r2.friendly && r2.opponent.name === 'Arkadas', 'rövanş başladı');

const gone = once(b, 'match:end');
a.disconnect();
ok((await gone).forfeit, 'oyundan çıkan hükmen kaybeder');
const room2 = await call(c, 'room:create', { mode: 'gr' });
c.disconnect();
await new Promise(r => setTimeout(r, 300));
ok((await call(b, 'room:join', { code: room2.code })).error === 'room_not_found', 'kuran çıkınca oda kapandı');
process.exit();
