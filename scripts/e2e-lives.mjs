// Can sistemi, saat hilesi, ad filtresi ve Premium uçtan uca testi.
// Sunucu PREMIUM_TEST_TOKEN=test-premium-token ile açık olmalı.
// Kullanım: node scripts/e2e-lives.mjs
import { io } from 'socket.io-client';
const URL = process.env.URL || 'http://localhost:3000';
const uid = () => Math.random().toString(36).slice(2);
const connect = () => new Promise(r => { const s = io(URL); s.on('connect', () => r(s)); });
const call = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const once = (s, ev) => new Promise(r => s.once(ev, r));
const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };
async function mk(name) {
  const s = await connect();
  const r = await call(s, 'auth', { guestId: 'e2e-' + uid() + uid(), name, clientNow: Date.now() });
  return { s, r };
}

// Ad filtresi
const bad = await mk('0r0spu_cocugu');
ok(!bad.r.ok && bad.r.error === 'name_bad', 'küfürlü ad reddedildi');
const bad2 = await mk('F.U.C.K');
ok(!bad2.r.ok && bad2.r.error === 'name_bad', 'noktalı yazım da reddedildi');
bad.s.disconnect(); bad2.s.disconnect();

const A = await mk('Canli'), B = await mk('Arkadas');
const a = A.s;
let b = B.s;
ok(A.r.ok && A.r.lives.n === 5 && A.r.lives.max === 5 && typeof A.r.serverNow === 'number', `yeni oyuncu: ${A.r.lives.n} can`);

// Saat hilesi: telefon saati 1 saat ileri
a.emit('queue:join', { mode: 'cc', clientNow: Date.now() + 60 * 60 * 1000 });
const blk = await once(a, 'play:blocked');
ok(blk.reason === 'clock_wrong', 'saati ileri alınmış cihaz maça alınmadı');
const fix = await call(a, 'clock', { now: Date.now() });
ok(fix.ok, 'saat düzelince tekrar serbest');

// 5 dostluk maçı: her biri 1 can
for (let i = 1; i <= 5; i++) {
  const room = await call(a, 'room:create', { mode: 'cc', clientNow: Date.now() });
  const la = once(a, 'lives'), fe = once(b, 'match:end');
  await call(b, 'room:join', { code: room.code, clientNow: Date.now() });
  const l = await la;
  a.emit('match:leave');
  await fe;
  if (i === 5) ok(l.lives.n === 0 && l.lives.nextInMs > 19 * 60 * 1000, `5 maç sonra can: ${l.lives.n}, sıradaki ${Math.round(l.lives.nextInMs / 60000)} dk sonra`);
}
const noLife = await call(a, 'room:create', { mode: 'cc', clientNow: Date.now() });
ok(!noLife.ok && noLife.error === 'no_lives', 'can bitince oda kurulamıyor');
a.emit('queue:join', { mode: 'cc', clientNow: Date.now() });
ok((await once(a, 'play:blocked')).reason === 'no_lives', 'can bitince sıraya girilemiyor');
const roomB = await call(b, 'room:create', { mode: 'cc', clientNow: Date.now() });
ok((await call(a, 'room:join', { code: roomB.code, clientNow: Date.now() })).error === 'no_lives', 'can bitince odaya katılamıyor');
b.emit('room:cancel');

// Reklam izle: +2 can
const offer = await call(a, 'lives:adOffer', {});
ok(offer.ok && offer.offer.kind === 'lives' && offer.offer.amount === 2, 'can reklamı teklifi');
const gr = once(a, 'bonus:granted');
await call(a, 'bonus:claim', { token: offer.offer.token });
const g = await gr;
ok(g.kind === 'lives' && g.lives.n === 2, `reklamdan sonra can: ${g.lives.n}`);
ok(!(await call(a, 'bonus:claim', { token: offer.offer.token })).ok, 'aynı reklam ödülü iki kez alınamaz');

// Premium
ok(!(await call(a, 'premium:verify', { productId: 'premium', purchaseToken: 'sahte-anahtar' })).ok, 'sahte satın alma reddedildi');
const prem = await call(a, 'premium:verify', { productId: 'premium', purchaseToken: 'test-premium-token' });
ok(prem.ok && prem.lives.premium, 'Premium etkin: sınırsız can');
// Arkadaşın da 5 canı bitti (5 maç oynadı): Premium testi için yeni arkadaş
ok((await call(b, 'lives:get', {})).lives.n === 0, 'arkadaşın da canı bitti (o da 5 maç oynadı)');
b.disconnect();
const C = await mk('Yeni');
b = C.s;
for (let i = 0; i < 3; i++) {
  const room = await call(a, 'room:create', { mode: 'cc', clientNow: Date.now() });
  const la = once(a, 'lives'), fe = once(b, 'match:end');
  await call(b, 'room:join', { code: room.code, clientNow: Date.now() });
  await la;
  a.emit('match:leave');
  await fe;
}
const after = await call(a, 'lives:get', {});
ok(after.lives.premium && after.lives.n === 5, 'Premium ile 3 maç daha oynandı, can azalmadı');
const prof = await call(a, 'profile', {});
ok(prof.user.premium === true && !('tokenHash' in prof.user), 'profilde Premium tacı var, satın alma anahtarı dışarı verilmiyor');
a.disconnect(); b.disconnect();
process.exit();
