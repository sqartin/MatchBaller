// 3x3 Izgara modu: satırlarda 3 kulüp, sütunlarda 3 kulüp ya da ülke.
// Her hücre için satır ve sütuna uyan futbolcular Wikidata'dan çekilir; her hücrede en az 2 cevap olmalı.
// Oyuncular sırayla hücre kapar; yatay, dikey ya da çapraz 3'lü yapan raundu alır.
import { getAnswers } from './wikidata.js';

export const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

const shuffle = arr => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

/** Hücredeki iki kenar: satır ve sütun */
export const cellSides = (grid, i) => [grid.rows[Math.floor(i / 3)], grid.cols[i % 3]];

/** Bir çizgiyi tamamlayan oyuncu varsa kimliğini döner */
export function lineWinner(owners) {
  for (const [a, b, c] of LINES) if (owners[a] && owners[a] === owners[b] && owners[a] === owners[c]) return owners[a];
  return null;
}

/**
 * Cevabı olan bir ızgara üretir.
 * @param {{clubs: {id: string}[], countries: {id: string}[]}} pools  popüler kulüpler ve ülkeler
 */
export async function buildGrid(pools, attempts = 8) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const clubs = shuffle(pools.clubs).slice(0, 6);
    const useCountries = Math.random() < 0.5;
    const rows = clubs.slice(0, 3).map(t => ({ kind: 'club', id: t.id }));
    const cols = useCountries
      ? shuffle(pools.countries).slice(0, 3).map(c => ({ kind: 'country', id: c.id }))
      : clubs.slice(3, 6).map(t => ({ kind: 'club', id: t.id }));
    const grid = { rows, cols };
    let answers;
    try {
      answers = await Promise.all(Array.from({ length: 9 }, (_, i) => getAnswers(...cellSides(grid, i))));
    } catch { continue; }
    // Her hücrede en az 2 cevap: tek cevaplı hücre çok şansa kalıyor
    if (answers.every(a => a.length >= 2)) return { ...grid, answers };
  }
  return null;
}

/** Hazır ızgara havuzu: maç başında Wikidata'yı beklememek için */
export function createGridPool(pools, size = 4) {
  const ready = [];
  let filling = false;
  async function fill() {
    if (filling) return;
    filling = true;
    try {
      let misses = 0;
      while (ready.length < size && misses < 3) {
        const g = await buildGrid(pools());
        if (g) ready.push(g); else misses++;
      }
    } finally { filling = false; }
  }
  return {
    fill,
    async take() {
      const g = ready.shift() || await buildGrid(pools());
      fill();
      return g;
    },
    size: () => ready.length,
  };
}
