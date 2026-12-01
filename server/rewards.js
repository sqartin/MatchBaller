// Ödüllü reklam bonusu: maç sonunda oyuncuya "reklam izle" teklifi verilir.
//  - Galibiyet: kazandığı kupa kadar ekstra kupa (kupayı 2 katına çıkar)
//  - Mağlubiyet: kaybettiği kupayı geri alır
// Teklif tek kullanımlıktır, 10 dakika geçerlidir; oyuncu başına günde en fazla DAILY_LIMIT bonus.
//
// Hile önleme: AdMob "sunucu tarafı doğrulama" (SSV) açıksa (REWARD_SSV=1) bonus sadece Google'ın imzalı
// geri çağrısı gelince verilir; istemcinin "izledim" demesi yetmez. SSV kapalıysa istemcinin bildirimi kabul edilir
// (yine teklif başına bir kez ve günlük sınırla).
import { createVerify, randomBytes } from 'node:crypto';
import { leagueOf } from './progress.js';

export const DAILY_LIMIT = 5;
const OFFER_MS = 10 * 60 * 1000;
const VERIFIER_KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';
const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

export function createRewards({ getUser, onGranted, keysUrl = VERIFIER_KEYS_URL, fetchKeys = null }) {
  const offers = new Map(); // token -> { userId, kind, amount, at }

  function bonusesLeft(u) {
    if (u.bonusDay?.key !== dayKey()) return DAILY_LIMIT;
    return Math.max(0, DAILY_LIMIT - u.bonusDay.n);
  }

  /** Maç sonunda: uygun ise teklif oluşturur, yoksa null */
  function offer(user, progress, result) {
    if (!user || !progress || bonusesLeft(user) <= 0) return null;
    let kind, amount;
    if (result === 'win' && progress.trophyDelta > 0) { kind = 'double'; amount = progress.trophyDelta; }
    else if (result === 'loss' && progress.trophyDelta < 0) { kind = 'shield'; amount = -progress.trophyDelta; }
    else return null;
    // Aynı kullanıcının eski teklifleri geçersiz
    for (const [t, o] of offers) if (o.userId === user.id || Date.now() - o.at > OFFER_MS) offers.delete(t);
    const token = randomBytes(12).toString('base64url');
    offers.set(token, { userId: user.id, kind, amount, at: Date.now() });
    return { token, kind, amount, left: bonusesLeft(user) };
  }

  /** Teklifi uygular. Başarılıysa yeni kupa durumunu döner. */
  function grant(token, { userId = null } = {}) {
    const o = offers.get(String(token || ''));
    if (!o || Date.now() - o.at > OFFER_MS) return { ok: false, error: 'bonus_expired' };
    if (userId && o.userId !== userId) return { ok: false, error: 'bonus_expired' };
    const u = getUser(o.userId);
    if (!u) return { ok: false, error: 'bonus_expired' };
    if (bonusesLeft(u) <= 0) return { ok: false, error: 'bonus_limit' };
    offers.delete(String(token));
    const prevLeague = leagueOf(u.trophies);
    u.trophies += o.amount;
    u.bonusDay = u.bonusDay?.key === dayKey() ? { key: dayKey(), n: u.bonusDay.n + 1 } : { key: dayKey(), n: 1 };
    const res = { ok: true, kind: o.kind, amount: o.amount, trophies: u.trophies, league: leagueOf(u.trophies), prevLeague };
    onGranted?.(u, res);
    return res;
  }

  // ---------- AdMob SSV imza doğrulaması ----------
  let keys = null, keysAt = 0;
  async function verifierKeys() {
    if (keys && Date.now() - keysAt < 12 * 60 * 60 * 1000) return keys;
    const json = fetchKeys ? await fetchKeys() : await (await fetch(keysUrl, { signal: AbortSignal.timeout(10000) })).json();
    keys = new Map((json.keys || []).map(k => [String(k.keyId), k.pem]));
    keysAt = Date.now();
    return keys;
  }

  /**
   * AdMob'un geri çağrısını doğrular. rawQuery: URL'deki "?" sonrası, olduğu gibi (sıra önemli).
   * İmzalanan mesaj: signature parametresine kadar olan kısım. signature ve key_id en sonda gelir.
   */
  async function verifySsv(rawQuery) {
    const i = rawQuery.indexOf('&signature=');
    if (i < 0) return null;
    const message = rawQuery.slice(0, i);
    const params = new URLSearchParams(rawQuery);
    const signature = params.get('signature');
    const keyId = params.get('key_id');
    if (!signature || !keyId) return null;
    let pem = (await verifierKeys()).get(keyId);
    if (!pem) { keys = null; pem = (await verifierKeys()).get(keyId); } // anahtarlar yenilenmiş olabilir
    if (!pem) return null;
    const v = createVerify('sha256');
    v.update(message);
    v.end();
    const ok = v.verify(pem, Buffer.from(signature.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
    return ok ? params : null;
  }

  return { offer, grant, verifySsv, bonusesLeft };
}
