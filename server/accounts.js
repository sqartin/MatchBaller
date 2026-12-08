// Kullanıcı adı + şifre ile hesap.
//  - Şifre asla düz saklanmaz: scrypt ile tuzlanıp özetlenir.
//  - Kullanıcı adı: 3-16 karakter, harf/rakam/alt çizgi/nokta; küfür filtresinden geçmeli; büyük/küçük harf duyarsız benzersiz.
//  - Aynı kullanıcı adına 5 yanlış şifre → 5 dakika kilit (şifre tahminini zorlaştırır).
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { isCleanName } from './profanity.js';

export const USERNAME_RE = /^[\p{L}\p{N}_.]{3,16}$/u;
export const PASSWORD_MIN = 6;
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;

const key = name => String(name).trim().toLocaleLowerCase('tr');

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, 32);
  return `scrypt:${salt.toString('base64')}:${hash.toString('base64')}`;
}

export function checkPassword(password, stored) {
  const [alg, saltB64, hashB64] = String(stored || '').split(':');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

/** Kullanıcı adı hatası (yoksa null): username_invalid | name_bad */
export function usernameError(name) {
  const n = String(name || '').trim();
  if (!USERNAME_RE.test(n)) return 'username_invalid';
  if (!isCleanName(n)) return 'name_bad';
  return null;
}

/**
 * @param {() => Record<string, object>} getUsers  kullanıcılar (id -> kullanıcı)
 */
export function createAccounts(getUsers) {
  const byName = new Map(); // küçük harf kullanıcı adı -> kullanıcı kimliği
  const fails = new Map();  // küçük harf kullanıcı adı -> { n, until }

  function reindex() {
    byName.clear();
    for (const u of Object.values(getUsers())) if (u.account?.username) byName.set(key(u.account.username), u.id);
  }

  /** Var olan kullanıcıya (ör. misafir) hesap bağlar. Hata kodu ya da null döner. */
  function attach(user, username, password) {
    const err = usernameError(username);
    if (err) return err;
    if (String(password || '').length < PASSWORD_MIN) return 'password_short';
    if (String(password).length > 128) return 'password_short';
    if (user.account) return 'account_exists';
    const k = key(username);
    if (byName.has(k)) return 'username_taken';
    user.account = { username: String(username).trim(), hash: hashPassword(password), at: Date.now() };
    user.name = user.account.username;
    byName.set(k, user.id);
    return null;
  }

  /** Giriş: { user } ya da { error } (login_wrong | login_locked) */
  function login(username, password) {
    const k = key(username || '');
    const f = fails.get(k);
    if (f && f.until > Date.now()) return { error: 'login_locked' };
    const id = byName.get(k);
    const user = id && getUsers()[id];
    if (!user || !checkPassword(password, user.account?.hash)) {
      const n = (f && f.until <= Date.now() && f.n >= MAX_FAILS ? 0 : f?.n || 0) + 1;
      fails.set(k, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
      return { error: n >= MAX_FAILS ? 'login_locked' : 'login_wrong' };
    }
    fails.delete(k);
    return { user };
  }

  const remove = user => { if (user?.account?.username) byName.delete(key(user.account.username)); };
  const taken = username => byName.has(key(username));

  return { reindex, attach, login, remove, taken };
}
