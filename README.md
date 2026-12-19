# Kaç Para?

Salondaki herkesin oynadığı, sonunda gerçek bir piyasa fiyatı çıkaran açık artırma.

1. **Tahmin:** Herkes satış fiyatını gizlice mühürler.
2. **Hollanda usulü satış:** Fiyat yüksekten başlar, her blokta düşer. İlk "AL" diyen ürünü o fiyattan alır.
3. **Sonuç:** Mühürler açılır, satış fiyatına en yakın üç kişi ödülü %50 / %30 / %20 paylaşır.
4. **Teslim:** Alıcının parası kontratta kilitli bekler. Ürünü eline alıp onaylayınca satıcıya geçer.

## Satıcı nasıl satar?

1. QR kodu okutup girer, telefonda **Sat** bölümünden **Ürün koy**'a basar.
2. Fotoğraf, ad, açıklama, başlangıç fiyatı ve en düşük fiyatı yazar. Ücret ödemez.
3. Salon, salon ekranındaki **Yönet** panelinden onaylar. Ürün sıraya girer.
4. Sırası gelince salon **Sıradakini başlat** der. Satıcı satışı telefonundan izler.
5. Satılınca iki tarafın telefonunda aynı **buluşma kodu** çıkar; buradan mesajlaşıp buluşurlar. Satıcı ürünü elden verir. Alıcı **Aldıklarım** bölümünden **Teslim aldım** der.
6. Satış tutarının %97,5'i satıcının cüzdanına geçer.

| Ne olursa | Ne olur |
|---|---|
| Alan çıkmaz | Ürün satıcıda kalır, satıcı isterse fiyatı değiştirip yeniden koyar. |
| Satıcı vazgeçer | Satıştan önce ilanı geri çeker. Satıştan sonra iptal ederse alıcı parasının tamamını geri alır. |
| Alıcı "Sorun var" der | Nedenini seçer, satıcı cevap yazar. Para kilitli kalır, salon yazışmayı görüp karar verir. Karar notunu iki taraf da görür. |
| Satıcı ilanı değiştirmek ister | Satıştan önce **Düzenle** der, ilan yeniden onaya gider. |
| Alıcı hiç ses çıkarmaz | Süre dolunca (Monad'da yaklaşık 30 dakika) para satıcıya geçer. |

## Çalıştırma

Node.js 22.10 veya üstü gerekir. İlk seferde `npm install`.

| Komut | Ne yapar |
|---|---|
| `npm run demo` | Bu bilgisayarda, yerel ağda dener. Para gerekmez. |
| `npm run salon` | Aynısı, ama aynı Wi-Fi'daki telefonlar da katılır. |
| `npm run testnet` | Monad Testnet'te çalışır. Önce `.env` gerekir. |
| `npm test` | Kontrat testleri. |
| `npm run yuk -- 100` | 100 sanal oyuncuyla salon denemesi. `--uzak` eklenirse testnet gecikmesini ve hız sınırını taklit eder. |
| `npm run cuzdan` | Testnet için yeni cüzdan açar, anahtarı `.env` içine yazar. |
| `npm run kontrol` | Testnet ön kontrolü. Para harcamaz. |

Komut iki adres yazar: salon ekranı (PIN'li) ve telefonlar. Sunucu yeniden başlarsa QR kod değişir, telefonlar yeniden okutmalıdır.

### Monad Testnet

1. `npm run cuzdan` çalıştır; sana bir adres verir.
2. O adrese [Monad musluğundan](https://faucet.monad.xyz) test MON iste.
3. `npm run kontrol` çalıştır. Her satır "tamam" olmalı.
4. `npm run testnet` ile başlat.

Her yeni oyuncuya 0,25 test MON gönderilir, bu yaklaşık iki tur yeter; sonra kendiliğinden tamamlanır. 20 kişi için ödüller hariç en az 6 MON ayır. Ana ağda bilerek çalışmaz.

Sunucu üç ağ adresini yedekli kullanır ve saniyede 18 sorguyu geçmez. Kendi adresin varsa `.env` içine `RPC_URL=` ve `RPC_RPS=` ekleyebilirsin.

## Ekranlar

- **Salon ekranı:** Mezat saati. Yansıya verilir, satış da buradan yönetilir. Lale ibre fiyat düştükçe döner. Satıştan sonra saatin içindeki noktalar tahminleri, turuncu olanlar kazananları, koyu çizgi salonun ortak tahminini gösterir. Her oyuncunun bir çinisi vardır; tahminini mühürleyince lalesi açar.
- **Telefon:** **Oyna** (tahmin et, **AL**'a bas), **Sat** (ürün koy, satışını izle) ve **Aldıklarım** (teslim al, sorun bildir). Sıradaki ürünler, satıcının teslim geçmişi, cüzdandaki ve kilitteki para da burada görünür.
- **Yönet paneli:** Salon ekranının sağında açılır: onay bekleyen ürünler, sıra, tur ayarları, karar bekleyen sorunlar ve son satışlar. Salon kendi ürününü de koyabilir. Satış başlayınca kendiliğinden kapanır. PIN'siz açılan ekran yalnızca izlenir.

Testnet'te ilanlar, fotoğraflar ve teslim bekleyen satışlar sunucu kapanıp açılsa da kalır. "Salonun en iyileri" sıfırlanır. Yerel denemede her şey sıfırlanır.

## Kurallar

- Alıcı fiyatı kendisi belirlediği için o turda tahmin ödülü kazanamaz.
- Satıcı tahmin edemez ve ürünü alamaz.
- Eşit farkta önce mühürleyen kazanır.
- Ödülü salon koyar. Ürün satılmazsa veya kimse tahminini açmazsa ödül salona döner.
- Ürün, satıcının imzaladığı ad ve fiyatlar dışında satışa çıkarılamaz.
- Teslim edilen satışın %2,5'i salona kalır. İade edilen satıştan pay alınmaz ve piyasa fiyatına girmez.
- Salonun ortak tahmininde, geçmişte iyi tahmin edenlerin ağırlığı fazladır. `crowdPrice` ile başka kontratlar okuyabilir.

## Bilinen sınırlar

- Denetlenmemiş prototiptir. Ekrandaki ₺ oyun birimidir (1 ₺ = 0,00001 test MON).
- Oyuncunun cüzdanı telefonun tarayıcısında durur; yalnızca test parası içindir.
- Tahmin açılırken (satıştan sonraki en çok 25 saniye) telefon sayfası açık olmalıdır.
- `marketPrice` son 9 satışın orta değerini verir ve her alıcıyı bir kez sayar; tek şişirilmiş satış etkisizdir. Çok sayıda cüzdan açan biri yine de etkileyebilir.
- Bir kişi birden çok tarayıcıyla katılabilir.
- Mesajlar ve buluşma kodu zincire yazılmaz; alıcı, satıcı ve salon dışında kimseye gönderilmez. Salonun sunucusunda durur.
- Ürünün teslimi zincirde değil, elden yapılır. Sorunlu satışta kararı salon verir; taraflar salona güvenir.
- Alıcı, satıcı ve bir oyuncu anlaşıp satışı sonradan iptal ederek ödülü alabilir. Bu yüzden salon ürünleri ve satıcıları onaylar.
- Geri çekilen ilanın imzası zincirde iptal edilmez; salonun sunucusu onu kullanmaz.
