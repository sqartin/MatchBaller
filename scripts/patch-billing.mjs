// Satın alma eklentisi (@capgo/native-purchases) Android'de Google'ın satın alma imzasını (originalJson + signature)
// uygulamaya vermiyor. Sunucu bu imzayla, Google Cloud hizmet hesabı olmadan, Play lisans anahtarı (herkese açık RSA
// anahtarı) ile satın almayı doğrulayabilir. Eklenti satın alma bilgisini birden çok yerde oluşturuyor (satın alma anı,
// satın alımları listeleme, ortak yardımcı): her `X.put("purchaseToken", purchase.getPurchaseToken());` satırının
// arkasına imza alanlarını ekler. CI'da `npm ci`'dan sonra çalışır. Tekrar çalıştırmak zararsızdır.
import { readFile, writeFile } from 'node:fs/promises';

const file = new URL('../node_modules/@capgo/native-purchases/android/src/main/java/ee/forgr/nativepurchases/NativePurchasesPlugin.java', import.meta.url);
const src = await readFile(file, 'utf8');
const re = /^(\s*)(\w+)\.put\("purchaseToken", purchase\.getPurchaseToken\(\)\);\n(?!\s*\2\.put\("originalJson")/gm;
let count = 0;
const out = src.replace(re, (line, indent, obj) => {
  count++;
  return `${line}${indent}${obj}.put("originalJson", purchase.getOriginalJson());\n${indent}${obj}.put("signature", purchase.getSignature());\n`;
});
const total = (out.match(/\.put\("signature", purchase\.getSignature\(\)\)/g) || []).length;
if (total < 3) throw new Error(`patch-billing: beklenen en az 3 yer, bulunan ${total} (eklenti kodu değişmiş olabilir)`);
if (count) await writeFile(file, out);
console.log(`patch-billing: ${count} yere imza eklendi, toplam ${total} yerde imza var`);
