import express from 'express';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { Server } from 'socket.io';
import { OAuth2Client } from 'google-auth-library';
import { getAnswers } from './wikidata.js';
import { findPlayer, normalize } from './match.js';
import { suggest, playerCount, reloadPlayers, randomFamous } from './players.js';
import { createCareerPool } from './career.js';
import { createGridPool, cellSides, lineWinner } from './grid.js';
import { scheduleRefresh } from './refresh.js';
import { spawnBot } from './bot.js';
import { ensureFields, applyResult, leagueOf, leaderboard } from './progress.js';
import { createUserStore } from './store.js';
import { createRewards } from './rewards.js';
import { isCleanName, safeName } from './profanity.js';
import { livesState, hasLife, useLife } from './lives.js';
import { createBilling, PREMIUM_PRODUCT } from './billing.js';

const PORT = Number(process.env.PORT) || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const PICK_MS = 25_000;
const COUNTDOWN_MS = 3_000;        // seçimler bitince 3-2-1
const ROUND_MS = 90_000;
const LIST_MS = 60_000;            // Liste Savaşı: bu sürede en çok doğru cevabı yazan raundu alır
// Kariyer Yolu: kulüpler tek tek açılır (hepsi en geç 50. saniyede açık), sonra ipuçları gelir
const CAREER_REVEAL_ALL_MS = 50_000;
const CAREER_REVEAL_MAX_STEP_MS = 7_000;
const CAREER_HINT_AT_MS = [56_000, 64_000, 72_000, 80_000];
const GRID_TURN_MS = 25_000;       // Izgara: hamle süresi
const GRID_MAX_TURNS = 20;         // Izgara: kimse 3'lü yapamazsa en çok hücre alan kazanır
const BETWEEN_ROUNDS_MS = 5_000;   // raund sonucu ekranda kalma süresi
const WINS_NEEDED = 3;             // 3 raund alan maçı kazanır
const MAX_ROUNDS = 9;              // beraberliklerle sonsuza gitmesin
// Izgara raundları uzun sürer: 2 raund alan kazanır
const winsNeeded = mode => (mode === 'gr' ? 2 : WINS_NEEDED);
const maxRounds = mode => (mode === 'gr' ? 5 : MAX_ROUNDS);
const GUESS_COOLDOWN_MS = 700;
const BOT_AFTER_MS = Number(process.env.BOT_AFTER_MS) || 15_000; // bu kadar beklenince bot rakip gelir
const BOT_SECRET = randomBytes(16).toString('hex');

const dataUrl = f => new URL(`../data/${f}`, import.meta.url);
// Kullanıcı verisi kalıcı bir diskte durmalı (sunucu yeniden kurulunca silinmesin): DATA_DIR=/data
const USERS_FILE = process.env.DATA_DIR ? pathToFileURL(join(process.env.DATA_DIR, 'users.json')) : dataUrl('users.json');
let teams, teamById, popularTeams, famousTeams, famousIds, teamsJson;
let countries, countryById, popularCountries;
async function loadTeams() {
  teams = JSON.parse(await readFile(dataUrl('teams.json'), 'utf8'));
  teamById = new Map(teams.map(t => [t.id, t]));
  popularTeams = teams.slice(0, 300);
  // Ünlü kulüpler (elle seçilmiş): botların seçimi, rastgele kulüp, ızgara ve kariyer modu bunları kullanır.
  // Wikipedia dil sayısına göre sıralama bazen az bilinen kulüpleri öne çıkarıyor (ör. Litvanya ligi).
  try {
    const ids = JSON.parse(await readFile(dataUrl('famous-clubs.json'), 'utf8'));
    famousTeams = ids.map(id => teamById.get(id)).filter(Boolean);
  } catch { famousTeams = []; }
  if (famousTeams.length < 30) famousTeams = teams.slice(0, 60);
  famousIds = new Set(famousTeams.map(t => t.id));
  // Seçim ekranı için: ünlü kulüpler en üstte, sonra diğerleri
  teamsJson = JSON.stringify([...famousTeams, ...teams.filter(t => !famousIds.has(t.id))]);
  countries = JSON.parse(await readFile(dataUrl('countries.json'), 'utf8'));
  countryById = new Map(countries.map(c => [c.id, c]));
  popularCountries = countries.filter(c => c.football);
}
await loadTeams();

// Modlar:
//  cc = Kulüp-Kulüp, nc = Ülke-Kulüp (bir oyuncu ülke, diğeri kulüp seçer)
//  ls = Liste Savaşı (iki kulüp seçilir, 60 sn'de en çok ortak futbolcuyu yazan kazanır)
//  cp = Kariyer Yolu (gizli futbolcunun kulüp kariyeri gösterilir, adını ilk yazan kazanır)
//  gr = 3x3 Izgara (sırayla hücre kapılır, 3'lü yapan kazanır)
const MODES = ['cc', 'nc', 'ls', 'cp', 'gr'];
const PICK_MODES = new Set(['cc', 'nc', 'ls']);
const lookup = kind => (kind === 'country' ? countryById : teamById);

// Hazır Kariyer Yolu bulmacaları ve ızgaralar (maç başlarken Wikidata beklenmesin)
const careerPool = createCareerPool(() => randomFamous(), () => ({ teamById, countryById, famousIds }));
const gridPool = createGridPool(() => ({ clubs: famousTeams.slice(0, 48), countries: popularCountries.slice(0, 24) }));
if (process.env.PREWARM !== '0') { careerPool.fill(); gridPool.fill(); }

// Kulüp, arma ve futbolcu listelerini her gün Wikidata/Wikipedia'dan yenile
scheduleRefresh(async () => {
  await loadTeams();
  await reloadPlayers();
  console.log(`Veriler yenilendi: ${teams.length} kulüp, ${countries.length} ülke, ${playerCount()} futbolcu`);
});

// ---------- Kullanıcılar (basit JSON dosyası) ----------
// Bot hesapları normal misafir gibi görünür (istemci botu ayırt edemez); sadece sunucu bilir.
const botIds = new Set();
// Kalıcı depo: MONGODB_URI varsa MongoDB, yoksa dosya (botlar ve test hesapları kaydedilmez)
const userStore = await createUserStore({ file: USERS_FILE, mongoUri: process.env.MONGODB_URI, skip: id => botIds.has(id) });
let users = await userStore.load();
// Eski kayıtlarda uygunsuz ad kaldıysa nötr bir adla değiştir
for (const u of Object.values(users)) if (u.name && !isCleanName(u.name)) u.name = safeName(u.name);
let saveTimer;
const saveUsers = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    userStore.save(users).catch(err => console.error('Kullanıcı verisi kaydedilemedi:', err.message));
  }, 300);
};
const publicUser = u => {
  ensureFields(u);
  return {
    id: u.publicId, name: u.name, picture: u.picture, wins: u.wins, losses: u.losses, draws: u.draws,
    trophies: u.trophies, league: leagueOf(u.trophies), streak: u.streak, bestStreak: u.bestStreak,
    premium: !!u.premium,
  };
};
// Sadece oyuncunun kendisine gönderilen bilgi (canlar, sunucu saati)
const privateState = u => ({ lives: livesState(u), serverNow: Date.now() });

// ---------- Saat kontrolü ----------
// Canlar sunucu saatiyle hesaplandığı için telefonun saatini ileri almak can kazandırmaz. Yine de saati
// oynanmış (ya da çok yanlış) cihazlar algılanır ve saat düzeltilene kadar maça alınmaz.
const CLOCK_MAX_SKEW_MS = 10 * 60 * 1000;
function noteClock(socket, clientNow) {
  const n = Number(clientNow);
  if (Number.isFinite(n) && n > 0) socket.data.clockSkew = n - Date.now();
}
const clockWrong = socket => Math.abs(socket.data.clockSkew || 0) > CLOCK_MAX_SKEW_MS;

/** Maça girebilir mi? Giremiyorsa hata kodu: clock_wrong | no_lives */
function playBlock(socket) {
  if (isBot(socket)) return null;
  if (clockWrong(socket)) return 'clock_wrong';
  const u = users[uidOf(socket)];
  if (u && !hasLife(u)) return 'no_lives';
  return null;
}

const billing = createBilling();
// Ödüllü reklam bonusu (bkz. server/rewards.js). REWARD_SSV=1: bonus sadece AdMob'un imzalı doğrulamasıyla verilir.
const REWARD_SSV = process.env.REWARD_SSV === '1';
const rewards = createRewards({
  getUser: id => users[id],
  onGranted: (u, res) => {
    saveUsers();
    for (const s of io.sockets.sockets.values()) {
      if (s.data.user?.id === u.id) s.emit('bonus:granted', { ...res, me: { ...publicUser(u), rank: rankOf(u.id) } });
    }
  },
});
const rankOf = id => leaderboard(users, { meId: id, exclude: botIds, limit: 0 }).me?.rank ?? null;

function upsertUser(id, name, picture) {
  users[id] ??= { id, name, picture, wins: 0, losses: 0, draws: 0, createdAt: Date.now() };
  ensureFields(users[id]);
  Object.assign(users[id], { name, picture: picture || users[id].picture });
  saveUsers();
  return users[id];
}

const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

// ---------- Oturum anahtarları ----------
// Google ile giren kullanıcı her açılışta yeniden giriş yapmasın: sunucu rastgele bir anahtar verir,
// cihaz saklar. Sunucuda sadece özeti tutulur; hesap başına en fazla 5 cihaz.
const hashToken = t => createHash('sha256').update(String(t)).digest('hex');
const sessionIndex = new Map(); // özet -> kullanıcı kimliği
function indexSessions() {
  sessionIndex.clear();
  for (const u of Object.values(users)) for (const h of u.sessions || []) sessionIndex.set(h, u.id);
}
function issueSession(user) {
  const token = randomBytes(32).toString('base64url');
  const h = hashToken(token);
  user.sessions = [...(user.sessions || []), h].slice(-5);
  indexSessions();
  saveUsers();
  return token;
}
function revokeSession(user, token) {
  if (!user || !token) return;
  user.sessions = (user.sessions || []).filter(h => h !== hashToken(token));
  indexSessions();
  saveUsers();
}
indexSessions();

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', 1);
app.get('/healthz', (_req, res) => res.send('ok'));
// Android (Trusted Web Activity) doğrulaması: uygulama bu siteyi tam ekran, adres çubuğu olmadan açabilsin
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const pkg = process.env.ANDROID_PACKAGE;
  const fingerprints = (process.env.ANDROID_SHA256 || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!pkg || !fingerprints.length) return res.status(404).json([]);
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints },
  }]);
});
app.use(express.static(fileURLToPath(new URL('../public', import.meta.url)), {
  setHeaders: (res, file) => { if (file.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache'); },
}));
app.use('/api', (_req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); next(); });
app.get('/api/config', (_req, res) => res.json({ googleClientId: GOOGLE_CLIENT_ID, googleWebFlow: !!GOOGLE_CLIENT_ID }));

// ---------- Tarayıcıyla Google girişi (Android uygulaması) ----------
// Telefondaki Google sistemi (Credential Manager) imza parmak izi (SHA-1) tam eşleşmezse sadece "iptal edildi" der.
// Bu yöntem SHA-1'e de, gizli anahtara da bağlı değil: uygulama bu sayfayı telefonun tarayıcısında açar, sayfa
// web sitesindeki Google girişini (Google Identity Services) kullanır, sunucu kimliği doğrulayıp tek kullanımlık
// kod üretir ve uygulamaya matchballer://auth?code=… ile geri döner. Sadece GOOGLE_CLIENT_ID ve web istemcisinde
// yetkili JavaScript kaynağı olarak bu sunucunun adresi gerekir (web girişi için zaten gerekli).
const oauthCodes = new Map(); // tek kullanımlık kod -> { userId, at }
const cleanState = v => String(v || '').replace(/[^\w-]/g, '').slice(0, 64);
app.get('/auth/google/start', (req, res) => {
  if (!GOOGLE_CLIENT_ID) return res.status(503).send('Google girişi sunucuda ayarlı değil');
  const state = cleanState(req.query.state);
  res.type('html').send(`<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Match Baller – Google ile giriş</title>
<script src="https://accounts.google.com/gsi/client" async></script>
<style>body{margin:0;font-family:system-ui,sans-serif;background:#1f7a3a;color:#fff;text-align:center;padding:56px 20px}
h1{font-size:28px;margin:0 0 8px}p{opacity:.9}#btn{display:inline-block;margin:24px 0}#msg{min-height:1.4em;font-weight:700}
a.back{display:inline-block;margin-top:18px;background:#ffd23f;color:#0e2414;padding:12px 20px;border-radius:12px;font-weight:700;text-decoration:none}</style></head>
<body><h1>Match Baller</h1><p>Google hesabınla giriş yap / Sign in with Google</p><div id="btn"></div><p id="msg"></p>
<a class="back" href="matchballer://auth?error=cancelled&state=${state}">Uygulamaya dön / Back to app</a>
<script>
const state=${JSON.stringify(state)};
async function done(r){
  document.getElementById('msg').textContent='Giriş yapılıyor… / Signing in…';
  try{
    const res=await fetch('/auth/google/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:r.credential,state})});
    const j=await res.json();
    if(!j.url) throw new Error(j.error||'failed');
    location.href=j.url;
  }catch(e){document.getElementById('msg').textContent='Giriş yapılamadı / Sign-in failed ('+e.message+')';}
}
window.onload=()=>{
  google.accounts.id.initialize({client_id:${JSON.stringify(GOOGLE_CLIENT_ID)},callback:done,ux_mode:'popup'});
  google.accounts.id.renderButton(document.getElementById('btn'),{theme:'filled_blue',size:'large',shape:'pill',text:'continue_with',width:280});
  google.accounts.id.prompt();
};
</script></body></html>`);
});
app.post('/auth/google/token', express.json({ limit: '8kb' }), async (req, res) => {
  const state = cleanState(req.body?.state);
  try {
    if (!googleClient) throw new Error('not_configured');
    const ticket = await googleClient.verifyIdToken({ idToken: String(req.body?.credential || ''), audience: GOOGLE_CLIENT_ID });
    const p = ticket.getPayload();
    const user = upsertUser(`g:${p.sub}`, safeName(p.name || 'Oyuncu'), p.picture);
    for (const [c, v] of oauthCodes) if (Date.now() - v.at > 5 * 60 * 1000) oauthCodes.delete(c);
    const code = randomBytes(24).toString('base64url');
    oauthCodes.set(code, { userId: user.id, at: Date.now() });
    res.json({ url: `matchballer://auth?${new URLSearchParams({ code, state })}` });
  } catch (err) {
    console.error('Google tarayıcı girişi:', err.message);
    res.status(400).json({ error: 'failed' });
  }
});
// Tanılama: hangi sunucu ayarlarının yapıldığını gösterir (değerleri değil, sadece var/yok)
app.get('/api/status', (_req, res) => res.json({
  billing: billing.configured(), rewardSsv: REWARD_SSV, googleLogin: !!GOOGLE_CLIENT_ID,
  adsTxt: !!process.env.ADMOB_PUBLISHER_ID, database: process.env.MONGODB_URI ? 'mongodb' : 'dosya',
}));
// AdMob: reklam envanteri doğrulaması (ADMOB_PUBLISHER_ID=pub-xxxxxxxxxxxxxxxx)
app.get('/app-ads.txt', (_req, res) => {
  const pub = process.env.ADMOB_PUBLISHER_ID;
  if (!pub) return res.status(404).send('');
  res.type('text/plain').send(`google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`);
});
// AdMob ödüllü reklam sunucu tarafı doğrulaması (SSV). AdMob panelinde reklam biriminin geri çağrı adresi:
//   https://<sunucu>/api/admob/ssv
app.get('/api/admob/ssv', async (req, res) => {
  const raw = req.originalUrl.split('?')[1] || '';
  if (!raw) return res.send('ok'); // AdMob panelindeki "adresi doğrula" isteği
  try {
    const params = await rewards.verifySsv(raw);
    if (!params) return res.status(400).send('bad signature');
    const r = rewards.grant(params.get('custom_data'));
    if (!r.ok) console.log('SSV: bonus verilmedi', r.error);
    res.send('ok');
  } catch (err) {
    console.error('SSV hatası:', err.message);
    res.status(500).send('error');
  }
});
app.get('/api/teams', (_req, res) => res.type('json').send(teamsJson));
app.get('/api/countries', (_req, res) => res.sendFile(fileURLToPath(dataUrl('countries.json'))));

const http = createServer(app);
const io = new Server(http, { cors: { origin: '*' } });

// ---------- Sıra ----------
const queues = Object.fromEntries(MODES.map(m => [m, []])); // moda göre ayrı sıra
const rooms = new Map();

function removeFromQueue(socket) {
  for (const q of Object.values(queues)) {
    const i = q.indexOf(socket);
    if (i >= 0) q.splice(i, 1);
  }
}

function tryMatch(mode) {
  const queue = queues[mode];
  while (queue.length >= 2) {
    const a = queue.shift();
    const b = queue.shift();
    if (!a.connected) { queue.unshift(b); continue; }
    if (!b.connected) { queue.unshift(a); continue; }
    startMatch(a, b, mode);
  }
}

// ---------- Bot rakip ----------
function scheduleBot(socket, mode) {
  clearTimeout(socket.data.botTimer);
  socket.data.botTimer = setTimeout(() => {
    if (!queues[mode].includes(socket) || !socket.connected) return; // bu arada insan rakip bulundu
    spawnBot({
      port: PORT,
      secret: BOT_SECRET,
      mode,
      pool: () => ({
        clubs: famousTeams.map(t => t.id),
        countries: popularCountries.map(c => c.id),
        decoys: ['Lionel Messi', 'Cristiano Ronaldo', 'Neymar', 'Kylian Mbappé', 'Zlatan Ibrahimović', 'Luka Modrić', 'Mohamed Salah', 'Robert Lewandowski'],
      }),
      answersFor: async botId => {
        const room = roomOfPublic(botId);
        return room ? room.answersReady : null;
      },
      gridFor: botId => {
        const room = roomOfPublic(botId);
        if (!room?.grid) return null;
        const me = room.players.find(p => p.data.user?.publicId === botId);
        return { answers: room.grid.answers, owners: room.grid.owners.map(o => (o ? (o === uidOf(me) ? 'me' : 'opp') : null)), used: room.grid.used };
      },
    });
  }, BOT_AFTER_MS);
}

// ---------- Maç: 3 raund alan kazanır ----------
const roomOfPublic = publicId => [...rooms.values()].find(r => r.players.some(p => p.data.user?.publicId === publicId));
const uidOf = s => s.data.user?.id;
const other = (room, s) => room.players.find(x => x !== s);

// ---------- Özel oda: arkadaşla oyna ----------
// Oda kuran bir kod alır (ör. "KX7PM"), arkadaşı bu kodla katılır. Dostluk maçları kupa ve sıralamayı etkilemez.
const privateRooms = new Map(); // kod -> { host, mode, at }
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // karışan harfler (I, O, 0, 1) yok
const PRIVATE_ROOM_MS = 30 * 60 * 1000;
function newRoomCode() {
  for (;;) {
    const bytes = randomBytes(5);
    const code = [...bytes].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
    if (!privateRooms.has(code)) return code;
  }
}
function closeHostedRoom(socket) {
  const code = socket.data.hostCode;
  if (code && privateRooms.get(code)?.host === socket) privateRooms.delete(code);
  socket.data.hostCode = null;
}
// Süresi dolan odaları temizle
setInterval(() => {
  for (const [code, r] of privateRooms) {
    if (Date.now() - r.at > PRIVATE_ROOM_MS || !r.host.connected) {
      privateRooms.delete(code);
      if (r.host.connected) r.host.emit('room:expired');
    }
  }
}, 60_000).unref();

function startMatch(a, b, mode, { friendly = false } = {}) {
  for (const s of [a, b]) {
    clearTimeout(s.data.botTimer);
    closeHostedRoom(s);
    removeFromQueue(s);
    s.data.rematch = null;
    // Her maç 1 can (Premium ve botlar hariç)
    const u = users[uidOf(s)];
    if (u && !isBot(s)) {
      useLife(u);
      s.emit('lives', privateState(u));
    }
  }
  saveUsers();
  const room = {
    id: randomUUID(),
    mode,
    friendly,
    players: [a, b],
    score: { [uidOf(a)]: 0, [uidOf(b)]: 0 },
    round: 0,
    phase: 'idle',
  };
  rooms.set(room.id, room);
  for (const s of room.players) {
    s.data.roomId = room.id;
    s.join(room.id);
    s.emit('match:found', { mode, opponent: publicUser(other(room, s).data.user), winsNeeded: winsNeeded(mode), friendly });
  }
  // Ülke-Kulüp: ilk raundda ülkeyi kimin seçeceği rastgele, sonra her raund roller değişir
  room.countryPickerIndex = Math.floor(Math.random() * 2);
  room.usedCareers = new Set();
  startRound(room);
}

function startRound(room) {
  if (room.phase === 'over') return;
  room.round++;
  room.phase = 'pick';
  room.picks = {};
  room.roles = {};
  room.lastGuess = {};
  room.attempts = {};
  room.passes = new Set();   // pas diyenler; ikisi de derse raund biter
  room.answers = null;
  room.answersReady = null;
  room.claims = null;
  room.career = null;
  room.grid = null;
  if (room.mode === 'cp') return startCareerRound(room);
  if (room.mode === 'gr') return startGridRound(room);
  const countryPicker = room.mode === 'nc' ? room.players[(room.countryPickerIndex + room.round - 1) % 2] : null;
  for (const s of room.players) room.roles[uidOf(s)] = s === countryPicker ? 'country' : 'club';

  for (const s of room.players) {
    const opp = other(room, s);
    s.emit('round:pick', {
      round: room.round,
      role: room.roles[uidOf(s)],
      opponentRole: room.roles[uidOf(opp)],
      pickMs: PICK_MS,
      score: { me: room.score[uidOf(s)], opp: room.score[uidOf(opp)] },
    });
  }
  room.timer = setTimeout(() => finishPicking(room), PICK_MS + 300);
}

function randomPick(kind, excludeId) {
  const pool = kind === 'country' ? popularCountries : famousTeams;
  let x;
  do { x = pool[Math.floor(Math.random() * pool.length)]; } while (x.id === excludeId);
  return x.id;
}

function finishPicking(room) {
  if (room.phase !== 'pick') return;
  clearTimeout(room.timer);
  room.phase = 'countdown';
  const [a, b] = room.players;
  for (const s of room.players) {
    const uid = uidOf(s);
    if (!room.picks[uid]) room.picks[uid] = { id: randomPick(room.roles[uid], room.picks[uidOf(other(room, s))]?.id), random: true };
  }
  const teamsPayload = room.players.map(s => {
    const uid = uidOf(s);
    const kind = room.roles[uid];
    return { userId: s.data.user.publicId, kind, team: lookup(kind).get(room.picks[uid].id), random: room.picks[uid].random || false };
  });
  io.to(room.id).emit('match:teams', { mode: room.mode, round: room.round, teams: teamsPayload });
  io.to(room.id).emit('round:countdown', { ms: COUNTDOWN_MS });

  // Cevaplar geri sayım sırasında arka planda yüklenir
  const sideOf = s => ({ kind: room.roles[uidOf(s)], id: room.picks[uidOf(s)].id });
  const round = room.round;
  room.answersReady = getAnswers(sideOf(a), sideOf(b))
    .then(answers => {
      if (room.round !== round) return null;
      room.answers = answers;
      if (room.phase === 'play' && answers.length === 0) endRound(room, { reason: 'none' });
      return answers;
    })
    .catch(err => {
      console.error('Wikidata hatası:', err.message);
      if (room.round === round && room.phase === 'play') endRound(room, { reason: 'error' });
      return null;
    });

  room.timer = setTimeout(() => {
    room.phase = 'play';
    io.to(room.id).emit('round:start', { round: room.round, roundMs: roundMs(room) });
    if (room.answers && room.answers.length === 0) return endRound(room, { reason: 'none' });
    room.timer = setTimeout(() => (room.mode === 'ls' ? endListRound(room, 'timeout') : endRound(room, { reason: 'timeout' })), roundMs(room) + 300);
  }, COUNTDOWN_MS);
}

const roundMs = room => (room.mode === 'ls' ? LIST_MS : ROUND_MS);

// ---------- Liste Savaşı ----------
// Her doğru futbolcu bir kez sayılır: önce yazan alır. Süre bitince çok cevap bulan raundu kazanır.
function endListRound(room, reason) {
  if (room.phase !== 'play') return;
  const [a, b] = room.players;
  const ca = room.claims?.count[uidOf(a)] || 0, cb = room.claims?.count[uidOf(b)] || 0;
  const winnerSocket = ca === cb ? null : ca > cb ? a : b;
  endRound(room, { reason: ca + cb === 0 ? reason : 'list', winnerSocket });
}

// ---------- Kariyer Yolu ----------
async function startCareerRound(room) {
  room.phase = 'prep';
  const round = room.round;
  const career = await careerPool.take(room.usedCareers);
  if (room.phase !== 'prep' || room.round !== round) return; // bu arada maç bitti
  if (!career) {
    room.phase = 'countdown';
    return endRound(room, { reason: 'error' });
  }
  room.usedCareers.add(career.player.id);
  room.career = career;
  room.answers = [career.player];
  room.answersReady = Promise.resolve(room.answers);
  room.phase = 'countdown';
  // Kulüpler tek tek açılır: istemciye sadece açılan kulüpler gider (kalanlar önceden görülemesin)
  const clubs = career.clubs;
  for (const s of room.players) {
    s.emit('career:clues', {
      round: room.round,
      total: clubs.length,
      clubs: clubs.slice(0, 1),
      score: { me: room.score[uidOf(s)], opp: room.score[uidOf(other(room, s))] },
    });
  }
  io.to(room.id).emit('round:countdown', { ms: COUNTDOWN_MS });
  room.timer = setTimeout(() => {
    room.phase = 'play';
    io.to(room.id).emit('round:start', { round: room.round, roundMs: ROUND_MS });
    const live = () => room.phase === 'play' && room.round === round;
    const step = Math.min(CAREER_REVEAL_MAX_STEP_MS, Math.floor(CAREER_REVEAL_ALL_MS / Math.max(1, clubs.length - 1)));
    room.hintTimers = clubs.slice(1).map((club, i) => setTimeout(() => {
      if (live()) io.to(room.id).emit('career:club', { index: i + 1, club });
    }, step * (i + 1)));
    const order = ['position', 'birth', 'country', 'initials'].filter(k => career.hints[k]);
    room.hintTimers.push(...order.map((kind, i) => setTimeout(() => {
      if (live()) io.to(room.id).emit('career:hint', { kind, value: career.hints[kind] });
    }, CAREER_HINT_AT_MS[i])));
    room.timer = setTimeout(() => endRound(room, { reason: 'timeout' }), ROUND_MS + 300);
  }, COUNTDOWN_MS);
}

// ---------- 3x3 Izgara ----------
const sidePayload = side => ({ kind: side.kind, team: lookup(side.kind).get(side.id) });

async function startGridRound(room) {
  room.phase = 'prep';
  const round = room.round;
  const grid = await gridPool.take();
  if (room.phase !== 'prep' || room.round !== round) return;
  if (!grid) {
    room.phase = 'countdown';
    return endRound(room, { reason: 'error' });
  }
  room.grid = { ...grid, owners: Array(9).fill(null), players: Array(9).fill(null), used: new Set(), turns: 0 };
  // İlk hamle her raund diğer oyuncuya geçer
  room.turnIndex = (room.round + room.countryPickerIndex) % 2;
  room.phase = 'play';
  for (const s of room.players) {
    s.emit('grid:start', {
      round: room.round,
      rows: grid.rows.map(sidePayload),
      cols: grid.cols.map(sidePayload),
      myTurn: room.players[room.turnIndex] === s,
      turnMs: GRID_TURN_MS,
      maxTurns: GRID_MAX_TURNS,
      score: { me: room.score[uidOf(s)], opp: room.score[uidOf(other(room, s))] },
    });
  }
  armGridTurn(room);
}

function armGridTurn(room) {
  clearTimeout(room.timer);
  const round = room.round;
  room.timer = setTimeout(() => {
    if (room.phase === 'play' && room.round === round) gridMove(room, room.players[room.turnIndex], { timeout: true });
  }, GRID_TURN_MS + 300);
}

/** Bir hamlenin sonucunu uygular: doğru cevap hücreyi kapar; her durumda sıra karşıya geçer. */
function gridMove(room, socket, { cell = null, player = null, text = '', timeout = false, pass = false }) {
  const g = room.grid;
  const uid = uidOf(socket);
  if (player) {
    g.owners[cell] = uid;
    g.players[cell] = { name: player.name, image: player.image };
    g.used.add(player.id);
  }
  g.turns++;
  const lineBy = lineWinner(g.owners);
  const full = g.owners.every(Boolean);
  const over = lineBy || full || g.turns >= GRID_MAX_TURNS;
  if (!over) room.turnIndex = 1 - room.turnIndex;
  for (const s of room.players) {
    s.emit('grid:move', {
      by: s === socket ? 'me' : 'opp',
      cell,
      correct: !!player,
      player: player ? { name: player.name, image: player.image } : null,
      text: player ? null : String(text).slice(0, 60),
      timeout,
      pass,
      myTurn: !over && room.players[room.turnIndex] === s,
      turnMs: GRID_TURN_MS,
      turnsLeft: GRID_MAX_TURNS - g.turns,
    });
  }
  if (!over) return armGridTurn(room);
  let winnerSocket = null;
  let reason = 'grid_line';
  if (lineBy) winnerSocket = room.players.find(s => uidOf(s) === lineBy);
  else {
    const count = s => g.owners.filter(o => o === uidOf(s)).length;
    const [a, b] = room.players;
    reason = 'grid_count';
    if (count(a) !== count(b)) winnerSocket = count(a) > count(b) ? a : b;
  }
  endRound(room, { reason, winnerSocket });
}

function endRound(room, { reason, winnerSocket = null, player = null }) {
  if (room.phase !== 'play' && room.phase !== 'countdown') return;
  room.phase = 'roundover';
  clearTimeout(room.timer);
  (room.hintTimers || []).forEach(clearTimeout);
  room.hintTimers = [];
  if (winnerSocket) room.score[uidOf(winnerSocket)]++;

  const leader = room.players.find(s => room.score[uidOf(s)] >= winsNeeded(room.mode));
  const matchOver = !!leader || room.round >= maxRounds(room.mode);
  // Liste Savaşı: önce kimsenin bulamadığı cevapları göster
  const claimed = room.claims ? new Set(room.claims.by.keys()) : new Set();
  const sample = (room.answers || []).filter(p => !claimed.has(p.id)).slice(0, 12).map(p => p.name);
  // Kariyer Yolu: cevap her durumda açıklanır
  const reveal = room.career ? { name: room.career.player.name, image: room.career.player.image, clubs: room.career.clubs } : null;
  // Izgara: boş kalan hücreler için örnek cevap
  const gridAnswers = room.grid ? room.grid.answers.map((a, i) => (room.grid.owners[i] ? null : a[0]?.name || null)) : null;
  for (const s of room.players) {
    const opp = other(room, s);
    s.emit('round:end', {
      mode: room.mode,
      reveal,
      gridAnswers,
      counts: room.claims ? { me: room.claims.count[uidOf(s)] || 0, opp: room.claims.count[uidOf(opp)] || 0 } : null,
      round: room.round,
      reason,
      result: !winnerSocket ? 'draw' : s === winnerSocket ? 'win' : 'loss',
      player: player?.name || null,
      playerImage: player?.image || reveal?.image || null,
      answerCount: room.answers?.length ?? 0,
      sample,
      score: { me: room.score[uidOf(s)], opp: room.score[uidOf(opp)] },
      matchOver,
    });
  }
  room.timer = setTimeout(() => (matchOver ? endMatch(room) : startRound(room)), BETWEEN_ROUNDS_MS);
}

// Bot rakip hesapları (test hesapları "guest:e2e-…" hariç: onlar oyuncu gibi davranır)
const isBot = s => botIds.has(uidOf(s)) && !String(uidOf(s)).startsWith('guest:e2e-');

function endMatch(room, { forfeitBy = null } = {}) {
  if (room.phase === 'over') return;
  room.phase = 'over';
  clearTimeout(room.timer);
  (room.hintTimers || []).forEach(clearTimeout);
  const [a, b] = room.players;
  let winner = null;
  if (forfeitBy) winner = other(room, forfeitBy);
  else if (room.score[uidOf(a)] !== room.score[uidOf(b)]) winner = room.score[uidOf(a)] > room.score[uidOf(b)] ? a : b;

  // Dostluk maçı istatistiğe sayılmaz (arkadaşlar birbirine kupa kazandıramasın)
  const progress = {};
  if (!room.friendly) {
    for (const s of room.players) {
      const result = !winner ? 'draw' : s === winner ? 'win' : 'loss';
      if (users[uidOf(s)]) progress[uidOf(s)] = applyResult(users[uidOf(s)], result);
    }
    saveUsers();
  }

  for (const s of room.players) {
    if (s === forfeitBy) continue;
    const opp = other(room, s);
    const result = !winner ? 'draw' : s === winner ? 'win' : 'loss';
    s.emit('match:end', {
      bonus: room.friendly || isBot(s) ? null : rewards.offer(users[uidOf(s)], progress[uidOf(s)], result),
      ssv: REWARD_SSV,
      result: !winner ? 'draw' : s === winner ? 'win' : 'loss',
      forfeit: !!forfeitBy,
      score: { me: room.score[uidOf(s)], opp: room.score[uidOf(opp)] },
      me: users[uidOf(s)] ? { ...publicUser(users[uidOf(s)]), rank: rankOf(uidOf(s)) } : null,
      progress: progress[uidOf(s)],
      friendly: !!room.friendly,
    });
  }
  for (const s of room.players) {
    s.leave(room.id);
    s.data.roomId = null;
    // Dostluk maçından sonra ikisi de isterse rövanş
    s.data.rematch = room.friendly && !forfeitBy ? { opp: other(room, s), mode: room.mode, wants: false } : null;
  }
  rooms.delete(room.id);
}

io.on('connection', socket => {
  socket.on('auth', async (payload, ack) => {
    try {
      let user;
      let token = null;
      if (payload?.sessionToken) {
        const id = sessionIndex.get(hashToken(payload.sessionToken));
        if (!id || !users[id]) throw new Error('Oturum süresi doldu');
        user = users[id];
        token = payload.sessionToken;
      } else if (payload?.oauthCode) {
        // Tarayıcıyla Google girişinden dönen tek kullanımlık kod (2 dakika geçerli)
        const entry = oauthCodes.get(String(payload.oauthCode));
        oauthCodes.delete(String(payload.oauthCode));
        if (!entry || Date.now() - entry.at > 2 * 60 * 1000 || !users[entry.userId]) throw new Error('Giriş kodunun süresi doldu');
        user = users[entry.userId];
      } else if (payload?.googleCredential) {
        if (!googleClient) throw new Error('Google girişi sunucuda ayarlı değil');
        const ticket = await googleClient.verifyIdToken({ idToken: payload.googleCredential, audience: GOOGLE_CLIENT_ID });
        const p = ticket.getPayload();
        // Google adı kullanıcının seçtiği bir ad değil: uygunsuzsa nötr bir adla değiştir
        user = upsertUser(`g:${p.sub}`, safeName(p.name || 'Oyuncu'), p.picture);
      } else if (payload?.botSecret === BOT_SECRET) {
        const id = `guest:${randomUUID()}`;
        botIds.add(id);
        user = upsertUser(id, String(payload.name || 'Oyuncu').slice(0, 20), null);
      } else if (payload?.guestId && payload?.name) {
        // guestId misafirin gizli anahtarıdır (cihazda üretilen rastgele UUID); kısa/tahmin edilebilir olanları reddet
        if (!/^[\w-]{16,64}$/.test(String(payload.guestId))) throw new Error('Geçersiz giriş');
        const id = `guest:${String(payload.guestId)}`;
        const name = String(payload.name).trim().replace(/\s+/g, ' ').slice(0, 20) || 'Misafir';
        if (!isCleanName(name)) throw Object.assign(new Error('name_bad'), { code: 'name_bad' });
        // Otomatik test hesapları (e2e-…) kaydedilmez ve sıralamada görünmez
        if (String(payload.guestId).startsWith('e2e-')) botIds.add(id);
        user = upsertUser(id, name, null);
      } else {
        throw new Error('Geçersiz giriş');
      }
      socket.data.user = user;
      // Bot ve test hesapları dışındaki herkese kalıcı oturum anahtarı ver
      if (!token && !botIds.has(user.id)) token = issueSession(user);
      noteClock(socket, payload?.clientNow);
      ack?.({ ok: true, user: publicUser(user), sessionToken: token, ...privateState(user) });
    } catch (err) {
      ack?.({ ok: false, error: err.code || err.message });
    }
  });

  socket.on('logout', ({ sessionToken } = {}, ack) => {
    if (socket.data.user) revokeSession(users[uidOf(socket)], sessionToken);
    removeFromQueue(socket);
    closeHostedRoom(socket);
    socket.data.user = null;
    ack?.({ ok: true });
  });

  socket.on('profile', (_p, ack) => {
    if (!socket.data.user || !users[uidOf(socket)]) return ack?.({ ok: false });
    ack?.({ ok: true, user: { ...publicUser(users[uidOf(socket)]), rank: rankOf(uidOf(socket)) }, ...privateState(users[uidOf(socket)]) });
  });

  // Play Store kuralı: kullanıcı hesabını uygulama içinden kalıcı olarak silebilmeli
  socket.on('account:delete', (_p, ack) => {
    if (!socket.data.user) return ack?.({ ok: false });
    const id = uidOf(socket);
    // Aynı hesap başka cihaz/sekmede de açık olabilir: hepsini maçtan ve sıradan çıkar, oturumlarını kapat
    for (const s of io.sockets.sockets.values()) {
      if (s.data.user?.id !== id) continue;
      clearTimeout(s.data.botTimer);
      removeFromQueue(s);
      closeHostedRoom(s);
      const room = rooms.get(s.data.roomId);
      if (room) endMatch(room, { forfeitBy: s });
      s.data.user = null;
      if (s !== socket) s.emit('account:deleted');
    }
    delete users[id];
    indexSessions();
    saveUsers();
    console.log('Hesap silindi');
    ack?.({ ok: true });
  });

  socket.on('leaderboard', ({ period } = {}, ack) => {
    if (!socket.data.user) return ack?.(null);
    ack?.(leaderboard(users, { period: period === 'week' ? 'week' : 'all', meId: uidOf(socket), exclude: botIds }));
  });

  // İstemci saati: uygulama açılınca, öne gelince ve maça girmeden önce gönderilir
  socket.on('clock', ({ now } = {}, ack) => {
    noteClock(socket, now);
    ack?.({ ok: !clockWrong(socket), serverNow: Date.now() });
  });

  socket.on('lives:get', (_p, ack) => {
    if (!socket.data.user || !users[uidOf(socket)]) return ack?.({ ok: false });
    ack?.({ ok: true, ...privateState(users[uidOf(socket)]) });
  });

  // Reklam izleyerek +2 can: önce teklif alınır (reklam bu anahtarla yüklenir), sonra bonus:claim
  socket.on('lives:adOffer', (_p, ack) => {
    const u = users[uidOf(socket)];
    if (!u) return ack?.({ ok: false });
    const offer = rewards.offerLives(u);
    ack?.(offer ? { ok: true, offer } : { ok: false, error: u.premium ? 'premium_active' : livesState(u).n >= 5 ? 'lives_full' : 'bonus_limit' });
  });

  // Premium satın alındı (ya da geri yükleniyor): Google Play'den doğrula
  socket.on('premium:verify', async ({ productId = PREMIUM_PRODUCT, purchaseToken, originalJson, signature } = {}, ack) => {
    const u = users[uidOf(socket)];
    if (!u) return ack?.({ ok: false, error: 'purchase_invalid' });
    const r = await billing.verify(productId, purchaseToken, { originalJson, signature });
    if (!r.ok) return ack?.(r);
    // Aynı satın alma tek hesapta geçerli: başka hesaptaysa bu hesaba taşınır
    const tokenHash = hashToken(purchaseToken);
    for (const other of Object.values(users)) {
      if (other !== u && other.premium?.tokenHash === tokenHash) { delete other.premium; }
    }
    u.premium = { at: u.premium?.at || Date.now(), tokenHash, orderId: r.orderId };
    saveUsers();
    console.log('Premium etkinleştirildi');
    for (const s of io.sockets.sockets.values()) {
      if (s.data.user?.id === u.id) s.emit('premium', { premium: true, ...privateState(u) });
    }
    ack?.({ ok: true, ...privateState(u) });
  });

  socket.on('queue:join', ({ mode = 'cc', clientNow } = {}) => {
    if (!MODES.includes(mode)) mode = 'cc';
    if (!socket.data.user || socket.data.roomId) return;
    noteClock(socket, clientNow);
    const blocked = playBlock(socket);
    if (blocked) return socket.emit('play:blocked', { reason: blocked, ...privateState(users[uidOf(socket)]) });
    removeFromQueue(socket);
    closeHostedRoom(socket);
    socket.data.rematch = null;
    // aynı hesap iki sekmede kendisiyle eşleşmesin
    if (Object.values(queues).some(q => q.some(s => uidOf(s) === uidOf(socket)))) {
      return socket.emit('queue:error', 'already_queued');
    }
    queues[mode].push(socket);
    socket.emit('queue:joined', { mode });
    tryMatch(mode);
    if (!botIds.has(uidOf(socket))) scheduleBot(socket, mode);
  });

  socket.on('queue:leave', () => { clearTimeout(socket.data.botTimer); removeFromQueue(socket); });

  // ---------- Özel oda ----------
  socket.on('room:create', ({ mode = 'cc', clientNow } = {}, ack) => {
    if (!socket.data.user || socket.data.roomId) return ack?.({ ok: false });
    if (!MODES.includes(mode)) mode = 'cc';
    noteClock(socket, clientNow);
    const blocked = playBlock(socket);
    if (blocked) return ack?.({ ok: false, error: blocked, ...privateState(users[uidOf(socket)]) });
    clearTimeout(socket.data.botTimer);
    removeFromQueue(socket);
    closeHostedRoom(socket);
    const code = newRoomCode();
    privateRooms.set(code, { host: socket, mode, at: Date.now() });
    socket.data.hostCode = code;
    ack?.({ ok: true, code, mode });
  });

  socket.on('room:join', ({ code, clientNow } = {}, ack) => {
    if (!socket.data.user || socket.data.roomId) return ack?.({ ok: false, error: 'room_not_found' });
    noteClock(socket, clientNow);
    const blocked = playBlock(socket);
    if (blocked) return ack?.({ ok: false, error: blocked, ...privateState(users[uidOf(socket)]) });
    const key = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const r = privateRooms.get(key);
    if (!r || !r.host.connected || r.host.data.roomId) return ack?.({ ok: false, error: 'room_not_found' });
    if (uidOf(r.host) === uidOf(socket)) return ack?.({ ok: false, error: 'room_self' });
    // Oda kuranın bu arada canı bitmiş olabilir
    if (playBlock(r.host)) return ack?.({ ok: false, error: 'room_host_no_lives' });
    privateRooms.delete(key);
    ack?.({ ok: true, mode: r.mode });
    startMatch(r.host, socket, r.mode, { friendly: true });
  });

  socket.on('room:cancel', () => closeHostedRoom(socket));

  // Maçtan kendi isteğiyle çıkma (Android geri tuşu): rakip hükmen kazanır
  socket.on('match:leave', () => {
    const room = rooms.get(socket.data.roomId);
    if (room) endMatch(room, { forfeitBy: socket });
  });

  // Ödüllü reklam izlendi. SSV açıksa bonus, AdMob'un doğrulaması gelince 'bonus:granted' ile verilir.
  socket.on('bonus:claim', ({ token } = {}, ack) => {
    if (!socket.data.user) return ack?.({ ok: false });
    if (REWARD_SSV) return ack?.({ ok: true, pending: true });
    const r = rewards.grant(token, { userId: uidOf(socket) });
    ack?.(r.ok ? { ok: true } : r);
  });

  socket.on('rematch', ({ clientNow } = {}, ack) => {
    noteClock(socket, clientNow);
    const blocked = socket.data.user ? playBlock(socket) : null;
    if (blocked) return ack?.({ ok: false, error: blocked, ...privateState(users[uidOf(socket)]) });
    const rm = socket.data.rematch;
    const opp = rm?.opp;
    if (!rm || socket.data.roomId || !opp?.connected || opp.data.roomId || opp.data.rematch?.opp !== socket) {
      socket.data.rematch = null;
      return ack?.({ ok: false, error: 'rematch_gone' });
    }
    rm.wants = true;
    ack?.({ ok: true });
    if (opp.data.rematch.wants) {
      if (playBlock(opp)) { socket.data.rematch = null; return socket.emit('rematch:gone'); }
      startMatch(opp, socket, rm.mode, { friendly: true });
    }
    else opp.emit('rematch:offer', { name: socket.data.user.name });
  });

  socket.on('pick', ({ id } = {}, ack) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.phase !== 'pick') return ack?.({ ok: false, error: 'pick_closed' });
    const kind = room.roles[uidOf(socket)];
    if (!lookup(kind).has(id)) return ack?.({ ok: false, error: kind === 'country' ? 'country_unknown' : 'team_unknown' });
    const opp = other(room, socket);
    if (room.mode !== 'nc' && room.picks[uidOf(opp)]?.id === id) return ack?.({ ok: false, error: 'team_taken' });
    room.picks[uidOf(socket)] = { id };
    ack?.({ ok: true });
    opp.emit('opponent:picked');
    if (Object.keys(room.picks).length === 2) finishPicking(room);
  });

  socket.on('suggest', ({ q } = {}, ack) => {
    if (!socket.data.user || typeof q !== 'string') return ack?.([]);
    ack?.(suggest(q));
  });

  socket.on('guess', async ({ text, id } = {}, ack) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.phase !== 'play' || typeof text !== 'string') return ack?.({ ok: false });
    const now = Date.now();
    const uid = uidOf(socket);
    if (now - (room.lastGuess[uid] || 0) < GUESS_COOLDOWN_MS) return ack?.({ ok: false, error: 'too_fast' });
    room.lastGuess[uid] = now;

    const round = room.round;
    if (room.mode === 'gr') return ack?.({ ok: false });
    // Cevaplar Wikidata'dan henüz gelmediyse en fazla 10 sn bekle; gelmezse oyuncuya "tekrar gönder" de
    const answers = await Promise.race([room.answersReady, new Promise(r => setTimeout(() => r('slow'), 10_000))]);
    if (answers === 'slow') { room.lastGuess[uid] = 0; return ack?.({ ok: false, error: 'still_loading' }); }
    if (!answers || room.phase !== 'play' || room.round !== round) return ack?.({ ok: false });
    room.attempts[uid] = (room.attempts[uid] || 0) + 1;

    const player = (typeof id === 'string' && answers.find(p => p.id === id))
      || findPlayer(text.slice(0, 60), answers);
    if (room.mode === 'ls') {
      room.claims ??= { by: new Map(), count: {} };
      if (!player) {
        ack?.({ ok: true, correct: false });
        return other(room, socket).emit('opponent:attempt', { count: room.attempts[uid] });
      }
      if (room.claims.by.has(player.id)) {
        const mine = room.claims.by.get(player.id) === uid;
        return ack?.({ ok: true, correct: false, taken: mine ? 'me' : 'opp', player: player.name });
      }
      room.claims.by.set(player.id, uid);
      room.claims.count[uid] = (room.claims.count[uid] || 0) + 1;
      ack?.({ ok: true, correct: true, player: player.name });
      for (const s of room.players) {
        s.emit('list:claim', {
          by: s === socket ? 'me' : 'opp',
          player: { name: player.name, image: player.image },
          counts: { me: room.claims.count[uidOf(s)] || 0, opp: room.claims.count[uidOf(other(room, s))] || 0 },
          left: answers.length - room.claims.by.size,
        });
      }
      if (room.claims.by.size >= answers.length) endListRound(room, 'list');
      return;
    }
    if (player) {
      ack?.({ ok: true, correct: true });
      return endRound(room, { reason: 'found', winnerSocket: socket, player });
    }
    ack?.({ ok: true, correct: false });
    other(room, socket).emit('opponent:attempt', { count: room.attempts[uid] });
  });

  // Izgara hamlesi: sırası gelen oyuncu bir hücre ve futbolcu adı gönderir
  socket.on('grid:guess', ({ cell, text, id } = {}, ack) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.mode !== 'gr' || room.phase !== 'play' || !room.grid) return ack?.({ ok: false });
    if (room.players[room.turnIndex] !== socket) return ack?.({ ok: false, error: 'not_your_turn' });
    if (!Number.isInteger(cell) || cell < 0 || cell > 8 || room.grid.owners[cell]) return ack?.({ ok: false, error: 'cell_taken' });
    if (typeof text !== 'string' || !text.trim()) return ack?.({ ok: false });
    const answers = room.grid.answers[cell].filter(p => !room.grid.used.has(p.id));
    const player = (typeof id === 'string' && answers.find(p => p.id === id)) || findPlayer(text.slice(0, 60), answers);
    // Aynı futbolcu ızgarada iki kez kullanılamaz
    const usedAlready = !player && room.grid.answers[cell].some(p => room.grid.used.has(p.id)
      && ((typeof id === 'string' && p.id === id) || normalize(p.name) === normalize(text)));
    ack?.({ ok: true, correct: !!player, used: usedAlready });
    gridMove(room, socket, { cell, player, text });
  });

  // Pas: ikisi de pas derse raund biter (Liste Savaşı'nda skorlar karşılaştırılır). Pas diyen yine tahmin yapabilir.
  // Izgarada pas, sırayı rakibe bırakmaktır.
  socket.on('pass', (_p, ack) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.phase !== 'play') return ack?.({ ok: false });
    if (room.mode === 'gr') {
      if (room.players[room.turnIndex] !== socket) return ack?.({ ok: false });
      ack?.({ ok: true });
      return gridMove(room, socket, { pass: true });
    }
    room.passes.add(uidOf(socket));
    ack?.({ ok: true });
    other(room, socket).emit('opponent:passed');
    if (room.passes.size === 2) (room.mode === 'ls' ? endListRound(room, 'pass') : endRound(room, { reason: 'pass' }));
  });

  socket.on('disconnect', () => {
    clearTimeout(socket.data.botTimer);
    removeFromQueue(socket);
    closeHostedRoom(socket);
    const rm = socket.data.rematch?.opp;
    if (rm?.data.rematch?.opp === socket) { rm.data.rematch = null; rm.emit('rematch:gone'); }
    const room = rooms.get(socket.data.roomId);
    if (room) endMatch(room, { forfeitBy: socket });
  });
});

// Beklenmeyen bir hata tüm oyuncuların maçını düşürmesin: kaydet ve çalışmaya devam et
process.on('uncaughtException', err => console.error('Beklenmeyen hata:', err));
process.on('unhandledRejection', err => console.error('Yakalanmamış söz:', err));

http.listen(PORT, () => {
  console.log(`Match Baller çalışıyor: http://localhost:${PORT} (${teams.length} kulüp, ${playerCount()} futbolcu)`);
  if (!GOOGLE_CLIENT_ID) console.log('GOOGLE_CLIENT_ID yok: sadece misafir girişi açık.');
  keepAwake();
});

// ---------- Uyumayı önleme (Render ücretsiz planı) ----------
// Render'ın ücretsiz planı 15 dakika dışarıdan istek gelmezse sunucuyu uyutur; ilk oyuncu ~1 dakika bekler.
// Sunucu kendi herkese açık adresine (RENDER_EXTERNAL_URL, Render bunu kendisi verir) 10 dakikada bir istek atar:
// istek Render'ın dış kapısından geçtiği için "gelen trafik" sayılır ve sunucu uyumaz.
// Ücretli plana geçince gerek kalmaz: KEEP_AWAKE=0 ile kapatılır.
function keepAwake() {
  const base = (process.env.KEEP_AWAKE_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  if (!base || process.env.KEEP_AWAKE === '0') return;
  const every = Number(process.env.KEEP_AWAKE_MS) || 10 * 60 * 1000;
  const ping = async () => {
    try {
      const res = await fetch(`${base}/healthz?keepalive=1`, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) console.warn('Uyanık tutma isteği:', res.status);
    } catch (err) {
      console.warn('Uyanık tutma isteği başarısız:', err.message);
    }
  };
  setInterval(ping, every).unref();
  console.log(`Uyanık tutma açık: ${Math.round(every / 60000)} dakikada bir ${base}/healthz`);
}
