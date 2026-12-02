// AdMob reklamları (sadece Android uygulamasında; web sürümünde hiçbir şey yapmaz).
//
// Kurallar (AdMob ve Play politikalarına uygun, oyuncuyu bıktırmayacak şekilde):
//  - Banner sadece menü ekranlarında (ana ekran, profil, sıralama, ayarlar, mod seçimi). Maç sırasında asla.
//  - Geçiş (tam ekran) reklamı sadece maç bittikten sonra, sonuç ekranından çıkarken;
//    en sık 2 maçta bir ve en az 3 dakika arayla. Dostluk maçlarında gösterilmez.
//  - Ödüllü reklam sadece oyuncu isterse: sonuç ekranındaki "Reklam izle, +N kupa" butonu.
//  - AB/AEA/İngiltere kullanıcıları için Google'ın onay formu (UMP) reklamdan önce gösterilir;
//    onay yoksa reklam istenmez. Ayarlar'da "Reklam gizlilik ayarları" ile onay değiştirilebilir.

const cfg = window.MB_CONFIG?.ads;
const AdMob = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.AdMob : null;
const enabled = !!(AdMob && cfg);

// Bekleme ekranları (rakip aranıyor, oda kodu) da menü sayılır: oyun içeriğini kapatmaz
const MENU_SCREENS = new Set(['home', 'profile', 'leaderboard', 'settings', 'mode', 'friend', 'search', 'lobby', 'store']);
const INTERSTITIAL_EVERY = 2;
const INTERSTITIAL_MIN_GAP_MS = 3 * 60 * 1000;

let ready = false;
// Tanılama (Ayarlar → sürüm yazısına 5 kez dokun): telefonda neyin neden çalışmadığını gösterir
export const adsDiag = { enabled, testing: !!cfg?.testing, initialized: false, consent: null, canRequestAds: null, banner: null, interstitial: null, rewarded: null, error: null };
const errText = e => String(e?.message || e?.errorMessage || e?.code || e || '').slice(0, 200);
let premium = false; // Premium: banner ve geçiş reklamı yok (ödüllü reklam isteğe bağlı kalır)
let privacyOptionsRequired = false;
let bannerShown = false;
let bannerLoaded = false;
let interstitialReady = false;
let rewardedReady = false;
let rewardedLoading = null;
let matchesSinceAd = 0;
let lastInterstitialAt = 0;

async function prepareInterstitial() {
  if (!ready) return;
  try {
    await AdMob.prepareInterstitial({ adId: cfg.interstitial, isTesting: cfg.testing });
    interstitialReady = true;
    adsDiag.interstitial = 'yüklendi';
  } catch (e) { interstitialReady = false; adsDiag.interstitial = `hata: ${errText(e)}`; }
}

/** Ödüllü reklamı önceden yükler. ssv: sunucunun bonusu doğrulayabilmesi için teklif anahtarı. */
export function prepareRewarded(ssv) {
  if (!ready || !cfg.rewarded) return Promise.resolve(false);
  rewardedReady = false;
  const options = { adId: cfg.rewarded, isTesting: cfg.testing };
  if (ssv?.customData) options.ssv = { customData: ssv.customData, ...(ssv.userId ? { userId: ssv.userId } : {}) };
  rewardedLoading = AdMob.prepareRewardVideoAd(options)
    .then(() => { rewardedReady = true; adsDiag.rewarded = 'yüklendi'; return true; })
    .catch(e => { adsDiag.rewarded = `hata: ${errText(e)}`; return false; })
    .finally(() => { rewardedLoading = null; });
  return rewardedLoading;
}

/** Ödüllü reklamı gösterir. Oyuncu sonuna kadar izlerse true. */
export async function showRewarded() {
  if (!ready) return false;
  if (!rewardedReady && rewardedLoading) await rewardedLoading;
  if (!rewardedReady) return false;
  rewardedReady = false;
  try {
    const reward = await AdMob.showRewardVideoAd();
    return !!reward;
  } catch { return false; }
}

export const rewardedAvailable = () => enabled && ready && !!cfg?.rewarded;

async function refreshConsent() {
  // Onay sistemi (UMP) hata verirse (ör. AdMob'da gizlilik mesajı ayarlı değil) reklamları kapatma:
  // AB dışındaki kullanıcılar için onay gerekmez, Google zaten bölgeye göre karar verir.
  try {
    const info = await AdMob.requestConsentInfo();
    if (info?.isConsentFormAvailable && info.status === 'REQUIRED') await AdMob.showConsentForm();
    const after = await AdMob.requestConsentInfo();
    privacyOptionsRequired = after?.privacyOptionsRequirementStatus === 'REQUIRED';
    adsDiag.consent = after?.status ?? null;
    adsDiag.canRequestAds = after?.canRequestAds ?? null;
    // Onay yoksa (ör. formu reddetti ve hiç reklam izni yok) reklam istenmez
    return after?.canRequestAds !== false;
  } catch (e) {
    adsDiag.consent = `hata: ${errText(e)}`;
    return true;
  }
}

export async function initAds() {
  if (!enabled) return;
  try {
    await AdMob.initialize({ initializeForTesting: cfg.testing });
    adsDiag.initialized = true;
    ready = await refreshConsent();
    if (!ready) return;
    // Banner yüksekliği kadar alt boşluk bırak ki içerik reklamın altında kalmasın
    AdMob.addListener('bannerAdSizeChanged', size => {
      document.documentElement.style.setProperty('--ad-h', `${size?.height || 0}px`);
    });
    // Tanılama: banner isteği gönderildi ama reklam gelmediyse asıl sebebi kaydet
    AdMob.addListener('bannerAdLoaded', () => { adsDiag.banner = 'yüklendi'; });
    AdMob.addListener('bannerAdFailedToLoad', e => { adsDiag.banner = `yüklenemedi: ${errText(e)}`; });
    prepareInterstitial();
  } catch (e) {
    adsDiag.error = errText(e);
    console.warn('Reklamlar başlatılamadı', e);
  }
}

/** Ayarlar ekranı: AB/İngiltere kullanıcıları onaylarını buradan değiştirebilmeli (Google UMP kuralı) */
export const privacyOptionsAvailable = () => enabled && privacyOptionsRequired;
export async function showPrivacyOptions() {
  if (!enabled) return;
  try {
    await AdMob.showPrivacyOptionsForm();
    const wasReady = ready;
    ready = (await AdMob.requestConsentInfo())?.canRequestAds !== false;
    if (!ready && bannerShown) { await AdMob.hideBanner(); bannerShown = false; document.body.classList.remove('has-banner'); }
    if (ready && !wasReady) prepareInterstitial();
  } catch { /* form açılamadı */ }
}

/** Ekran değişince çağrılır: banner sadece menü ekranlarında görünür */
let lastScreen = 'home';
export async function onScreen(name) {
  lastScreen = name;
  if (!ready) return;
  const want = MENU_SCREENS.has(name) && !premium;
  try {
    if (want && !bannerShown) {
      if (bannerLoaded) await AdMob.resumeBanner();
      else {
        await AdMob.showBanner({ adId: cfg.banner, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0, isTesting: cfg.testing });
        bannerLoaded = true;
        adsDiag.banner ??= 'istendi';
      }
      bannerShown = true;
      document.body.classList.add('has-banner');
    } else if (!want && bannerShown) {
      await AdMob.hideBanner();
      bannerShown = false;
      document.body.classList.remove('has-banner');
    }
  } catch (e) {
    // Hiç yüklenememiş banner'ı gizlemeye çalışmak hata verir; asıl sebep (yükleme hatası) zaten kayıtlı
    if (!/never shown/i.test(errText(e))) adsDiag.banner = `hata: ${errText(e)}`;
  }
}

/** Maç bitince çağrılır */
export function onMatchEnd() {
  matchesSinceAd++;
}

/** Ödüllü reklam izleyen oyuncuya hemen geçiş reklamı gösterme */
export function noteRewardWatched() {
  matchesSinceAd = 0;
  lastInterstitialAt = Date.now();
}

/** Sonuç ekranından çıkarken: uygunsa geçiş reklamını göster, sonra devam et */
export async function maybeInterstitial() {
  if (!ready || !interstitialReady || premium) return;
  if (matchesSinceAd < INTERSTITIAL_EVERY || Date.now() - lastInterstitialAt < INTERSTITIAL_MIN_GAP_MS) return;
  try {
    interstitialReady = false;
    await AdMob.showInterstitial();
    matchesSinceAd = 0;
    lastInterstitialAt = Date.now();
  } catch { /* gösterilemezse sorun değil */ }
  prepareInterstitial();
}

/** Premium alınınca reklamlar hemen kalkar */
export function setPremium(on) {
  premium = !!on;
  onScreen(lastScreen);
}

export const adsEnabled = enabled;
