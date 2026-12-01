// Premium satın alma doğrulaması (Google Play).
// Uygulama satın almadan sonra "satın alma anahtarını" (purchaseToken) sunucuya gönderir. Sunucu bunu
// Google Play Developer API ile doğrular, onaylar (acknowledge; 3 gün içinde onaylanmayan satın alma iade edilir)
// ve hesaba Premium verir. İstemcinin "aldım" demesi tek başına yetmez.
//
// Ortam değişkenleri:
//   GOOGLE_PLAY_SERVICE_ACCOUNT  Play Console'a bağlı hizmet hesabının JSON anahtarı (tamamı, tek satır)
//   ANDROID_PACKAGE              com.matchballer.app
//   PREMIUM_TEST_TOKEN           (sadece test) bu anahtarla gelen satın alma doğrulamasız kabul edilir
import { GoogleAuth } from 'google-auth-library';

export const PREMIUM_PRODUCT = 'premium';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

export function createBilling({ env = process.env } = {}) {
  const pkg = env.ANDROID_PACKAGE || 'com.matchballer.app';
  const testToken = env.PREMIUM_TEST_TOKEN || '';
  let client = null;
  if (env.GOOGLE_PLAY_SERVICE_ACCOUNT) {
    try {
      const credentials = JSON.parse(env.GOOGLE_PLAY_SERVICE_ACCOUNT);
      client = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/androidpublisher'] });
    } catch (e) {
      console.error('GOOGLE_PLAY_SERVICE_ACCOUNT okunamadı:', e.message);
    }
  }

  /**
   * Satın almayı doğrular. Geçerliyse { ok: true, orderId }.
   * Hata kodları: store_unavailable (sunucu ayarı yok), purchase_invalid, purchase_pending, purchase_refunded
   */
  async function verify(productId, purchaseToken) {
    if (productId !== PREMIUM_PRODUCT || typeof purchaseToken !== 'string' || !purchaseToken || purchaseToken.length > 4096) {
      return { ok: false, error: 'purchase_invalid' };
    }
    if (testToken && purchaseToken === testToken) return { ok: true, orderId: 'TEST' };
    if (!client) return { ok: false, error: 'store_unavailable' };
    const url = `${API}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
    let data;
    try {
      ({ data } = await client.request({ url, timeout: 15000 }));
    } catch (e) {
      const status = e.response?.status;
      if (status === 400 || status === 404 || status === 410) return { ok: false, error: 'purchase_invalid' };
      console.error('Play doğrulama hatası:', e.message);
      return { ok: false, error: 'store_unavailable' };
    }
    // purchaseState: 0 satın alındı, 1 iptal, 2 beklemede
    if (data.purchaseState === 2) return { ok: false, error: 'purchase_pending' };
    if (data.purchaseState !== 0) return { ok: false, error: 'purchase_refunded' };
    if (data.acknowledgementState === 0) {
      try {
        await client.request({ url: `${url}:acknowledge`, method: 'POST', data: {}, timeout: 15000 });
      } catch (e) {
        console.error('Satın alma onaylanamadı (uygulama da onaylamayı dener):', e.message);
      }
    }
    return { ok: true, orderId: data.orderId || null };
  }

  return { verify, configured: () => !!client || !!testToken };
}
