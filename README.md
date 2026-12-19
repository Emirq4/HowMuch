# Kaç Para? (`HowMuch`)

Monad Testnet üzerinde çalışan **gizli tahmin (commit-reveal) + Hollanda usulü açık artırma + akıllı kontrat emanetli teslimat (escrow)** protokolü. Koleksiyon ürünleri gibi anlık piyasa fiyatı olmayan varlıkların değerini canlı bir salon oyunuyla keşfeder ve iki farklı zincir üstü veri kaynağı (`crowdPrice`, `marketPrice`) üretir.

> [!IMPORTANT]
> Bu depo **denetlenmemiş bir prototiptir**. Sunucu (`src/server/main.mjs`), **Monad ana ağında (`chainId: 143`) bilerek çalışmaz**. Tüm tutarlar test parasıdır (`1 ₺ = 0,00001 MON = 10^13 wei`).

## Özet Tablo

| Özellik | Değer |
|---|---|
| **Hedef Ağ** | Monad Testnet (`chainId: 10143`, `0x279f`) |
| **Ana Ağ Koruması** | `chainId === 143` açılışta reddedilir |
| **Akıllı Kontrat** | `contracts/KacPara.sol` — Solidity `0.8.30`, `viaIR: true`, `evmVersion: cancun`, optimizer `runs: 1000` |
| **Çalışma Zamanı** | Node.js `>= 22.10` (ESM, `"type": "module"`) |
| **Ön Yüz & Build** | Vanilla ESM + `esbuild` + `viem` + `gsap` + gömülü `Sofia Sans` yazı tipleri |
| **Çalıştırma Modları** | Monad Testnet (`npm run testnet`), Yerel/LAN (`npm run demo` / `npm run salon`), Tarayıcı İçi Gerçek EVM (`dist/index.html`) |
| **Tek Kaynak Konfigürasyon** | `src/config/monad.mjs` |

---

## Sistem Mimarisi

Aynı `KacPara.sol` kontratı ve aynı `src/salon/engine.mjs` motoru üç farklı çalışma modunda değişiklik yapılmadan çalışır:

```mermaid
flowchart LR
  subgraph UI["Web Arayüzleri (src/web)"]
    Screen["ekran.html (Salon & Yönetim)"]
    Phone["telefon.html (Oyuncu: Oyna / Sat / Aldıklarım)"]
    Portal["src/demo/index.html (Canlı Demo Portalı)"]
  end

  subgraph Core["Paylaşılan Çekirdek"]
    Config["src/config/monad.mjs"]
    Engine["src/salon/engine.mjs"]
    Market["src/salon/market.mjs"]
    Contract["contracts/KacPara.sol"]
  end

  subgraph Backends["Yürütme Ortamları"]
    Node["src/server/main.mjs (HTTP + SSE)"]
    RPC["src/server/rpc.mjs (Fallback + Rate Limit)"]
    Monad["Monad Testnet (Chain ID 10143)"]
    Hardhat["Hardhat Local Node (localchain.mjs)"]
    Worker["Web Worker EVM (src/demo/worker.mjs + chain.mjs)"]
  end

  Portal --> Screen
  Portal --> Phone
  Screen --> Node
  Phone --> Node
  Screen -. "__SALON_BRIDGE__" .-> Worker
  Phone -. "__SALON_BRIDGE__" .-> Worker
  Node --> Engine
  Worker --> Engine
  Engine --> Market
  Engine --> Config
  Engine --> Contract
  Node --> RPC --> Monad
  Node --> Hardhat
```

---

## Dizin ve Dosya Haritası

| Yol | Rol | Temel İçerik / Dışa Aktarımlar |
|---|---|---|
| `contracts/KacPara.sol` | Akıllı kontrat | Tur durum makinesi, commit-reveal, Hollanda açık artırması, emanetli teslimat, `crowdPrice`, `marketPrice` |
| `src/config/monad.mjs` | Tek kaynak config | `MONAD_TESTNET`, `GAME_ECONOMICS`, `parseRpcUrls` |
| `src/salon/engine.mjs` | Ortamdan bağımsız oyun motoru | `createSalon(...)`, kontrat kurulumu, işlem rölesi, uyarlanabilir log okuma, SSE yayını, API yönlendirici |
| `src/salon/market.mjs` | Zincir dışı ilan & mesajlaşma | `createMarket(...)`, `DELIVERY`, `UserError`, `cleanText` |
| `src/salon/random.mjs` | Çapraz ortam yardımcı | `randomHex`, `randomInt`, sabit zamanlı `sameText` |
| `src/server/main.mjs` | Node HTTP/SSE sunucusu | Monad/yerel ağ bağlantısı, ana ağ engeli, kalıcı kayıt (`build/*`), statik sayfa sunumu (`/`, `/ekran`, `/yonet`, `/demo`) |
| `src/server/rpc.mjs` | Monad RPC katmanı | `limitedFetch` (öncelikli RPS kuyruğu), `remoteTransport` (fallback), `TESTNET_RPCS` |
| `src/server/localchain.mjs` | Yerel Hardhat yöneticisi | `startLocalChain(port)`, `rpc(url, method, params)` |
| `src/demo/index.html`, `demo.js`, `demo.css` | Statik demo & mimari portalı | Web Worker EVM köprüsü (`window.__SALON_BRIDGE__`), yan yana iframe görünümü, protokol ve Monad özeti |
| `src/demo/worker.mjs`, `chain.mjs` | Tarayıcı içi gerçek EVM | `@ethereumjs/vm` (Cancun) üzerinde `KacPara.sol` çalıştıran arka plan iş parçacığı |
| `src/web/ekran.html`, `screen.js`, `operator.js` | Salon ekranı & yönetim | Mezat saati (SVG), Delft çinisi katılımcılar, PIN korumalı yönetim çekmecesi, kontrat/Explorer bağlantıları |
| `src/web/telefon.html`, `phone.js`, `sell.js` | Oyuncu telefonu | Tarayıcı içi test cüzdanı, **Oyna / Sat / Aldıklarım** sekmeleri, `₺` + `MON` bakiye gösterimi, imzalı ilan & mesaj |
| `src/web/common.js`, `motion.js`, `style.css`, `lale.svg` | Ortak UI katmanı | `api`, `listen`, `resolveAsset`, `setImageSrc`, `shortAddress`, GSAP yardımcıları, tema ve ikon |
| `scripts/build.mjs` | Derleme aracı | `solc` -> `build/KacPara.json`, `esbuild` + font/HTML/SVG kopyalama -> `dist/` (runtime bytecode boyut kontrolü dahil) |
| `vercel.json` | Vercel dağıtım ayarı | `buildCommand: "npm run build"`, `outputDirectory: "dist"`, `/ekran`, `/yonet`, `/telefon`, `/demo` yönlendirmeleri |
| `scripts/cuzdan.mjs` | Cüzdan üretici | Testnet `HOST_PRIVATE_KEY` üretir ve `.env` dosyasına `0600` izinle yazar |
| `scripts/kontrol.mjs` | Monad ön kontrolü | Zincir ID (`10143`), bytecode sınırı, deploy gazı, tur başı `gasLimit` maliyeti, RPC/log testi, cüzdan kapasitesi |
| `scripts/yuk.mjs` | Yük testi | 4–150 sanal oyuncu ile tam tur testi (`--uzak`: 100 ms gecikme + 20 RPS hız sınırı taklidi) |
| `test/kontrat.test.mjs` | Kontrat testleri | 17 test (tam tur, ödül, commit-reveal güvenliği, imza, emanet, iade, itiraz, medyan, gaz ölçümü) |
| `test/salon.test.mjs` | Sunucu/kalıcılık testleri | İmzalı ilan, yeniden başlatma sonrası veri ve kilitli satış korunumu, özel mesaj/kod erişimi |
| `test/tarayici.test.mjs` | Demo EVM testleri | Tarayıcı içi EVM'de uçtan uca tur ve kural ihlali reddi |
| `docs/SUNUM.md` | Jüri sunum notları | 3 dakikalık canlı demo akışı ve SSS |

---

## Akıllı Kontrat Spesifikasyonu (`contracts/KacPara.sol`)

### Durum Makineleri

- **`Phase` (Tur Aşaması):**
  `None` -> `Guess` -> `Ready` (`+10` blok) -> `Auction` ->
  - Satılmazsa: `Expired` -> `settle()` -> `Unsold` (ödül salona döner)
  - Satılırsa: `Reveal` -> `RevealOver` (veya herkes açtıysa erken) -> `settle()` -> `Done` (ödüller `%50 / %30 / %20`)
- **`Delivery` (Emanet / Teslimat):**
  `None` -> `Waiting` (`DELIVERY_BLOCKS = 6000`) ->
  - `confirmDelivery(id)` (alıcı) veya süre sonrası `release(id)` (herkes) -> `Paid` (`%97,5` satıcı, `%2,5` salon; satış `marketPrice`'a eklenir)
  - `cancelSale(id)` (satıcı) -> `Refunded` (`%100` alıcı; `marketPrice`'a eklenmez)
  - `dispute(id)` (alıcı) -> `Disputed` (zaman aşımı durur) -> `resolve(id, toSeller)` (host) -> `Paid` veya `Refunded`

### Kriptografik Formatlar

- **Tahmin Mühürü (`commit`):**
  ```solidity
  keccak256(abi.encode(id, msg.sender, guess, salt))
  ```
- **Katılım Bileti (`ticketDigest`, EIP-191):**
  ```solidity
  keccak256(abi.encodePacked(
    "\x19Ethereum Signed Message:\n32",
    keccak256(abi.encode(address(this), block.chainid, player))
  ))
  ```
- **Satıcı İlan İmzası (`listingDigest`, EIP-191):**
  ```solidity
  keccak256(abi.encodePacked(
    "\x19Ethereum Signed Message:\n32",
    keccak256(abi.encode(address(this), block.chainid, listing, seller, keccak256(bytes(item)), startPrice, floorPrice))
  ))
  ```

### Önemli Kontrat Sabitleri ve Görünümleri

- `FEE_BPS = 250` (`%2,5`)
- `MARKET_WINDOW = 9` (son 9 teslim edilmiş satıştan farklı alıcı bazlı ortanca fiyat)
- `READY_BLOCKS = 10`, `FLOOR_HOLD_BLOCKS = 15`, `DELIVERY_BLOCKS = 6000`
- `live()` -> `(blockNumber, roundCount, rounds[roundCount])` (tek `eth_call` ile ekran yenileme)
- `crowdPrice(id)` -> Geçmiş tahmin isabetine göre ağırlıklandırılmış (`10–100`) ortalama tahmin
- `marketPrice(item)` -> `(price, count)` (her alıcı yalnızca en yeni satışıyla sayılır)
- `balancesOf(address[])` -> Toplu bakiye okuma (yüzlerce telefon için tek sorgu)

---

## Monad Testnet Mühendislik Gereksinimleri

Tüm ağ ve ekonomi kuralları `src/config/monad.mjs` içinde merkezi olarak tanımlıdır:

| Gereksinim | Uygulama |
|---|---|
| **Chain ID & Ana Ağ Kilidi** | `chainId: 10143` (`Monad Testnet`). `chainId === 143` (mainnet) açılışta hata fırlatarak engellenir. |
| **Blok Hızı (~300–400 ms)** | Fiyat doğrudan blok numarasından hesaplanır (`currentPrice`). `blockMs` canlı blok aralıklarından ölçülür. |
| **Gas-Limit Bazlı Ücretlendirme** | Monad işlem ücretini `gasUsed` yerine gönderilen `gasLimit` üzerinden keser. Bu nedenle sıkı sınırlar kullanılır: `commit: 200k`, `buy: 280k`, `reveal: 400k`, `confirmDelivery: 320k`, `dispute: 120k`, `cancelSale: 220k`. Tur başı toplam en fazla `880k` gaz ayrılır (`<= 0.12 MON` rezerv). |
| **Asenkron Yürütme / Reserve Balance** | 10 MON altındaki cüzdanın ardışık değer transferleri reddedilebilir. `hostTx(...)` değer gönderen ardışık işlemlerde `reserveBalanceDelayBlocks = 5n` blok bekler. |
| **Çoklu RPC Yedekleme & RPS Limiti** | Sıralama: `rpc.ankr.com/monad_testnet`, `monad-testnet.drpc.org`, `testnet-rpc.monad.xyz`, `rpc-testnet.monadinfra.com`. `limitedFetch` varsayılan `18 RPS` hız sınırı uygular ve `eth_call` / `eth_getLogs` / `eth_sendRawTransaction` isteklerini öne alır. |
| **`eth_getLogs` Aralık Sınırı** | `loadLogs` en fazla `100` blokluk parçalarla sorgular; RPC aralık hatası döndürürse parça boyutunu `10` bloğa kadar yarıya indirip yeniden dener. |
| **Bytecode Boyutu** | `scripts/build.mjs` ve `scripts/kontrol.mjs` EIP-170 sınırını (`24.576` bayt) denetler. |

- **Faucet:** https://faucet.monad.xyz
- **Explorer:** https://testnet.monadscan.com (alternatif: https://testnet.monadexplorer.com)

---

## HTTP & SSE API Referansı

Sunucu (`src/server/main.mjs`) ve tarayıcı içi worker (`src/demo/worker.mjs`) aynı `salon.respond(...)` arayüzünü paylaşır:

| Yöntem | Uç Nokta | Auth | Açıklama |
|---|---|---|---|
| `GET` | `/api/health` | — | Canlı sağlık ve özet durum (`ok`, `contract`, `chainId`, `block`, `blockMs`, `players`, `phase`) |
| `GET` | `/api/config` | — | Ağ, kontrat, `explorer`, `faucet`, `feeBps`, `deliveryBlocks`, `unit`, `gas`, `joinUrl` |
| `GET` | `/api/events` | — | SSE canlı durum akışı (statik demoda `__SALON_BRIDGE__.subscribe`) |
| `GET` | `/api/qr` | — | Katılım QR kodu (`image/svg+xml`) |
| `GET` | `/api/photo?v=<id>` | — | Küçültülmüş ürün fotoğrafı (`image/jpeg`) |
| `GET` | `/api/market?item=<ad>` | — | Kontrattaki `marketPrice(item)` çıktısı |
| `GET` | `/api/account?a=<adres>` | — | Oyuncu `nonce` ve `fees` (`maxFeePerGas`, `maxPriorityFeePerGas`) |
| `GET` | `/api/mine?a=<adres>` | `x-pass` (isteğe bağlı) | Bakiye, ilanlar, alımlar (`x-pass` imzası geçerliyse buluşma kodu ve mesajlar dahil) |
| `POST` | `/api/join` | oda kodu (`code`) | Salona giriş, yeni cüzdan fonlama (`0.25 MON`), katılım bileti |
| `POST` | `/api/tx` | imzalı `raw` tx | Yalnızca kontrata ve izinli fonksiyonlara giden işlemleri yayınlar |
| `POST` | `/api/list` | satıcı imzası | Ürün ilanı gönderir (`bekliyor` durumu) |
| `POST` | `/api/unlist` | satıcı imzası | Satış öncesi ilanı geri çeker |
| `POST` | `/api/message` | taraf imzası | Alıcı/satıcı arası buluşma mesajı |
| `POST` | `/api/operator` | `x-pin` | Yönetim: `check`, `start`, `review`, `resolve`, `withdraw`, ve yerel modda `bots`, `botListing`, `botsMayBuy` |

**Sayfa Rotaları (Node Sunucusu):**
- `/` veya `/telefon` -> Oyuncu telefonu (`telefon.html`)
- `/ekran` veya `/yonet` -> Salon ekranı & yönetim paneli (`ekran.html`, `#<PIN>` ile giriş)
- `/demo` -> Etkileşimli canlı demo ve mimari portalı (`index.html`)

---

## Kurulum ve Çalıştırma

```bash
npm install
```

| Komut | Açıklama |
|---|---|
| `npm run build` | `KacPara.sol` derler (`build/KacPara.json`) ve web/demo paketini `dist/` içine üretir |
| `npm run demo` | Yerel Hardhat ağında çalıştırır (gerçek veya test MON gerekmez) |
| `npm run salon` | Yerel ağda çalıştırır ve aynı Wi-Fi'daki telefonların bağlanabilmesi için `0.0.0.0` dinler |
| `npm run cuzdan` | Monad Testnet için yeni `HOST_PRIVATE_KEY` üretir ve `.env` dosyasına yazar |
| `npm run kontrol` | Monad Testnet ön kontrolü (ücretsiz; işlem göndermez) |
| `npm run testnet` | Monad Testnet üzerinde canlı başlatır (`chainId: 10143`) |
| `npm test` | Tüm test paketleri (`kontrat` + `salon` + `tarayici`) |
| `npm run test:contract` | Yalnızca `test/kontrat.test.mjs` |
| `npm run test:salon` | Yalnızca `test/salon.test.mjs` |
| `npm run test:browser` | Yalnızca `test/tarayici.test.mjs` |
| `npm run yuk -- 100` | 100 sanal oyuncuyla yük denemesi (`--uzak` testnet gecikmesi ve 20 RPS sınırı taklit eder) |

### Monad Testnet Dağıtım Runbook

1. `npm run cuzdan` çalıştırıp üretilen adresi kopyalayın.
2. https://faucet.monad.xyz adresinden test MON alın (20 oyuncu için ödüller hariç en az ~6 MON önerilir).
3. `npm run kontrol` çalıştırın; tüm satırlar `[tamam]` olmalıdır.
4. `npm run testnet` ile başlatın.
5. Çıktıdaki `Salon ekranı` (PIN'li) adresini yansıda açın; `Telefonlar` QR kodunu oyuncular okutsun.

Sunucu yeniden başlatıldığında testnet kayıtları korunur:
- `build/deployment-10143.json`: Aynı `host` ve `bytecode` için kontrat yeniden kullanılır.
- `build/salon-10143.json`: İlanlar, fotoğraflar, teslim bekleyen satışlar ve mesajlar geri yüklenir.

### Ortam Değişkenleri (`.env`)

Tüm şablon `.env.example` dosyasındadır:
- `HOST_PRIVATE_KEY` *(testnet için zorunlu)* — Sadece test MON tutan sunucu anahtarı
- `RPC_URL` — Virgülle ayrılmış özel RPC listesi
- `RPC_RPS` — Saniyelik istek sınırı (varsayılan `18`)
- `PUBLIC_URL` — QR kodda görünecek dış URL (tünel/reverse proxy arkasında kullanılır)
- `PORT` — HTTP portu (varsayılan `8787`)
- `PIN` / `ROOM` — İsteğe bağlı sabit yönetim PIN'i ve oda kodu

---

## Güvenlik Modeli ve Bilinen Sınırlar

- **Emanet ve Manipülasyon Koruması:** Satıcı ürünü imzaladığı şartların dışında listeleyemez (`BadListing`); alıcı fiyatı belirlediği için o tur tahmin ödülü alamaz; satıcı kendi ürününe tahmin veya alım yapamaz; `marketPrice` iade edilen satışları dışarıda tutar ve her cüzdanı en fazla bir kez sayar.
- **Bilinen Prototip Sınırları:**
  - Denetlenmemiş prototiptir; gerçek varlık/para ile kullanmayın.
  - Oyuncu cüzdan anahtarı tarayıcı `localStorage` alanında saklanır.
  - Tahmin açılış penceresinde (satıştan sonra ~25 saniye) telefon sekmesi açık kalmalıdır.
  - Sybil saldırısı engellenmez (bir kişi birden çok tarayıcı/cüzdanla katılabilir).
  - Buluşma kodu ve mesajlar zincire yazılmaz; sunucuda saklanır ve yalnızca `x-pass` imzalı ilgili taraflara/salona iletilir.
  - İtirazlı teslimatta karar yetkisi salondadır (`resolve`).
  - Geri çekilen ilanın imzası zincirde iptal edilmez; sunucu onu kullanmaz.

---

## AI Ajanları ve Katkıcılar İçin Kurallar

1. **Tek kaynak prensibi:** Monad Testnet RPC listesi, `chainId`, gaz limitleri, `unitWei`, `feeBps` veya `reserveBalanceDelayBlocks` değerlerini yalnızca `src/config/monad.mjs` içinde değiştirin. Kontrat sabitlerini (`FEE_BPS`, `DELIVERY_BLOCKS`) değiştirirseniz `src/config/monad.mjs` ile eşleştirin.
2. **Motor saflığı:** `src/salon/engine.mjs` ve `src/config/monad.mjs` içinde Node'a özel modül (`node:fs`, `node:http`, `process` vb.) **kullanmayın**; aksi halde `src/demo/worker.mjs` tarayıcı derlemesi bozulur.
3. **Frontend göreceli yolları:** `src/web/*.js` içindeki içe aktarımlar `'./common.js'` biçiminde göreceli olmalıdır (başında `/` olmamalı). API çağrıları `common.js` içindeki `api()`, `post()`, `listen()` ve görseller `setImageSrc()` / `resolveAsset()` üzerinden geçmelidir ki hem Node sunucusunda hem statik demo köprüsünde çalışsın.
4. **Monad gaz disiplini:** Yeni bir kontrat fonksiyonu eklerseniz `GAME_ECONOMICS.gasLimits` içine gerçek ölçüme dayalı sıkı bir sınır ekleyin (aşırı yüksek `gasLimit`, Monad'da doğrudan fazla ücret keser).
5. **Doğrulama:** Her değişiklikten sonra en az şu komutları çalıştırın:
   ```bash
   npm run build
   npm test
   npm run kontrol   # Ağ erişimi varsa (HOST_PRIVATE_KEY eksik uyarısı normaldir)
   ```
6. **Git güvenliği:** `.env`, `build/`, `dist/`, `node_modules/` ve `artifacts/` dosyalarını asla commit etmeyin.
