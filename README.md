# Match Baller

Online, 1'e 1 futbol bilgi düellosu (mobil web / PWA). Beş mod: Kulüp – Kulüp, Ülke – Kulüp, Liste Savaşı, Kariyer Yolu ve 3x3 Izgara.

## Çalıştırma

```bash
npm install
npm start
```

Tarayıcıda http://localhost:3000 adresini aç. Test için iki sekme aç ya da `node scripts/bot.mjs` ile bir test rakibi başlat.

## Veri

- `data/teams.json`: Wikidata'dan indirilen ~5500 aktif futbol kulübü. Güncellemek için `npm run fetch-teams` komutunu çalıştır (`-- --min-sitelinks=3` ile daha küçük kulüpler de gelir).
- Ortak futbolcular maç başında Wikidata'dan (P54 "oynadığı takım") canlı sorgulanır, sonuç önbelleğe alınır.
- `data/teams.json` armaları: önce Wikidata, eksikler Wikipedia makalesinin ana görselinden (`npm run fetch-logos`). 5506 kulübün 5216'sında arma var, kalanlarda baş harfli forma gösterilir.
- `data/players.json`: otomatik tamamlama için ~117 bin futbolcu (en az 5 Wikipedia dilinde makalesi olanlar), ünlülüğe göre sıralı, fotoğraflı olanlar Commons'tan (`npm run fetch-players`).
- `data/users.json`: oyuncu profilleri ve G/B/M istatistikleri.
- Sunucu kulüp, arma ve futbolcu listelerini günde bir kez kendisi yeniler (`server/refresh.js`). Kapatmak için `AUTO_REFRESH=0`.
- Maç cevapları her maçta Wikidata'dan canlı çekilir (6 saat önbellek). Wikidata topluluk tarafından güncellenir; çok yeni transferler birkaç gün gecikebilir.

## Maç akışı

- Maç **ilk 3 raundu alan** tarafından kazanılır (en fazla 9 raund; sonra skora bakılır). Skor maç boyunca üstte görünür.
- Her raund: 25 sn seçim → ikisi de seçince **3-2-1** geri sayım → 90 sn tahmin → 5 sn raund sonucu.
- Ülke-Kulüp modunda roller her raund yer değiştirir. 3x3 Izgara'da maçı 2 raund alan kazanır, Liste Savaşı'nda raund 60 sn sürer. Maç sırasında çıkan oyuncu hükmen kaybeder.
- Ses efektleri (`public/sfx.js`) Web Audio ile anında üretilir; ses dosyası yoktur. Ayarlardan kapatılabilir.

## Sıralama, kupa ve ligler

- **Sıralama:** tüm zamanlar (toplam galibiyet) ve bu hafta (pazartesi sıfırlanır). İlk 3 kürsüde; oyuncunun kendi sırası her zaman görünür.
- **Kupa:** galibiyet +30 (3+ maçlık seride +10 bonus), beraberlik +5, mağlubiyet -20 (0'ın altına inmez).
- **Ligler:** Amatör 0, Yarı Profesyonel 150, Profesyonel 400, Yıldız 800, Efsane 1500 kupa (`server/progress.js`).
- **Paylaş:** maç sonucu telefonun paylaşım menüsüyle (WhatsApp, Instagram…) paylaşılır; menü yoksa panoya kopyalanır.
- Botlar ve otomatik test hesapları (`guestId` `e2e-` ile başlayan) kaydedilmez, sıralamada görünmez.

## Modlar

- **Kulüp – Kulüp:** iki oyuncu da kulüp seçer; iki kulüpte de oynamış futbolcu aranır.
- **Ülke – Kulüp:** biri ülke, diğeri kulüp seçer (roller rastgele). O ülkenin vatandaşı ya da o ülke adına oynayan (Wikidata P27/P1532) ve o kulüpte oynamış futbolcu aranır.
- **Liste Savaşı:** iki oyuncu birer kulüp seçer. 60 saniyede iki kulüpte de oynamış futbolcuları yazarsınız; her futbolcu bir kez sayılır (önce yazan alır). Daha çok bulan raundu alır. Raund sonunda kimsenin bulamadığı cevaplar gösterilir.
- **Kariyer Yolu:** seçim yok. Gizli bir futbolcunun kulüp kariyeri (yıllar, kiralıklar) gösterilir; adını ilk yazan raundu alır. Her 20 saniyede bir ipucu açılır: mevki, doğum yılı, ülke, baş harfler. Futbolcular en tanınmış ~1200 kişiden seçilir; kariyer en az 3 farklı kulüp içermeli, altyapı/B takımları gösterilmez (`server/career.js`).
- **3x3 Izgara:** satırlarda 3 kulüp, sütunlarda 3 kulüp ya da ülke. Oyuncular sırayla (25 sn) bir hücre seçip satıra ve sütuna uyan futbolcuyu yazar; doğruysa hücre onundur. Bir futbolcu ızgarada bir kez kullanılabilir. Yatay, dikey ya da çapraz 3'lü yapan raundu alır; 20 hamlede kimse yapamazsa çok hücre alan kazanır. Maç 2 raund alan tarafından kazanılır. Her hücrede en az 2 cevap olacak şekilde üretilir (`server/grid.js`).
- Kariyer bulmacaları ve ızgaralar sunucu açılınca arka planda hazırlanır (havuz), böylece maç başında Wikidata beklenmez. Kapatmak için `PREWARM=0`.
- `data/countries.json`: bağımsız devletler + İngiltere, İskoçya, Galler, Kuzey İrlanda, Hollanda, Danimarka (`npm run fetch-countries`).

## Arkadaşla oyna (özel oda)

- Ana ekranda **Arkadaşınla oyna** → **Oda kur** → mod seç. 5 karakterlik bir oda kodu çıkar (karışan I/O/0/1 harfleri yok).
- Arkadaş aynı ekranda **Odaya katıl** kutusuna kodu yazar ya da davet linkini (`https://…/?room=KOD`) açar; girişten sonra odaya kendiliğinden katılır.
- Oda 30 dakika açık kalır, kod bir kez kullanılır, oda kuran çıkarsa oda kapanır. Özel odada bot gelmez.
- Arkadaş maçları **dostluk maçıdır**: kupa, galibiyet serisi ve sıralama değişmez (arkadaşlar birbirine kupa kazandıramasın). Maç sonunda ikisi de **Rövanş** derse aynı modda yeni maç başlar.
- Test: `node scripts/e2e-room.mjs`.

## Can sistemi, Premium, filtreler

- **Can:** 5 can, her maç 1 can (`server/lives.js`). 20 dakikada 1 can dolar; reklamla +2 can (günde 8). Canlar sunucu saatiyle hesaplanır, cihaz saati önemsizdir; saati 10 dakikadan fazla sapan cihaz maça alınmaz (`clock_wrong`).
- **Premium:** Google Play tek seferlik ürün `premium` (reklamsız + sınırsız can). Satın alma sunucuda Google Play Developer API ile doğrulanır (`server/billing.js`, `GOOGLE_PLAY_SERVICE_ACCOUNT`). Test için `PREMIUM_TEST_TOKEN`. Kurulum: PLAY_STORE.md, 8. adım.
- **Kullanıcı adı filtresi:** 9 dilde küfür/hakaret filtresi, leet ve boşluklu yazımlar dahil (`server/profanity.js`).
- **Çevrimdışı:** bağlantı yoksa oyun kilitlenir, bağlantı gelince devam eder.
- Testler: `node scripts/test-lives.mjs`, `node scripts/test-profanity.mjs`, `node scripts/e2e-lives.mjs` (sunucu `PREMIUM_TEST_TOKEN=test-premium-token` ile).

## Bot rakip

Sırada 15 saniye içinde insan rakip bulunamazsa bot rakip gelir. Bot sıradan bir oyuncu adıyla görünür; istemci botu ayırt edemez. Bot maçların yaklaşık üçte ikisinde 20-75 sn içinde doğru cevabı bulur. Süreyi değiştirmek için `BOT_AFTER_MS` (ms). Bot maçları da G/B/M istatistiğine sayılır.

> Aynı tarayıcıdaki sekmeler aynı hesabı paylaşır; bir hesap kendisiyle eşleşmez. İki kişilik testi iki farklı tarayıcı / gizli pencere / telefonla yap.

## Diller

Arayüz Türkçe, İngilizce, İspanyolca ve Almanca. Çeviriler `public/i18n.js` içinde; yeni dil için oraya bir blok ekle.

> Kulüp armaları tescilli markadır. Wikipedia'daki çoğu arma "adil kullanım" ile yüklenmiştir; uygulamayı mağazada yayınlamadan önce kullanım hakkını kontrol et.

## Google ile giriş

1. Google Cloud Console'da bir proje aç. APIs & Services, Credentials, "OAuth client ID" (Web application) oluştur.
2. "Authorized JavaScript origins" alanına sitenin adresini ekle (ör. `http://localhost:3000`).
3. `.env.example` dosyasını `.env` olarak kopyala, `GOOGLE_CLIENT_ID=` satırına ID'yi yapıştır, `npm start` ile başlat.

Client ID yoksa sadece misafir girişi görünür.

## Test

`node scripts/e2e.mjs`: iki sahte oyuncuyla eşleşme, aynı takım engeli, yanlış ve doğru tahmin. Sunucu açık olmalı.

`node scripts/test-rewards.mjs`: ödüllü reklam bonusu (tek kullanım, günlük sınır, AdMob SSV imza doğrulaması); sunucu gerekmez.

`node scripts/e2e-modes.mjs`: Liste Savaşı, Kariyer Yolu ve 3x3 Izgara (sıra, pas, 3'lü, maç sonu). `node scripts/e2e-bot-modes.mjs`: botun yeni modlarda oynadığını kontrol eder (sunucu `BOT_AFTER_MS=2000` ile).

> Kurumsal proxy arkasında veri betiklerini çalıştırırken Node'un `fetch`'i proxy'yi kullansın diye `NODE_USE_ENV_PROXY=1` ver (Node 22.21+).

## Play Store

Android uygulaması Capacitor ile paketlenir, AdMob reklamları (banner, geçiş, isteğe bağlı ödüllü reklam) içerir ve GitHub Actions'ta derlenir (`.github/workflows/android.yml`). Adım adım yayın rehberi: [PLAY_STORE.md](PLAY_STORE.md). Mağaza metinleri ve görseller: `store/`.

Uygulama için web dosyaları: `APP_API_BASE=https://... npm run android:sync`

## Telefona uygulama olarak

- Şimdilik: telefondan siteyi açıp "Ana ekrana ekle".
- Mağaza için: Capacitor ile `public/` Android/iOS uygulamasına sarılır. Sunucu internette barındırılmalı (Render, Railway, Fly.io vb.).
