// Satın alma eklentisi (@capgo/native-purchases) Android'de Google'ın satın alma imzasını (originalJson + signature)
// uygulamaya vermiyor. Sunucu bu imzayla, Google Cloud hizmet hesabı olmadan, Play lisans anahtarı (herkese açık RSA
// anahtarı) ile satın almayı doğrulayabilir. Bu betik eklentinin Java koduna iki satır ekler.
// CI'da `npm ci`'dan sonra çalışır (.github/workflows/android.yml). Tekrar çalıştırmak zararsızdır.
import { readFile, writeFile } from 'node:fs/promises';

const file = new URL('../node_modules/@capgo/native-purchases/android/src/main/java/ee/forgr/nativepurchases/NativePurchasesPlugin.java', import.meta.url);
let src = await readFile(file, 'utf8');
if (src.includes('purchaseData.put("signature"')) {
  console.log('patch-billing: zaten uygulanmış');
} else {
  const anchor = 'purchaseData.put("purchaseToken", purchase.getPurchaseToken());';
  if (!src.includes(anchor)) throw new Error('patch-billing: eklenti kodu değişmiş, satır bulunamadı');
  src = src.replace(anchor, `${anchor}
        purchaseData.put("originalJson", purchase.getOriginalJson());
        purchaseData.put("signature", purchase.getSignature());`);
  await writeFile(file, src);
  console.log('patch-billing: satın alma imzası eklendi');
}
