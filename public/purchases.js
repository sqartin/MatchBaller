// Google Play satın alma (sadece Android uygulamasında). Premium: tek seferlik ürün, kimliği "premium".
// Fiyat Play Console'da ülkelere göre ayarlanır (ör. Türkiye 29,99 TL, ABD 1,99 $); burada mağazanın
// verdiği yerel fiyat metni gösterilir. Satın alma, sunucuda Google'dan doğrulanmadan geçerli sayılmaz.

const NP = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.NativePurchases : null;
export const PREMIUM_ID = 'premium';
export const storeAvailable = () => !!NP;

let product = null;

/** Ürün bilgisi ve yerel fiyat ("₺29,99") */
export async function loadPremium() {
  if (!NP) return null;
  try {
    const { isBillingSupported } = await NP.isBillingSupported();
    if (!isBillingSupported) return null;
    const { products } = await NP.getProducts({ productIdentifiers: [PREMIUM_ID], productType: 'inapp' });
    product = products?.find(p => p.identifier === PREMIUM_ID) || products?.[0] || null;
    return product;
  } catch { return null; }
}

/**
 * Satın alma ekranını açar. Başarılıysa satın alma anahtarını döner (sunucu doğrulayacak).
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
  return t?.purchaseToken || t?.transactionId || null;
}

/** Bu Google hesabıyla daha önce alınmış Premium varsa satın alma anahtarı */
export async function findOwnedPremium() {
  if (!NP) return null;
  try {
    const { purchases } = await NP.getPurchases({ productType: 'inapp' });
    const p = purchases?.find(x => x.productIdentifier === PREMIUM_ID && (x.purchaseState === undefined || String(x.purchaseState) === '1'));
    return p?.purchaseToken || p?.transactionId || null;
  } catch { return null; }
}
