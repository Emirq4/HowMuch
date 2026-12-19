// Kaç Para? motoru: oyuncuları zincire bağlar, turu başlatır ve canlı durumu yayınlar.
// Oyunun kuralları ve para kontrattadır; motor tahminleri satıştan önce göremez.
// Node'a özel hiçbir şey kullanmaz: src/server onu ağa açar, src/demo tarayıcıda çalıştırır.
import QRCode from 'qrcode'
import {
  concat, createPublicClient, createWalletClient, decodeFunctionData, encodeAbiParameters, encodeFunctionData, getAddress, isAddress, keccak256,
  parseEther, parseEventLogs, parseSignature, parseTransaction, recoverMessageAddress, recoverTransactionAddress, toHex,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { GAME_ECONOMICS, MONAD_TESTNET } from '../config/monad.mjs'
import { cleanText, createMarket, DELIVERY, UserError } from './market.mjs'
import { randomHex, randomInt, sameText } from './random.mjs'

const UNIT = GAME_ECONOMICS.unitWei // 1 oyun lirası = 0,00001 MON
const MAX_PRICE = GAME_ECONOMICS.maxPriceLira
const FUND = GAME_ECONOMICS.fundEachWei
const GAS_RESERVE = GAME_ECONOMICS.gasReserveWei
const MAX_PLAYERS = GAME_ECONOMICS.maxPlayers
const GAS = GAME_ECONOMICS.gasLimits
const DELIVERY_CALLS = ['confirmDelivery', 'dispute', 'cancelSale']

/**
 * @param {object} o
 * @param {object} o.artifact     derlenmiş kontrat: { abi, bytecode }
 * @param {object} o.chain        viem zincir tanımı
 * @param {Function} o.transport  viem taşıyıcısı (http, yedekli http veya tarayıcı içi zincir)
 * @param {string} o.hostKey      salonun cüzdan anahtarı
 * @param {boolean} o.local       deneme ağı mı (deneme oyuncuları yalnızca burada çalışır)
 * @param {boolean} [o.demo]      tarayıcı içi deneme mi
 * @param {string} [o.deployed]   önceden kurulmuş kontratın adresi
 * @param {Function} [o.onReady]  kontrat hazır olunca bir kez çağrılır
 * @param {object} [o.store]      ilanların kaydı: { load(), save(data) }
 * @param {string} [o.faucet]     test parası musluğu adresi
 */
export async function createSalon({ artifact: { abi, bytecode }, chain, transport, hostKey, local, demo = false, deployed, onReady, store, pin, room, joinUrl, explorer = null, faucet = null }) {
  let dirty = true
  const chainId = chain.id
  const host = privateKeyToAccount(hostKey)
  const pub = createPublicClient({ chain, transport, pollingInterval: local ? 100 : 500, cacheTime: 0 })
  const hostWallet = createWalletClient({ account: host, chain, transport })

  async function deploy() {
    const hash = await hostWallet.deployContract({ abi, bytecode })
    const receipt = await pub.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error('Kontrat yüklenemedi.')
    return getAddress(receipt.contractAddress)
  }
  const contract = deployed ?? await deploy()
  await onReady?.(contract)

  let rev = 0 // ilanlar veya teslimler değişince artar; telefonlar o zaman kendi listesini yeniler
  // Alıcıyla satıcının birbirini tanıdığı dört haneli kod; sunucu yeniden açılınca değişmez.
  const codeOf = (id) => String(1000 + Number(BigInt(keccak256(concat([hostKey, toHex(`teslim ${contract} ${id}`)]))) % 9000n))
  const market = createMarket({ store, contract, codeOf, onChange: () => { rev++; dirty = true } })

  const read = (functionName, args = [], blockNumber) =>
    pub.readContract({ address: contract, abi, functionName, args, blockNumber })

  // Sunucu cüzdanının işlemleri sırayla gider; böylece nonce çakışmaz.
  let queue = Promise.resolve()
  let lastHostBlock = 0n
  function hostTx(functionName, args = [], value = 0n) {
    const job = queue.then(async () => {
      // Monad, 10 MON altındaki cüzdanın birkaç blok içinde art arda para göndermesini reddedebilir.
      while (!local && value > 0n && (await pub.getBlockNumber({ cacheTime: 0 })) < lastHostBlock + MONAD_TESTNET.reserveBalanceDelayBlocks) {
        await new Promise((r) => setTimeout(r, 200))
      }
      const estimate = await pub.estimateContractGas({ account: host, address: contract, abi, functionName, args, value })
      const hash = await hostWallet.writeContract({ address: contract, abi, functionName, args, value, gas: (estimate * 13n) / 10n })
      const receipt = await pub.waitForTransactionReceipt({ hash })
      lastHostBlock = receipt.blockNumber
      if (receipt.status !== 'success') throw new Error(`${functionName} başarısız oldu`)
      return receipt
    })
    queue = job.catch(() => {})
    return job
  }

  // ---------------------------------------------------------------- oyuncular

  const players = new Map() // adres -> { name, bot, funded }
  const pendingFunds = new Map()
  let funding = null

  const cleanName = (s) => String(s ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 18)
  const nameOf = (a) => a === host.address ? 'Salon' : players.get(a)?.name ?? market.names()[a] ?? `${a.slice(0, 6)}…${a.slice(-4)}`

  /** Salonda aynı ad varsa sonuna numara ekler; ekranda kimin kazandığı karışmasın. */
  function uniqueName(address, name) {
    const taken = new Set([...players].filter(([a]) => a !== address).map(([, p]) => p.name.toLocaleLowerCase('tr')))
    let result = name
    for (let i = 2; taken.has(result.toLocaleLowerCase('tr')); i++) result = `${name} ${i}`
    return result
  }

  async function ticketFor(address) {
    const inner = keccak256(encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }, { type: 'address' }], [contract, BigInt(chainId), address]))
    const { v, r, s } = parseSignature(await host.signMessage({ message: { raw: inner } }))
    return { v: Number(v), r, s }
  }

  /** Parası az olanlara oyun parası gönderir. İşlem sürerken gelenler birikir, sonraki işlemde hep birlikte alır. */
  function fund(address) {
    return new Promise((resolve, reject) => {
      pendingFunds.set(address, { resolve, reject })
      if (!funding) funding = runFunding().finally(() => { funding = null })
    })
  }
  async function runFunding() {
    await new Promise((r) => setTimeout(r, 250))
    while (pendingFunds.size) {
      const batch = [...pendingFunds].slice(0, 50)
      for (const [a] of batch) pendingFunds.delete(a)
      try {
        const balances = await read('balancesOf', [batch.map(([a]) => a)])
        const poor = batch.filter((_, i) => balances[i] < GAS_RESERVE).map(([a]) => a)
        if (poor.length) await hostTx('fundMany', [poor, FUND], FUND * BigInt(poor.length))
        // Hiç parası olmayan cüzdan yenidir; işlem sırasını ayrıca sormaya gerek yok.
        batch.forEach(([a], i) => { if (balances[i] === 0n && !nonces.has(a)) nonces.set(a, 0) })
        for (const [, p] of batch) p.resolve()
      } catch (e) {
        for (const [, p] of batch) p.reject(e)
      }
    }
  }

  async function join(address, name, bot = false) {
    const known = players.get(address)
    if (!known && players.size >= MAX_PLAYERS) throw new UserError('Salon doldu.')
    const player = known ?? { bot, funding: null }
    player.name = name
    players.set(address, player)
    market.setName(address, name)
    dirty = true
    if (!player.joined) {
      player.funding ??= fund(address).finally(() => { player.funding = null })
      await player.funding
    }
    player.joined = true
    return ticketFor(address)
  }

  /** Yeni turun fiyatını ödeyemeyecek olan oyunculara oyun parası ekler. */
  async function topUp(startPrice) {
    const need = startPrice + GAS_RESERVE
    const list = [...players.keys()]
    if (!list.length) return
    const balances = await read('balancesOf', [list])
    const poor = list.filter((_, i) => balances[i] < need)
    for (let i = 0; i < poor.length; i += 50) {
      const part = poor.slice(i, i + 50)
      await hostTx('fundMany', [part, FUND], FUND * BigInt(part.length))
    }
  }

  // ---------------------------------------------------------------- canlı durum

  const PHASE = ['bos', 'tahmin', 'hazir', 'satis', 'sure_doldu', 'acilis', 'acilis_bitti', 'bitti', 'satilmadi']
  let state = { contract, block: 0, blockMs: 400, round: null, players: [] }
  let current = null // { id, r, market, commits:Map, reveals:Map, prizes:Map, saleTx }
  let lastBlock = 0n
  const history = [] // biten turlar, en yenisi başta
  const scores = new Map() // adres -> { won, rounds, error }: bu sunucu açıldığından beri
  let oldRound = 0n // sunucu açıldığında zaten bitmiş olan son tur
  let settling = null
  const blockTimes = []
  const listeners = new Set()

  function phaseAt(r, block) {
    const sold = BigInt(r.buyer) !== 0n
    if (r.closed) return sold ? 7 : 8
    if (sold) return block <= r.revealEnd ? 5 : 6
    if (block < r.guessEnd) return 1
    if (block < r.auctionStart) return 2
    return block <= r.auctionEnd ? 3 : 4
  }
  function priceAt(r, block) {
    if (r.salePrice) return r.salePrice
    if (block <= r.auctionStart) return r.startPrice
    const drop = (block - r.auctionStart) * r.dropPerBlock
    const range = r.startPrice - r.floorPrice
    return drop >= range ? r.floorPrice : r.startPrice - drop
  }
  const blockMs = () => {
    if (blockTimes.length < 5) return 400
    const [a, b] = [blockTimes[0], blockTimes.at(-1)]
    return Math.min(2000, Math.max(200, (b.t - a.t) / Number(b.n - a.n)))
  }

  /** Olayları yalnızca sayaçlar eksik gösterince okur; böylece boş bloklarda sorgu harcanmaz. */
  function missingLogs({ r, commits, reveals, prizes, saleTx }) {
    const sold = BigInt(r.buyer) !== 0n
    return commits.size < r.commitCount || reveals.size < r.revealCount || (sold && !saleTx)
      || (sold && r.closed && prizes.size < Math.min(3, r.revealCount))
  }
  let logChunk = MONAD_TESTNET.logChunkBlocks
  async function loadLogs(from, to) {
    let start = from
    while (start <= to) {
      const end = start + logChunk - 1n < to ? start + logChunk - 1n : to
      try {
        const logs = parseEventLogs({ abi, logs: await pub.getLogs({ address: contract, fromBlock: start, toBlock: end }) })
        for (const { eventName, args, transactionHash } of logs) {
          if (!current || args.id !== current.id) continue
          if (eventName === 'Committed') current.commits.set(args.player, args.hash)
          if (eventName === 'Sold') current.saleTx = transactionHash
          if (eventName === 'Revealed') current.reveals.set(args.player, args)
          if (eventName === 'PrizePaid') current.prizes.set(args.player, args)
        }
        start = end + 1n
      } catch (e) {
        const rangeLimited = /range|limit|too many|block.*exceed|invalid block/i.test(`${e.message} ${e.details ?? ''}`)
        if (rangeLimited && logChunk > MONAD_TESTNET.minLogChunkBlocks) {
          const next = logChunk / 2n
          logChunk = next < MONAD_TESTNET.minLogChunkBlocks ? MONAD_TESTNET.minLogChunkBlocks : next
          continue
        }
        throw e
      }
    }
  }

  async function tick() {
    const [block, liveId, r] = await read('live')
    const id = liveId > oldRound ? liveId : 0n
    if (block < lastBlock) return // yedek adres biraz geriden geliyor olabilir
    if (block === lastBlock && !dirty) return
    dirty = false
    if (block !== lastBlock) {
      blockTimes.push({ n: block, t: Date.now() })
      if (blockTimes.length > 30) blockTimes.shift()
    }
    lastBlock = block
    if (id > 0n) {
      if (current?.id !== id) {
        current = { id, r, market: null, from: r.createdBlock, commits: new Map(), reveals: new Map(), prizes: new Map(), saleTx: null }
      }
      current.r = r
      if (missingLogs(current)) {
        dirty = true // eksik kalırsa yeni blok beklemeden yeniden dene
        await loadLogs(current.from, block)
        if (!missingLogs(current)) { current.from = block + 1n; dirty = false }
      }
      if (r.closed && !current.market) current.market = await read('marketPrice', [r.item])
    }
    if (current && BigInt(current.r.buyer) !== 0n && market.setOrder(Number(current.id), current.r)) botConfirms(Number(current.id))
    recordRound()
    watchDeliveries(block)
    state = snapshot(block)
    for (const send of listeners) send(state)
    autoSettle(block)
    runBots(block)
  }

  function recordRound() {
    if (!current?.r.closed || current.recorded || missingLogs(current)) return
    current.recorded = true
    const { r, id } = current
    const sold = BigInt(r.buyer) !== 0n
    history.unshift({
      id: Number(id), item: r.item, price: sold ? String(r.salePrice) : null,
      crowd: r.weightTotal ? String(r.weightedSum / r.weightTotal) : null, buyer: sold ? nameOf(r.buyer) : null, seller: nameOf(r.seller),
    })
    const listing = market.byRound(Number(id))
    if (listing && !sold) listing.unsold = true
    market.changed()
    history.length = Math.min(history.length, 8)
    for (const [address, { diff }] of current.reveals) {
      const s = scores.get(address) ?? { won: 0n, rounds: 0, error: 0 }
      s.won += current.prizes.get(address)?.amount ?? 0n
      s.rounds++
      s.error += Math.min(100, (Number(diff) / Number(r.salePrice)) * 100)
      scores.set(address, s)
    }
  }

  /** Teslim bekleyen satışları ara sıra zincirden yeniler; süresi dolanın parasını satıcıya geçirir. */
  let watchedAt = 0
  const releasing = new Set()
  function watchDeliveries(block) {
    if (Date.now() - watchedAt < 10_000) return
    watchedAt = Date.now()
    const open = [...market.orders.values()].filter(({ r }) => r.delivery === 1 || r.delivery === 2).slice(0, 10)
    for (const { id, r } of open) {
      if (r.delivery === 1 && block > r.deliverEnd && !releasing.has(id)) {
        releasing.add(id)
        hostTx('release', [BigInt(id)]).catch((e) => console.error('Süresi dolan teslim kapatılamadı:', e.shortMessage ?? e.message))
          .finally(() => { releasing.delete(id); refreshOrder(id).catch(() => {}) })
      } else refreshOrder(id).catch(() => {})
    }
  }
  async function refreshOrder(id) {
    const r = await read('getRound', [BigInt(id)])
    if (market.setOrder(id, r) && r.delivery === 3 && current?.r.item === r.item) current.market = null // piyasa fiyatı değişti
  }
  /** Deneme oyuncusu ürün aldıysa bir süre sonra teslim aldığını onaylar. */
  function botConfirms(id) {
    const buyer = market.orders.get(id).r.buyer
    const bot = bots.find((b) => b.account.address === buyer)
    if (!bot) return
    setTimeout(() => botTx(bot, 'confirmDelivery', [BigInt(id)]).catch((e) => { if (!(e instanceof UserError)) console.error('Bot:', e.message) }), 15_000)
  }

  /** Sunucu yeniden açıldığında son satışları zincirden geri yükler. */
  async function restore() {
    const count = await read('roundCount')
    if (count === 0n) return
    let last = await read('getRound', [count])
    const p = phaseAt(last, await pub.getBlockNumber({ cacheTime: 0 }))
    if (!last.closed && (p === 4 || p === 6)) {
      await hostTx('settle', [count])
      last = await read('getRound', [count])
    }
    if (last.closed) oldRound = count
    for (let id = count > 60n ? count - 59n : 1n; id <= count; id++) {
      const r = id === count ? last : await read('getRound', [id])
      const sold = BigInt(r.buyer) !== 0n
      const listing = market.all().find((l) => l.id === r.listing)
      if (listing) { listing.roundId = Number(id); listing.unsold = !sold && r.closed }
      if (sold) market.setOrder(Number(id), r)
      if (!r.closed) continue // süren turu canlı takip tamamlar
      history.unshift({
        id: Number(id), item: r.item, price: sold ? String(r.salePrice) : null,
        crowd: r.weightTotal ? String(r.weightedSum / r.weightTotal) : null, buyer: sold ? nameOf(r.buyer) : null, seller: nameOf(r.seller),
      })
    }
    history.length = Math.min(history.length, 8)
  }

  /** Salonun kendi ürünlerinde satıcı geçmişi gösterilmez. */
  const salesOf = (seller) => (seller === host.address ? null : market.delivered(seller))
  const leaders = () => [...scores]
    .filter(([, s]) => s.won > 0n)
    .sort(([, a], [, b]) => (a.won === b.won ? a.error / a.rounds - b.error / b.rounds : a.won < b.won ? 1 : -1))
    .slice(0, 5)
    .map(([address, s]) => ({ address, name: nameOf(address), won: String(s.won), rounds: s.rounds, error: Math.round(s.error / s.rounds) }))

  function snapshot(block) {
    const list = [...players].map(([address, p]) => ({ address, name: p.name, bot: p.bot, won: String(scores.get(address)?.won ?? 0n) }))
    const base = { contract, block: Number(block), blockMs: Math.round(blockMs()), players: list, leaders: leaders(), rev,
      history: history.map((h) => ({ ...h, state: h.price ? DELIVERY[market.orders.get(h.id)?.r.delivery ?? 0] : null })),
      queue: market.queue().map((l) => ({ id: l.id, item: l.item, seller: l.seller, sellerName: nameOf(l.seller), sellerSales: salesOf(l.seller), about: l.about || null, start: l.start, photo: l.version })), round: null }
    if (!current) return base
    const { r } = current
    const entries = [...current.commits].map(([address, hash]) => {
      const rv = current.reveals.get(address)
      const prize = current.prizes.get(address)
      return {
        address, name: nameOf(address), hash,
        guess: rv ? String(rv.guess) : null, diff: rv ? String(rv.diff) : null,
        place: prize ? Number(prize.place) : null, prize: prize ? String(prize.amount) : null,
      }
    })
    const sold = BigInt(r.buyer) !== 0n
    const listing = market.byRound(Number(current.id))
    return {
      ...base,
      round: {
        id: Number(current.id), item: r.item, phase: PHASE[phaseAt(r, block)],
        price: String(priceAt(r, block)), startPrice: String(r.startPrice), floorPrice: String(r.floorPrice),
        prize: String(r.prize), salePrice: sold ? String(r.salePrice) : null,
        seller: r.seller, sellerName: nameOf(r.seller), sellerSales: salesOf(r.seller), about: listing?.about || null,
        buyer: sold ? r.buyer : null, buyerName: sold ? nameOf(r.buyer) : null,
        createdBlock: Number(r.createdBlock), guessEnd: Number(r.guessEnd), auctionStart: Number(r.auctionStart), revealEnd: Number(r.revealEnd),
        crowdPrice: r.weightTotal ? String(r.weightedSum / r.weightTotal) : null,
        saleTx: current.saleTx, entries, image: listing?.version ?? null,
        market: current.market?.[1] ? { price: String(current.market[0]), count: Number(current.market[1]) } : null,
      },
    }
  }

  function autoSettle(block) {
    if (!current || settling === current.id) return
    const { r, id } = current
    const p = phaseAt(r, block)
    const expected = r.commitCount - (r.buyerCommitted ? 1 : 0)
    if (p === 4 || p === 6 || (p === 5 && r.revealCount === expected)) {
      settling = id
      hostTx('settle', [id]).catch((e) => {
        console.error('Tur kapatılamadı, yeniden denenecek:', e.shortMessage ?? e.message)
        setTimeout(() => { settling = null }, 1500)
      })
    }
  }

  // ---------------------------------------------------------------- telefon işlemleri

  const REASONS = {
    WrongPhase: 'Geç kaldın, bu aşama bitti.', AlreadyCommitted: 'Tahminin zaten mühürlü.', BadTicket: 'Katılım biletin geçersiz. Sayfayı yenile.',
    NotAllowed: 'Bu turda bunu yapamazsın.', PriceNotMet: 'Gönderilen tutar fiyatın altında.', BadReveal: 'Tahmin açılamadı.',
    BadDelivery: 'Bu satış zaten sonuçlandı veya süresi doldu.',
  }

  async function relay(raw) {
    let tx
    try { tx = parseTransaction(raw) } catch { throw new UserError('İşlem okunamadı.') }
    if (!tx.to || getAddress(tx.to) !== contract || tx.chainId !== chainId) throw new UserError('Yalnızca oyun işlemleri gönderilebilir.')
    let call, sender
    try {
      call = decodeFunctionData({ abi, data: tx.data })
      sender = await recoverTransactionAddress({ serializedTransaction: raw })
    } catch { throw new UserError('İşlem okunamadı.') }
    const kind = call.functionName
    if (!Object.hasOwn(GAS, kind)) throw new UserError('Yalnızca oyun işlemleri gönderilebilir.')
    if (DELIVERY_CALLS.includes(kind)) return deliveryTx(raw, sender, tx.nonce, Number(call.args[0]))
    if (!current || call.args[0] !== current.id) throw new UserError(REASONS.WrongPhase)
    const round = current
    // Ağın hız sınırı, ürün satıldıktan sonra boşa giden AL işlemleriyle dolmasın.
    if (kind === 'buy') await buyTurn(() => BigInt(round.r.buyer) !== 0n)
    let hash, limit = 25_000
    try {
      if (kind === 'buy' && BigInt(round.r.buyer) !== 0n) throw new UserError(REASONS.WrongPhase)
      hash = await pub.sendRawTransaction({ serializedTransaction: raw })
      nonces.set(sender, tx.nonce + 1)
    } catch (e) {
      nonces.delete(sender)
      // Cevabı kaybolan gönderim yeniden denendiyse işlem ağda zaten var demektir; sonucuna bak.
      const repeated = /already known|known transaction|already imported|already exists|nonce.{0,20}too low|lower than the current nonce/i.test(`${e.message} ${e.details ?? ''}`)
      if (!repeated) throw e instanceof UserError ? e : new UserError(explain(e))
      hash = keccak256(raw)
      limit = 6_000
    } finally { if (kind === 'buy') buying-- }
    const ok = await confirmed(round, kind, sender, hash, limit)
    return { ok, hash, error: ok ? null : 'Geç kaldın, işlem zincirde kabul edilmedi.' }
  }
  async function deliveryTx(raw, sender, nonce, id) {
    const order = market.orders.get(id)
    if (!order || (order.r.buyer !== sender && order.r.seller !== sender)) throw new UserError('Bu satış sana ait değil.')
    let hash
    try {
      hash = await pub.sendRawTransaction({ serializedTransaction: raw })
      nonces.set(sender, nonce + 1)
    } catch (e) {
      nonces.delete(sender)
      throw new UserError(explain(e))
    }
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 25_000 }).catch(() => null)
    if (!receipt) { nonces.delete(sender); throw new UserError('Ağ yanıt vermedi. Biraz sonra durumu kontrol et.') }
    // Yedek adres bir iki blok geriden gelebilir; değişiklik görünene kadar bak.
    for (let i = 0; i < 10 && market.orders.get(id).r.delivery === order.r.delivery && receipt.status === 'success'; i++) {
      await refreshOrder(id)
      await sleep(200)
    }
    return { ok: receipt.status === 'success', hash, error: receipt.status === 'success' ? null : REASONS.BadDelivery }
  }
  const nonces = new Map()
  let buying = 0
  async function buyTurn(sold) {
    while (buying >= 5 && !sold()) await sleep(20)
    buying++
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  /** Sonucu ekranı besleyen ortak okumadan öğrenir; yalnızca gecikirse makbuzu ayrıca sorar. */
  async function confirmed(round, kind, sender, hash, limit) {
    const started = Date.now()
    let nextAsk = started + 4000
    while (Date.now() - started < limit) {
      if (kind === 'commit' && round.commits.has(sender)) return true
      if (kind === 'reveal' && round.reveals.has(sender)) return true
      if (kind === 'buy' && BigInt(round.r.buyer) !== 0n) return round.r.buyer === sender
      if (Date.now() > nextAsk) {
        nextAsk = Date.now() + 2500
        const receipt = await pub.getTransactionReceipt({ hash }).catch(() => null)
        if (receipt) return receipt.status === 'success'
      }
      await sleep(40)
    }
    nonces.delete(sender)
    throw new UserError('Ağ yanıt vermedi. Tekrar dene.')
  }
  async function nonceOf(address) {
    return nonces.get(address) ?? pub.getTransactionCount({ address })
  }
  function explain(e) {
    const text = `${e.message}`
    const key = Object.keys(REASONS).find((k) => text.includes(k))
    if (key) return REASONS[key]
    if (/insufficient|balance/i.test(text)) return 'Oyun paran yetmedi.'
    console.error('İşlem hatası:', e.shortMessage ?? e.message)
    return 'İşlem gönderilemedi. Tekrar dene.'
  }
  let feeCache = { at: 0, job: null }
  function fees() {
    if (Date.now() - feeCache.at > 3000) {
      const job = pub.estimateFeesPerGas().then((f) => ({ maxFeePerGas: String(f.maxFeePerGas), maxPriorityFeePerGas: String(f.maxPriorityFeePerGas) }))
      job.catch(() => { feeCache.at = 0 })
      feeCache = { at: Date.now(), job }
    }
    return feeCache.job
  }

  // ---------------------------------------------------------------- deneme oyuncuları (yalnızca yerel ağ)

  const bots = []
  let botsMayBuy = true
  const BOT_NAMES = ['Ayşe', 'Cem', 'Deniz', 'Elif', 'Kaan', 'Mina', 'Ozan', 'Zeynep']

  async function addBots() {
    const made = BOT_NAMES.slice(bots.length).map((name) => ({ account: privateKeyToAccount(generatePrivateKey()), name: `${name} (bot)`, round: 0 }))
    await Promise.all(made.map(async (b) => { b.ticket = await join(b.account.address, b.name, true) }))
    bots.push(...made)
  }
  const BOT_ITEMS = [
    { item: 'Retro oyun konsolu', about: 'Çalışıyor, iki kolu var. Deneme ürünü.', start: 6000, floor: 1500 },
    { item: 'İmzalı forma', about: 'Hiç giyilmedi. Deneme ürünü.', start: 4000, floor: 900 },
    { item: 'Eski plak', about: 'Kapağı biraz yıpranmış. Deneme ürünü.', start: 1500, floor: 200 },
  ]
  let botItems = 0
  async function addBotListing() {
    await addBots()
    const b = bots[botItems % bots.length]
    const sample = BOT_ITEMS[botItems++ % BOT_ITEMS.length]
    const id = randomHex(32)
    const signature = await b.account.signMessage({ message: { raw: listingHash({ id, seller: b.account.address, ...sample }) } })
    await addListing({ id, seller: b.account.address, ...sample, signature })
  }
  async function botTx(b, functionName, args, value = 0n) {
    const [nonce, f] = await Promise.all([nonceOf(b.account.address), fees()])
    const raw = await b.account.signTransaction({
      type: 'eip1559', chainId, to: contract, nonce, value, gas: GAS[functionName],
      maxFeePerGas: BigInt(f.maxFeePerGas), maxPriorityFeePerGas: BigInt(f.maxPriorityFeePerGas),
      data: encodeFunctionData({ abi, functionName, args }),
    })
    const res = await relay(raw)
    if (!res.ok) throw new Error(res.error)
  }
  function runBots(block) {
    if (!current || !bots.length) return
    const { r, id } = current
    const p = phaseAt(r, block)
    for (const [i, b] of bots.entries()) {
      if (r.seller === b.account.address) continue
      const quiet = (e) => { if (!(e instanceof UserError)) console.error('Bot:', e.message) }
      if (p === 1 && b.round !== id) {
        b.round = id
        b.opened = b.tried = false
        const ratio = BigInt(randomInt(38, 88))
        b.guess = ((r.startPrice * ratio) / 100n / UNIT) * UNIT
        b.limit = (r.startPrice * BigInt(randomInt(35, 62))) / 100n
        b.salt = randomHex(32)
        const hash = keccak256(encodeAbiParameters(
          [{ type: 'uint256' }, { type: 'address' }, { type: 'uint128' }, { type: 'bytes32' }], [id, b.account.address, b.guess, b.salt]))
        setTimeout(() => botTx(b, 'commit', [id, hash, b.ticket.v, b.ticket.r, b.ticket.s]).catch(quiet), 400 + i * 350)
      }
      if (b.round !== id) continue
      const price = priceAt(r, block)
      if (p === 3 && botsMayBuy && !b.tried && price <= b.limit) {
        b.tried = true
        botTx(b, 'buy', [id], price).catch(quiet)
      }
      if (p === 5 && !b.opened && r.buyer !== b.account.address && current.commits.has(b.account.address)) {
        b.opened = true
        setTimeout(() => botTx(b, 'reveal', [id, b.guess, b.salt]).catch(quiet), 300 + i * 300)
      }
    }
  }

  // ---------------------------------------------------------------- kişiye özel bilgiler

  const passes = new Set()
  /** Adresler zincirde herkese açıktır; mesajları ve kodu yalnızca cüzdanın sahibi imzayla okur. */
  async function owns(address, signature) {
    if (!signature) return false
    const key = `${address}${signature}`
    if (passes.has(key)) return true
    const signer = await recoverMessageAddress({ message: `Kaç Para? hesabım: ${contract}`, signature }).catch(() => null)
    if (signer !== address) return false
    if (passes.size < 2000) passes.add(key)
    return true
  }
  let wallets = { rev: -1, at: 0, job: null }
  /** Bütün oyuncuların bakiyesini tek sorguda okur; yüz telefon aynı anda sorsa da ağ yorulmaz. */
  async function walletOf(address) {
    if (!players.has(address)) return null
    if (wallets.rev !== rev || Date.now() - wallets.at > 5000 || !wallets.list.includes(address)) {
      const list = [...players.keys()]
      const job = read('balancesOf', [list])
      job.catch(() => { wallets.at = 0 })
      wallets = { rev, at: Date.now(), list, job }
    }
    const { list, job } = wallets
    return String((await job)[list.indexOf(address)])
  }
  async function addMessage(b) {
    const id = Number(b.id), at = Number(b.at)
    const order = market.orders.get(id)
    const signer = await recoverMessageAddress({ message: `Kaç Para? mesaj ${contract} ${id} ${at}\n${b.text}`, signature: b.signature }).catch(() => null)
    if (!order || !Number.isSafeInteger(at) || (signer !== order.r.buyer && signer !== order.r.seller)) throw new UserError('Bu satış sana ait değil.')
    if (order.r.delivery !== 1 && order.r.delivery !== 2) throw new UserError('Bu satış sonuçlandı, artık mesaj gönderilemez.')
    market.say(id, signer, b.text, at)
    const other = signer === order.r.buyer ? order.r.seller : order.r.buyer
    if (bots.some((x) => x.account.address === other)) {
      setTimeout(() => { try { market.say(id, other, 'Sahnenin sağındayım, buluşma kodunu göster yeter. (deneme cevabı)', Date.now()) } catch { /* satış bitmiş olabilir */ } }, 1500)
    }
  }

  // ---------------------------------------------------------------- sunucu paneli

  function number(v, min, max, label) {
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${label} ${min} ile ${max} arasında olmalı.`)
    return n
  }
  /** Satıcının imzaladığı özet: ürün adı ve fiyatlar sonradan değiştirilemez. */
  const listingHash = (l) => keccak256(encodeAbiParameters(
    ['address', 'uint256', 'bytes32', 'address', 'bytes32', 'uint128', 'uint128'].map((type) => ({ type })),
    [contract, BigInt(chainId), l.id, l.seller, keccak256(toHex(l.item)), BigInt(l.start) * UNIT, BigInt(l.floor) * UNIT]))

  function readTerms(b) {
    const item = cleanText(b.item, 60)
    if (!item) throw new UserError('Ürün adını yaz.')
    const start = Math.round(number(b.start, 2, MAX_PRICE, 'Başlangıç fiyatı'))
    const floor = Math.round(number(b.floor, 1, start - 1, 'En düşük fiyat'))
    return { item, start, floor, about: cleanText(b.about, 140) }
  }
  async function addListing(b) {
    if (!isAddress(b.seller ?? '') || !players.has(getAddress(b.seller))) throw new UserError('Önce salona gir.')
    if (!/^0x[0-9a-f]{64}$/.test(b.id ?? '')) throw new UserError('İlan okunamadı.')
    const l = { id: b.id, seller: getAddress(b.seller), ...readTerms(b), status: 'bekliyor', signature: b.signature, photo: readPhoto(b.image), photoOf: b.photoOf }
    if (l.item !== b.item) throw new UserError('Ürün adında desteklenmeyen bir karakter var.')
    const signer = await recoverMessageAddress({ message: { raw: listingHash(l) }, signature: l.signature }).catch(() => null)
    if (signer !== l.seller) throw new UserError('İlan imzası doğrulanamadı.')
    return market.add(l)
  }

  let starting = false
  async function startRound(b) {
    if (starting) throw new UserError('Tur zaten başlatılıyor.')
    if (current && !current.r.closed) throw new UserError('Önceki tur henüz bitmedi.')
    const queued = b.listing ? market.find(b.listing) : null
    if (queued && !market.queue().includes(queued)) throw new UserError('Bu ürün artık sırada değil.')
    const { item, start, floor, about } = queued ?? readTerms(b)
    const guessSec = number(b.guessSec, 10, 120, 'Tahmin süresi')
    const fallSec = number(b.fallSec, 10, 180, 'Düşüş süresi')
    const prize = parseEther(String(number(b.prize, 0.001, 10, 'Ödül')))
    const ms = blockMs()
    const drop = Math.max(1, Math.round((start - floor) / ((fallSec * 1000) / ms)))
    const listing = queued ?? { id: randomHex(32), seller: host.address, item, about, start, floor, status: 'sirada', photo: readPhoto(b.image) }
    starting = listing.starting = true
    try {
      await topUp(BigInt(start) * UNIT)
      const sig = queued ? parseSignature(queued.signature) : { v: 0, r: toHex(0, { size: 32 }), s: toHex(0, { size: 32 }) }
      const receipt = await hostTx('createRound', [item, listing.seller, BigInt(start) * UNIT, BigInt(floor) * UNIT, BigInt(drop) * UNIT,
        Math.ceil((guessSec * 1000) / ms), Math.ceil(25_000 / ms), listing.id, Number(sig.v), sig.r, sig.s], prize)
      const [created] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'RoundCreated' })
      listing.roundId = Number(created.args.id)
      if (queued) market.changed()
      else market.add(listing)
    } finally { starting = listing.starting = false }
  }
  function readPhoto(text) {
    if (!text) return null
    const data = /^data:image\/jpeg;base64,(\/9j\/[A-Za-z0-9+/=]+)$/.exec(text)?.[1] // "/9j/": JPEG başlığı
    if (!data) throw new UserError('Fotoğraf okunamadı.')
    return data
  }

  let pinFailures = 0
  function checkPin(given) {
    if (pinFailures > 30) throw new UserError('Çok fazla hatalı deneme. Sunucuyu yeniden başlat.')
    if (!sameText(String(given ?? ''), pin)) {
      pinFailures++
      throw new UserError('PIN yanlış.')
    }
  }

  // ---------------------------------------------------------------- istekler

  /** Ağdan bağımsız istek karşılayıcı: Node sunucusu da tarayıcıdaki deneme de bunu çağırır. */
  async function handle({ method, url: address, headers, read: body }) {
    const url = new URL(address, 'http://x')
    const json = (data, status = 200) => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(data) })
    const route = `${method} ${url.pathname}`
    switch (route) {
      case 'GET /api/health':
        return json({ ok: true, contract, chainId, chainName: chain.name, local, demo, block: state.block, blockMs: state.blockMs, players: players.size, phase: state.round?.phase ?? 'bos' })
      case 'GET /api/config':
        return json({
          contract, chainId, chainName: chain.name, local, demo, explorer, faucet,
          feeBps: GAME_ECONOMICS.feeBps, deliveryBlocks: MONAD_TESTNET.deliveryBlocks,
          unit: String(UNIT), gas: Object.fromEntries(Object.entries(GAS).map(([k, v]) => [k, String(v)])), joinUrl,
        })
      case 'GET /api/qr':
        return { status: 200, type: 'image/svg+xml', body: await QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#0f2370', light: '#ffffff' } }) }
      case 'GET /api/photo': {
        const data = market.photo(url.searchParams.get('v') ?? '')
        if (!data) return json({ error: 'Fotoğraf yok.' }, 404)
        return { status: 200, type: 'image/jpeg', base64: true, body: data, cache: 'private, max-age=3600' }
      }
      case 'GET /api/mine': {
        const a = url.searchParams.get('a') ?? ''
        if (!isAddress(a)) throw new UserError('Cüzdan adresi geçersiz.')
        const address = getAddress(a)
        const secret = await owns(address, headers['x-pass'])
        const balance = await walletOf(address).catch(() => null)
        return json({
          rev, balance,
          listings: market.all().filter((l) => l.seller === address).map((l) => market.view(l, nameOf, secret)).reverse(),
          bought: [...market.orders.values()].filter(({ r }) => r.buyer === address).map((o) => market.sale(o, nameOf, secret)).reverse(),
        })
      }
      case 'GET /api/market': {
        const [price, count] = await read('marketPrice', [cleanText(url.searchParams.get('item'), 60)])
        return json({ price: String(price), count: Number(count) })
      }
      case 'POST /api/list': {
        const l = await addListing(await body(1_500_000))
        return json({ id: l.id })
      }
      case 'POST /api/unlist': {
        const b = await body()
        const signer = await recoverMessageAddress({ message: `Kaç Para? ilanı geri çek: ${b.id}`, signature: b.signature }).catch(() => null)
        market.withdraw(b.id, signer)
        return json({ ok: true })
      }
      case 'POST /api/message':
        await addMessage(await body())
        return json({ ok: true })
      case 'POST /api/join': {
        const b = await body()
        if (b.code !== room) throw new UserError('Salon kodu geçersiz. Büyük ekrandaki QR kodu okut.')
        if (!isAddress(b.address ?? '')) throw new UserError('Cüzdan adresi geçersiz.')
        const name = cleanName(b.name)
        if (!name) throw new UserError('Bir isim yaz.')
        const address = getAddress(b.address)
        const ticket = await join(address, uniqueName(address, name))
        return json({ ticket, name: players.get(address).name })
      }
      case 'GET /api/account': {
        const address = url.searchParams.get('a') ?? ''
        if (!isAddress(address)) throw new UserError('Cüzdan adresi geçersiz.')
        const [nonce, f] = await Promise.all([nonceOf(getAddress(address)), fees()])
        return json({ nonce, fees: f })
      }
      case 'POST /api/tx':
        return json(await relay((await body()).raw))
      case 'POST /api/operator': {
        checkPin(headers['x-pin'])
        const b = await body(1_500_000)
        if (b.action === 'start') await startRound(b)
        else if (b.action === 'bots') {
          if (!local) throw new UserError('Deneme oyuncuları yalnızca yerel ağda çalışır.')
          await addBots()
        } else if (b.action === 'botListing') {
          if (!local) throw new UserError('Deneme ürünleri yalnızca yerel ağda çalışır.')
          await addBotListing()
        } else if (b.action === 'review') market.review(b.id, Boolean(b.ok), b.reason)
        else if (b.action === 'resolve') {
          await hostTx('resolve', [BigInt(b.id), Boolean(b.toSeller)])
          if (cleanText(b.note, 200)) market.say(Number(b.id), 'salon', b.note, Date.now())
          await refreshOrder(Number(b.id))
        } else if (b.action === 'botsMayBuy') botsMayBuy = Boolean(b.value)
        else if (b.action === 'withdraw') await hostTx('withdraw')
        else if (b.action !== 'check') throw new UserError('Bilinmeyen işlem.')
        const views = market.all().map((l) => market.view(l, nameOf))
        return json({
          waiting: views.filter((l) => l.status === 'bekliyor'), queue: market.queue().map((l) => market.view(l, nameOf)),
          disputes: [...market.orders.values()].filter(({ r }) => r.delivery === 2).map((o) => market.sale(o, nameOf, true)),
          deliveries: [...market.orders.values()].filter(({ r }) => r.delivery === 1).map((o) => market.sale(o, nameOf, true)),
          ok: true, credit: String(await read('credit', [host.address])), hostBalance: String(await pub.getBalance({ address: host.address })), botsMayBuy })
      }
      default:
        return json({ error: 'Bulunamadı.' }, 404)
    }
  }

  /** İsteği karşılar; beklenen hatayı kullanıcıya, beklenmeyeni günlüğe yazar. */
  async function respond(request) {
    try { return await handle(request) } catch (e) {
      const known = e instanceof UserError
      if (!known) console.error(e.shortMessage ?? e.message)
      return { status: known ? 400 : 500, type: 'application/json; charset=utf-8', body: JSON.stringify({ error: known ? e.message : explain(e) }) }
    }
  }
  function subscribe(send) {
    send(state)
    listeners.add(send)
    return () => listeners.delete(send)
  }
  /** Zinciri sürekli izler; salon açık kaldıkça dönmez. */
  async function run() {
    for (;;) {
      try { await tick() } catch (e) { console.error('Ağ okunamadı:', e.shortMessage ?? e.message) }
      await sleep(local ? 100 : 250)
    }
  }

  await restore()
  return { contract, respond, subscribe, run }
}
