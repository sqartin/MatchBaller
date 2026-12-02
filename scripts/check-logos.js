// Popüler kulüplerin arma bağlantılarını dener; dosyası silinmiş (404) olanların armasını kaldırır.
// Ardından fetch-logos.js eksikleri Wikipedia'dan tamamlar. Kullanım: node scripts/check-logos.js [--top=500]
import { readFile, writeFile } from 'node:fs/promises';

const topArg = process.argv.find(a => a.startsWith('--top='));
const TOP = topArg ? Number(topArg.split('=')[1]) : 300;
const UA = 'MatchBallerGame/0.1 (football trivia game)';
const file = new URL('../data/teams.json', import.meta.url);
const teams = JSON.parse(await readFile(file, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function status(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (res.status !== 429) return res.status;
      await sleep(5000 * (attempt + 1)); // çok hızlı istek: bekle
    } catch { await sleep(2000); }
  }
  return 0; // bilinmiyor: dokunma
}

let removed = 0;
const list = teams.slice(0, TOP).filter(t => t.logo);
for (let i = 0; i < list.length; i++) {
  const t = list[i];
  const s = await status(t.logo);
  if (s === 404 || s === 410) {
    console.log(`\n  bozuk arma: ${t.name}`);
    delete t.logo;
    removed++;
    await writeFile(file, JSON.stringify(teams)); // yarıda kesilse de bulunanlar kaybolmasın
  }
  process.stdout.write(`\rkontrol: ${i + 1}/${list.length}`);
  await sleep(250);
}
console.log();
console.log(`${removed} bozuk arma kaldırıldı`);
