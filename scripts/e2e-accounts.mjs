// Kullanıcı adı + şifre hesap testi: kayıt, giriş, yanlış şifre, kilit, misafiri hesaba çevirme, küfürlü ad.
// Kullanım: node scripts/e2e-accounts.mjs   (sunucu açık olmalı)
import { io } from 'socket.io-client';
const URL = process.env.URL || 'http://localhost:3000';
const call = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };
const conn = () => new Promise(r => { const s = io(URL); s.on('connect', () => r(s)); });
const u = 'oyuncu' + Math.floor(Math.random() * 1e6);

const a = await conn();
const reg = await call(a, 'auth', { register: { username: u, password: 'sifre123' } });
ok(reg.ok && reg.account === u && reg.user.name === u && reg.sessionToken, `hesap oluşturuldu: ${u}`);
ok(!('account' in reg.user) && !JSON.stringify(reg).includes('scrypt'), 'şifre özeti dışarı verilmiyor');
a.disconnect();

const b = await conn();
ok((await call(b, 'auth', { register: { username: u.toUpperCase(), password: 'baska123' } })).error === 'username_taken', 'aynı ad (büyük harfle de) alınamaz');
ok((await call(b, 'auth', { register: { username: 'ab', password: 'sifre123' } })).error === 'username_invalid', 'çok kısa ad reddedildi');
ok((await call(b, 'auth', { register: { username: 'orospu1', password: 'sifre123' } })).error === 'name_bad', 'küfürlü ad reddedildi');
ok((await call(b, 'auth', { register: { username: u + 'x', password: '123' } })).error === 'password_short', 'kısa şifre reddedildi');
ok((await call(b, 'auth', { login: { username: u, password: 'yanlis' } })).error === 'login_wrong', 'yanlış şifre reddedildi');
const good = await call(b, 'auth', { login: { username: u.toUpperCase(), password: 'sifre123' } });
ok(good.ok && good.user.id === reg.user.id, 'doğru şifreyle giriş (ad büyük/küçük harf duyarsız), aynı hesap');
b.disconnect();

// 5 yanlış deneme → kilit
const c = await conn();
let last;
for (let i = 0; i < 5; i++) last = await call(c, 'auth', { login: { username: u, password: 'yanlis' + i } });
ok(last.error === 'login_locked', '5 yanlış denemeden sonra kilit');
ok((await call(c, 'auth', { login: { username: u, password: 'sifre123' } })).error === 'login_locked', 'kilitliyken doğru şifre de beklemeli');
c.disconnect();

// Misafir → hesap
const d = await conn();
const g = await call(d, 'auth', { guestId: 'e2e-acc' + Math.random().toString(36).slice(2) + 'xxxxxxxx', name: 'Misafir' });
const up = await call(d, 'account:create', { username: u + 'g', password: 'sifre456' });
ok(up.ok && up.user.id === g.user.id && up.user.name === u + 'g', 'misafir hesabı kalıcı hesaba çevrildi (aynı oyuncu)');
ok((await call(d, 'account:create', { username: u + 'h', password: 'sifre456' })).error === 'account_exists', 'ikinci kez hesap oluşturulamaz');
d.disconnect();
const e = await conn();
const back = await call(e, 'auth', { login: { username: u + 'g', password: 'sifre456' } });
ok(back.ok && back.user.id === g.user.id, 'başka cihazdan aynı hesaba giriş');
ok((await call(e, 'account:delete', {})).ok, 'hesap silindi');
e.disconnect();
const f = await conn();
ok((await call(f, 'auth', { login: { username: u + 'g', password: 'sifre456' } })).error === 'login_wrong', 'silinen hesapla giriş yapılamaz');
const again = await call(f, 'auth', { register: { username: u + 'g', password: 'yeni1234' } });
ok(again.ok, 'silinen hesabın adı tekrar alınabilir');
process.exit();
