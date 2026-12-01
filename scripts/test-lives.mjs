// Can sistemi birim testi: 5 can, maç başına 1, 20 dakikada 1 yenilenme, reklamla +2, Premium sınırsız.
// Saatler sunucu saati olarak verilir; istemci saatinin hiçbir etkisi yoktur.
// Kullanım: node scripts/test-lives.mjs
import { useLife, livesState, addLives, hasLife, MAX_LIVES, REGEN_MS } from '../server/lives.js';
const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };
const MIN = 60 * 1000;
let now = 1_000_000_000_000;
const u = {};
ok(livesState(u, now).n === MAX_LIVES, 'yeni oyuncu 5 canla başlar');
for (let i = 0; i < 5; i++) useLife(u, now);
ok(livesState(u, now).n === 0 && !hasLife(u, now) && !useLife(u, now), '5 maç sonra can bitti, 6. maça girilemez');
ok(livesState(u, now).nextInMs === REGEN_MS, `sıradaki can: ${livesState(u, now).nextInMs / MIN} dk`);
now += 19 * MIN;
ok(livesState(u, now).n === 0 && livesState(u, now).nextInMs === MIN, '19 dk sonra hâlâ 0 can, 1 dk kaldı');
now += MIN;
ok(livesState(u, now).n === 1, '20 dk sonra 1 can');
now += 45 * MIN;
const s = livesState(u, now);
ok(s.n === 3 && s.nextInMs === 15 * MIN, `65 dk sonra 3 can, sıradaki ${s.nextInMs / MIN} dk sonra`);
ok(addLives(u, 2, now).n === 5, 'reklam: +2 can (3 → 5)');
ok(addLives(u, 2, now).n === 5, 'can 5\'i geçmez');
now += 10 * 60 * MIN;
ok(livesState(u, now).n === 5, '10 saat sonra da en fazla 5');
useLife(u, now);
ok(livesState(u, now).nextInMs === REGEN_MS, 'dolu iken harcanınca sayaç baştan başlar');
// Sunucu saati geri giderse (ör. sunucu değişti) can bedavaya artmaz, sayaç bozulmaz
const back = livesState(u, now - 60 * MIN);
ok(back.n === 4 && back.nextInMs <= REGEN_MS, 'saat geri gidince can artmıyor');
const p = { premium: { at: now } };
for (let i = 0; i < 20; i++) useLife(p, now);
ok(livesState(p, now).premium && hasLife(p, now), 'Premium: 20 maçtan sonra da oynayabilir');
