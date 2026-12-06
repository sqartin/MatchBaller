// Premium satın alma doğrulaması (Google Play).
// Uygulama satın almadan sonra "satın alma anahtarını" (purchaseToken) sunucuya gönderir. Sunucu bunu
// Google Play Developer API ile doğrular, onaylar (acknowledge; 3 gün içinde onaylanmayan satın alma iade edilir)
// ve hesaba Premium verir. İstemcinin "aldım" demesi tek başına yetmez.
//
// İki doğrulama yolu (biri yeterli):
//   1) PLAY_LICENSE_KEY: Play Console → Para kazanma kurulumu → Lisanslama bölümündeki "Base64 ile kodlanmış RSA ortak
//      anahtarı". Herkese açık bir anahtardır (gizli değil). Uygulama, Google'ın imzaladığı satın alma verisini
//      (originalJson + signature) gönderir; sunucu imzayı bu anahtarla doğrular. Google Cloud gerekmez.
//      Not: bu yol iadeyi sonradan fark etmez; iade nadir olduğu için başlangıçta yeterli.
//   2) GOOGLE_PLAY_SERVICE_ACCOUNT: Google Play Developer API ile doğrulama ve onaylama (iadeyi de görür).
//
// Ortam değişkenleri:
//   PLAY_LICENSE_KEY             Play lisans anahtarı (Base64, tek satır)
//   GOOGLE_PLAY_SERVICE_ACCOUNT  Play Console'a bağlı hizmet hesabının JSON anahtarı (tamamı, tek satır)
//   ANDROID_PACKAGE              com.matchballer.app
//   PREMIUM_TEST_TOKEN           (sadece test) bu anahtarla gelen satın alma doğrulamasız kabul edilir
import { GoogleAuth } from 'google-auth-library';
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

export const PREMIUM_PRODUCT = 'premium';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

export function createBilling({ env = process.env } = {}) {
  const pkg = env.ANDROID_PACKAGE || 'com.matchballer.app';
  const testToken = env.PREMIUM_TEST_TOKEN || '';
  let licenseKey = null;
  if (env.PLAY_LICENSE_KEY) {
    try {
      const b64 = env.PLAY_LICENSE_KEY.replace(/\s+/g, '');
      licenseKey = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    } catch (e) {
      console.error('PLAY_LICENSE_KEY okunamadı:', e.message);
    }
  }

  /** Google'ın imzaladığı satın alma verisini lisans anahtarıyla doğrular */
  function verifySignature(productId, purchaseToken, originalJson, signature) {
    if (!licenseKey || typeof originalJson !== 'string' || typeof signature !== 'string') return null;
    if (originalJson.length > 4096 || signature.length > 1024) return { ok: false, error: 'purchase_invalid' };
    let valid = false;
    try { valid = cryptoVerify('sha1', Buffer.from(originalJson, 'utf8'), licenseKey, Buffer.from(signature, 'base64')); } catch { valid = false; }
    if (!valid) return { ok: false, error: 'purchase_invalid' };
    let data;
    try { data = JSON.parse(originalJson); } catch { return { ok: false, error: 'purchase_invalid' }; }
    const ids = data.productIds || (data.productId ? [data.productId] : []);
    if (data.packageName !== pkg || !ids.includes(productId) || data.purchaseToken !== purchaseToken) return { ok: false, error: 'purchase_invalid' };
    // purchaseState: 0 satın alındı, 1 iptal, 2 beklemede (alan yoksa satın alınmış sayılır)
    if (data.purchaseState === 2 || data.purchaseState === 4) return { ok: false, error: 'purchase_pending' };
    if (data.purchaseState != null && data.purchaseState !== 0 && data.purchaseState !== 1) return { ok: false, error: 'purchase_invalid' };
    if (data.purchaseState === 1) return { ok: false, error: 'purchase_refunded' };
    return { ok: true, orderId: data.orderId || null };
  }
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
  async function verify(productId, purchaseToken, { originalJson, signature } = {}) {
    if (productId !== PREMIUM_PRODUCT || typeof purchaseToken !== 'string' || !purchaseToken || purchaseToken.length > 4096) {
      return { ok: false, error: 'purchase_invalid' };
    }
    if (testToken && purchaseToken === testToken) return { ok: true, orderId: 'TEST' };
    // Hizmet hesabı yoksa ya da çalışmazsa imza doğrulaması
    const signed = verifySignature(productId, purchaseToken, originalJson, signature);
    if (signed && (!client || !signed.ok)) return signed;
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

  return { verify, configured: () => !!client || !!licenseKey || !!testToken };
}
