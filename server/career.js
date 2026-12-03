// Kariyer Yolu modu: gizli bir futbolcunun kulüp kariyeri (yıllarıyla) gösterilir, adını ilk yazan kazanır.
// Kariyer ve ipuçları (doğum yılı, mevki, ülke) Wikidata'dan canlı çekilir; hazır bulmacalar havuzda bekler.
import { fixLabel } from './match.js';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const UA = 'MatchBallerGame/0.1 (football trivia game)';
const LOAN = 'Q2914547';

async function sparql(query) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${ENDPOINT}?format=json&query=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`Wikidata HTTP ${res.status}`);
      return (await res.json()).results.bindings;
    } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

const qid = v => v.split('/').pop();
const year = v => (v && /^\d{4}/.test(v) ? Number(v.slice(0, 4)) : null);

// Altyapı, B takımı, rezerv: kariyer yolunda gösterilmez (ipucunu bulandırır)
const RESERVE = /\b(youth|academy|reserves?|under[- ]?\d+|u-?\d{2}|juniors? team|juvenil|primavera|castilla|mestalla|promesas|atl[eè]tic)\b|\bjong\b|\bsub-?\d+|\s(B|C|II|III)$/i;

const careerQuery = id => `SELECT ?club ?en ?start ?end ?how WHERE {
  wd:${id} p:P54 ?st . ?st ps:P54 ?club .
  FILTER NOT EXISTS { ?st wikibase:rank wikibase:DeprecatedRank }
  FILTER NOT EXISTS { ?club wdt:P31/wdt:P279* wd:Q6979593 }
  OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } OPTIONAL { ?st pq:P1642 ?how }
  OPTIONAL { ?club rdfs:label ?en FILTER(LANG(?en) = "en") }
}`;

const infoQuery = id => `SELECT ?birth ?pos ?posLabel ?sport ?cit WHERE {
  OPTIONAL { wd:${id} wdt:P569 ?birth }
  OPTIONAL { wd:${id} wdt:P413 ?pos . ?pos rdfs:label ?posLabel FILTER(LANG(?posLabel) = "en") }
  OPTIONAL { wd:${id} wdt:P1532 ?sport }
  OPTIONAL { wd:${id} wdt:P27 ?cit }
}`;

// Mevki etiketlerini dört ana gruba indir (istemci çevirir)
function positionGroup(labels) {
  const s = labels.join(' ').toLowerCase();
  if (/goalkeeper/.test(s)) return 'gk';
  if (/forward|striker|winger|attack/.test(s)) return 'fw';
  if (/midfield|wing half|playmaker/.test(s)) return 'mf';
  if (/defender|back|sweeper|libero/.test(s)) return 'df';
  return null;
}

/**
 * Bir futbolcunun kulüp kariyeri + ipuçları. Bulmaca için uygun değilse null.
 * @param {{id: string, name: string, image: string|null}} player
 * @param {{teamById: Map, countryById: Map}} lookups
 */
export async function buildCareer(player, { teamById, countryById, famousIds = null }) {
  const [rows, info] = await Promise.all([sparql(careerQuery(player.id)), sparql(infoQuery(player.id))]);

  // Aynı kulüp birden çok kez gelebilir (birden çok "nasıl" niteleyicisi): başlangıç yılına göre tekilleştir
  const seen = new Map();
  for (const r of rows) {
    const id = qid(r.club.value);
    const start = year(r.start?.value);
    if (!start) continue;
    const label = r.en?.value || '';
    const known = teamById.get(id);
    if (RESERVE.test(label) || RESERVE.test(known?.en || '') || RESERVE.test(known?.name || '')) continue;
    const key = `${id}:${start}`;
    const prev = seen.get(key);
    const loan = r.how ? qid(r.how.value) === LOAN : false;
    if (prev) { prev.loan ||= loan; continue; }
    const team = teamById.get(id);
    seen.set(key, {
      id,
      name: team?.name || label,
      country: team?.country || '',
      logo: team?.logo,
      from: start,
      to: year(r.end?.value),
      loan,
    });
  }
  const sorted = [...seen.values()]
    .filter(c => c.name && !/^Q\d+$/.test(c.name))
    .sort((a, b) => a.from - b.from || (a.to ?? 9999) - (b.to ?? 9999));
  // Aynı kulüpte art arda gelen dönemleri birleştir (Wikidata'da sözleşme yenilemeleri ayrı kayıt olabiliyor)
  const clubs = [];
  for (const c of sorted) {
    const prev = clubs[clubs.length - 1];
    if (prev && prev.id === c.id && !prev.loan && !c.loan) {
      prev.to = prev.to && c.to ? Math.max(prev.to, c.to) : null;
      continue;
    }
    clubs.push(c);
  }
  if (clubs.length < 3) return null;
  // Tek kulüpte geçen kariyerler çok zor; en az 3 farklı kulüp
  if (new Set(clubs.map(c => c.id)).size < 3) return null;
  // Tanınır olsun: kariyeri 1990'dan sonra başlamış ve en az 2 büyük kulüpte oynamış
  if (clubs[0].from < 1990) return null;
  if (famousIds) {
    const distinct = new Set(clubs.map(c => c.id));
    const big = [...distinct].filter(id => famousIds.has(id)).length;
    // En az 2 büyük kulüp ve kulüplerinin en az %40'ı büyük kulüp (çoğu alt lig kulübü olan kariyerler elenir)
    if (big < 2 || big / distinct.size < 0.4) return null;
  }

  const birth = info.map(r => year(r.birth?.value)).find(Boolean) || null;
  const position = positionGroup(info.map(r => r.posLabel?.value || '').filter(Boolean));
  const sportCountry = info.map(r => r.sport && qid(r.sport.value)).find(id => id && countryById.has(id));
  const citizen = info.map(r => r.cit && qid(r.cit.value)).find(id => id && countryById.has(id));
  const country = countryById.get(sportCountry || citizen) || null;

  return {
    player: { id: player.id, name: player.name, alts: [], image: player.image?.replace('?width=80', '?width=200') || null },
    clubs: clubs.slice(0, 14),
    hints: {
      birth,
      position,
      country: country ? { id: country.id, name: country.name, en: country.en, flag: country.flag } : null,
      initials: player.name.split(/\s+/).map(w => w[0]).join('.').toUpperCase() + '.',
    },
  };
}

/**
 * Hazır bulmaca havuzu: maç başlarken beklemesin diye arka planda doldurulur.
 * @param {() => {id: string, name: string, image: string|null}} randomPlayer
 * @param {() => {teamById: Map, countryById: Map}} lookups
 */
export function createCareerPool(randomPlayer, lookups, size = 12) {
  const pool = [];
  let filling = false;

  async function makeOne(exclude = new Set()) {
    for (let tries = 0; tries < 25; tries++) {
      const p = randomPlayer();
      if (exclude.has(p.id)) continue;
      try {
        const c = await buildCareer({ ...p, name: fixLabel(p.name) }, lookups());
        if (c) return c;
      } catch { /* Wikidata hatası: başka futbolcu dene */ }
    }
    return null;
  }

  async function fill() {
    if (filling) return;
    filling = true;
    try {
      let misses = 0;
      while (pool.length < size && misses < 5) {
        const c = await makeOne(new Set(pool.map(x => x.player.id)));
        if (c) pool.push(c); else misses++;
      }
    } finally { filling = false; }
  }

  return {
    fill,
    /** Daha önce bu maçta çıkmamış bir bulmaca */
    async take(exclude = new Set()) {
      const i = pool.findIndex(c => !exclude.has(c.player.id));
      const hit = i >= 0 ? pool.splice(i, 1)[0] : await makeOne(exclude);
      fill();
      return hit;
    },
    size: () => pool.length,
  };
}
