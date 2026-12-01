// Bot rakibin yeni modlarda oynadığını kontrol eder. Sunucu BOT_AFTER_MS=2000 ile açık olmalı.
// Not: "e2e-" ile başlayan test hesaplarına bot atanmaz; bu yüzden normal misafir kimliği kullanılır (yerel users.json'a yazılır).
import { io } from 'socket.io-client';
const mk = name => new Promise(r => { const s = io('http://localhost:3000'); s.on('connect', () => s.emit('auth', { guestId: 'bottest-' + name + Math.random().toString(36).slice(2), name }, () => r(s))); });
const once = (s, ev) => new Promise(r => s.once(ev, r));
// Izgara: bot hamle yapıyor mu
{
  const a = await mk('Solo');
  a.emit('queue:join', { mode: 'gr' });
  const f = await once(a, 'match:found');
  console.log('gr bot rakip:', f.opponent.name);
  const g = await once(a, 'grid:start');
  if (g.myTurn) a.emit('pass', {}, () => {});
  const m = await once(a, 'grid:move');
  const m2 = m.by === 'opp' ? m : await once(a, 'grid:move');
  console.log('bot hamlesi:', m2.by, 'doğru:', m2.correct, m2.player?.name || m2.text || (m2.pass ? 'pas' : ''));
  a.disconnect();
}
// Liste Savaşı: bot birkaç futbolcu yazıyor mu
{
  const a = await mk('Solo2');
  a.emit('queue:join', { mode: 'ls' });
  await once(a, 'match:found');
  await once(a, 'round:pick');
  a.emit('pick', { id: 'Q8682' }, () => {});
  await once(a, 'round:start');
  const c = await once(a, 'list:claim');
  console.log('bot listede buldu:', c.player.name, c.counts);
  a.disconnect();
}
// Kariyer: bot cevabı buluyor ya da pas diyor
{
  const a = await mk('Solo3');
  a.emit('queue:join', { mode: 'cp' });
  await once(a, 'match:found');
  const c = await once(a, 'career:clues');
  console.log('kariyer:', c.clubs.map(x => x.name).join(' → '));
  a.emit('pass', {}, () => {});
  const e = await Promise.race([once(a, 'round:end'), new Promise(r => setTimeout(() => r('bekleme'), 100000))]);
  console.log('kariyer raund sonu:', e.reason, e.result, e.reveal?.name);
  a.disconnect();
}
process.exit();
