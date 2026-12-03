// Yeni modların uçtan uca testi (sunucu açık olmalı, Wikidata erişimi gerekir):
//  - Liste Savaşı: bir futbolcu bir kez sayılır, ikisi de pas deyince sayılar karşılaştırılır
//  - Kariyer Yolu: kariyer listesi gelir, pas sonrası cevap açıklanır, sıradaki futbolcu farklıdır
//  - 3x3 Izgara: sıra, yanlış tahmin, pas, 3'lü yapınca raund ve 2 raundla maç
// Kullanım: node scripts/e2e-modes.mjs   (URL=http://localhost:3000)
import { io } from 'socket.io-client';
import { getAnswers } from '../server/wikidata.js';

const URL = process.env.URL || 'http://localhost:3000';
const uid = () => Math.random().toString(36).slice(2);
const mk = name => new Promise(r => { const s = io(URL); s.on('connect', () => s.emit('auth', { guestId: 'e2e-' + name + uid(), name }, () => r(s))); });
const call = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const once = (s, ev) => new Promise(r => s.once(ev, r));
const ok = (cond, msg) => { console.log(cond ? 'OK  ' : 'HATA', msg); if (!cond) process.exitCode = 1; };

async function pair(mode, n1, n2) {
  const a = await mk(n1), b = await mk(n2);
  const fa = once(a, 'match:found'), fb = once(b, 'match:found');
  a.emit('queue:join', { mode }); b.emit('queue:join', { mode });
  const [ma] = await Promise.all([fa, fb]);
  return { a, b, found: ma };
}

// ---------- Liste Savaşı ----------
{
  console.log('--- Liste Savaşı');
  const { a, b, found } = await pair('ls', 'Lale', 'Lutfi');
  ok(found.mode === 'ls' && found.winsNeeded === 3, `eşleşti (${found.mode}, ${found.winsNeeded} olan kazanır)`);
  await once(a, 'round:pick');
  await call(a, 'pick', { id: 'Q8682' });                         // Real Madrid
  ok(!(await call(b, 'pick', { id: 'Q8682' })).ok, 'aynı kulüp engellendi');
  const st = once(a, 'round:start');
  await call(b, 'pick', { id: 'Q9616' });                         // Chelsea
  const start = await st;
  ok(start.roundMs === 60000, `raund süresi ${start.roundMs / 1000} sn`);
  const claim = once(b, 'list:claim');
  const g1 = await call(a, 'guess', { text: 'Rüdiger' });
  const c1 = await claim;
  ok(g1.correct && c1.by === 'opp' && c1.counts.opp === 1, `A buldu: ${g1.player}, B'de skor ${c1.counts.me}-${c1.counts.opp}`);
  const g2 = await call(b, 'guess', { text: 'Antonio Rüdiger' });
  ok(!g2.correct && g2.taken === 'opp', 'aynı futbolcu ikinci kez sayılmadı');
  await new Promise(r => setTimeout(r, 800));
  const g3 = await call(b, 'guess', { text: 'Courtois' });
  await new Promise(r => setTimeout(r, 800));
  const g4 = await call(b, 'guess', { text: 'Eden Hazard' });
  ok(g3.correct && g4.correct, `B iki futbolcu buldu: ${g3.player}, ${g4.player}`);
  const end = once(a, 'round:end');
  await call(a, 'pass', {}); await call(b, 'pass', {});
  const re = await end;
  ok(re.reason === 'list' && re.result === 'loss' && re.counts.me === 1 && re.counts.opp === 2, `raund sonu: ${re.reason}, A ${re.result} (${re.counts.me}-${re.counts.opp}), kalan örnek: ${re.sample.slice(0, 3).join(', ')}`);
  const fe = once(a, 'match:end');
  b.disconnect();
  const me = await fe;
  ok(me.forfeit && me.result === 'win', 'rakip çıkınca hükmen galibiyet');
  a.disconnect();
}

// ---------- Kariyer Yolu ----------
{
  console.log('--- Kariyer Yolu');
  const { a, b, found } = await pair('cp', 'Kerem', 'Kader');
  ok(found.mode === 'cp', 'eşleşti');
  const c1 = await once(a, 'career:clues');
  ok(c1.total >= 3 && c1.clubs.length === 1 && c1.clubs[0].from >= 1990, `kariyer: ${c1.total} kulüp, ilk açılan: ${c1.clubs[0].name} ${c1.clubs[0].from}`);
  await once(a, 'round:start');
  const next = await once(a, 'career:club');
  ok(next.index === 1 && next.club.name, `kulüpler tek tek açılıyor: 2. kulüp ${next.club.name}`);
  const w = await call(a, 'guess', { text: 'Kimse Bilmez' });
  ok(w.ok && !w.correct, 'yanlış tahmin reddedildi');
  const end = once(a, 'round:end');
  await call(a, 'pass', {}); await call(b, 'pass', {});
  const re = await end;
  ok(re.reason === 'pass' && re.reveal?.name && re.reveal.clubs?.length === c1.total, `pas sonrası cevap açıklandı: ${re.reveal?.name} (${re.reveal?.clubs?.map(c => c.name).join(' → ')})`);
  const c2 = await once(b, 'career:clues');
  await once(b, 'round:start');
  ok(JSON.stringify(c2.clubs) !== JSON.stringify(c1.clubs), `2. raund farklı futbolcu, ilk kulüp: ${c2.clubs[0].name}`);
  const hint = await once(a, 'career:hint');
  ok(['position', 'birth', 'country', 'initials'].includes(hint.kind), `kulüplerden sonra ipucu: ${hint.kind} = ${JSON.stringify(hint.value)}`);
  const fe = once(a, 'match:end');
  b.disconnect();
  await fe;
  a.disconnect();
}

// ---------- 3x3 Izgara ----------
{
  console.log('--- 3x3 Izgara');
  const { a, b, found } = await pair('gr', 'Gizem', 'Gokhan');
  ok(found.winsNeeded === 2, `eşleşti, ${found.winsNeeded} raund alan kazanır`);
  let matchEnd = null;
  const endA = once(a, 'match:end').then(x => { matchEnd = x; });
  for (let round = 1; round <= 2; round++) {
    const [ga, gb] = await Promise.all([once(a, 'grid:start'), once(b, 'grid:start')]);
    ok(ga.rows.length === 3 && ga.cols.length === 3 && ga.myTurn !== gb.myTurn,
      `raund ${round}: satırlar ${ga.rows.map(r => r.team.name).join(', ')} / sütunlar ${ga.cols.map(c => c.team.name).join(', ')}`);
    let [first, second] = ga.myTurn ? [a, b] : [b, a];
    const sides = i => [ga.rows[Math.floor(i / 3)], ga.cols[i % 3]].map(x => ({ kind: x.kind, id: x.team.id }));
    if (round === 1) {
      ok(!(await call(second, 'grid:guess', { cell: 0, text: 'Messi' })).ok, 'sırası olmayan oynayamaz');
      const mv = once(second, 'grid:move'), mvFirst = once(first, 'grid:move');
      const r = await call(first, 'grid:guess', { cell: 4, text: 'Kimse Bilmez' });
      const m = await mv;
      await mvFirst;
      ok(r.ok && !r.correct && m.by === 'opp' && m.myTurn, 'yanlış tahmin: sıra rakibe geçti');
      const mv2 = once(first, 'grid:move'), mv2b = once(second, 'grid:move');
      await call(second, 'pass', {});
      const m2 = await mv2;
      await mv2b;
      ok(m2.pass && m2.myTurn, 'pas: sıra geri döndü');
    }
    // Her raundu A kazansın: sıra B'deyse B önce pas der. A üst satırı doldurur, B her seferinde pas der.
    if (first === b) {
      const mv = once(a, 'grid:move'), mvb = once(b, 'grid:move');
      await call(b, 'pass', {});
      await Promise.all([mv, mvb]);
    }
    [first, second] = [a, b];
    const used = new Set();
    const roundEnd = once(a, 'round:end');
    let last;
    for (const cell of [0, 1, 2]) {
      const answers = (await getAnswers(...sides(cell))).filter(p => !used.has(p.id));
      const p = answers[0];
      used.add(p.id);
      const mv = once(second, 'grid:move');
      const r = await call(first, 'grid:guess', { cell, text: p.name, id: p.id });
      last = await mv;
      ok(r.correct && last.correct && last.cell === cell, `hücre ${cell}: ${p.name}`);
      if (cell < 2) {
        const both = Promise.all([once(a, 'grid:move'), once(b, 'grid:move')]);
        await call(second, 'pass', {});
        await both;
      }
    }
    const re = await roundEnd;
    ok(re.reason === 'grid_line' && re.result === 'win', `3'lü: raund ${re.result}, skor ${re.score.me}-${re.score.opp}`);
  }
  await endA;
  ok(matchEnd?.result === 'win' && matchEnd.score.me === 2 && matchEnd.score.opp === 0, `maç bitti: ${matchEnd?.result} ${matchEnd?.score.me}-${matchEnd?.score.opp}`);
  a.disconnect(); b.disconnect();
}

process.exit();
