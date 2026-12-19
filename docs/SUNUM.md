# Jüri sunumu (3 dakika)

## Sahneye çıkmadan önce

- [ ] `npm run kontrol` her satırda "tamam" diyor.
- [ ] Oyun açık, salon ekranı projeksiyonda, **Sesi aç** ve **Tam ekran** düğmelerine basıldı.
- [ ] Ürünü telefondan **Sat** ile koydun ve **Yönet** panelinden onayladın. Başlangıç 5000, en düşük 500, tahmin 20 sn, düşüş 30 sn.
- [ ] Kendi telefonunla bir tur oynadın.
- [ ] Yedek hazır: internet giderse `npm run salon` aynı oyunu internetsiz, yerel ağda oynatır. Kullanırsan jüriye söyle.

## Akış

**0:00 Kanca.** Kartı havaya kaldır.
> "Bu kart kaç para? Bilmiyorsunuz. Ben de bilmiyorum. Asıl sorun şu: blokzincir de bilmiyor. QR kodu okutun, birlikte bulalım."

**0:20 Sorun.** Salon katılırken anlat.
> "Kartlar, saatler, ayakkabılar artık zincirde alınıp satılıyor. Ama Bitcoin gibi anlık bir fiyatları yok. Satıcı ucuza veriyor, alıcı kazıklanıyor."

**0:40 Tahmin.** **Sıradakini başlat**'a bas. Tahmin geldikçe ekrandaki laleler açar.
> "Kaça satılır? 20 saniyeniz var. Tahmininiz mühürleniyor; ben bile göremiyorum."

**1:05 Satış.** Sus, saati izlet.
> "Fiyat her blokta düşüyor. Erken basan pahalıya alır, bekleyen kaçırır."

**1:35 Sonuç.** Kazananı ayağa kaldır.
> "Ödül cüzdanına geldi bile. Lale gerçek satış fiyatında durdu, koyu çizgi salonun ortak tahmini, noktalar da sizsiniz."

Çizgi laleden uzaksa saklama: "Bir turda yanılabiliriz. İyi tahmin edenin sözü her turda ağırlaşıyor."

**2:00 Neden Monad.**
> "Fiyat saatimiz doğrudan Monad'ın blokları. Yaklaşık 0,3 saniyede bir yeni fiyat. 12 saniyelik bir ağda bu saat donuk kalırdı."

**2:20 İş modeli.**
> "Satıcı ücretsiz ürün koyar, satılırsa yüzde 2,5 alırız. Ödülü etkinlik sahibi veya sponsor koyar. Para, alıcı ürünü eline alana kadar kontratta kilitli."

**2:45 Kapanış.**
> "Az önce oyun oynadığınızı sandınız. Aslında bu kartın fiyatını siz buldunuz."

## Zor sorular

**Satıcı ürünü vermezse ne olur?**
Para satıcıya hiç geçmemiştir, kontratta kilitlidir. Alıcı "Sorun var" der, salon karar verir. Satıcı kendisi de iptal edip iade edebilir.

**Alıcı ürünü alıp onaylamazsa?**
Süre dolunca para kendiliğinden satıcıya geçer.

**Satıcı kendi malını alıp fiyatı şişirirse?**
Piyasa fiyatı tek satış değil, son 9 satışın orta değeridir ve her cüzdan bir kez sayılır. Tek şişirilmiş satış etkisizdir. Çok cüzdan açan biri hâlâ zorlayabilir; gerçek üründe alıcı doğrulaması gerekir.

**Bir kişi on telefonla girerse?**
Bugün girebilir. Katılım bileti sunucudan verildiği için etkinlik bileti veya kimlik doğrulaması eklenebilir.

**Sunucu hile yapabilir mi?**
Satıştan önce tahminleri göremez, mühürlü tahmini değiştiremez, ödülü başkasına yollayamaz. Kimin katılacağını seçebilir.

**Neden blokzincir?**
Kimse sonucu sonradan değiştiremez, ödül anında dağılır ve fiyatı herkes izinsiz okuyabilir.

**Daha önce yapılmadı mı?**
Upshot 2021'de NFT'leri kalabalığa fiyatlattı. Bizde tahmin, hemen ardından gelen gerçek satışla ölçülüyor.

**Güvenli mi?**
17 kontrat testi, 2 salon testi ve 100 sanal oyunculu salon denemesi var. Bağımsız denetimden geçmedi, o yüzden ana ağda kapalı.

## Başvuru metni

**Ad:** Kaç Para?

**Tek cümle:** Salonun tahmin ettiği, Hollanda usulü açık artırmanın ölçtüğü, herkesin okuyabildiği fiyat.

**Açıklama:** Zincirdeki koleksiyon ürünlerinin anlık ve güvenilir bir fiyatı yok. Kaç Para? bunu bir oyunla çözüyor. Oyuncular satış fiyatını gizlice mühürler, sonra ürün fiyatı her Monad blokunda düşen bir açık artırmada satılır. En yakın üç tahmin ödülü anında paylaşır. Her turdan iki veri çıkar: geçmiş başarıya göre ağırlıklandırılmış ortak tahmin ve son satışların orta değeri. İkisini de başka kontratlar okuyabilir.
