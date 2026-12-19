import { $, api, el, lira, mon, post, setImageSrc, shrink } from './common.js'
import { drawer } from './motion.js'

const SALES = { teslim: 'teslim bekliyor', sorun: 'sorun var', odendi: 'ödendi', iade: 'iade edildi' }
let pin = ''
let busy = false
let open = false // süren tur var mı
let info = null
let photo = null // küçültülmüş fotoğraf

function fail(text) {
  $('error').hidden = !text
  $('error').textContent = text ?? ''
}
async function run(data) {
  if (busy) return false
  busy = true
  refresh()
  fail(null)
  try {
    info = await post('/api/operator', data, { 'x-pin': pin })
    return true
  } catch (e) {
    fail(e.message)
    return false
  } finally {
    busy = false
    refresh()
  }
}
/** Listeyi sessizce yeniler; düğmeleri kilitlemez, ekrandaki hatayı silmez. */
async function look() {
  try { info = await post('/api/operator', { action: 'check' }, { 'x-pin': pin }); refresh() } catch { /* sonraki değişiklikte yeniden denenir */ }
}
function refresh() {
  $('go').disabled = busy || open
  $('go').textContent = busy ? 'Bekle…' : open ? 'Satış sürüyor' : 'Satışı başlat'
  $('bots').disabled = $('botListing').disabled = busy
  const credit = info && info.credit !== '0'
  $('withdraw').disabled = busy || !credit
  $('withdraw').textContent = credit ? `Alacağı çek (${mon(info.credit)})` : 'Çekilecek alacak yok'
  // Sahnedeki tek düğme: sırada ürün varsa başlatır, yoksa ne gerekiyorsa oraya götürür
  const jobs = info ? info.waiting.length + info.disputes.length : 0
  $('toggle').textContent = jobs ? `Yönet (${jobs})` : 'Yönet'
  $('next').hidden = !info || open
  $('next').disabled = busy
  $('next').textContent = busy ? 'Bekle…' : info?.queue.length ? 'Sıradakini başlat' : info?.waiting.length ? 'Ürünü onayla' : jobs ? 'Karar ver' : 'Ürün ekle'
  if (info) { $('balance').textContent = mon(info.hostBalance); lists() }
}

const settings = () => ({ guessSec: $('guessSec').value, fallSec: $('fallSec').value, prize: $('setPrize').value })
let shown = ''
/** Listeler yalnızca içerik değişince yeniden çizilir; yazılan ret nedeni silinmesin. */
function lists() {
  const key = JSON.stringify([info.waiting, info.queue, info.disputes, info.deliveries, open, busy])
  if (key === shown) return
  const reasons = new Map([...document.querySelectorAll('[data-reason]')].map((x) => [x.dataset.reason, x.value]))
  shown = key
  $('waitingBox').hidden = !info.waiting.length
  $('disputeBox').hidden = !info.disputes.length
  $('deliveryBox').hidden = !info.deliveries.length
  $('deliveries').replaceChildren(...info.deliveries.map((s) => {
    const li = el('li')
    li.append(el('b', '', s.item), el('span', '', `${s.sellerName} → ${s.buyerName} · kod ${s.code}`))
    return li
  }))
  const act = (text, data, cls = '', off = busy) => {
    const b = el('button', cls, text)
    b.type = 'button'
    b.disabled = off
    b.onclick = () => { const d = data(); return d.action === 'start' ? start(d) : run(d) }
    return b
  }
  const item = (x, lines, buttons) => {
    const row = el('article', 'lot')
    if (x.photo) {
      const img = el('img')
      setImageSrc(img, `/api/photo?v=${x.photo}`)
      img.alt = ''
      row.append(img)
    }
    const text = el('div')
    text.append(el('h2', '', x.item), ...lines.filter(Boolean).map((t) => el('p', 'note', t)))
    const actions = el('div', 'lot-actions')
    actions.append(...buttons)
    row.append(text, actions)
    return row
  }
  const price = (l) => `${l.sellerName} · ${l.start.toLocaleString('tr-TR')} ₺ ile başlar, en az ${l.floor.toLocaleString('tr-TR')} ₺`
  $('waiting').replaceChildren(...info.waiting.map((l) => {
    const reason = el('input')
    Object.assign(reason, { placeholder: 'Ret nedeni (satıcı görür)', maxLength: 100, value: reasons.get(l.id) ?? '', ariaLabel: 'Ret nedeni' })
    reason.dataset.reason = l.id
    return item(l, [price(l), l.about], [act('Onayla', () => ({ action: 'review', id: l.id, ok: true }), 'go'), reason, act('Reddet', () => ({ action: 'review', id: l.id, ok: false, reason: reason.value }))])
  }))
  $('queue').replaceChildren(...(info.queue.length ? info.queue.map((l, n) => item(l, [price(l), l.about],
    [act(open ? 'Satış sürüyor' : 'Satışı başlat', () => ({ action: 'start', listing: l.id }), n ? '' : 'go', busy || open)]))
    : [el('p', 'note', 'Sırada ürün yok. Oyuncular telefonda Sat bölümünden ürün koyabilir.')]))
  $('disputes').replaceChildren(...info.disputes.map((s) => {
    const why = el('input')
    Object.assign(why, { placeholder: 'Karar notu (iki taraf görür)', maxLength: 200, value: reasons.get(`d${s.id}`) ?? '', ariaLabel: 'Karar notu' })
    why.dataset.reason = `d${s.id}`
    return item(s, [`${lira(s.price)} · Satıcı: ${s.sellerName} · Alıcı: ${s.buyerName} · kod ${s.code}`, ...s.talk.map((m) => `${m.name}: ${m.text}`)],
      [why, act(`Alıcıya iade et (${s.buyerName})`, () => ({ action: 'resolve', id: s.id, toSeller: false, note: why.value })), act(`Satıcıya öde (${s.sellerName})`, () => ({ action: 'resolve', id: s.id, toSeller: true, note: why.value }))])
  }))
}

/** Büyük ekran her yenilendiğinde çağrılır. */
let rev = -1
let last = ''
export function manage(s) {
  const r = s.round
  open = Boolean(r) && r.phase !== 'bitti' && r.phase !== 'satilmadi'
  if (!info) return
  if (!busy && (s.rev !== rev || (r && last !== r.phase && !open))) {
    rev = s.rev
    last = r?.phase ?? ''
    look()
  }
  const key = JSON.stringify(s.history)
  if (key !== salesKey) {
    salesKey = key
    $('sales').replaceChildren(...(s.history.length ? s.history.map((x) => {
      const li = el('li')
      li.append(el('b', '', x.item), el('span', '', x.price ? `${lira(x.price)} · ${x.seller} → ${x.buyer}${SALES[x.state] ? ` · ${SALES[x.state]}` : ''}` : 'satılmadı'))
      return li
    }) : [el('li', 'note', 'Henüz satış yok.')]))
  }
  refresh()
}
let salesKey = ''

function panel(show) {
  drawer($('manage'), show)
  $('toggle').setAttribute('aria-expanded', show)
  if (show) ($('panel').hidden ? $('pin') : $('close')).focus()
  else $('toggle').focus()
}
$('toggle').onclick = () => panel($('manage').hidden)
$('close').onclick = () => panel(false)
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('manage').hidden) panel(false) })

async function start(data) {
  const ok = await run({ action: 'start', ...data, ...settings() })
  panel(!ok) // satış başlayınca sahne açılır, hata varsa panel gösterir
  return ok
}

async function login(value) {
  pin = value.trim()
  if (!(await run({ action: 'check' }))) { sessionStorage.removeItem('pin'); return }
  sessionStorage.setItem('pin', pin)
  $('login').hidden = true
  $('panel').hidden = false
  $('mayBuy').checked = info.botsMayBuy
  const config = await api('/api/config')
  $('joinLink').href = config.joinUrl
  $('trial').hidden = !config.local
  if (!config.local) $('setPrize').value = '0.1'
}

function setPhoto(data) {
  photo = data
  $('preview').hidden = !data
  if (data) $('preview').src = data
  $('dropText').textContent = data ? 'Değiştir' : 'Fotoğraf seç'
}
$('ownPhoto').onchange = async () => {
  const file = $('ownPhoto').files[0]
  fail(null)
  try { setPhoto(file ? await shrink(file) : null) } catch (e) { setPhoto(null); fail(e.message) }
}

$('login').onsubmit = (e) => { e.preventDefault(); login($('pin').value) }
$('own').onsubmit = async (e) => {
  e.preventDefault()
  if (await start({ item: $('ownItem').value, start: $('ownStart').value, floor: $('ownFloor').value, image: photo })) { $('ownPhoto').value = ''; setPhoto(null) }
}
$('next').onclick = () => (info.queue.length ? start({ listing: info.queue[0].id }) : panel(true))
$('botListing').onclick = () => run({ action: 'botListing' })
$('bots').onclick = () => run({ action: 'bots' })
$('mayBuy').onchange = (e) => run({ action: 'botsMayBuy', value: e.target.checked })
$('withdraw').onclick = () => run({ action: 'withdraw' })

// PIN yansıda görünmesin diye adresten silinir; sayfa yenilenirse bu sekmede hatırlanır
const known = location.hash.slice(1) || sessionStorage.getItem('pin')
if (location.hash) history.replaceState(null, '', '/ekran')
if (known) login(known)
