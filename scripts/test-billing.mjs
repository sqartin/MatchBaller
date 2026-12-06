// Premium satın alma imza doğrulaması testi (sunucu gerekmez).
// Google'ın lisans anahtarı yerine burada üretilen bir RSA anahtarı kullanılır.
// Kullanım: node scripts/test-billing.mjs
import { generateKeyPairSync, createSign } from 'node:crypto';
import { createBilling } from '../server/billing.js';

const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PLAY_LICENSE_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const billing = createBilling({ env: { PLAY_LICENSE_KEY, ANDROID_PACKAGE: 'com.matchballer.app' } });
const sign = s => createSign('sha1').update(s).sign(privateKey).toString('base64');
const purchase = (over = {}) => JSON.stringify({ orderId: 'GPA.1234', packageName: 'com.matchballer.app', productId: 'premium', purchaseTime: Date.now(), purchaseState: 0, purchaseToken: 'tok-1', ...over });

ok(billing.configured(), 'lisans anahtarı okundu');
const j = purchase();
const r = await billing.verify('premium', 'tok-1', { originalJson: j, signature: sign(j) });
ok(r.ok && r.orderId === 'GPA.1234', 'geçerli imzalı satın alma kabul edildi');
ok(!(await billing.verify('premium', 'tok-1', { originalJson: j.replace('GPA.1234', 'GPA.9999'), signature: sign(j) })).ok, 'değiştirilmiş veri reddedildi');
ok(!(await billing.verify('premium', 'tok-1', { originalJson: j, signature: sign('baska') })).ok, 'yanlış imza reddedildi');
const other = purchase({ packageName: 'com.baska.oyun' });
ok(!(await billing.verify('premium', 'tok-1', { originalJson: other, signature: sign(other) })).ok, 'başka uygulamanın satın alması reddedildi');
ok(!(await billing.verify('premium', 'tok-2', { originalJson: j, signature: sign(j) })).ok, 'başka anahtarla eşleşmeyen veri reddedildi');
const pending = purchase({ purchaseState: 4 });
ok((await billing.verify('premium', 'tok-1', { originalJson: pending, signature: sign(pending) })).error === 'purchase_pending', 'bekleyen ödeme: beklemede');
ok((await billing.verify('premium', 'tok-1', {})).error === 'store_unavailable', 'imzasız istek (eski sürüm) doğrulanamadı');
