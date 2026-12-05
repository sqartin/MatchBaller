/* global io, google */
import { LANGS, t, setLang, getLang, pickInitialLang, applyI18n } from './i18n.js';
import { createSfx } from './sfx.js';
import {
  initAds, onScreen as adsOnScreen, onMatchEnd as adsOnMatchEnd, maybeInterstitial,
  rewardedAvailable, prepareRewarded, showRewarded, noteRewardWatched, privacyOptionsAvailable, showPrivacyOptions, setPremium,
} from './ads.js';
import { storeAvailable, loadPremium, buyPremium, findOwnedPremium, storeDiag } from './purchases.js';
import { adsDiag } from './ads.js';
const loginDiag = { mode: null, clientId: null, error: null };
const $ = id => document.getElementById(id);

// Web'de sunucu aynı adreste; Android uygulamasında config.js içindeki adrese bağlanılır
const CFG = window.MB_CONFIG || {};
const API = CFG.apiBase || '';
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
const Plugins = window.Capacitor?.Plugins || {};
const socket = API ? io(API, { transports: ['websocket'] }) : io();
const state = { user: null, teams: [], countries: [], myTeam: null, timers: [], mode: 'cc', role: 'club' };

// ---------- Yardımcılar ----------
function show(name) {
  document.querySelectorAll('.screen').forEach(s => { s.hidden = s.id !== `screen-${name}`; });
  window.scrollTo(0, 0);
  adsOnScreen(name);
}
function clearTimers() { state.timers.forEach(clearInterval); state.timers = []; }
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* yok say */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* yok say */ } },
};
const norm = s => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const emit = (ev, data) => new Promise(res => socket.emit(ev, data, res));
// Cevap gelmezse (bağlantı koptu, sunucu yavaş) sonsuza kadar beklemesin
const emitT = (ev, data, ms) => Promise.race([emit(ev, data), new Promise(res => setTimeout(() => res({ ok: false, error: 'timeout' }), ms))]);

// ---------- Ayarlar ----------
const PICK_SEC = 25, ROUND_SEC = 90, WINS_NEEDED = 3;
const settings = {
  sound: store.get('sound') !== '0',
  vibration: store.get('vibration') !== '0',
};
setLang(pickInitialLang(store.get('lang')));
const MODES = ['cc', 'nc', 'ls', 'cp', 'gr'];
state.mode = MODES.includes(store.get('mode')) ? store.get('mode') : 'cc';

function translatePage() {
  applyI18n(document, { pick: PICK_SEC, round: ROUND_SEC, wins: state.winsNeeded || WINS_NEEDED });
  if (state.user) renderUser(state.user);
}

function renderSettings() {
  $('lang-grid').innerHTML = LANGS.map(l =>
    `<button role="radio" aria-checked="${l.code === getLang()}" data-lang="${l.code}"><span class="lang-code">${l.code.toUpperCase()}</span>${esc(l.name)}</button>`).join('');
  $('toggle-sound').setAttribute('aria-checked', settings.sound);
  $('toggle-vibration').setAttribute('aria-checked', settings.vibration);
  $('account-group').hidden = !state.user;
  $('ads-group').hidden = !privacyOptionsAvailable();
  if (state.user) $('account-line').textContent = t('signed_in_as', { name: state.user.name });
}

let settingsReturn = 'login';
document.querySelectorAll('[data-go="settings"]').forEach(b => b.addEventListener('click', () => {
  settingsReturn = state.user ? 'home' : 'login';
  renderSettings();
  show('settings');
}));
$('ads-privacy-btn').addEventListener('click', () => showPrivacyOptions());
$('settings-back').addEventListener('click', () => (settingsReturn === 'home' ? goHome() : show('login')));

$('lang-grid').addEventListener('click', e => {
  const b = e.target.closest('[data-lang]');
  if (!b) return;
  setLang(b.dataset.lang);
  store.set('lang', b.dataset.lang);
  translatePage();
  renderSettings();
});
for (const key of ['sound', 'vibration']) {
  $(`toggle-${key}`).addEventListener('click', () => {
    settings[key] = !settings[key];
    store.set(key, settings[key] ? '1' : '0');
    renderSettings();
    if (key === 'sound' && settings.sound) sfx('pick');
    if (key === 'vibration' && settings.vibration) buzz(40);
  });
}

// ---------- Ses ve titreşim ----------
const sfx = createSfx(() => settings.sound);
function buzz(pattern) {
  if (!settings.vibration) return;
  if (NATIVE && Plugins.Haptics) {
    const ms = Array.isArray(pattern) ? pattern.reduce((a, b, i) => (i % 2 ? a : a + b), 0) : pattern;
    Plugins.Haptics.vibrate({ duration: Math.min(ms, 400) }).catch(() => {});
    return;
  }
  // Tarayıcı, kullanıcı sayfaya hiç dokunmadan titreşime izin vermez
  if (!navigator.vibrate || navigator.userActivation?.hasBeenActive === false) return;
  try { navigator.vibrate(pattern); } catch { /* desteklenmiyor */ }
}
// Tüm butonlarda hafif tık sesi
document.addEventListener('click', e => { if (e.target.closest('.btn, .chip, .mode-card, .lang-grid button')) sfx('click'); });

// Arması olmayan kulüpler için: kulübe özgü renkte, baş harfli forma.
const SKIP = new Set(['fc', 'cf', 'sc', 'ac', 'afc', 'sk', 'fk', 'cd', 'club', 'de', 'and', 'the', 'football']);
function kit(team) {
  const words = team.name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w && !SKIP.has(w.toLowerCase()));
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toLocaleUpperCase('tr');
  let h = 0;
  for (const c of team.id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="crest-fallback" style="--kit:${h}">${esc(initials)}</span>`;
}
function crest(team) {
  if (team.flag) return `<img class="crest crest-flag" src="${esc(team.flag)}" alt="" loading="lazy">`;
  if (!team.logo) return kit(team);
  const fallback = kit(team).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return `<img class="crest" src="${esc(team.logo)}" alt="" loading="lazy" onerror="this.outerHTML='${fallback}'">`;
}
function setAvatar(el, user) {
  if (user.picture) { el.style.backgroundImage = `url("${user.picture}")`; el.textContent = ''; }
  else { el.style.backgroundImage = ''; el.textContent = user.name[0]?.toUpperCase() || '?'; }
}

// ---------- Giriş ----------
async function login(payload, { silent = false } = {}) {
  const r = await emit('auth', { ...payload, clientNow: Date.now() });
  if (!r.ok) {
    if (payload.sessionToken) store.del('session');            // süresi dolmuş/iptal edilmiş anahtar
    if (!silent) $('login-error').textContent = t(r.error === 'name_bad' ? 'name_bad' : 'login_failed');
    return false;
  }
  state.user = r.user;
  setLives(r.lives);
  restorePremium();
  if (r.sessionToken) store.set('session', JSON.stringify({ token: r.sessionToken }));
  await goHome();
  // Davet linkiyle gelindiyse (…/?room=KOD) odaya otomatik katıl
  if (pendingRoom) { const code = pendingRoom; pendingRoom = null; joinRoom(code); }
  return true;
}

function savedSession() {
  try { return JSON.parse(store.get('session') || 'null'); } catch { return null; }
}

$('guest-form').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('guest-name').value.trim();
  if (!name) return;
  const guestId = store.get('guestId') || crypto.randomUUID();
  store.set('guestId', guestId);
  await login({ guestId, name });
});

// Android'de Google butonu (yerel ve tarayıcı yöntemi aynı görünür)
function googleButton(onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-white btn-google';
  btn.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.4-4.7 7.1l7.3 5.7c4.3-4 7.1-9.9 7.1-17.3z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.3-5.7c-2 1.4-4.7 2.3-8.6 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg><span></span>';
  btn.querySelector('span').textContent = t('google_continue');
  btn.addEventListener('click', onClick);
  $('google-btn').replaceChildren(btn);
}

// Tarayıcıyla Google girişi: SHA-1 ayarına bağlı değil. Giriş telefonun tarayıcısında (Custom Tab) açılır,
// sunucu tek kullanımlık kodla uygulamaya matchballer://auth?code=… adresinden geri döner.
let oauthState = null;
function setupBrowserGoogle() {
  loginDiag.mode = 'tarayıcı';
  googleButton(async () => {
    $('login-error').textContent = '';
    oauthState = crypto.randomUUID().replace(/-/g, '');
    const url = `${API || location.origin}/auth/google/start?state=${oauthState}`;
    try {
      if (Plugins.Browser) await Plugins.Browser.open({ url });
      else window.open(url, '_system');
    } catch (e) { loginDiag.error = String(e?.message || e).slice(0, 200); }
  });
}
if (NATIVE && Plugins.App) {
  Plugins.App.addListener('appUrlOpen', async ({ url }) => {
    if (!String(url).startsWith('matchballer://auth')) return;
    Plugins.Browser?.close?.().catch(() => {});
    const q = new URL(url.replace('matchballer://', 'https://x/')).searchParams;
    if (!q.get('code') || q.get('state') !== oauthState) {
      loginDiag.error = q.get('error') || 'durum eşleşmedi';
      if (q.get('error') !== 'access_denied' && q.get('error') !== 'cancelled') $('login-error').textContent = `${t('login_failed')} (${loginDiag.error})`;
      return;
    }
    oauthState = null;
    await login({ oauthCode: q.get('code') });
  });
}

async function setupNativeGoogle(clientId) {
  const SocialLogin = Plugins.SocialLogin;
  loginDiag.mode = SocialLogin ? 'native' : 'eklenti yok';
  loginDiag.clientId = clientId ? `${clientId.slice(0, 12)}…` : 'yok';
  if (!SocialLogin) { $('or-line').hidden = true; return; }
  // skipAuthOnlyAuthorizationAfterSignIn: sadece kimlik (idToken) lazım; standart ana ekranlı uygulamalarda ek yetkilendirme adımı takılabiliyor
  try { await SocialLogin.initialize({ google: { webClientId: clientId, skipAuthOnlyAuthorizationAfterSignIn: true } }); }
  catch (e) { loginDiag.error = `initialize: ${String(e?.message || e).slice(0, 200)}`; }
  googleButton(async () => {
    try {
      // Ek izin (scope) istenmez: eklenti zaten e-posta, profil ve openid ister; ek izin ana ekranın değiştirilmesini gerektirir
      const res = await SocialLogin.login({ provider: 'google', options: {} });
      const idToken = res?.result?.idToken;
      if (!idToken) loginDiag.error = 'idToken boş geldi';
      if (idToken) await login({ googleCredential: idToken });
    } catch (e) {
      // Google'ın hata kodu (ör. 10 = DEVELOPER_ERROR: SHA-1 / paket adı Google Cloud'da kayıtlı değil)
      loginDiag.error = String(e?.message || e?.code || e).slice(0, 200);
      $('login-error').textContent = `${t('login_failed')} (${loginDiag.error})`;
    }
  });
}

async function setupGoogle() {
  const { googleClientId: serverClientId, googleWebFlow: webFlow } = await fetch(`${API}/api/config`).then(r => r.json());
  // Sunucudaki kimlik önce gelir: kimlik değişirse uygulamayı yeniden derlemeye gerek kalmaz
  const googleClientId = serverClientId || CFG.googleClientId;
  if (!googleClientId) { $('or-line').hidden = true; return; }
  // Sunucuda tarayıcı yöntemi ayarlıysa onu kullan (SHA-1 sorunlarından etkilenmez), değilse telefonun yerel girişi
  if (NATIVE) return webFlow ? setupBrowserGoogle() : setupNativeGoogle(googleClientId);
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
  google.accounts.id.initialize({
    client_id: googleClientId,
    locale: getLang(),
    callback: async ({ credential }) => { await login({ googleCredential: credential }); },
  });
  google.accounts.id.renderButton($('google-btn'), { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: 300, locale: getLang() });
}

$('delete-account-btn').addEventListener('click', async () => {
  if (!confirm(t('delete_confirm'))) return;
  const r = await emit('account:delete', {});
  if (!r?.ok) return;
  store.del('session');
  store.del('guestId');
  if (window.google?.accounts) google.accounts.id.disableAutoSelect();
  state.user = null;
  alert(t('account_deleted'));
  show('login');
});

socket.on('account:deleted', () => {
  store.del('session');
  store.del('guestId');
  state.user = null;
  clearTimers();
  show('login');
});

$('logout-btn').addEventListener('click', async () => {
  await emit('logout', { sessionToken: savedSession()?.token });
  store.del('session');
  if (window.google?.accounts) google.accounts.id.disableAutoSelect();
  if (NATIVE) Plugins.SocialLogin?.logout?.({ provider: 'google' }).catch(() => {});
  state.user = null;
  show('login');
});

// ---------- Lig, kupa, sıra ----------
const LEAGUE_MIN = [0, 150, 400, 800, 1500]; // sunucudaki eşiklerle aynı
function setLeague(el, idx) {
  el.className = `league-badge lg-${idx}`;
  el.textContent = t(`league_${idx}`);
}
function renderLadder(trophies, idx) {
  $('league-ladder').innerHTML = LEAGUE_MIN.map((min, i) => {
    const cls = i < idx ? 'done' : i === idx ? 'now' : 'next';
    return `<div class="ladder-step ${cls}"><span class="league-badge lg-${i}">${esc(t(`league_${i}`))}</span><small>${min}</small></div>`;
  }).join('');
  const next = LEAGUE_MIN[idx + 1];
  if (next) $('league-ladder').insertAdjacentHTML('beforeend', `<p class="ladder-next">${esc(t('to_next_league', { n: next - trophies, league: t(`league_${idx + 1}`) }))}</p>`);
}

// ---------- Ana ekran & profil ----------
function renderUser(u) {
  state.user = { ...state.user, ...u };
  u = state.user;
  if (u.league != null) {
    setLeague($('home-league'), u.league);
    setLeague($('profile-league'), u.league);
    $('home-trophies').textContent = u.trophies;
    $('profile-trophies').textContent = u.trophies;
    $('home-rank').textContent = u.rank ? `#${u.rank}` : '';
    $('profile-rank').textContent = u.rank ? t('rank_n', { n: u.rank }) : '';
    $('st-best').textContent = u.bestStreak ?? 0;
    renderLadder(u.trophies, u.league);
  }
  $('home-name').textContent = u.name;
  setAvatar($('home-avatar'), u);
  $('home-record').textContent = u.wins + u.draws + u.losses
    ? t('record', { w: u.wins, d: u.draws, l: u.losses })
    : t('record_empty');
  $('profile-name').textContent = u.name;
  setAvatar($('profile-avatar'), u);
  $('st-w').textContent = u.wins; $('st-d').textContent = u.draws; $('st-l').textContent = u.losses;
}
async function goHome() {
  clearTimers();
  const r = await emit('profile');
  if (r.ok) { renderUser(r.user); setLives(r.lives); }
  show('home');
}
async function goProfile() {
  const r = await emit('profile');
  if (r.ok) renderUser(r.user);
  show('profile');
}
$('open-profile').addEventListener('click', goProfile);

// ---------- Sıralama ----------
let lbPeriod = 'all';
function lbRow(r, me) {
  const av = r.picture
    ? `<span class="avatar" style="background-image:url('${esc(r.picture)}')"></span>`
    : `<span class="avatar">${esc((r.name[0] || '?').toUpperCase())}</span>`;
  return `<li class="lb-row${me ? ' is-me' : ''}">
    <span class="lb-rank">${r.rank}</span>${av}
    <span class="lb-name">${esc(r.name)}${me ? ` <em>${esc(t('you'))}</em>` : ''}<span class="league-badge lg-${r.league}">${esc(t(`league_${r.league}`))}</span></span>
    <span class="lb-wins"><b>${r.wins}</b><small>${esc(t('wins_short'))}</small></span>
  </li>`;
}
async function loadLeaderboard() {
  document.querySelectorAll('.tabs [data-period]').forEach(b => b.setAttribute('aria-selected', b.dataset.period === lbPeriod));
  $('lb-list').innerHTML = '';
  $('podium').innerHTML = '';
  const data = await emit('leaderboard', { period: lbPeriod });
  if (!data) return;
  const meId = state.user?.id;
  const ranked = data.top.filter(r => r.wins > 0);
  // ilk 3: kürsü (2 - 1 - 3 dizilişi)
  const podium = [ranked[1], ranked[0], ranked[2]].filter(Boolean);
  $('podium').innerHTML = podium.map(r => `
    <div class="pod pod-${r.rank}${r.id === meId ? ' is-me' : ''}">
      ${r.picture ? `<span class="avatar" style="background-image:url('${esc(r.picture)}')"></span>` : `<span class="avatar">${esc((r.name[0] || '?').toUpperCase())}</span>`}
      <span class="pod-name">${esc(r.name)}</span>
      <span class="pod-wins">${r.wins}</span>
      <span class="pod-block">${r.rank}</span>
    </div>`).join('');
  $('lb-list').innerHTML = ranked.slice(3).map(r => lbRow(r, r.id === meId)).join('')
    || (ranked.length ? '' : `<li class="lb-empty">${esc(t('no_players'))}</li>`);
  const meShown = ranked.some(r => r.id === meId);
  $('lb-me').hidden = !data.me || meShown;
  if (data.me) $('lb-me').innerHTML = `<ol class="lb-list">${lbRow(data.me, true)}</ol>`;
}
function openLeaderboard() { show('leaderboard'); loadLeaderboard(); }
$('lb-btn').addEventListener('click', openLeaderboard);
$('home-stats').addEventListener('click', openLeaderboard);
document.querySelectorAll('.tabs [data-period]').forEach(b => b.addEventListener('click', () => { lbPeriod = b.dataset.period; loadLeaderboard(); }));
$('profile-btn').addEventListener('click', goProfile);
document.querySelectorAll('[data-go="home"]').forEach(b => b.addEventListener('click', async () => {
  if (b.closest('#screen-result')) await maybeInterstitial();
  goHome();
}));

// ---------- Mod seçimi & rakip arama ----------
// Mod ekranı iki amaçla açılır: rastgele rakip aramak ya da arkadaş için oda kurmak
let modeIntent = 'queue';
function openModes(intent) {
  modeIntent = intent;
  $('mode-title').textContent = t(intent === 'friend' ? 'pick_room_mode' : 'mode_title');
  show('mode');
}
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => (modeIntent === 'friend' ? createRoom(b.dataset.mode) : startSearch(b.dataset.mode))));

// ---------- Arkadaşla oyna: özel oda ----------
const ROOM_RE = /^[A-Z0-9]{5}$/;
let pendingRoom = (() => {
  try {
    const code = new URLSearchParams(location.search).get('room')?.toUpperCase();
    if (code) history.replaceState(null, '', location.pathname);
    return code && ROOM_RE.test(code) ? code : null;
  } catch { return null; }
})();
const lobby = { code: null, mode: null };
const inviteUrl = code => `${CFG.shareUrl || API || location.origin}/?room=${code}`;

$('friend-btn').addEventListener('click', () => { $('join-error').textContent = ''; $('join-code').value = ''; show('friend'); });
$('create-room-btn').addEventListener('click', () => openModes('friend'));

async function createRoom(mode) {
  const r = await emit('room:create', { mode, clientNow: Date.now() });
  if (!r?.ok) { if (!handleBlocked(r)) show('friend'); return; }
  state.mode = mode;
  lobby.code = r.code; lobby.mode = mode;
  $('room-code').textContent = r.code;
  $('lobby-mode').textContent = t(`mode_${mode}`);
  show('lobby');
  sfx('pick');
}
$('cancel-room').addEventListener('click', () => { socket.emit('room:cancel'); lobby.code = null; goHome(); });
socket.on('room:expired', () => {
  lobby.code = null;
  if (!$('screen-lobby').hidden) { alert(t('room_expired')); goHome(); }
});
$('room-code').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(lobby.code); flashText($('lobby-mode'), t('copied'), t(`mode_${lobby.mode}`)); } catch { /* izin yok */ }
});
$('invite-btn').addEventListener('click', async () => {
  if (!lobby.code) return;
  const url = inviteUrl(lobby.code);
  const text = t('invite_text', { code: lobby.code, mode: t(`mode_${lobby.mode}`) });
  try {
    if (NATIVE && Plugins.Share) await Plugins.Share.share({ title: 'Match Baller', text, url, dialogTitle: t('invite') });
    else if (navigator.share) await navigator.share({ title: 'Match Baller', text, url });
    else { await navigator.clipboard.writeText(`${text} ${url}`); flashText($('invite-btn'), t('copied'), t('invite')); }
  } catch { /* vazgeçti */ }
});
function flashText(el, tmp, back) {
  el.textContent = tmp;
  setTimeout(() => { el.textContent = back; }, 1500);
}

async function joinRoom(code) {
  code = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  $('join-error').textContent = '';
  if (!ROOM_RE.test(code)) { $('join-error').textContent = t('room_not_found'); show('friend'); return; }
  const r = await emit('room:join', { code, clientNow: Date.now() });
  if (!r?.ok && handleBlocked(r)) return;
  if (!r?.ok) { $('join-code').value = code; $('join-error').textContent = t(r?.error || 'room_not_found'); show('friend'); buzz(80); }
}
$('join-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('join-form').addEventListener('submit', e => { e.preventDefault(); joinRoom($('join-code').value); });

function startSearch(mode = state.mode) {
  state.mode = mode;
  store.set('mode', mode);
  clearTimers();
  socket.emit('queue:join', { mode, clientNow: Date.now() });
  show('search');
  const t0 = Date.now();
  $('search-time').textContent = t('seconds', { n: 0 });
  state.timers.push(setInterval(() => { $('search-time').textContent = t('seconds', { n: Math.floor((Date.now() - t0) / 1000) }); }, 1000));
}
$('play-btn').addEventListener('click', () => openModes('queue'));
$('again-btn').addEventListener('click', async () => {
  // Dostluk maçından sonra: aynı arkadaşa rövanş isteği
  if (lastMatch?.friendly) {
    $('again-btn').disabled = true;
    const r = await emit('rematch', { clientNow: Date.now() });
    if (!r?.ok && handleBlocked(r)) { $('again-btn').disabled = false; return; }
    if (r?.ok) $('again-btn').textContent = t('rematch_sent');
    else $('again-btn').textContent = t('rematch_gone');
    return;
  }
  await maybeInterstitial();
  startSearch(state.mode);
});
socket.on('rematch:offer', ({ name }) => {
  if ($('screen-result').hidden || !lastMatch?.friendly) return;
  $('result-text').textContent = t('rematch_offer', { name });
  $('again-btn').textContent = t('rematch_accept');
  $('again-btn').disabled = false;
  sfx('matchFound'); buzz([60, 40, 60]);
});
socket.on('rematch:gone', () => {
  if (!lastMatch?.friendly) return;
  $('again-btn').textContent = t('rematch_gone');
  $('again-btn').disabled = true;
});

// Paylaş: telefonun paylaşım menüsü (WhatsApp, Instagram…); yoksa panoya kopyala
$('share-btn').addEventListener('click', async () => {
  if (!lastMatch) return;
  const { result, score, rank, opponent } = lastMatch;
  const text = t(`share_${result}`, { me: score.me, opp: score.opp, name: opponent || '', rank: rank || '-' });
  const data = { title: 'Match Baller', text, url: CFG.shareUrl || API || location.origin };
  try {
    if (NATIVE && Plugins.Share) await Plugins.Share.share({ ...data, dialogTitle: t('share') });
    else if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(`${text} ${data.url}`); $('share-btn').textContent = t('copied'); setTimeout(() => { $('share-btn').textContent = t('share'); }, 1500); }
  } catch { /* kullanıcı vazgeçti */ }
});
$('cancel-search').addEventListener('click', () => { socket.emit('queue:leave'); goHome(); });
socket.on('queue:error', code => { alert(t(code)); goHome(); });
// Can bitti ya da cihaz saati yanlış: sıraya alınmadı
socket.on('play:blocked', r => { clearTimers(); goHome().then(() => handleBlocked(r)); });

// ---------- Kulüp / ülke seçimi ----------
async function loadList(kind) {
  if (kind === 'country') {
    if (!state.countries.length) {
      state.countries = (await fetch(`${API}/api/countries`).then(r => r.json()))
        .map(c => ({ ...c, key: norm(`${c.name} ${c.en || ''}`) }));
    }
    return;
  }
  if (state.teams.length) return;
  state.teams = (await fetch(`${API}/api/teams`).then(r => r.json()))
    .map(x => ({ ...x, key: norm(`${x.name} ${x.en || ''} ${x.country}`) }));
}

// Kulüp ülkeleri veride İngilizce ("Spain"); Türkçe arayüzde Türkçe adı göster
const countryTr = new Map();
fetch(`${API}/api/countries`).then(r => r.json()).then(list => {
  for (const c of list) if (c.en) countryTr.set(c.en, c.name);
}).catch(() => {});
const countryLabel = en => (getLang() === 'tr' && countryTr.get(en)) || en || '';

function renderTeamList() {
  const isCountry = state.role === 'country';
  const source = isCountry ? state.countries : state.teams;
  const q = norm($('team-search').value.trim());
  const words = q.split(/\s+/).filter(Boolean);
  const list = (words.length ? source.filter(x => words.every(w => x.key.includes(w))) : source).slice(0, 60);
  const sub = x => (isCountry ? (x.en || '') : countryLabel(x.country));
  $('team-list').innerHTML = list.length
    ? list.map(x => `<li><button data-id="${x.id}" aria-pressed="${state.myTeam === x.id}">${crest(x)}<span>${esc(x.name)}<small>${esc(sub(x))}</small></span></button></li>`).join('')
    : `<li class="muted">${esc(t(isCountry ? 'no_country' : 'no_team'))}</li>`;
}
$('team-search').addEventListener('input', renderTeamList);

$('team-list').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-id]');
  if (!btn) return;
  $('pick-error').textContent = '';
  const r = await emit('pick', { id: btn.dataset.id });
  if (!r.ok) { $('pick-error').textContent = t(r.error); buzz(60); return; }
  state.myTeam = btn.dataset.id;
  renderTeamList();
  sfx('pick'); buzz(30);
  $('pick-error').textContent = t('selected_wait');
});

// ---------- Maç: 3 raund alan kazanır ----------
function renderScore(score, round) {
  $('sb-me').textContent = score.me;
  $('sb-opp').textContent = score.opp;
  if (round) $('sb-round').textContent = t('round_n', { n: round });
}
function bumpScore(side) {
  const el = $(side === 'me' ? 'sb-me' : 'sb-opp');
  el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
}
function setInMatch(on) {
  document.body.classList.toggle('in-match', on);
  $('scorebar').hidden = !on;
}
// Ekranın düzeni moda göre değişir (Kariyer Yolu'nda kulüp kartları yerine kariyer listesi)
function setModeLayout(mode) {
  for (const m of MODES) document.body.classList.toggle(`mode-${m}`, m === mode);
  $('career').hidden = mode !== 'cp';
  $('list-board').hidden = mode !== 'ls';
  $('list-left').textContent = '';
  // Tahmin kutusu: ızgarada ızgara ekranına, diğer modlarda maç ekranına taşınır
  const wrap = $('guess-wrap');
  if (mode === 'gr') $('grid-guess-slot').appendChild(wrap);
  else if (wrap.parentElement.id === 'grid-guess-slot') $('list-left').after(wrap);
  wrap.hidden = false;
}

socket.on('match:found', ({ mode, opponent, winsNeeded, friendly }) => {
  clearTimers();
  lobby.code = null;
  state.mode = mode;
  state.opponent = opponent;
  state.winsNeeded = winsNeeded || WINS_NEEDED;
  state.friendly = !!friendly;
  document.querySelector('#scorebar [data-i18n="first_to"]').textContent = t('first_to', { wins: state.winsNeeded }) + (friendly ? ` · ${t('friendly')}` : '');
  setModeLayout(mode);
  $('sb-me-name').textContent = state.user.name;
  setAvatar($('sb-me-avatar'), state.user);
  $('sb-opp-name').textContent = opponent.name;
  if (opponent.premium) $('sb-opp-name').insertAdjacentHTML('beforeend', '<svg class="premium-badge" aria-label="Premium"><use href="#crown"/></svg>');
  setAvatar($('sb-opp-avatar'), opponent);
  renderScore({ me: 0, opp: 0 }, 1);
  setInMatch(true);
  sfx('matchFound'); buzz([60, 40, 60]);
});

socket.on('round:pick', async ({ round, role, opponentRole, pickMs, score }) => {
  clearTimers();
  hideOverlays();
  state.role = role;
  state.myTeam = null;
  renderScore(score, round);
  $('pick-title').textContent = t(role === 'country' ? 'pick_country_title' : 'pick_title');
  $('team-search').placeholder = t(role === 'country' ? 'country_search_ph' : 'team_search_ph');
  $('pick-opp').textContent = state.opponent.name;
  $('opp-role').textContent = state.mode === 'nc' ? `(${t(opponentRole === 'country' ? 'picks_country' : 'picks_club')})` : '';
  $('opp-picked').hidden = true;
  $('pick-error').textContent = '';
  $('team-search').value = '';
  $('team-list').innerHTML = '';
  show('pick');
  await loadList(role);
  renderTeamList();

  const end = Date.now() + pickMs;
  const tick = () => {
    const left = Math.max(0, end - Date.now());
    const sec = Math.ceil(left / 1000);
    if (sec !== tick.last && sec <= 5 && sec > 0) sfx('tick');
    tick.last = sec;
    $('pick-count').textContent = sec;
    $('pick-bar').style.transform = `scaleX(${left / pickMs})`;
    document.querySelector('.board').classList.toggle('urgent', left < 5000);
  };
  tick();
  state.timers.push(setInterval(tick, 100));
});
socket.on('opponent:picked', () => { $('opp-picked').hidden = false; sfx('oppPicked'); });

function resetGameInputs() {
  $('tries').innerHTML = '';
  $('opp-attempts').textContent = '';
  $('guess-input').value = '';
  $('guess-input').disabled = $('guess-btn').disabled = true;
  $('list-me').textContent = $('list-opp').textContent = '0';
  $('list-me-names').innerHTML = $('list-opp-names').innerHTML = '';
  $('list-left').textContent = '';
  resetPass();
}

socket.on('match:teams', ({ mode, teams }) => {
  clearTimers();
  $('game-hint').textContent = t(mode === 'nc' ? 'game_hint_nc' : mode === 'ls' ? 'game_hint_ls' : 'game_hint');
  const mine = teams.find(x => x.userId === state.user.id);
  const theirs = teams.find(x => x.userId !== state.user.id);
  const side = (s, who) => `${crest(s.team)}<span>${esc(s.team.name)}<small>${esc(s.kind === 'country' ? t('country') : countryLabel(s.team.country))}</small></span><span class="who">${esc(who)}${s.random ? ` (${esc(t('random'))})` : ''}</span>`;
  $('side-me').innerHTML = side(mine, t('you'));
  $('side-opp').innerHTML = side(theirs, state.opponent.name);
  $('game-count').textContent = String(mode === 'ls' ? 60 : ROUND_SEC);
  $('ring').style.strokeDashoffset = 0;
  $('ring').style.stroke = '';
  resetGameInputs();
  show('game');
});

// ---------- Kariyer Yolu ----------
// 2015–2019 → "2015–19", tek yıl → "2015", devam ediyor → "2023–"
const yrs = c => (c.to === c.from ? String(c.from) : `${c.from}–${c.to ? String(c.to).slice(-2) : ''}`);
// Kulüpler tek tek açılır: önce ilk kulüp, sonra her birkaç saniyede bir sonraki. Açılmayanlar "?" satırı.
const careerRow = c => `<span class="yrs">${esc(yrs(c))}</span>${crest(c)}<span>${esc(c.name)}${c.loan ? `<em class="loan">${esc(t('loan'))}</em>` : ''}${c.country ? `<small>${esc(countryLabel(c.country))}</small>` : ''}</span>`;
function revealCareerClub(index, club) {
  const li = $('career-path').children[index];
  if (!li || !li.classList.contains('locked')) return;
  li.classList.remove('locked');
  li.innerHTML = careerRow(club);
  li.classList.remove('reveal'); void li.offsetWidth; li.classList.add('reveal');
}
socket.on('career:clues', ({ round, clubs, total, score }) => {
  clearTimers();
  hideOverlays();
  renderScore(score, round);
  const n = total || clubs.length;
  $('career-path').innerHTML = Array.from({ length: n }, (_, i) => (clubs[i]
    ? `<li class="reveal">${careerRow(clubs[i])}</li>`
    : '<li class="locked"><span class="yrs">????</span><span class="crest-fallback lock-crest">?</span><span>?</span></li>')).join('');
  $('career-hints').innerHTML = '';
  $('game-hint').textContent = t('game_hint_cp');
  $('game-count-cp').textContent = String(ROUND_SEC);
  $('ring-cp').style.strokeDashoffset = 0;
  $('ring-cp').style.stroke = '';
  resetGameInputs();
  show('game');
});
socket.on('career:club', ({ index, club }) => {
  revealCareerClub(index, club);
  sfx('click');
});
socket.on('career:hint', ({ kind, value }) => {
  const text = kind === 'birth' ? t('hint_birth', { y: value })
    : kind === 'position' ? t(`pos_${value}`)
      : kind === 'country' ? (getLang() === 'tr' ? value.name : value.en || value.name)
        : value;
  const flag = kind === 'country' && value.flag ? `<img src="${esc(value.flag)}" alt="">` : '';
  $('career-hints').insertAdjacentHTML('beforeend', `<span>${flag}${esc(text)}</span>`);
  sfx('oppPicked'); buzz(30);
});

// ---------- Liste Savaşı ----------
socket.on('list:claim', ({ by, player, counts, left }) => {
  $('list-me').textContent = counts.me;
  $('list-opp').textContent = counts.opp;
  $(by === 'me' ? 'list-me-names' : 'list-opp-names').insertAdjacentHTML('afterbegin', `<li>${esc(player.name)}</li>`);
  $('list-left').textContent = left > 0 && left <= 5 ? t('list_left', { n: left }) : '';
  if (by === 'opp') { sfx('oppPicked'); bumpList('list-opp'); } else bumpList('list-me');
});
function bumpList(id) {
  const el = $(id);
  el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
}

// 3 - 2 - 1 - Başla!
socket.on('round:countdown', ({ ms }) => {
  const box = $('countdown');
  const num = $('countdown-num');
  const steps = ['3', '2', '1', t('go')];
  const stepMs = ms / 3;
  box.hidden = false;
  steps.forEach((label, i) => {
    state.timers.push(setTimeout(() => {
      num.textContent = label;
      num.classList.toggle('go', i === 3);
      num.classList.remove('pop'); void num.offsetWidth; num.classList.add('pop');
      if (i < 3) { sfx('count'); buzz(30); } else { sfx('go'); buzz([80, 40, 120]); }
    }, i * stepMs));
  });
  state.timers.push(setTimeout(() => { box.hidden = true; }, ms + 550));
});

// ---------- Pas: ikisi de pas derse yeni raund ----------
const pass = { me: false, opp: false };
function renderPass() {
  const btn = $('pass-btn');
  btn.textContent = t(pass.me ? 'passed_me' : 'pass');
  btn.classList.toggle('is-passed', pass.me);
  $('pass-status').textContent = pass.opp ? t('passed_opp', { name: state.opponent.name })
    : pass.me ? t('pass_wait') : '';
}
function resetPass() {
  pass.me = false; pass.opp = false;
  $('pass-btn').disabled = true;
  renderPass();
}
$('pass-btn').addEventListener('click', async () => {
  if (pass.me) return;
  $('pass-btn').disabled = true;
  const r = await emit('pass', {});
  if (!r?.ok) { $('pass-btn').disabled = false; return; }
  pass.me = true;
  sfx('pass'); buzz(40);
  renderPass();
});
socket.on('opponent:passed', () => {
  pass.opp = true;
  sfx('oppPassed');
  renderPass();
});

socket.on('round:start', ({ roundMs }) => {
  $('guess-input').disabled = $('guess-btn').disabled = false;
  $('pass-btn').disabled = pass.me;
  $('guess-input').focus();
  const end = Date.now() + roundMs;
  const C = 276.5;
  const cp = state.mode === 'cp';
  const count = $(cp ? 'game-count-cp' : 'game-count');
  const ring = $(cp ? 'ring-cp' : 'ring');
  const tick = () => {
    const left = Math.max(0, end - Date.now());
    const sec = Math.ceil(left / 1000);
    if (sec !== tick.last && sec <= 5 && sec > 0) sfx('tick');
    tick.last = sec;
    count.textContent = sec;
    ring.style.strokeDashoffset = C * (1 - left / roundMs);
    ring.style.stroke = left < 10000 ? 'var(--red)' : '';
  };
  tick();
  state.timers.push(setInterval(tick, 250));
});

// ---------- Otomatik tamamlama ----------
const sug = { seq: 0, timer: null, items: [], active: -1 };

function initials(name) {
  const w = name.split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '') + (w.length > 1 ? w[w.length - 1][0] : '')).toLocaleUpperCase('tr');
}
function face(p, cls = 'face') {
  const fb = `<span class="${cls} face-fallback">${esc(initials(p.name))}</span>`;
  return p.image
    ? `<img class="${cls}" src="${esc(p.image)}" alt="" loading="lazy" onerror="this.outerHTML='${fb.replace(/"/g, '&quot;')}'">`
    : fb;
}
function closeSuggest() {
  sug.items = []; sug.active = -1;
  $('suggest').hidden = true; $('suggest').innerHTML = '';
  $('guess-input').setAttribute('aria-expanded', 'false');
}
function renderSuggest() {
  const ul = $('suggest');
  if (!sug.items.length) return closeSuggest();
  ul.innerHTML = sug.items.map((p, i) =>
    `<li role="option" aria-selected="${i === sug.active}"><button type="button" data-i="${i}">${face(p)}<span>${esc(p.name)}</span></button></li>`).join('');
  ul.hidden = false;
  $('guess-input').setAttribute('aria-expanded', 'true');
}

$('guess-input').addEventListener('input', () => {
  clearTimeout(sug.timer);
  const q = $('guess-input').value.trim();
  if (!q) return closeSuggest();
  sug.timer = setTimeout(async () => {
    const my = ++sug.seq;
    const items = await emit('suggest', { q });
    if (my !== sug.seq || $('guess-input').value.trim() !== q) return; // eski cevap
    sug.items = items; sug.active = -1;
    renderSuggest();
  }, 80);
});

$('guess-input').addEventListener('keydown', e => {
  if (!sug.items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = sug.items.length;
    sug.active = e.key === 'ArrowDown' ? (sug.active + 1) % n : (sug.active <= 0 ? n - 1 : sug.active - 1);
    renderSuggest();
  } else if (e.key === 'Enter' && sug.active >= 0) {
    e.preventDefault();
    sendGuess(sug.items[sug.active]);
  } else if (e.key === 'Escape') closeSuggest();
});

// pointerdown: input odağını kaybetmeden seç (mobil klavye kapanmasın)
$('suggest').addEventListener('pointerdown', e => {
  const b = e.target.closest('button[data-i]');
  if (!b) return;
  e.preventDefault();
  sendGuess(sug.items[Number(b.dataset.i)]);
});

async function sendGuess(pick) {
  const input = $('guess-input');
  const text = pick ? pick.name : input.value.trim();
  if (!text) return;
  ++sug.seq; clearTimeout(sug.timer);
  closeSuggest();
  // Cevap listesi henüz yükleniyorsa sunucu bekletir; bu sırada butonda durum göster
  const btn = $('guess-btn');
  if (state.mode === 'gr') return sendGridGuess(text, pick?.id);
  const slow = setTimeout(() => { btn.textContent = t('checking'); btn.disabled = true; }, 400);
  const r = await emitT('guess', { text, id: pick?.id }, 13_000);
  clearTimeout(slow);
  btn.textContent = t('send'); btn.disabled = false;
  if (!r.ok) {
    // Cevaplar hâlâ yükleniyor ya da bağlantı yavaş: yazılanı silme, tekrar göndermesini söyle
    if (r.error === 'still_loading' || r.error === 'timeout') {
      $('opp-attempts').textContent = t('still_loading');
      input.value = text;
      input.focus();
    }
    return;
  }
  if (state.mode === 'ls' && (r.correct || r.taken)) {
    // Liste Savaşı: doğru cevap raundu bitirmez, yazmaya devam
    if (r.taken) {
      $('tries').insertAdjacentHTML('beforeend', `<li class="taken">${esc(t(r.taken === 'me' ? 'taken_me' : 'taken_opp', { p: r.player }))}</li>`);
      buzz(60);
    } else { sfx('pick'); buzz(30); }
    input.value = '';
    input.focus();
    return;
  }
  if (!r.correct) {
    $('tries').insertAdjacentHTML('beforeend', `<li>${esc(text)}</li>`);
    sfx('wrong'); buzz(120);
    input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
    input.value = '';
    input.focus();
  }
}

$('guess-form').addEventListener('submit', e => { e.preventDefault(); sendGuess(null); });

socket.on('opponent:attempt', ({ count }) => {
  $('opp-attempts').textContent = t('opp_attempts', { name: state.opponent.name, n: count });
});

function reasonText({ reason, result, player, reveal, counts }) {
  if (reason === 'found') return t(result === 'win' ? 'r_found_win' : 'r_found_loss', { p: player });
  if (reveal && (reason === 'timeout' || reason === 'pass')) return t('r_cp_reveal', { p: reveal.name });
  if (reason === 'list') return t(`r_list_${result}`, { me: counts?.me ?? 0, opp: counts?.opp ?? 0 });
  if (reason === 'grid_line') return t(result === 'win' ? 'r_grid_line_win' : 'r_grid_line_loss');
  if (reason === 'grid_count') return t(result === 'draw' ? 'r_grid_draw' : 'r_grid_count', { name: result === 'win' ? t('you') : state.opponent.name });
  if (reason === 'none' && state.mode === 'nc') return t('r_none_nc');
  return t(`r_${reason}`);
}

function hideOverlays() {
  $('countdown').hidden = true;
  $('round-result').hidden = true;
}

// Raund sonucu: oyun ekranının üstünde kart, birkaç saniye sonra sıradaki raund
socket.on('round:end', ({ reason, result, player, playerImage, sample, answerCount, score, matchOver, reveal, counts }) => {
  // Kariyer Yolu: raund bitince açılmamış kulüpler de gösterilir
  if (reveal?.clubs) reveal.clubs.forEach((c, i) => revealCareerClub(i, c));
  clearTimers();
  closeSuggest();
  $('guess-input').disabled = $('guess-btn').disabled = true;
  $('pass-btn').disabled = true;
  $('grid-pass').disabled = true;
  $('countdown').hidden = true;
  const card = $('round-result');
  card.className = `round-result ${result}`;
  $('rr-title').textContent = t(`round_${result}`);
  $('rr-text').textContent = reasonText({ reason, result, player, reveal, counts });
  const photo = $('rr-photo');
  photo.hidden = !playerImage;
  photo.onerror = () => { photo.hidden = true; };
  if (playerImage) photo.src = playerImage; else photo.removeAttribute('src');
  $('rr-sample').innerHTML = answerCount && reason !== 'found' && !reveal && state.mode !== 'gr' && sample.length
    ? `${esc(t('sample_list', { n: answerCount }))} <strong>${sample.slice(0, 6).map(esc).join(', ')}</strong>`
    : '';
  $('rr-next').textContent = matchOver ? '' : t('next_round');
  card.hidden = false;
  renderScore(score);
  if (result === 'win') bumpScore('me');
  if (result === 'loss') bumpScore('opp');
  if (!matchOver) {
    sfx(result === 'win' ? 'roundWin' : result === 'loss' ? 'roundLoss' : 'roundDraw');
    buzz(result === 'win' ? [60, 40, 60] : 200);
  }
});

// Kupa sayacı yukarı/aşağı sayarak dolar
function countUp(el, from, to, ms = 900) {
  const t0 = performance.now();
  const step = now => {
    const k = Math.min(1, (now - t0) / ms);
    el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
let lastMatch = null;

socket.on('match:end', ({ result, forfeit, score, me, progress, friendly, bonus }) => {
  setupBonus(bonus);
  if (!friendly) adsOnMatchEnd();
  lastMatch = { result, score, rank: me?.rank, opponent: state.opponent?.name, friendly: !!friendly && !forfeit, delta: progress?.trophyDelta || 0 };
  $('again-btn').disabled = false;
  $('again-btn').textContent = t(lastMatch.friendly ? 'rematch' : 'play_again');
  clearTimers();
  closeSuggest();
  hideOverlays();
  setInMatch(false);
  setModeLayout(null);
  renderUser(me);
  $('result-photo').hidden = true;
  $('result-title').textContent = t(result);
  $('result-score').textContent = `${score.me} – ${score.opp}`;
  $('result-text').textContent = (forfeit ? t('r_forfeit') : t(`match_${result}`, { name: state.opponent.name }))
    + (friendly ? ` ${t('friendly_result')}` : '');
  $('result-card').className = `card-flash ${result}`;
  $('result-sample').innerHTML = '';
  const pc = $('progress-card');
  pc.hidden = !progress;
  if (progress) {
    const d = progress.trophyDelta;
    pc.className = `progress-card ${d >= 0 ? 'up' : 'down'}`;
    $('pc-delta').textContent = d >= 0 ? `+${d}` : String(d);
    $('pc-total').innerHTML = `${esc(t('trophies_total'))}: <b id="pc-total-n">${progress.trophies - d}</b>${me?.rank ? ` · #${me.rank}` : ''}`;
    setTimeout(() => countUp($('pc-total-n'), progress.trophies - d, progress.trophies), 700);
    $('pc-streak').hidden = progress.streak < 2;
    $('pc-streak').textContent = progress.streakBonus ? t('streak_bonus', { n: progress.streak }) : t('streak_line', { n: progress.streak });
    const up = progress.league > progress.prevLeague, down = progress.league < progress.prevLeague;
    $('pc-league').hidden = !up && !down;
    $('pc-league').className = `pc-league ${up ? 'up' : 'down'}`;
    if (up || down) $('pc-league').textContent = t(up ? 'league_up' : 'league_down', { league: t(`league_${progress.league}`) });
    if (up) setTimeout(() => sfx('pick'), 1600);
  }
  sfx(result === 'win' ? 'matchWin' : result === 'loss' ? 'matchLoss' : 'roundDraw');
  buzz(result === 'win' ? [80, 60, 80, 60, 250] : 300);
  show('result');
});

// ---------- 3x3 Izgara ----------
const grid = { cell: null, myTurn: false, owners: Array(9).fill(null) };
function gridHead(side) {
  const team = side.team || { name: '?', id: 'Q0' };
  return `<div class="ttt-head">${crest(team)}<span>${esc(team.name)}</span></div>`;
}
function renderGrid() {
  const cells = $('ttt').querySelectorAll('.ttt-cell');
  cells.forEach((b, i) => {
    const own = grid.owners[i];
    b.disabled = !!own || !grid.myTurn;
    b.setAttribute('aria-pressed', grid.cell === i);
    b.classList.toggle('own-me', own?.by === 'me');
    b.classList.toggle('own-opp', own?.by === 'opp');
    b.innerHTML = own ? `${face(own.player)}<span class="cell-name">${esc(own.player.name)}</span>` : '<span class="cell-plus">+</span>';
  });
  $('grid-turn').textContent = t(grid.myTurn ? 'grid_your_turn' : 'grid_opp_turn', { name: state.opponent?.name || '' });
  $('grid-turn').classList.toggle('mine', grid.myTurn);
  $('grid-pass').disabled = !grid.myTurn;
  const canType = grid.myTurn && grid.cell !== null;
  $('guess-input').disabled = $('guess-btn').disabled = !canType;
  $('grid-hint').textContent = grid.myTurn ? t(grid.cell === null ? 'grid_hint_pick' : 'grid_hint_type') : '';
}
function gridTimer(ms) {
  clearTimers();
  const end = Date.now() + ms;
  const tick = () => {
    const left = Math.max(0, end - Date.now());
    const sec = Math.ceil(left / 1000);
    if (grid.myTurn && sec !== tick.last && sec <= 5 && sec > 0) sfx('tick');
    tick.last = sec;
    $('grid-count').textContent = sec;
    $('grid-bar').style.transform = `scaleX(${left / ms})`;
    document.querySelector('#screen-grid .board').classList.toggle('urgent', left < 5000);
  };
  tick();
  state.timers.push(setInterval(tick, 100));
}
socket.on('grid:start', ({ round, rows, cols, myTurn, turnMs, score }) => {
  clearTimers();
  hideOverlays();
  renderScore(score, round);
  grid.cell = null; grid.myTurn = myTurn; grid.owners = Array(9).fill(null);
  const ttt = $('ttt');
  ttt.innerHTML = '<div></div>' + cols.map(gridHead).join('')
    + rows.map((r, ri) => gridHead(r) + [0, 1, 2].map(ci => `<button class="ttt-cell" type="button" data-cell="${ri * 3 + ci}"></button>`).join('')).join('');
  $('guess-input').value = '';
  $('grid-status').textContent = '';
  closeSuggest();
  renderGrid();
  show('grid');
  gridTimer(turnMs);
  if (myTurn) { sfx('go'); buzz(40); }
});
$('ttt').addEventListener('click', e => {
  const b = e.target.closest('.ttt-cell');
  if (!b || b.disabled) return;
  grid.cell = Number(b.dataset.cell);
  renderGrid();
  sfx('click');
  $('guess-input').focus();
});
async function sendGridGuess(text, id) {
  if (grid.cell === null || !grid.myTurn) return;
  const cell = grid.cell;
  $('guess-btn').disabled = true;
  const r = await emit('grid:guess', { cell, text, id });
  if (r?.used) $('grid-status').textContent = t('grid_used');
  $('guess-input').value = '';
}
$('grid-pass').addEventListener('click', async () => {
  if (!grid.myTurn) return;
  $('grid-pass').disabled = true;
  await emit('pass', {});
});
socket.on('grid:move', ({ by, cell, correct, player, text, timeout, pass: passed, myTurn, turnMs }) => {
  if (correct) {
    grid.owners[cell] = { by, player };
    sfx(by === 'me' ? 'roundWin' : 'oppPicked');
    buzz(by === 'me' ? [40, 30, 40] : 60);
  } else if (by === 'me' && !timeout && !passed) { sfx('wrong'); buzz(120); }
  $('grid-status').textContent = timeout ? t(by === 'me' ? 'grid_timeout_me' : 'grid_timeout_opp', { name: state.opponent.name })
    : passed ? t(by === 'me' ? 'grid_pass_me' : 'grid_pass_opp', { name: state.opponent.name })
      : correct ? '' : t(by === 'me' ? 'grid_wrong_me' : 'grid_wrong_opp', { name: state.opponent.name, p: text || '' });
  grid.myTurn = myTurn;
  grid.cell = null;
  closeSuggest();
  renderGrid();
  if (cell !== null && cell !== undefined) {
    const b = $('ttt').querySelector(`[data-cell="${cell}"]`);
    b?.classList.remove('flash', 'miss'); void b?.offsetWidth; b?.classList.add(correct ? 'flash' : 'miss');
  }
  gridTimer(turnMs);
  if (myTurn) buzz(30);
});

// ---------- Ödüllü reklam: maç sonunda kupa bonusu ----------
// Galibiyette kazanılan kupa 2 katına çıkar, mağlubiyette kaybedilen kupa geri gelir. Sadece oyuncu isterse.
let bonusOffer = null;
function setupBonus(bonus) {
  const btn = $('bonus-btn');
  bonusOffer = bonus && rewardedAvailable() ? bonus : null;
  btn.hidden = !bonusOffer;
  btn.disabled = false;
  if (!bonusOffer) return;
  $('bonus-text').textContent = t(bonus.kind === 'double' ? 'bonus_double' : 'bonus_shield', { n: bonus.amount });
  prepareRewarded({ customData: bonus.token });
}
$('bonus-btn').addEventListener('click', async () => {
  const offer = bonusOffer;
  if (!offer) return;
  const btn = $('bonus-btn');
  btn.disabled = true;
  const watched = await showRewarded();
  if (!watched) {
    // Reklam yüklenemedi ya da yarıda kapatıldı: yenisini hazırla, tekrar denenebilsin
    $('bonus-text').textContent = t('bonus_failed');
    prepareRewarded({ customData: offer.token }).then(okLoad => {
      if (okLoad && bonusOffer === offer) { btn.disabled = false; $('bonus-text').textContent = t(offer.kind === 'double' ? 'bonus_double' : 'bonus_shield', { n: offer.amount }); }
    });
    return;
  }
  noteRewardWatched();
  $('bonus-text').textContent = t('bonus_checking');
  const r = await emit('bonus:claim', { token: offer.token });
  if (r && !r.ok) { $('bonus-text').textContent = t(r.error || 'bonus_expired'); bonusOffer = null; }
  // Başarılıysa sunucu 'bonus:granted' gönderir (SSV açıksa AdMob doğrulayınca)
});
socket.on('bonus:granted', ({ kind, amount, trophies, league, prevLeague, me, lives: l }) => {
  if (kind === 'lives') {
    const before = lives.n;
    setLives(l);
    $('lm-ad-text').textContent = t('lives_ad', { n: 2 });
    $('lm-ad').disabled = false;
    if (!$('lives-modal').hidden) renderLivesModal(Math.min(before, lives.max - 1));
    sfx('matchWin'); buzz([60, 40, 120]);
    return;
  }
  bonusOffer = null;
  $('bonus-btn').hidden = true;
  if (me) renderUser(me);
  if (!$('screen-result').hidden && !$('progress-card').hidden && lastMatch) {
    // Kupa kartı: toplam değişim (ör. +30 → +60, -20 → 0) ve yeni toplam
    lastMatch.delta = (lastMatch.delta || 0) + amount;
    const d = lastMatch.delta;
    $('pc-delta').textContent = d >= 0 ? `+${d}` : String(d);
    $('progress-card').className = `progress-card ${d >= 0 ? 'up' : 'down'}`;
    $('pc-total').innerHTML = `${esc(t('trophies_total'))}: <b id="pc-total-n">${trophies - amount}</b>${me?.rank ? ` · #${me.rank}` : ''} · ${esc(t('bonus_done', { n: amount }))}`;
    countUp($('pc-total-n'), trophies - amount, trophies);
    if (league > prevLeague) {
      $('pc-league').hidden = false;
      $('pc-league').className = 'pc-league up';
      $('pc-league').textContent = t('league_up', { league: t(`league_${league}`) });
    }
  }
  sfx('matchWin'); buzz([60, 40, 120]);
});

// ---------- Android geri tuşu ----------
// Menülerde bir önceki ekrana / ana ekrana döner, maçta çıkmadan önce sorar, ana ekranda uygulamayı kapatır.
if (NATIVE && Plugins.App) {
  Plugins.App.addListener('backButton', async () => {
    const screen = document.querySelector('.screen:not([hidden])')?.id?.replace('screen-', '');
    if (!$('offline').hidden) return;
    for (const id of ['lives-modal', 'clock-modal']) if (!$(id).hidden) { $(id).hidden = true; return; }
    if (!$('round-result').hidden || !$('countdown').hidden) return;
    if (screen === 'home' || screen === 'login') return Plugins.App.exitApp();
    if (screen === 'search') { socket.emit('queue:leave'); return goHome(); }
    if (screen === 'lobby') { socket.emit('room:cancel'); lobby.code = null; return goHome(); }
    if (screen === 'pick' || screen === 'game' || screen === 'grid') {
      if (!confirm(t('leave_match_confirm'))) return;
      socket.emit('match:leave');
      // Çıkan oyuncuya maç sonu gönderilmez: ana ekrana dön
      clearTimers(); closeSuggest(); hideOverlays(); setInMatch(false); setModeLayout(null);
      return goHome();
    }
    if (screen === 'settings') return $('settings-back').click();
    if (screen === 'result') await maybeInterstitial();
    if (screen === 'mode' && modeIntent === 'friend') return show('friend');
    if (state.user) goHome(); else show('login');
  });
}

// ---------- Tanılama: Ayarlar'daki sürüm yazısına 5 kez dokun ----------
// Telefonda reklam / Google girişi / satın alma neden çalışmıyor, ekranda gösterir (gizli bilgi içermez).
let diagTaps = 0, diagTimer;
document.querySelectorAll('.version').forEach(v => v.addEventListener('click', e => {
  if (e.target.closest('a')) return;
  diagTaps++;
  clearTimeout(diagTimer);
  diagTimer = setTimeout(() => { diagTaps = 0; }, 1500);
  if (diagTaps >= 5) { diagTaps = 0; showDiag(); }
}));
async function showDiag() {
  if (storeAvailable() && storeDiag.billingSupported === null) await loadPremium();
  let server = {};
  try { server = await fetch(`${API}/api/status`).then(r => r.json()); } catch (e) { server = { hata: String(e) }; }
  const ads = window.MB_CONFIG?.ads;
  const lines = [
    `Uygulama: ${NATIVE ? 'Android' : 'web'} · sunucu: ${API || location.origin}`,
    `Reklam: açık=${adsDiag.enabled} test=${adsDiag.testing} başladı=${adsDiag.initialized}`,
    `  birimler: banner=${ads?.banner ? 'var' : 'yok'} geçiş=${ads?.interstitial ? 'var' : 'yok'} ödüllü=${ads?.rewarded ? 'var' : 'yok'}`,
    `  onay=${adsDiag.consent} izin=${adsDiag.canRequestAds}`,
    `  banner: ${adsDiag.banner ?? '-'}`,
    `  geçiş: ${adsDiag.interstitial ?? '-'}`,
    `  ödüllü: ${adsDiag.rewarded ?? '-'}`,
    adsDiag.error ? `  HATA: ${adsDiag.error}` : '',
    `Google giriş: ${loginDiag.mode ?? 'web'} clientId=${loginDiag.clientId ?? '-'}`,
    loginDiag.error ? `  HATA: ${loginDiag.error}` : '',
    `Mağaza: eklenti=${storeDiag.plugin} faturalandırma=${storeDiag.billingSupported} ürünler=${storeDiag.products ?? '-'}`,
    storeDiag.error ? `  HATA: ${storeDiag.error}` : '',
    `Sunucu: satın alma doğrulama=${server.billing ?? '?'} reklam doğrulama(SSV)=${server.rewardSsv ?? '?'}`,
  ].filter(Boolean).join('\n');
  $('diag-text').textContent = lines;
  $('diag-modal').hidden = false;
}
$('diag-close').addEventListener('click', () => { $('diag-modal').hidden = true; });
$('diag-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('diag-text').textContent); $('diag-copy').textContent = t('copied'); } catch { /* izin yok */ }
});

// ---------- Başlat ----------
socket.on('connect', async () => {
  const s = savedSession();
  if (s?.token) return login({ sessionToken: s.token }, { silent: true });
  // eski sürümden kalan misafir oturumu
  if (s?.guestId) return login({ guestId: s.guestId, name: s.name }, { silent: true });
});
socket.on('disconnect', () => { if (state.user) { clearTimers(); hideOverlays(); setInMatch(false); setModeLayout(null); show('home'); } });

// ---------- Canlar ----------
// Sunucu canı ve "sıradaki cana kalan süreyi" gönderir. Geri sayım telefonun saatine değil, geçen süreye
// (performance.now) göre yapılır; saati ileri almak sayacı hızlandırmaz.
const lives = { n: 5, max: 5, nextInMs: 0, premium: false, at: 0 };
function setLives(l) {
  if (!l) return;
  Object.assign(lives, l, { at: performance.now() });
  setPremiumUi(!!l.premium);
  renderLives();
}
const livesLeftMs = () => Math.max(0, lives.nextInMs - (performance.now() - lives.at));
const mmss = ms => { const sec = Math.ceil(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
function renderLives() {
  const chip = $('lives-chip');
  chip.classList.toggle('premium', lives.premium);
  chip.classList.toggle('empty', !lives.premium && lives.n <= 0);
  $('lives-n').textContent = lives.premium ? '∞' : String(lives.n);
  $('lives-timer').textContent = !lives.premium && lives.n < lives.max && lives.nextInMs ? mmss(livesLeftMs()) : '';
  if (!$('lives-modal').hidden) renderLivesModal();
}
setInterval(() => {
  if (!state.user || lives.premium || lives.n >= lives.max || !lives.nextInMs) return;
  if (livesLeftMs() <= 0) { lives.nextInMs = 0; emit('lives:get').then(r => r?.ok && setLives(r.lives)); }
  renderLives();
}, 1000);
socket.on('lives', setLives);

function renderLivesModal(pop = -1) {
  const full = lives.premium || lives.n >= lives.max;
  $('lm-title').textContent = lives.premium ? t('lives_unlimited') : lives.n <= 0 ? t('lives_out') : t('lives');
  $('lm-hearts').innerHTML = Array.from({ length: lives.max }, (_, i) =>
    `<svg class="${!lives.premium && i >= lives.n ? 'off' : ''}${i === pop ? ' pop' : ''}"><use href="#heart"/></svg>`).join('');
  $('lm-text').textContent = lives.premium ? t('premium_lives_text')
    : full ? t('lives_full_text') : t('lives_next', { t: mmss(livesLeftMs()) });
  $('lm-ad').hidden = full || !rewardedAvailable();
  $('lm-premium').hidden = lives.premium;
}
function openLivesModal() {
  $('lm-ad-text').textContent = t('lives_ad', { n: 2 });
  $('lm-ad').disabled = false;
  renderLivesModal();
  $('lives-modal').hidden = false;
}
$('lives-chip').addEventListener('click', openLivesModal);
$('lm-close').addEventListener('click', () => { $('lives-modal').hidden = true; });
$('lm-premium').addEventListener('click', () => { $('lives-modal').hidden = true; openStore(); });
$('lm-ad').addEventListener('click', async () => {
  const btn = $('lm-ad');
  btn.disabled = true;
  const o = await emit('lives:adOffer', {});
  if (!o?.ok) { $('lm-ad-text').textContent = t(o?.error || 'bonus_failed'); return; }
  $('lm-ad-text').textContent = t('ad_loading');
  await prepareRewarded({ customData: o.offer.token });
  const watched = await showRewarded();
  if (!watched) { $('lm-ad-text').textContent = t('bonus_failed'); btn.disabled = false; return; }
  noteRewardWatched();
  $('lm-ad-text').textContent = t('bonus_checking');
  const r = await emit('bonus:claim', { token: o.offer.token });
  if (r && !r.ok) { $('lm-ad-text').textContent = t(r.error || 'bonus_expired'); btn.disabled = false; }
  // Başarılıysa 'bonus:granted' (kind: lives) gelir
});

/** Maça giriş engellendiyse ilgili pencereyi açar. Engel yoksa false. */
function handleBlocked(r) {
  if (r?.lives) setLives(r.lives);
  if (r?.error === 'no_lives' || r?.reason === 'no_lives') { openLivesModal(); sfx('wrong'); buzz(120); return true; }
  if (r?.error === 'clock_wrong' || r?.reason === 'clock_wrong') { $('clock-modal').hidden = false; buzz(120); return true; }
  return false;
}

// ---------- Saat hilesi ----------
// Sunucu, telefonun saatini kendi saatiyle karşılaştırır; 10 dakikadan fazla fark varsa maça almaz.
// Uygulama açıkken saat değiştirilirse (duvar saati ile geçen süre arasındaki fark birden değişirse) hemen bildirilir.
let clockBase = Date.now() - performance.now();
function sendClock() { if (socket.connected && state.user) socket.emit('clock', { now: Date.now() }, r => { if (r && !r.ok) $('clock-modal').hidden = false; }); }
setInterval(() => {
  const base = Date.now() - performance.now();
  if (Math.abs(base - clockBase) > 60_000) { clockBase = base; sendClock(); }
}, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { clockBase = Date.now() - performance.now(); sendClock(); } });
$('clock-retry').addEventListener('click', () => {
  socket.emit('clock', { now: Date.now() }, r => { if (r?.ok) $('clock-modal').hidden = true; else buzz(120); });
});
$('clock-close').addEventListener('click', () => { $('clock-modal').hidden = true; });

// ---------- Çevrimdışı: oyun internetsiz oynanmaz ----------
let offlineTimer = null;
function setOffline(off) {
  clearTimeout(offlineTimer);
  if (!off) { $('offline').hidden = true; return; }
  // Kısa kopmalarda pencere yanıp sönmesin
  offlineTimer = setTimeout(() => { if (!socket.connected || !navigator.onLine) $('offline').hidden = false; }, 1500);
}
socket.on('connect', () => setOffline(false));
socket.on('disconnect', () => setOffline(true));
socket.io.on('reconnect_failed', () => setOffline(true));
window.addEventListener('offline', () => setOffline(true));
window.addEventListener('online', () => { if (socket.connected) setOffline(false); else socket.connect(); });
// İlk açılışta sunucuya hiç bağlanılamazsa
setTimeout(() => { if (!socket.connected) setOffline(true); }, 6000);

// ---------- Mağaza: Premium ----------
function setPremiumUi(on) {
  setPremium(on);
  $('buy-premium').hidden = on;
  $('premium-owned').hidden = !on;
  $('restore-btn').hidden = on || !storeAvailable();
}
async function openStore() {
  $('store-error').textContent = '';
  show('store');
  if (!storeAvailable()) {
    $('buy-premium').disabled = true;
    $('premium-price').textContent = '';
    $('store-note').textContent = t('store_app_only');
    return;
  }
  $('store-note').textContent = t('store_note');
  $('buy-premium').disabled = true;
  const p = await loadPremium();
  $('premium-price').textContent = p?.priceString || '';
  $('buy-premium').disabled = !p;
  if (!p && !lives.premium) $('store-error').textContent = t('store_unavailable');
}
$('store-btn').addEventListener('click', openStore);
async function activatePremium(token) {
  const r = await emitT('premium:verify', { productId: 'premium', purchaseToken: token }, 20_000);
  if (!r?.ok) {
    // Ödeme Google'da tamam ama sunucu şu an doğrulayamıyor: para kaybolmaz, sonra otomatik açılır
    const pending = ['store_unavailable', 'timeout', 'purchase_pending'].includes(r?.error);
    $('store-error').textContent = t(pending ? 'purchase_saved' : (r?.error || 'purchase_invalid'));
    if (pending) schedulePremiumRetry();
    return false;
  }
  setLives(r.lives);
  sfx('matchWin'); buzz([60, 40, 120]);
  return true;
}
$('buy-premium').addEventListener('click', async () => {
  $('store-error').textContent = '';
  $('buy-premium').disabled = true;
  try {
    const token = await buyPremium();
    if (token) await activatePremium(token);
  } catch (e) {
    // Kullanıcı vazgeçti ya da zaten sahip: sahipse geri yükle
    const owned = await findOwnedPremium();
    if (owned) await activatePremium(owned);
    else if (!/cancel/i.test(String(e?.message || e))) $('store-error').textContent = t('purchase_failed');
  }
  $('buy-premium').disabled = false;
});
$('restore-btn').addEventListener('click', async () => {
  $('store-error').textContent = '';
  const owned = await findOwnedPremium();
  if (!owned) { $('store-error').textContent = t('restore_none'); return; }
  await activatePremium(owned);
});
// Uygulama açılınca: bu Google hesabında Premium varsa ve hesapta görünmüyorsa sessizce geri yükle
async function restorePremium() {
  if (!storeAvailable() || lives.premium) return;
  const owned = await findOwnedPremium();
  if (!owned) return;
  const r = await emitT('premium:verify', { productId: 'premium', purchaseToken: owned }, 20_000);
  if (r?.ok) setLives(r.lives); else schedulePremiumRetry();
}
// Satın alınmış ama henüz doğrulanamamış Premium: uygulama açıkken 3 dakikada bir tekrar dene
let premiumRetry = null;
function schedulePremiumRetry() {
  if (premiumRetry) return;
  premiumRetry = setInterval(() => {
    if (lives.premium) { clearInterval(premiumRetry); premiumRetry = null; return; }
    if (socket.connected && state.user) restorePremium();
  }, 3 * 60 * 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user) restorePremium(); });
socket.on('premium', r => setLives(r.lives));

translatePage();
setupGoogle().catch(() => {});
if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
// Uygulamada gizlilik sayfası sunucudan açılır
if (API) document.querySelectorAll('a[href="/privacy.html"], a[href="/terms.html"]').forEach(a => { a.href = `${API}${a.getAttribute('href')}`; });
initAds();
