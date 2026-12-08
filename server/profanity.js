// Kullanıcı adı filtresi: küfür, hakaret ve nefret söylemi içeren adları reddeder.
// Diller: Türkçe, İngilizce, İspanyolca, Almanca, Fransızca, İtalyanca, Portekizce, Rusça, Arapça (Latin yazımıyla).
//
// Hileli yazımları da yakalar: büyük/küçük harf, aksanlar (ş→s, ı→i, ç→c…), sayı/sembol yerine harf
// (0→o, 1→i, 3→e, 4→a, 5→s, @→a, $→s…), harf tekrarı ("siiiik"), araya boşluk/nokta koyma ("o.r.o.s.p.u").
//
// İki tür kök var:
//  - ROOTS: adın herhangi bir yerinde geçerse reddedilir (uzun, başka kelimede kazara geçmeyen kökler)
//  - WORDS: sadece ayrı bir kelime olarak geçerse reddedilir (kısa kökler; "Kamil" içindeki "am" gibi
//    masum adları engellememek için)

const ROOTS = [
  // Türkçe
  'orospu', 'orspu', 'oruspu', 'amcik', 'amck', 'amcuk', 'aminakoy', 'aminako', 'aminagoy', 'sikerim', 'sikeyim', 'sikis', 'sikik',
  'siktir', 'siktig', 'sikim', 'sikini', 'sikiyim', 'yarrak', 'yarak', 'yarram', 'pezevenk', 'kahpe', 'kaltak', 'gavat', 'yavsak',
  'serefsiz', 'ananisik', 'ananisi', 'anasini', 'bacini', 'gotveren', 'gotunu', 'gotune', 'ibne', 'kevase', 'fahise', 'surtuk',
  'amsalak', 'ammk', 'ococugu', 'pickurusu', 'godos',
  // İngilizce
  'fuck', 'fck', 'phuck', 'motherf', 'nigger', 'nigga', 'faggot', 'bitch', 'biatch', 'whore', 'slut', 'bastard', 'asshole',
  'arsehole', 'dickhead', 'cocksucker', 'bullshit', 'shithead', 'pussy', 'wanker', 'twat', 'jizz', 'blowjob', 'handjob', 'dildo',
  'porn', 'hitler', 'heilhitler', 'siegheil',
  // İspanyolca
  'putita', 'hijodeputa', 'pendejo', 'cabron', 'gilipollas', 'mierda', 'maricon', 'chingad', 'chingar', 'culero', 'malparido',
  'gonorrea', 'cojones', 'mamaguevo',
  // Almanca
  'scheiss', 'hurensohn', 'fotze', 'wichser', 'arschloch', 'schwuchtel', 'missgeburt', 'ficken', 'schlampe', 'kanake',
  // Fransızca
  'putain', 'salope', 'connard', 'connasse', 'encule', 'niquer', 'niquetamere', 'tamere',
  // İtalyanca
  'cazzo', 'vaffanculo', 'stronzo', 'puttana', 'minchia', 'coglione', 'frocio',
  // Portekizce
  'caralho', 'viado', 'buceta', 'filhodaputa', 'arrombado', 'fodase', 'cuzao',
  // Rusça (Kiril ve Latin)
  'хуй', 'хуе', 'пизд', 'ебат', 'ебан', 'бляд', 'мудак', 'пидор', 'залуп',
  'pizd', 'blyat', 'blyad', 'yebat', 'mudak', 'pidor', 'pidar', 'zalup',
  // Arapça (Latin yazımıyla)
  'sharmouta', 'sharmuta', 'ibnelkalb', 'kosomak', 'koskhara',
];

const WORDS = [
  // Türkçe kısa kökler
  'amk', 'aq', 'amq', 'sik', 'siktr', 'got', 'oc', 'pic', 'pust', 'yarra', 'pkk', 'isid', 'dalyarak',
  // İngilizce
  'ass', 'dick', 'cock', 'shit', 'fag', 'fagot', 'tit', 'tits', 'cum', 'sex', 'sexy', 'rape', 'rapist', 'cunt', 'cunts', 'nig',
  'coon', 'kys', 'stfu', 'retard', 'pedo', 'nazi', 'nazis', 'kkk',
  // İspanyolca / Portekizce / İtalyanca / Fransızca
  'puta', 'putas', 'coño', 'cono', 'culo', 'polla', 'pija', 'verga', 'zorra', 'pinche', 'merda', 'porra', 'foder', 'troia', 'cul',
  'pute', 'nique', 'pd', 'batard',
  // Almanca
  'arsch', 'nutte', 'hure', 'fick', 'neger', 'spast',
  // Rusça
  'suka', 'blya', 'ebal', 'ebat', 'сука', 'хер',
];

const LEET = { 0: 'o', 1: 'i', 2: 'z', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '€': 'e', '£': 'l' };
// Latin harfe benzeyen Kiril/Yunan harfleri (Latin kelime içinde gizlemek için kullanılıyor)
const LOOKALIKE = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', к: 'k', м: 'm', т: 't', в: 'b', н: 'h', і: 'i', α: 'a', ο: 'o', ε: 'e', ι: 'i', κ: 'k', ν: 'v', τ: 't' };

function base(s) {
  return String(s)
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ç/g, 'c').replace(/ö/g, 'o').replace(/ü/g, 'u')
    .replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae')
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}
const collapse = s => s.replace(/(.)\1+/g, '$1');
const deleet = s => s.replace(/[0-9@$!|€£]/g, c => LEET[c] ?? c);

/** Kontrol için adın farklı yazımları: her biri kelime listesi */
function variants(name) {
  const b = base(name);
  const latinized = b.replace(/[а-яіα-ω]/g, c => LOOKALIKE[c] ?? c);
  const seen = new Set();
  const out = [];
  for (const v of [b, deleet(b), latinized, deleet(latinized)]) {
    for (const tokens of [v.split(/[^\p{L}]+/u).filter(Boolean)]) {
      for (const tk of [tokens, tokens.map(collapse)]) {
        const key = tk.join(' ');
        if (!seen.has(key)) { seen.add(key); out.push(tk); }
      }
    }
  }
  return out;
}

// Kelimeler + tek/iki harfli parçaların birleşimi ("o r o s p u", "a.m.k", "f.u.c.k")
function segments(tokens) {
  const segs = [...tokens];
  let run = [];
  const flush = () => { if (run.length >= 2) segs.push(run.join('')); run = []; };
  for (const t of tokens) { if (t.length <= 2) run.push(t); else flush(); }
  flush();
  return segs;
}

const norm = w => collapse(deleet(base(w))).replace(/[^\p{L}]/gu, '');
const rootSet = [...new Set(ROOTS.map(norm).filter(r => r.length >= 3))];
// Kısa kelimelerde harf tekrarı sadeleştirilmez: "ass" → "as" olursa İngilizce "as" gibi masum kelimeler engellenir
const wordSet = new Set(WORDS.map(w => deleet(base(w)).replace(/[^\p{L}]/gu, '')).filter(Boolean));

/** Ad uygunsa true */
export function isCleanName(name) {
  for (const tokens of variants(name)) {
    for (const seg of segments(tokens)) {
      const c = collapse(seg);
      if (rootSet.some(r => seg.includes(r) || c.includes(r))) return false;
      if (wordSet.has(seg)) return false;
    }
  }
  return true;
}

/** Uygun değilse yerine nötr bir ad (Google adı gibi, kullanıcının seçmediği adlar için) */
export function safeName(name, fallback = 'Oyuncu') {
  return isCleanName(name) ? name : `${fallback}${Math.floor(1000 + Math.random() * 9000)}`;
}
