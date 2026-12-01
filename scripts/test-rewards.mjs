// Ödüllü reklam bonusu birim testi (sunucu gerekmez):
//  teklif, tek kullanım, günlük sınır, başkasının teklifini kullanamama, AdMob SSV imza doğrulaması.
// Kullanım: node scripts/test-rewards.mjs
import { generateKeyPairSync, createSign } from 'node:crypto';
import { createRewards, DAILY_LIMIT, LIVES_DAILY_LIMIT } from '../server/rewards.js';
import { useLife, livesState } from '../server/lives.js';

const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };
const users = { u1: { id: 'u1', trophies: 100 }, u2: { id: 'u2', trophies: 50 } };
const granted = [];

// AdMob'un anahtarı yerine kendi test anahtarımız
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = publicKey.export({ type: 'spki', format: 'pem' });
const r = createRewards({
  getUser: id => users[id],
  onGranted: (u, res) => granted.push([u.id, res.amount]),
  fetchKeys: async () => ({ keys: [{ keyId: 3335741209, pem }] }),
});

const win = { trophyDelta: 30 }, loss = { trophyDelta: -20 };
const o1 = r.offer(users.u1, win, 'win');
ok(o1?.kind === 'double' && o1.amount === 30, `galibiyet teklifi: ${o1?.kind} +${o1?.amount}`);
ok(r.offer(users.u1, { trophyDelta: 5 }, 'draw') === null, 'beraberlikte teklif yok');
ok(r.offer(users.u1, { trophyDelta: 0 }, 'loss') === null, '0 kupa kaybında teklif yok');
const o2 = r.offer(users.u2, loss, 'loss');
ok(o2?.kind === 'shield' && o2.amount === 20, `mağlubiyet teklifi: kaybedilen ${o2?.amount} kupa geri`);

ok(!r.grant(o1.token, { userId: 'u2' }).ok, 'başkasının teklifi kullanılamaz');
const g1 = r.grant(o1.token, { userId: 'u1' });
ok(g1.ok && users.u1.trophies === 130, `bonus verildi: ${users.u1.trophies} kupa`);
ok(!r.grant(o1.token, { userId: 'u1' }).ok, 'aynı teklif ikinci kez kullanılamaz');

// Günlük sınır
for (let i = 1; i < DAILY_LIMIT; i++) r.grant(r.offer(users.u1, win, 'win').token, { userId: 'u1' });
ok(r.bonusesLeft(users.u1) === 0 && r.offer(users.u1, win, 'win') === null, `günde en fazla ${DAILY_LIMIT} bonus`);

// SSV: AdMob'un geri çağrısı gibi imzalı sorgu
const sign = msg => createSign('sha256').update(msg).sign(privateKey).toString('base64url');
const msg = `ad_network=5450213213286189855&ad_unit=1234567890&custom_data=${o2.token}&reward_amount=1&reward_item=Reward&timestamp=1700000000000&transaction_id=abc123`;
const good = await r.verifySsv(`${msg}&signature=${sign(msg)}&key_id=3335741209`);
ok(good?.get('custom_data') === o2.token, 'SSV: geçerli imza kabul edildi');
const forged = msg.replace(o2.token, 'sahte');
ok(await r.verifySsv(`${forged}&signature=${sign(msg)}&key_id=3335741209`) === null, 'SSV: değiştirilmiş sorgu reddedildi');
ok(await r.verifySsv(`${msg}&signature=${sign(msg)}&key_id=999`) === null, 'SSV: bilinmeyen anahtar reddedildi');
const g2 = r.grant(good.get('custom_data'));
ok(g2.ok && users.u2.trophies === 70 && granted.length === DAILY_LIMIT + 1, `SSV sonrası bonus: u2 ${users.u2.trophies} kupa`);

// Can teklifi: canı doluyken yok, eksikken +2 (en fazla 5), kupa bonusundan ayrı günlük sınır
ok(r.offerLives(users.u1) === null, 'can doluyken reklam teklifi yok');
useLife(users.u1); useLife(users.u1); useLife(users.u1);
const lo = r.offerLives(users.u1);
ok(lo?.kind === 'lives' && lo.amount === 2, `can teklifi: +${lo?.amount} (u1 canı ${livesState(users.u1).n})`);
const lg = r.grant(lo.token, { userId: 'u1' });
ok(lg.ok && lg.lives.n === 4, `reklam sonrası can: ${lg.lives?.n}`);
users.u1.premium = { at: Date.now() };
ok(r.offerLives(users.u1) === null && livesState(users.u1).premium, 'Premium: sınırsız can, can reklamı yok');
delete users.u1.premium;
ok(LIVES_DAILY_LIMIT > 0, `günlük can reklamı sınırı: ${LIVES_DAILY_LIMIT}`);
