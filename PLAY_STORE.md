# Match Baller'ı Play Store'a koyma rehberi (Capacitor + AdMob)

Uygulama **Capacitor** ile paketlenmiş gerçek bir Android uygulamasıdır: oyun dosyaları uygulamanın içindedir,
oyun sunucusuna (Render) internet üzerinden bağlanır. Reklamlar **Google AdMob** ile gösterilir.
Uygulama bu bilgisayarda değil, **GitHub Actions** üzerinde derlenir; hiçbir şey kurman gerekmez.

Sıra:
1. Kod GitHub'a → 2. Sunucu Render'da → 3. İmza anahtarı → 4. Google girişi (Android) → 5. AdMob →
6. GitHub'da derleme → 7. Play Console

---

## 1. Kodu GitHub'a yükle
GitHub'da boş bir depo aç ve kodu yükle.

## 2. Sunucuyu yayına al (ücretsiz: Render + MongoDB Atlas)

Render'ın ücretsiz planında kalıcı disk yok; kullanıcı verisi (hesaplar, kupalar, sıralama) ücretsiz
**MongoDB Atlas** veritabanında tutulur.

**a) MongoDB Atlas (ücretsiz veritabanı)**
1. https://www.mongodb.com/cloud/atlas/register → hesap aç.
2. **Create cluster → M0 (Free)**, sağlayıcı AWS, bölge **Frankfurt (eu-central-1)**.
3. **Database Access → Add New Database User:** kullanıcı adı ve güçlü bir şifre belirle (şifreyi bir yere yaz).
4. **Network Access → Add IP Address → Allow access from anywhere (0.0.0.0/0)** (Render'ın ücretsiz planında sabit IP yok).
5. **Database → Connect → Drivers** → bağlantı adresini kopyala:
   `mongodb+srv://KULLANICI:<db_password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`
   `<db_password>` yerine 3. adımdaki şifreyi yaz.

**b) Render**
1. https://dashboard.render.com → **New → Blueprint** → `sqartin/MatchBaller` deposunu seç. `render.yaml` ücretsiz planı kurar.
2. İstenen değerler:
   - `MONGODB_URI` → Atlas bağlantı adresi
   - `GOOGLE_CLIENT_ID` → Google Cloud web client ID
   - `ANDROID_PACKAGE`, `ANDROID_SHA256`, `ADMOB_PUBLISHER_ID` → şimdilik boş bırakılabilir
3. Yayına girince adresin olur: `https://match-baller-xxxx.onrender.com`. Loglarda `Kullanıcı verisi: MongoDB` yazmalı.
4. Kontrol: `/` oyun açılıyor mu, `/privacy.html` açılıyor mu.
5. `public/privacy.html` içindeki `[İLETİŞİM E-POSTASI]` / `[CONTACT EMAIL]` yerlerine bir e-posta yaz.
6. Google Cloud → Google Auth Platform → Clients → web client → **Authorized JavaScript origins**
   listesine Render adresini ekle (web sürümünde Google girişi için).

> Ücretsiz Render sunucusu 15 dakika boşta kalınca uyur, ilk giren oyuncu ~1 dakika bekler.
> Oyun büyüyünce Render'da planı **Starter**'a yükseltmek bu beklemeyi kaldırır (veri Atlas'ta olduğu için hiçbir şey taşınmaz).

## 3. Uygulama imza (yükleme) anahtarı
Bu bilgisayarda bir kere çalıştır (Java kurulu). Şifreleri sen belirle ve bir yere yaz:

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore upload.keystore -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

Sonra dosyayı metne çevir (GitHub'a gizli değer olarak koymak için):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("upload.keystore")) | Set-Clipboard
```

`upload.keystore` dosyasını ve şifreleri **güvenli bir yere yedekle**. Depoya asla koyma (`.gitignore` zaten engelliyor).
Play App Signing açık olduğu için bu anahtarı kaybedersen Play desteğinden sıfırlatabilirsin, ama uğraştırır.

SHA-1 parmak izini al (4. adım için):

```bash
keytool -list -v -keystore upload.keystore -alias upload
```

## 4. Google girişi (Android)
Uygulama içi tarayıcıda Google girişi çalışmaz; yerel giriş kullanılır. Google Cloud'da **Android** tipi
bir client daha gerekir:

1. Google Auth Platform → Clients → **Create client** → **Android**
2. Package name: `com.matchballer.app`
3. SHA-1: 3. adımdaki yükleme anahtarının SHA-1'i
4. Play Console'a ilk yüklemeden sonra **Uygulama bütünlüğü → Uygulama imzalama** sayfasındaki
   **uygulama imzalama anahtarı SHA-1**'i ile **ikinci bir Android client** daha oluştur
   (Play'den indirilen uygulama bu anahtarla imzalanır; bu yapılmazsa mağazadan kurulan uygulamada giriş çalışmaz).

Uygulama, giriş için yine **web client ID**'yi kullanır (sunucu bu kimliği doğrular); Android client'lar sadece izin içindir.

## 5. AdMob
1. https://admob.google.com → hesap aç → **Uygulamalar → Uygulama ekle** → Android, "Play'de yayında değil".
2. **Uygulama kimliği** (`ca-app-pub-…~…`) ve üç **reklam birimi** oluştur:
   - **Banner** (menülerde ve bekleme ekranlarında gösterilir)
   - **Geçiş reklamı / Interstitial** (2 maçta bir, en az 3 dk arayla, maç bittikten sonra)
   - **Ödüllü / Rewarded** (oyuncu isterse: maç sonunda "Reklam izle: +30 kupa" ya da "kaybettiğin kupayı geri al").
     Ödül adı ve miktarı önemli değil (ör. "Kupa", 1).
3. **Gizlilik ve mesajlaşma → Avrupa düzenlemeleri (GDPR)** mesajı oluştur ve yayınla. Uygulama formu ilk açılışta gösterir;
   AB/İngiltere kullanıcıları için Ayarlar'da **Reklam gizlilik ayarları** butonu otomatik çıkar (Google bunu zorunlu tutar).
   İstersen **ABD eyalet düzenlemeleri** mesajını da yayınla.
4. **Ödüllü reklam hile koruması (önerilir):** Ödüllü reklam biriminin ayarlarında **Sunucu tarafı doğrulama (SSV)**'yi aç,
   geri çağrı adresine `https://<render-adresin>/api/admob/ssv` yaz ve **URL'yi doğrula**. Sonra Render'da `REWARD_SSV=1` ekle.
   Böylece bonus kupa sadece Google reklamın gerçekten izlendiğini doğrulayınca verilir. (SSV olmadan da çalışır; bonus
   teklif başına bir kez ve günde en fazla 5 kez verilir.)
5. Render'a `ADMOB_PUBLISHER_ID=pub-xxxxxxxxxxxxxxxx` ekle → `https://<render-adresin>/app-ads.txt` dosyası otomatik oluşur.
   Play Console'da geliştirici web sitesi olarak Render adresini yaz.

> AdMob kimlikleri verilmeden derlenen uygulama **Google'ın test reklamlarını** gösterir. Bu güvenlidir ama gelir getirmez.
> Kendi gerçek reklamlarına **asla kendin tıklama**; AdMob hesabı kapatılabilir. Test için kendi telefonunu
> AdMob'da **test cihazı** olarak ekle.

## 6. GitHub'da derle
GitHub deposu → **Settings → Secrets and variables → Actions**:

| Tür | Ad | Değer |
|---|---|---|
| Variable | `APP_API_BASE` | `https://match-baller-xxxx.onrender.com` |
| Variable | `GOOGLE_CLIENT_ID` | web client ID |
| Variable | `ADMOB_APP_ID` | `ca-app-pub-…~…` |
| Variable | `ADMOB_BANNER_ID` | `ca-app-pub-…/…` |
| Variable | `ADMOB_INTERSTITIAL_ID` | `ca-app-pub-…/…` |
| Variable | `ADMOB_REWARDED_ID` | `ca-app-pub-…/…` (ödüllü reklam birimi) |
| Secret | `KEYSTORE_BASE64` | 3. adımda panoya kopyalanan metin |
| Secret | `KEYSTORE_PASSWORD` | anahtar deposu şifresi |
| Secret | `KEY_ALIAS` | `upload` |
| Secret | `KEY_PASSWORD` | anahtar şifresi |

Sonra **Actions → Android AAB → Run workflow**. 5-10 dakika sonra çalıştırmanın sayfasındaki **Artifacts**
bölümünden `app-release.aab` dosyasını indir. Her çalıştırmada sürüm kodu otomatik artar.

## 7. Play Console
1. https://play.google.com/console → geliştirici hesabı (tek seferlik ücret). Yeni kişisel hesaplarda yayından önce
   **en az 12 test kullanıcısıyla 14 gün kapalı test** zorunlu.
2. **Uygulama oluştur:** "Match Baller", varsayılan dil Türkçe, **Oyun**, ücretsiz.
3. **Mağaza girişi:** metinler ve görseller `store/listing.md` ve `store/` klasöründe.
4. **Uygulama içeriği:** gizlilik politikası URL'si (`/privacy.html`), **Reklam içerir: Evet**, içerik derecelendirme,
   veri güvenliği (cevaplar `store/listing.md` sonunda), hedef yaş 13+,
   **Reklam kimliği** beyanı: Evet, reklam için kullanılıyor,
   **Hesap silme** URL'si: `https://<render-adresin>/delete-account.html`.
5. **Test → Kapalı test:** yeni sürüm → `.aab` yükle → test kullanıcılarını ekle.
6. 4. adımın son maddesi: Play imzalama SHA-1'i ile ikinci Android client'ı oluştur.
7. Test süresi dolunca **Üretim**'e gönder.

## Güncellemeler
- **Sunucu tarafı** (eşleşme, puanlama, veriler): GitHub'a gönder → Render otomatik yayınlar. Uygulamayı güncellemek gerekmez.
- **Arayüz** (ekranlar, tasarım, sesler, metinler): uygulamanın içinde olduğu için 6. adımı tekrar çalıştır
  ve yeni `.aab`'yi Play Console'a yükle.

## 8. Mağaza: Premium (uygulama içi satın alma)

Oyunda **Premium** var: reklamsız oyun + sınırsız can + adının yanında taç. Tek seferlik ödeme (abonelik değil).

**a) Ürünü oluştur** (ilk `.aab` Play Console'a yüklendikten sonra açılır)
1. Play Console → uygulama → **Para kazanma → Ürünler → Uygulama içi ürünler → Ürün oluştur**
2. **Ürün kimliği: `premium`** (tam olarak bu; kod bu kimliği arar). Ad: "Premium", açıklama: "Reklamsız oyun ve sınırsız can".
3. **Fiyat:** varsayılan fiyatı **1,99 USD** yap → "Fiyatları ülkelere göre ayarla"da diğer ülkeler otomatik çevrilir (≈2 $).
   Listeden **Türkiye**'yi bul → **29,99 TRY** yaz. Kaydet → **Etkinleştir**.
4. Uygulama fiyatı Google Play'den alır; telefonda Türkiye'de "₺29,99", ABD'de "$1.99" görünür.

**b) Satın almaları sunucuda doğrulama** (zorunlu: yoksa Premium açılmaz, sahte satın alma engellenir)
1. Google Cloud Console → Play Console'un bağlı olduğu proje → **API'ler → Google Play Android Developer API → Etkinleştir**.
2. **IAM → Hizmet hesapları → Hesap oluştur** (ör. `play-dogrulama`) → **Anahtarlar → Anahtar ekle → JSON**. Dosya iner.
3. Play Console → **Kullanıcılar ve izinler → Yeni kullanıcı davet et** → hizmet hesabının e-postası →
   uygulama izni: **Finansal verileri görüntüle** ve **Siparişleri ve abonelikleri yönet**.
4. Render → Environment → `GOOGLE_PLAY_SERVICE_ACCOUNT` = indirilen JSON dosyasının **tamamı** (tek satır olarak yapıştır).
   `ANDROID_PACKAGE` = `com.matchballer.app`.
5. İzinlerin etkinleşmesi birkaç saat sürebilir. Denemek için Play Console → **Lisans testi**'ne kendi Gmail'ini ekle:
   test satın almalarında para çekilmez.

**c) Uygulama içeriği:** İçerik derecelendirme anketinde "Dijital satın alma: Evet".

## Can sistemi ve hile koruması (bilgi)
- 5 can; her maç (dostluk maçları dahil) 1 can. 20 dakikada 1 can dolar. Reklam izleyen +2 can alır (günde en fazla 8 kez). Premium'da sınırsız.
- Canlar **sunucuda, sunucunun saatiyle** hesaplanır: telefonun saatini ileri almak can kazandırmaz.
  Ayrıca cihaz saati sunucudan 10 dakikadan fazla saparsa oyun bunu algılar ve saat düzelene kadar maça almaz.
- Oyun çevrimdışı oynanamaz: bağlantı yoksa "İnternet bağlantısı yok" ekranı çıkar, bağlantı gelince kendiliğinden devam eder.
- Kullanıcı adlarında küfür filtresi var (Türkçe, İngilizce, İspanyolca, Almanca, Fransızca, İtalyanca, Portekizce, Rusça, Arapça);
  Google hesabı adı uygunsuzsa "Oyuncu1234" gibi nötr bir ad verilir.

## Play uyumluluk kontrol listesi (bu sürümde)

| Kural | Durum |
|---|---|
| Hedef API seviyesi (Play: yeni uygulamalar ve güncellemeler güncel API'yi hedeflemeli) | `targetSdkVersion 36` (Android 16) |
| Kenardan kenara ekran (Android 15+) | Capacitor 8 sistem çubuklarını CSS `safe-area` boşluklarıyla verir; arayüz bunları kullanıyor |
| 64-bit / 16 KB sayfa boyutu | Uygulamanın kendi yerel kütüphanesi yok; Google/Capacitor kütüphaneleri uyumlu |
| Uygulama içinden hesap silme | Ayarlar → Hesap → Hesabımı sil |
| Web'den hesap silme sayfası | `/delete-account.html` |
| Gizlilik politikası | `/privacy.html` (AdMob, reklam kimliği, ödüllü reklam, onay ayarları anlatılıyor) |
| Reklam kimliği izni ve beyanı | Manifestte `AD_ID`; Play Console'da "Evet, reklam" |
| AB/İngiltere reklam onayı (UMP) | İlk açılışta form; onay yoksa reklam istenmez; Ayarlar'da gizlilik seçenekleri |
| Reklam yerleşimi (AdMob politikası) | Maç sırasında reklam yok; geçiş reklamı sadece doğal duraklamada (maç sonu) ve sıklık sınırlı; ödüllü reklam tamamen isteğe bağlı ve ödülü açıkça yazıyor |
| Android geri tuşu | Menülerde geri gider, maçta çıkmadan önce sorar, ana ekranda uygulamayı kapatır |
| Kapalı test (yeni kişisel hesaplar) | 12 test kullanıcısı, 14 gün (7. adım) |
| Uygulama içi satın alma | Google Play Faturalandırma (Play dışı ödeme yok), satın alma sunucuda doğrulanır ve onaylanır, "Satın alımları geri yükle" var |
| Kullanıcı tarafından oluşturulan içerik (kullanıcı adları) | Çok dilli küfür filtresi |

## Reklam geliri için ipuçları
- Gerçek gelir için AdMob kimliklerini GitHub değişkenlerine girmeyi unutma; girilmezse uygulama **test reklamı** gösterir ve para kazandırmaz.
- AdMob → **Uygulama ayarları**'nda uygulamayı Play Store kaydına bağla (yayından sonra); bağlanmadan reklam dolumu düşük olur.
- `app-ads.txt` (5. adım) olmadan bazı reklamverenler teklif vermez; mutlaka ekle ve Play'deki geliştirici web sitesiyle aynı alan adı olsun.
- AdMob → **Arabuluculuk (mediation)** ve **Optimizasyon** varsayılan ayarlarla kalabilir; trafik büyüyünce ek reklam ağları eklenebilir.
- Kendi reklamlarına tıklama; test için telefonunu AdMob'da **test cihazı** olarak ekle.
