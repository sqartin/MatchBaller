// Can sistemi: en fazla 5 can, her maç 1 can. Can 20 dakikada bir yenilenir. Reklam izleyen 2 can alır.
// Premium oyuncuların canı sınırsızdır.
//
// Saat hilesine karşı: canlar tamamen sunucuda, SUNUCUNUN saatiyle hesaplanır. Telefonun saatini ileri almak
// hiçbir şey değiştirmez. İstemciye "bir sonraki cana kalan süre" (ms) gönderilir; istemci bunu kendi saatine
// değil, geçen süreye göre sayar.
export const MAX_LIVES = 5;
export const REGEN_MS = 20 * 60 * 1000;
export const AD_LIVES = 2;

/** Biriken yenilenmeleri işler (sunucu saatiyle) */
function settle(u, now = Date.now()) {
  u.lives ??= { n: MAX_LIVES, at: now };
  const l = u.lives;
  if (l.n >= MAX_LIVES) { l.n = MAX_LIVES; l.at = now; return l; }
  // Sunucu saati geri gitmişse (ör. sunucu değişti) negatif süre sayılmaz
  if (l.at > now) l.at = now;
  const gained = Math.floor((now - l.at) / REGEN_MS);
  if (gained > 0) {
    l.n = Math.min(MAX_LIVES, l.n + gained);
    l.at = l.n >= MAX_LIVES ? now : l.at + gained * REGEN_MS;
  }
  return l;
}

/** İstemciye gönderilen durum */
export function livesState(u, now = Date.now()) {
  if (u.premium) return { n: MAX_LIVES, max: MAX_LIVES, nextInMs: 0, premium: true };
  const l = settle(u, now);
  return { n: l.n, max: MAX_LIVES, nextInMs: l.n >= MAX_LIVES ? 0 : l.at + REGEN_MS - now, premium: false };
}

export const hasLife = (u, now = Date.now()) => !!u.premium || settle(u, now).n > 0;

/** Maça girerken 1 can düşer. Can yoksa false. */
export function useLife(u, now = Date.now()) {
  if (u.premium) return true;
  const l = settle(u, now);
  if (l.n <= 0) return false;
  if (l.n >= MAX_LIVES) l.at = now; // dolu iken harcanınca yenilenme sayacı şimdi başlar
  l.n--;
  return true;
}

/** Reklam ödülü: +2 can (en fazla 5) */
export function addLives(u, n = AD_LIVES, now = Date.now()) {
  const l = settle(u, now);
  l.n = Math.min(MAX_LIVES, l.n + n);
  if (l.n >= MAX_LIVES) l.at = now;
  return livesState(u, now);
}
