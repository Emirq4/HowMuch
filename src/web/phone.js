import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { $, api, beep, cleanText, el, lira, listen, mon, petals, post, secondsLeft, setImageSrc, shortAddress, trust, tulip, UNIT, unlockSound } from './common.js'
import { pressable } from './motion.js'
import { accountStrip, buyList, draftOf, emptyDraft, sellForm, sellList } from './sell.js'

const abi = parseAbi([
  'function commit(uint256 id, bytes32 hash, uint8 v, bytes32 r, bytes32 s)',
  'function buy(uint256 id) payable',
  'function reveal(uint256 id, uint128 guess, bytes32 salt)',
  'function confirmDelivery(uint256 id)',
  'function dispute(uint256 id)',
  'function cancelSale(uint256 id)',
])

const store = {
  get: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch { /* gizli sekme: oyun açık kaldıkça çalışır */ } },
}
// Yalnızca test parası tutan, bu tarayıcıya özel oyun cüzdanı.
const key = store.get('kp.key') ?? generatePrivateKey()
store.set('kp.key', key)
const account = privateKeyToAccount(key)
const me = account.address

let config, ticket, state, pass
let busy = false
let message = null
let revealing = 0
let view = ''
let tab = 'play'
let own = { rev: -1, listings: [], bought: [], balance: null }
let draft = null // doldurulan ürün formu
const sealed = new Map()

const sealKey = (id) => `kp.seal.${config.contract}.${id}`
function seals(id) {
  if (!sealed.has(id)) sealed.set(id, JSON.parse(store.get(sealKey(id)) ?? '[]'))
  return sealed.get(id)
}
// Cevabı kaybolan bir gönderimden sonra yeniden denenirse birden çok mühür olabilir; zincirdeki geçerlidir.
const mySeal = (id, entry) => entry && seals(id).find((s) => s.hash === entry.hash)

async function send(functionName, args, value = 0n) {
  const { nonce, fees } = await api(`/api/account?a=${me}`)
  const raw = await account.signTransaction({
    type: 'eip1559', chainId: config.chainId, to: config.contract, nonce, value,
    gas: BigInt(config.gas[functionName]),
    maxFeePerGas: BigInt(fees.maxFeePerGas), maxPriorityFeePerGas: BigInt(fees.maxPriorityFeePerGas),
    data: encodeFunctionData({ abi, functionName, args }),
  })
  const res = await post('/api/tx', { raw })
  if (!res.ok) throw new Error(res.error)
  return res
}

async function act(fn) {
  if (busy) return
  busy = true
  message = null
  render()
  let ok = true
  try { await fn() } catch (e) { message = e.message; ok = false }
  busy = false
  if (ok || view === 'join') view = '' // hatada yazılan tahmin silinmesin
  render()
}

// ------------------------------------------------------------- eylemler

async function join(name) {
  const code = new URLSearchParams(location.search).get('k') ?? store.get('kp.code') ?? ''
  const res = await post('/api/join', { address: me, name, code })
  ticket = res.ticket
  store.set('kp.name', res.name)
  store.set('kp.code', code)
}

async function commit(text) {
  const r = state.round
  if (!/^\d+$/.test(text)) throw new Error('Tam sayı yaz. Örnek: 3200')
  const guess = BigInt(text) * UNIT
  if (guess > BigInt(r.startPrice)) throw new Error(`Tahmin ${lira(r.startPrice)} başlangıç fiyatını geçemez.`)
  const salt = generatePrivateKey() // 32 rastgele bayt
  const hash = keccak256(encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'address' }, { type: 'uint128' }, { type: 'bytes32' }], [BigInt(r.id), me, guess, salt]))
  seals(r.id).push({ guess: String(guess), salt, hash })
  store.set(sealKey(r.id), JSON.stringify(seals(r.id)))
  await send('commit', [BigInt(r.id), hash, ticket.v, ticket.r, ticket.s])
}

const buy = () => send('buy', [BigInt(state.round.id)], BigInt(state.round.price))

/** Satıcı adı ve fiyatları cüzdanıyla imzalar; kontrat başka şartla satış açtırmaz. İmza ücretsizdir. */
async function list() {
  const item = cleanText(draft.item, 60)
  const start = Number(draft.start), floor = Number(draft.floor)
  if (!item) throw new Error('Ürünün adını yaz.')
  if (!draft.image && !draft.photo) throw new Error('Bir fotoğraf ekle. Alıcılar ürünü görmek ister.')
  if (!(start >= 2 && start <= 10_000)) throw new Error('Başlangıç fiyatı 2 ile 10.000 ₺ arasında olmalı.')
  if (!(floor >= 1 && floor < start)) throw new Error('En düşük fiyat, başlangıç fiyatından küçük olmalı.')
  const id = generatePrivateKey() // 32 rastgele bayt
  const hash = keccak256(encodeAbiParameters(
    ['address', 'uint256', 'bytes32', 'address', 'bytes32', 'uint128', 'uint128'].map((type) => ({ type })),
    [config.contract, BigInt(config.chainId), id, me, keccak256(toHex(item)), BigInt(start) * UNIT, BigInt(floor) * UNIT]))
  const signature = await account.signMessage({ message: { raw: hash } })
  await post('/api/list', { id, seller: me, item, about: draft.about, start, floor, signature, image: draft.image, photoOf: draft.image ? null : draft.photoOf })
  draft = null
  await loadMine()
  scrollTo(0, 0)
}
async function unlist(id) {
  await post('/api/unlist', { id, signature: await account.signMessage({ message: `Kaç Para? ilanı geri çek: ${id}` }) })
  await loadMine()
}
async function deliver(name, id) {
  try { await send(name, [BigInt(id)]) } finally { await loadMine() }
}
let loading = false
async function loadMine() {
  own = await api(`/api/mine?a=${me}`, { headers: { 'x-pass': pass } })
}
async function say(id, text) {
  const at = Date.now()
  const signature = await account.signMessage({ message: `Kaç Para? mesaj ${config.contract} ${id} ${at}\n${text}` })
  await post('/api/message', { id, text, at, signature })
  await loadMine()
}
/** Satıcı ve alıcı, uygulamanın başka yerindeyken de önemli değişikliği duysun. */
function refreshMine() {
  if (!ticket || loading || state.rev === own.rev) return
  loading = true
  const old = own
  loadMine().then(() => {
    if (old.rev >= 0) tellNews(old)
    render()
  }).catch(() => {}).finally(() => { loading = false })
}
/** Önceki halle karşılaştırır, değişeni tek cümleyle söyler. */
function tellNews(old) {
  const say = (text, where, seen = false) => {
    $('notice').textContent = text
    $('notice').hidden = seen
    $('notice').onclick = () => { $('notice').hidden = true; openTab(where) }
    clearTimeout(hideNotice)
    hideNotice = setTimeout(() => { $('notice').hidden = true }, 9000)
    beep([660, 880])
    navigator.vibrate?.(120)
  }
  const letter = (now, before, where) => {
    const last = now?.talk?.at(-1)
    if (last && last.from !== me && now.talk.length > (before?.talk?.length ?? 0)) say(`${last.name}: ${last.text}`, where, tab === where) // sohbet zaten açıksa yalnızca ses
  }
  for (const l of own.listings) {
    const b = old.listings.find((x) => x.id === l.id)
    if (!b) continue
    letter(l.sale, b.sale, 'sell')
    if (b.status === l.status) continue
    const text = {
      sirada: `${l.item} onaylandı, sıraya girdi.`, reddedildi: `${l.item} onaylanmadı. Nedenine bak.`, satista: `${l.item} şu an satışta!`,
      teslim: `${l.item} satıldı. Şimdi teslim et.`, sorun: `Alıcı ${l.item} için sorun bildirdi.`, odendi: `${l.item} için paran cüzdanına geçti.`,
      iade: `${l.item} satışı iptal edildi, para alıcıya döndü.`, satilmadi: `${l.item} alıcı bulmadı.`,
    }[l.status]
    if (text) say(text, l.status === 'satista' ? 'play' : 'sell')
  }
  for (const s of own.bought) {
    const b = old.bought.find((x) => x.id === s.id)
    if (!b) continue
    letter(s, b, 'buys')
    if (b.state !== s.state && s.state === 'iade') say(`${s.item} iptal edildi. ${lira(s.price)} cüzdanına döndü.`, 'buys')
    if (b.state !== s.state && s.state === 'odendi') say(`${s.item} satışı tamamlandı, para satıcıya geçti.`, 'buys')
  }
}
let hideNotice
function openTab(name) {
  tab = document.body.dataset.tab = name
  view = ''
  message = null
  scrollTo(0, 0)
  render()
  if (name !== 'play' && !busy) loadMine().then(render).catch(() => {})
}
const minutes = (sale) => `${Math.max(1, Math.round(secondsLeft(state, sale.deliverEnd) / 60))} dakika`

let shownLeft = ''
/** Kalan dakikalar değişince kart yenilenir, ama açık bir "emin misin" sorusu kapanmaz. */
function left(sales) {
  if (!main.querySelector('.actions')) shownLeft = sales.map(minutes).join()
  return shownLeft
}

function autoReveal() {
  const r = state?.round
  if (!ticket || !r || r.phase !== 'acilis' || r.buyer === me || revealing === r.id) return
  const mine = r.entries.find((e) => e.address === me)
  const seal = mySeal(r.id, mine)
  if (!mine || mine.guess || !seal) return
  revealing = r.id
  send('reveal', [BigInt(r.id), BigInt(seal.guess), seal.salt]).catch((e) => {
    message = e.message
    setTimeout(() => { revealing = 0 }, 1200)
  })
}

let celebrated = 0
function celebrate() {
  const r = state?.round
  if (!r || celebrated === r.id) return
  const sold = r.seller === me && r.phase === 'acilis'
  const won = sold || r.entries.some((e) => e.address === me && e.place)
  if (!won && !(r.buyer === me && r.phase === 'acilis')) return
  celebrated = r.id
  navigator.vibrate?.([200, 80, 200, 80, 400])
  beep([523, 659, 784, 1047])
  petals(30)
}

// ------------------------------------------------------------- görünüm

const main = $('main')
function page(name, build, mood = '') {
  if (view !== name) {
    document.body.dataset.mood = mood
    view = name
    const typing = document.activeElement?.dataset?.keep
    main.replaceChildren(...build())
    if (typing) main.querySelector(`[data-keep="${typing}"]`)?.focus() // mesaj yazarken ekran yenilenirse imleç kaybolmasın
  }
}
const note = (text, cls = 'note') => el('p', cls, text)
const tile = (open) => {
  const t = el('div', `tile${open ? ' sealed' : ''}`)
  t.append(tulip())
  return t
}
function deliverButton() {
  const b = el('button', 'primary', 'Ürünü teslim al')
  b.onclick = () => openTab('buys')
  return b
}
/** Alıcı sıradaki ürünleri önceden görür, neyi bekleyeceğine karar verir. */
const queueKey = () => JSON.stringify(state.queue)
function queueView() {
  const box = el('section', 'upcoming')
  if (!state.queue.length) return box
  box.append(el('h2', '', 'Sıradaki ürünler'), ...state.queue.map((q) => {
    const row = el('article', 'card-head')
    if (q.photo) {
      const img = el('img')
      setImageSrc(img, `/api/photo?v=${q.photo}`)
      img.alt = ''
      row.append(img)
    }
    const text = el('div')
    text.append(el('h3', '', q.item), el('p', '', `${q.start.toLocaleString('tr-TR')} ₺ ile başlar`),
      note([q.seller === me ? 'Senin ürünün' : q.sellerName, q.seller === me ? '' : trust(q.sellerSales), q.about].filter(Boolean).join(' · '), 'note small'))
    row.append(text)
    return row
  }))
  return box
}
function scoreView() {
  const box = el('section', 'scores')
  const list = state.leaders.slice(0, 5)
  if (!list.length) return box
  const ol = el('ol')
  ol.append(...list.map((s) => {
    const li = el('li', s.address === me ? 'me' : '')
    li.append(el('b', '', s.name), el('span', '', mon(s.won)))
    return li
  }))
  box.append(el('h2', '', 'Salonun en iyileri'), ol)
  return box
}

function render() {
  if (!config) return
  const error = $('error')
  error.textContent = message ?? ''
  error.hidden = !message
  const buttons = main.querySelectorAll('button')
  buttons.forEach((b) => { b.disabled = busy })

  $('tabs').hidden = !ticket
  if (!ticket) return page('join', joinView)
  renderTabs()
  if (tab === 'sell') return renderSell()
  if (tab === 'buys') {
    return page(`buys${own.balance}${JSON.stringify(own.bought)}${left(own.bought.filter((s) => s.state === 'teslim'))}`, () => [accountStrip(own), ...buyList(own.bought, {
      me, say: (id, text) => act(() => say(id, text)), minutes, play: () => openTab('play'),
      confirm: (id) => act(() => deliver('confirmDelivery', id)), dispute: (id, text) => act(async () => { await say(id, text); await deliver('dispute', id) }),
    })])
  }
  const won = BigInt(state?.players.find((p) => p.address === me)?.won ?? 0)
  $('who').textContent = `${store.get('kp.name') ?? ''}${won ? ` · ${mon(won)} kazandın` : ''}`
  const r = state?.round
  if (!r) {
    return page(`wait${queueKey()}`, () => [tile(false), el('h1', '', 'İçeridesin'), note('İlk ürün açılınca tahmin ekranı burada belirecek. Tahminini mühürleyince lalen açar.'),
      note('Satacak bir şeyin varsa aşağıdan Sat bölümüne geç.'), queueView()])
  }
  if (r.seller === me) return sellerView(r)

  const mine = r.entries.find((e) => e.address === me)
  const seal = mySeal(r.id, mine)
  const guessText = seal ? lira(seal.guess) : null
  const bought = r.buyer === me

  if (r.phase === 'tahmin' && !mine) {
    page(`guess${r.id}${r.image}`, () => guessView(r))
    $('left').textContent = `${secondsLeft(state, r.guessEnd)} sn`
    const button = $('seal')
    button.textContent = busy ? 'Mühürleniyor…' : 'Tahminimi mühürle'
    button.disabled = busy || r.guessEnd - state.block < 3
    return
  }
  if (r.phase === 'tahmin' || r.phase === 'hazir') {
    page(`ready${r.id}${Boolean(mine)}`, () => [
      tile(Boolean(mine)),
      el('p', 'eyebrow', r.item),
      el('h1', '', mine ? 'Tahminin mühürlü' : 'Tahmin kapandı'),
      mine ? el('p', 'big', guessText ?? 'Gizli') : note('Tahmin kaçtı ama açık artırmada ürünü yine de alabilirsin.'),
      el('p', 'count wide', ''),
    ])
    main.querySelector('.count').textContent = `Satış ${secondsLeft(state, r.auctionStart)} sn sonra`
    return
  }
  if (r.phase === 'satis') {
    page(`sale${r.id}`, () => {
      const button = el('button', 'buy')
      button.id = 'buy'
      button.append(el('span', '', 'AL'), el('strong', ''), el('i', 'fall'))
      button.onclick = () => act(buy)
      return [
        el('p', 'eyebrow', r.item), button,
        note(guessText ? `Tahminin ${guessText}. Alırsan bu turda ödül kazanamazsın.` : 'İlk basan alır. Fiyat her blokta düşüyor.'),
      ]
    }, 'sale')
    main.querySelector('.fall').style.transform = `scaleX(${(Number(r.price) - Number(r.floorPrice)) / (Number(r.startPrice) - Number(r.floorPrice))})`
    $('buy').disabled = busy
    $('buy').querySelector('span').textContent = busy ? 'ALINIYOR' : 'AL'
    $('buy').querySelector('strong').textContent = lira(r.price)
    return
  }
  if (r.phase === 'satilmadi' || r.phase === 'sure_doldu') {
    return page(`unsold${r.id}${queueKey()}`, () => [el('p', 'eyebrow', r.item), el('h1', '', 'Alan çıkmadı'), note('Bu tur ödül dağıtılmadı. Sonraki ürünü bekle.'), queueView(), scoreView()])
  }
  const done = r.phase === 'bitti'
  const mood = bought || mine?.place ? 'win' : ''
  const order = bought ? own.bought.find((s) => s.id === r.id)?.state ?? 'teslim' : ''
  page(`end${r.id}${order}${done}${done ? queueKey() : ''}${done ? state.leaders.map((s) => s.won).join() : ''}${bought}${mine?.guess ?? ''}${mine?.place ?? ''}`, () => {
    const out = [el('p', 'eyebrow', `${r.item} · ${lira(r.salePrice)}`)]
    if (order === 'iade') out.push(el('h1', '', 'Satış iptal oldu'), el('p', 'big', lira(r.salePrice)), note('Paranın tamamı cüzdanına geri döndü.'))
    else if (order === 'odendi') out.push(el('h1', '', 'Ürün senin!'), el('p', 'big', lira(r.salePrice)), note('Teslim aldın, para satıcıya geçti.'))
    else if (bought) out.push(el('h1', '', 'Ürün senin!'), el('p', 'big', lira(r.salePrice)), note('Paran kilitli. Ürünü satıcıdan teslim alınca onayla.'), deliverButton())
    else if (mine?.place) out.push(el('h1', '', `${mine.place}. oldun!`), el('p', 'big win', `+${mon(mine.prize)}`), note(`Ödül cüzdanında. Tahminin ${lira(mine.guess)}, fark ${lira(mine.diff)}.`))
    else if (mine?.guess) out.push(el('h1', '', done ? 'Bu sefer olmadı' : 'Tahminin açıldı'), el('p', 'big', lira(mine.guess)), note(`Satış fiyatından ${lira(mine.diff)} uzaktasın.`))
    else if (mine) out.push(el('h1', '', done ? 'Tahminin açılamadı' : 'Tahminin açılıyor…'), note(done ? 'Telefon açılış sırasında bağlı değildi.' : 'Telefonu kapatma.'))
    else out.push(el('h1', '', 'Satıldı'), note(`Alan: ${r.buyerName}`))
    if (done) out.push(queueView(), scoreView())
    return out
  }, mood)
}

function renderTabs() {
  for (const b of $('tabs').children) b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false')
  const r = state?.round
  const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text }
  set('playNow', r?.phase === 'satis' ? lira(r.price) : r?.phase === 'tahmin' ? 'Tahmin açık' : r?.phase === 'hazir' ? 'Başlıyor' : '')
  const selling = own.listings.map((l) => l.status)
  set('sellNow', selling.includes('sorun') ? 'Sorun var' : selling.includes('teslim') ? 'Teslim et' : selling.includes('satista') ? 'Satışta' : selling.includes('sirada') ? 'Sırada' : '')
  set('buysNow', own.bought.some((s) => s.state === 'teslim') ? 'Teslim al' : own.bought.some((s) => s.state === 'sorun') ? 'Sorun var' : '')
}
function renderSell() {
  if (draft) {
    page('sellForm', () => sellForm(draft, {
      submit: () => act(list), cancel: () => { draft = null; openTab('sell') }, fail: (m) => { message = m; render() },
    }))
    $('send').textContent = busy ? 'Gönderiliyor…' : 'Onaya gönder'
    return
  }
  page(`sell${own.balance}${JSON.stringify(own.listings)}${left(own.listings.filter((l) => l.status === 'teslim').map((l) => l.sale))}`, () => [accountStrip(own), ...sellList(own.listings, {
    me, say: (id, text) => act(() => say(id, text)), minutes,
    edit: (l) => act(async () => { await unlist(l.id); draft = draftOf(l) }), watch: () => openTab('play'), unlist: (id) => act(() => unlist(id)), cancel: (id) => act(() => deliver('cancelSale', id)),
    create: () => { draft = emptyDraft(); openTab('sell') }, relist: (l) => { draft = draftOf(l); openTab('sell') },
  })])
}
/** Kendi ürünü satılırken satıcı oynayamaz, ama satışı canlı izler. */
function sellerView(r) {
  const sold = Boolean(r.buyer)
  const unsold = r.phase === 'satilmadi' || r.phase === 'sure_doldu'
  page(`seller${r.id}${sold}${unsold}`, () => {
    const out = [el('p', 'eyebrow', r.item), el('h1', '', sold ? 'Ürünün satıldı!' : unsold ? 'Alan çıkmadı' : 'Ürünün satışta'), el('p', 'big', ''), el('p', 'count wide', '')]
    if (sold || unsold) {
      const go = el('button', 'primary', sold ? 'Teslimata geç' : 'Ürünlerime dön')
      go.onclick = () => openTab('sell')
      out.push(go)
    } else out.push(note('Kendi ürününde tahmin yapamaz ve alamazsın.'))
    return out
  }, sold ? 'win' : '')
  main.querySelector('.big').textContent = lira(sold ? r.salePrice : r.price)
  main.querySelector('.count').textContent = sold ? `Alan: ${r.buyerName}`
    : r.phase === 'tahmin' ? `${r.entries.length} tahmin geldi, ${secondsLeft(state, r.guessEnd)} sn` : r.phase === 'hazir' ? 'Fiyat düşmek üzere' : unsold ? 'Ürün sende kalıyor' : `${r.entries.length} tahmin bekliyor`
}

function joinView() {
  const form = el('form')
  const label = el('label', '', 'Adın')
  const input = el('input')
  input.id = 'name'
  input.maxLength = 18
  input.autocomplete = 'nickname'
  input.value = store.get('kp.name') ?? ''
  label.htmlFor = 'name'
  const button = el('button', 'primary', 'Salona gir')
  form.append(label, input, button)
  form.onsubmit = (e) => {
    e.preventDefault()
    button.textContent = 'Giriliyor…'
    act(() => join(input.value))
  }
  return [tile(true), el('h1', '', 'Bu ürün kaça gider?'), note('Satış fiyatını gizlice tahmin et, en yakın üç kişi ödülü paylaşır. Ya da kendi ürününü satışa koy.'), form]
}

function guessView(r) {
  const form = el('form')
  const label = el('label', '', 'Sence kaç liraya satılır?')
  label.htmlFor = 'guess'
  const input = el('input', 'money')
  input.id = 'guess'
  input.inputMode = 'numeric'
  input.autocomplete = 'off'
  input.placeholder = '0'
  const button = el('button', 'primary', 'Tahminimi mühürle')
  button.id = 'seal'
  const slider = el('input')
  slider.type = 'range'
  slider.ariaLabel = 'Tahmini kaydırarak seç'
  const max = Number(BigInt(r.startPrice) / UNIT)
  slider.max = max
  slider.step = Math.max(1, 10 ** Math.floor(Math.log10(max / 50)))
  slider.value = max / 2
  const digits = () => input.value.replace(/\D/g, '')
  const show = (n) => { input.value = n === '' ? '' : Number(n).toLocaleString('tr-TR') }
  slider.oninput = () => show(slider.value)
  input.oninput = () => {
    if (!/^[\d.\s₺]*$/.test(input.value)) return // harf yazıldıysa uyarı göndermede çıkar
    show(digits())
    slider.value = digits()
  }
  const ends = el('div', 'row ends')
  ends.append(el('span', '', '0 ₺'), el('span', '', lira(r.startPrice)))
  form.append(label, input, slider, ends, button)
  form.onsubmit = (e) => { e.preventDefault(); act(() => commit(input.value.replace(/[.\s₺]/g, ''))) }
  const head = el('div', 'row')
  const left = el('span', 'count')
  left.id = 'left'
  head.append(el('p', 'eyebrow', `Ödül ${mon(r.prize)}`), left)
  const top = [head, el('h1', '', r.item), note([`Satıcı: ${r.sellerName}`, trust(r.sellerSales), r.about].filter(Boolean).join(' · '))]
  if (r.image) {
    const img = el('img', 'photo')
    setImageSrc(img, `/api/photo?v=${r.image}`)
    img.alt = ''
    top.push(img)
  }
  return [...top, form]
}

// ------------------------------------------------------------- başlangıç

try {
  pressable()
  config = await api('/api/config')
  pass = await account.signMessage({ message: `Kaç Para? hesabım: ${config.contract}` })
  const footer = $('chain')
  footer.replaceChildren(el('span', '', `${config.chainName} (${config.chainId}) · Cüzdan ${shortAddress(me)}`))
  if (config.explorer) {
    const link = el('a', 'meta-link', ` · Kontrat ${shortAddress(config.contract)}`)
    link.href = `${config.explorer}/address/${config.contract}`
    link.target = '_blank'
    link.rel = 'noopener'
    footer.append(link)
  }
  addEventListener('pointerdown', unlockSound)
  for (const b of $('tabs').children) b.onclick = () => openTab(b.dataset.tab)
  listen((s) => {
    if (s.contract !== config.contract) return location.reload() // sunucu yeniden kurulmuş
    state = s
    autoReveal()
    celebrate()
    refreshMine()
    render()
  }, (ok) => { $('offline').hidden = ok })
  render()
  const name = store.get('kp.name')
  if (name) act(() => join(name))
} catch (e) {
  $('error').hidden = false
  $('error').textContent = e.message
}
