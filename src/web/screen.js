import { $, api, beep, el, lira, listen, mon, muteSound, petals, resolveAsset, secondsLeft, setImageSrc, shortAddress, soundOn, tulip, unlockSound } from './common.js'
import { pressable } from './motion.js'
import { manage } from './operator.js'

// ------------------------------------------------------------- mezat saati
// Başlangıç fiyatı tepede; ibre saat yönünde döndükçe fiyat taban fiyata iner.
const SWEEP = 330
const NS = 'http://www.w3.org/2000/svg'
const svg = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
  if (text !== undefined) n.textContent = text
  return n
}
const point = (deg, r) => {
  const a = ((deg - 90) * Math.PI) / 180
  return [200 + Math.cos(a) * r, 200 + Math.sin(a) * r]
}
const clamp = (x) => Math.min(1, Math.max(0, x))

let scale = ''
function drawScale(start, floor) {
  const key = `${start}/${floor}`
  if (key === scale) return
  scale = key
  const nodes = []
  for (let i = 0; i <= 50; i++) {
    const deg = (i / 50) * SWEEP
    const major = i % 5 === 0
    const [x1, y1] = point(deg, 188)
    const [x2, y2] = point(deg, major ? 183 : 185)
    nodes.push(svg('line', { x1, y1, x2, y2, class: major ? 'major' : '' }))
    if (major && start) {
      const [x, y] = point(deg, 166)
      const value = Math.round((start - ((start - floor) * i) / 50) / 1e13)
      nodes.push(svg('text', { x, y }, value.toLocaleString('tr-TR')))
    }
  }
  $('ticks').replaceChildren(...nodes)
}
function setDial(elapsed, mode, ms = 400) {
  const deg = clamp(elapsed) * SWEEP
  $('hand').style.transition = $('arc').style.transition = mode === 'run' ? `all ${Math.min(600, ms)}ms linear` : 'all .5s ease-out'
  $('hand').style.transform = `rotate(${deg}deg)`
  $('arc').style.strokeDasharray = `${SWEEP - deg} 720`
  $('arc').style.strokeDashoffset = -deg
  $('dial').setAttribute('class', mode)
}
function drawGuesses(r, at) {
  $('dots').replaceChildren(...r.entries.filter((e) => e.guess).map((e) => {
    const [cx, cy] = point(at(e.guess) * SWEEP, 116)
    return svg('circle', { cx, cy, r: e.place ? 9 : 6, class: e.place ? 'won' : '' })
  }), ...(r.crowdPrice ? [(() => {
    const deg = at(r.crowdPrice) * SWEEP
    const [x1, y1] = point(deg, 121), [x2, y2] = point(deg, 153)
    return svg('line', { x1, y1, x2, y2, class: 'crowd' })
  })()] : []))
}

// ------------------------------------------------------------- çiniler
const LIMIT = 32
const tiles = new Map()
function people(list) {
  const shown = list.slice(0, LIMIT)
  const keep = new Set(shown.map((p) => p.address))
  for (const [a, t] of tiles) if (!keep.has(a)) { t.node.remove(); tiles.delete(a) }
  shown.forEach((p, i) => {
    let t = tiles.get(p.address)
    if (!t) {
      const node = el('li', 'tile'), name = el('b'), guess = el('span', 'guess')
      node.append(tulip(), guess, name)
      t = { node, name, guess }
      tiles.set(p.address, t)
    }
    t.name.textContent = p.name
    t.guess.textContent = p.guess ?? ''
    t.node.className = `tile ${p.cls ?? ''}`
    if ($('people').children[i] !== t.node) $('people').insertBefore(t.node, $('people').children[i] ?? null)
  })
  $('more').textContent = list.length > LIMIT ? `ve ${list.length - LIMIT} kişi daha` : ''
  fit()
}
/** Çinileri, hepsi boş alana sığacak en büyük boyda dizer. */
function fit() {
  const box = $('people'), n = tiles.size, gap = 8
  if (!n || !box.clientWidth) return
  let size = Math.min(140, box.clientWidth)
  const fits = (t) => Math.ceil(n / Math.floor((box.clientWidth + gap) / (t + gap))) * (t + gap) - gap <= box.clientHeight
  while (size > 36 && !fits(size)) size -= 2
  box.style.gridAutoRows = `${size}px`
  box.style.gridTemplateColumns = `repeat(auto-fill, ${size}px)`
}
new ResizeObserver(fit).observe($('people'))
const rows = (list, build) => list.map((x) => { const li = el('li'); li.append(...build(x)); return li })

// ------------------------------------------------------------- ses
$('sound').onclick = async () => {
  if (soundOn()) await muteSound()
  else { await unlockSound(); beep([660, 880]) }
  $('sound').textContent = soundOn() ? 'Sesi kapat' : 'Sesi aç'
}
$('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
document.onfullscreenchange = () => { $('full').textContent = document.fullscreenElement ? 'Küçült' : 'Tam ekran' }

let heard = {}
function react(r, left) {
  const now = { phase: r.phase, price: r.price, left }
  if (r.phase === 'satis' && now.price !== heard.price) beep([420], 0.05, 0.08)
  else if (r.phase === 'hazir' && left !== heard.left) beep([700], 0.12)
  else if (r.phase === 'acilis' && heard.phase === 'satis') beep([196, 147], 0.5, 0.4)
  else if (r.phase === 'bitti' && heard.phase && heard.phase !== 'bitti') { beep([523, 659, 784, 1047]); petals() }
  heard = now
}

// ------------------------------------------------------------- ekran
pressable()
const config = await api('/api/config')
$('url').textContent = config.joinUrl.replace(/^https?:\/\//, '')
$('chain').textContent = `${config.chainName} (ID ${config.chainId}) · yalnızca test parası`
resolveAsset('/api/qr').then((src) => { if (src) $('qr').src = src }).catch(() => {})
const contractLink = $('contractLink')
contractLink.hidden = false
contractLink.textContent = `Kontrat ${shortAddress(config.contract)}`
if (config.explorer) contractLink.href = `${config.explorer}/address/${config.contract}`
else contractLink.removeAttribute('href')

const text = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value }
function show(label, value, sub) {
  text('label', label)
  text('value', value)
  text('sub', sub)
  $('value').classList.toggle('long', value.length > 6)
}

const MONEY = { teslim: 'Para, ürün teslim edilene kadar kontratta kilitli.', sorun: 'Sorun bildirildi, para kontratta kilitli.', odendi: 'Ürün teslim edildi, para satıcıda.', iade: 'Satış iptal edildi, para alıcıya döndü.' }
let photo = null
let boardKey = ''
function render(s) {
  if (s.contract !== config.contract) return location.reload()
  manage(s)
  const r = s.round
  const p = r?.phase ?? 'bos'
  if (r) react(r, secondsLeft(s, r.auctionStart))
  document.body.dataset.phase = p

  const sold = ['acilis', 'acilis_bitti', 'bitti'].includes(p)
  const unsold = p === 'satilmadi' || p === 'sure_doldu'
  const idle = p === 'bos' || unsold
  text('chain', `${config.chainName} (ID ${config.chainId}) · ~${s.blockMs} ms/blok · test parası`)
  const image = r && !unsold ? r.image : null
  $('photo').hidden = !image
  if (image && image !== photo) { photo = image; setImageSrc($('photo'), `/api/photo?v=${image}`) }
  $('lot').hidden = !r
  $('invite').hidden = !(idle || p === 'tahmin')
  $('result').hidden = !sold
  $('podium').hidden = p !== 'bitti'
  $('people').hidden = $('more').hidden = $('sideTitle').hidden = p === 'bitti' || (idle && (s.history.length > 0 || s.queue.length > 0))
  $('board').hidden = !(p === 'bitti' || idle) || !(s.history.length || s.queue.length)
  $('proof').hidden = !(sold && config.explorer && r.saleTx)
  if (r?.saleTx && config.explorer) $('proof').href = `${config.explorer}/tx/${r.saleTx}`
  text('prize', r ? `Ödül ${mon(r.prize)}` : '')

  const key = JSON.stringify([s.leaders, s.history, s.queue])
  if (key !== boardKey) {
    boardKey = key
    $('leaders').replaceChildren(...(s.leaders.length ? rows(s.leaders.slice(0, 3), (x) => [el('b', '', x.name), el('span', '', mon(x.won))]) : [el('li', '', 'Henüz kazanan yok')]))
    text('rightTitle', s.queue.length ? 'Sıradaki ürünler' : 'Son satışlar')
    $('history').replaceChildren(...(s.queue.length ? rows(s.queue.slice(0, 3), (x) => [el('b', '', x.item), el('span', '', x.sellerName)])
      : rows(s.history.slice(0, 3), (x) => [el('b', '', x.item), el('span', '', x.state === 'iade' ? 'iade edildi' : x.price ? lira(x.price) : 'satılmadı')])))
  }
  if (!r) {
    drawScale(0, 0)
    $('dots').replaceChildren()
    setDial(0, 'rest')
    show('Salon açık', String(s.players.length), s.players.length ? 'oyuncu hazır' : 'ilk oyuncu bekleniyor')
    text('sideTitle', s.players.length ? 'Salondakiler' : '')
    return people(s.players)
  }

  text('lotNo', `${r.id}. ürün`)
  text('item', r.item)
  text('seller', sold ? `${r.sellerName} sattı. ${MONEY[s.history.find((h) => h.id === r.id)?.state] ?? MONEY.teslim}` : `Satıcı: ${r.sellerName}`)
  const [start, floor] = [Number(r.startPrice), Number(r.floorPrice)]
  const at = (wei) => clamp((start - Number(wei)) / (start - floor))
  drawScale(start, floor)
  if (!sold) $('dots').replaceChildren()
  const sealed = new Set(r.entries.map((e) => e.address))
  const entryTiles = () => r.entries.map((e) => ({ address: e.address, name: e.name, cls: 'sealed' }))

  if (p === 'tahmin') {
    setDial((s.block - r.createdBlock) / (r.guessEnd - r.createdBlock), 'guess run', s.blockMs)
    show('Tahminini mühürle', String(secondsLeft(s, r.guessEnd)), 'saniye kaldı')
    text('sideTitle', `${r.entries.length} lale açtı`)
    return people(s.players.map((x) => ({ ...x, cls: sealed.has(x.address) ? 'sealed' : '' })))
  }
  if (p === 'hazir') {
    setDial(0, 'rest')
    show('Parmaklar hazır', String(secondsLeft(s, r.auctionStart)), `${lira(r.startPrice)} ile başlıyor`)
    text('sideTitle', `${r.entries.length} tahmin mühürlendi`)
    return people(entryTiles())
  }
  if (p === 'satis') {
    setDial(at(r.price), 'run', s.blockMs)
    show('İlk basan alır', lira(r.price), `blok ${s.block.toLocaleString('tr-TR')}`)
    text('sideTitle', `${r.entries.length} gizli tahmin bekliyor`)
    return people(entryTiles())
  }
  if (unsold) {
    setDial(1, 'stopped')
    show('Alan çıkmadı', lira(r.floorPrice), 'taban fiyata kadar indi')
    text('sideTitle', 'Salondakiler')
    return people(s.players)
  }

  setDial(at(r.salePrice), 'stopped')
  drawGuesses(r, at)
  show('Satıldı', lira(r.salePrice), r.buyerName)
  text('sale', lira(r.salePrice))
  text('crowd', r.crowdPrice ? lira(r.crowdPrice) : '…')
  $('marketBox').hidden = !(r.market?.count > 1)
  if (r.market?.count > 1) {
    text('marketLabel', `Teslim edilen ${r.market.count} satışın ortası`)
    text('market', lira(r.market.price))
  }
  if (p === 'bitti') {
    const winners = r.entries.filter((e) => e.place).sort((a, b) => a.place - b.place)
    const podiumKey = winners.map((w) => w.address).join()
    if ($('podium').dataset.key !== `${r.id}${podiumKey}`) {
      $('podium').dataset.key = `${r.id}${podiumKey}`
      $('podium').replaceChildren(...rows(winners, (w) => [el('b', '', w.name), el('span', '', lira(w.guess)), el('em', '', `+${mon(w.prize)}`)]))
      if (!winners.length) $('podium').replaceChildren(el('li', 'none', 'Açılan tahmin yok, ödül salona döndü.'))
    }
  } else {
    text('sideTitle', 'Mühürler açılıyor')
    people(r.entries.filter((e) => e.address !== r.buyer).map((e) => ({ address: e.address, name: e.name, guess: e.guess && lira(e.guess), cls: e.guess ? 'open' : 'sealed' })))
  }
}

listen(render, (ok) => document.body.classList.toggle('offline', !ok))
