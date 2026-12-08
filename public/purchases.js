// Google Play satın alma (sadece Android uygulamasında). Premium: tek seferlik ürün, kimliği "premium".
// Fiyat Play Console'da ülkelere göre ayarlanır (ör. Türkiye 29,99 TL, ABD 1,99 $); burada mağazanın
// verdiği yerel fiyat metni gösterilir. Satın alma, sunucuda Google'dan doğrulanmadan geçerli sayılmaz.

const NP = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.NativePurchases : null;
export const PREMIUM_ID = 'premium';
export const storeAvailable = () => !!NP;

let product = null;
export const storeDiag = { plugin: !!NP, billingSupported: null, products: null, error: null };

/** Ürün bilgisi ve yerel fiyat ("₺29,99") */
export async function loadPremium() {
  if (!NP) return null;
  try {
    const { isBillingSupported } = await NP.isBillingSupported();
    storeDiag.billingSupported = isBillingSupported;
    if (!isBillingSupported) return null;
    const { products } = await NP.getProducts({ productIdentifiers: [PREMIUM_ID], productType: 'inapp' });
    storeDiag.products = (products || []).map(p => `${p.identifier} ${p.priceString || ''}`).join(', ') || 'yok';
    product = products?.find(p => p.identifier === PREMIUM_ID) || products?.[0] || null;
    return product;
  } catch (e) { storeDiag.error = String(e?.message || e).slice(0, 200); return null; }
}

// Sunucuya gönderilecek satın alma bilgisi: anahtar + Google'ın imzaladığı veri (scripts/patch-billing.mjs)
const proof = t => {
  const purchaseToken = t?.purchaseToken || t?.transactionId;
  storeDiag.signed = t ? (t.signature && t.originalJson ? 'var' : 'YOK') : storeDiag.signed;
  return purchaseToken ? { purchaseToken, originalJson: t.originalJson, signature: t.signature } : null;
};

/**
 * Satın alma ekranını açar. Başarılıysa satın alma bilgisini döner (sunucu doğrulayacak).
 * Kullanıcı vazgeçerse null.
 */
export async function buyPremium() {
  if (!NP) throw new Error('store_unavailable');
  const t = await NP.purchaseProduct({
    productIdentifier: PREMIUM_ID,
    productType: 'inapp',
    quantity: 1,
    ...(product?.offerToken ? { offerToken: product.offerToken } : {}),
  });
  return proof(t);
}

/** Bu Google hesabıyla daha önce alınmış Premium varsa satın alma bilgisi */
export async function findOwnedPremium() {
  if (!NP) return null;
  try {
    const { purchases } = await NP.getPurchases({ productType: 'inapp' });
    const p = purchases?.find(x => x.productIdentifier === PREMIUM_ID && (x.purchaseState === undefined || String(x.purchaseState) === '1'));
    return proof(p);
  } catch { return null; }
}
