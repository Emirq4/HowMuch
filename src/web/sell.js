// Telefondaki "Sat" ve "Aldıklarım" ekranları. İşlemleri phone.js yapar, burada yalnızca görünüm var.
import { api, cleanText, el, lira, mon, setImageSrc, shrink, UNIT } from './common.js'

const note = (text, cls = 'note') => el('p', cls, text)
const tl = (n) => `${Number(n).toLocaleString('tr-TR')} ₺`
/** %2,5 salon payından sonra satıcıya kalan. */
const net = (wei) => lira(BigInt(wei) - (BigInt(wei) * 250n) / 10_000n)

/** Cüzdandaki para, kilitte bekleyen ve satıştan gelen tutar. */
export function accountStrip({ balance, listings, bought }) {
  const dl = el('dl', 'account')
  const sum = (list) => list.reduce((a, s) => a + BigInt(s.price), 0n)
  const sales = listings.map((l) => l.sale).filter(Boolean)
  const locked = sum([...sales, ...bought].filter((s) => s.state === 'teslim' || s.state === 'sorun'))
  const paid = sum(sales.filter((s) => s.state === 'odendi'))
  const add = (name, value) => { const d = el('div'); d.append(el('dt', '', name), el('dd', '', value)); dl.append(d) }
  add('Cüzdanın', balance == null ? '…' : `${lira(balance)} (${mon(balance)})`)
  if (locked) add('Kilitte', lira(locked))
  if (paid) add('Satıştan gelen', net(paid))
  return dl
}

const typed = new Map() // yarım kalan mesajlar ekran yenilenince kaybolmasın
/** Buluşma kodu ve yazışma: alıcıyla satıcı salonda birbirini böyle bulur. */
function meet(s, { me, say }) {
  const box = el('section', 'meet')
  const other = s.buyer === me ? s.sellerName : s.buyerName
  if (s.code) {
    const code = el('p', 'code')
    code.append(el('span', '', 'Buluşma kodu'), el('b', '', s.code))
    box.append(code, note(`${other} aynı kodu görüyor. Kodlar tutuyorsa doğru kişidesin.`, 'note small'))
  }
  box.append(talkList(s, me))
  const form = el('form', 'say')
  const input = el('input')
  Object.assign(input, { placeholder: `${other} için mesaj`, maxLength: 200, autocomplete: 'off', value: typed.get(s.id) ?? '', ariaLabel: `${other} için mesaj` })
  input.dataset.keep = `m${s.id}`
  input.oninput = () => typed.set(s.id, input.value)
  form.append(input, el('button', '', 'Gönder'))
  form.onsubmit = (e) => {
    e.preventDefault()
    const text = cleanText(input.value, 200)
    if (!text) return
    typed.delete(s.id)
    say(s.id, text)
  }
  box.append(form)
  return box
}
function talkList(s, me) {
  const ul = el('ul', 'talk')
  ul.append(...(s.talk ?? []).map((m) => {
    const li = el('li', m.from === me ? 'me' : '')
    li.append(el('b', '', m.from === me ? 'Sen' : m.name), el('span', '', m.text))
    return li
  }))
  return ul
}
/** Salonun karar notu satış bittikten sonra da görünür. */
const verdict = (s) => (s.talk ?? []).filter((m) => m.from === 'salon').map((m) => note(`Salonun notu: ${m.text}`))

const PROBLEMS = ['Satıcıyı bulamıyorum', 'Ürün anlatıldığı gibi değil', 'Ürün bozuk veya eksik', 'Başka bir sorun']
/** Alıcı önce nedenini seçer; neden satıcıya ve salona gider. */
function problem(s, dispute) {
  const box = el('div', 'careful')
  const first = button('Sorun var', 'quiet', () => {
    const select = el('select')
    select.ariaLabel = 'Sorun ne?'
    select.append(...PROBLEMS.map((p) => el('option', '', p)))
    const more = el('input')
    Object.assign(more, { placeholder: 'Kısaca anlat', maxLength: 150, autocomplete: 'off', ariaLabel: 'Kısaca anlat' })
    const row = el('div', 'actions')
    row.append(button('Sorunu bildir', 'primary', () => dispute(s.id, [select.value, cleanText(more.value, 150)].filter(Boolean).join(': '))), button('Geri dön', '', () => box.replaceChildren(first)))
    box.replaceChildren(note('Sorun ne? Para kilitli kalır, kararı salon verir.', 'warn'), select, more, row)
  })
  box.append(first)
  return box
}

export const emptyDraft = () => ({ item: '', about: '', start: '', floor: '', image: null, photoOf: null, photo: null })
export const draftOf = (l) => ({ item: l.item, about: l.about, start: String(l.start), floor: String(l.floor), image: null, photoOf: l.id, photo: l.photo })

function button(text, cls, onClick) {
  const b = el('button', cls, text)
  b.type = 'button'
  b.onclick = onClick
  return b
}
/** Geri alınamayan işlemler için iki adımlı düğme: ilk dokunuş sonucu anlatır, ikincisi yapar. */
function careful(text, warning, yes, cls, fn) {
  const box = el('div', 'careful')
  const first = button(text, cls, () => {
    const row = el('div', 'actions')
    row.append(button(yes, 'primary', fn), button('Geri dön', '', () => box.replaceChildren(first)))
    box.replaceChildren(note(warning, 'warn'), row)
  })
  box.append(first)
  return box
}
function card({ photo, title, price, children }) {
  const c = el('article', 'card')
  const head = el('div', 'card-head')
  if (photo) {
    const img = el('img')
    setImageSrc(img, `/api/photo?v=${photo}`)
    img.alt = ''
    head.append(img)
  }
  const text = el('div')
  text.append(el('h2', '', title))
  if (price) text.append(el('p', 'card-price', price))
  head.append(text)
  c.append(head, ...children)
  return c
}
/** Ürünün yolculuğu: satıcı nerede olduğunu ve sırada ne olduğunu görür. */
function steps(now) {
  const ol = el('ol', 'steps-line')
  ol.append(...['Onay', 'Sıra', 'Satış', 'Teslim', 'Ödeme'].map((name, i) => el('li', i < now ? 'done' : i === now ? 'now' : '', name)))
  return ol
}

function listingCard(l, { me, say, edit, minutes, unlist, cancel, relist, watch }) {
  const manageRow = () => {
    const row = el('div', 'actions')
    row.append(button('Düzenle', '', () => edit(l)), button('Geri çek', '', () => unlist(l.id)))
    return row
  }
  const body = {
    bekliyor: () => [steps(0), note('Salon ürününe bakıyor. Onaylayınca sıraya girer.'), manageRow()],
    sirada: () => [steps(1), note(l.place === 1 ? 'Sıradaki ürün seninki. Ürünü yanında hazır tut.' : `Önünde ${l.place - 1} ürün var.`), note('Düzenlersen yeniden onay gerekir.', 'note small'), manageRow()],
    satista: () => [steps(2), note('Ürünün şu an satışta.'), button('Satışı izle', 'primary', watch)],
    teslim: () => [
      steps(3),
      note(`Alan: ${l.sale.buyerName}. Ürünü ona teslim et ve telefonundan "Teslim aldım" demesini iste. O zaman ${net(l.sale.price)} cüzdanına geçer.`),
      meet(l.sale, { me, say }),
      note(`Para kontratta kilitli. Alıcı ${minutes(l.sale)} içinde ses çıkarmazsa para kendiliğinden sana geçer.`, 'note small'),
      careful('Satışı iptal et', `Ürün sende kalır, ${l.sale.buyerName} parasının tamamını geri alır. Bu geri alınamaz.`, 'İptal et, parayı iade et', 'quiet', () => cancel(l.roundId)),
    ],
    sorun: () => [
      steps(3), note(`${l.sale.buyerName} sorun bildirdi. Aşağıdan cevap yaz, anlaşın ya da kararı salon versin. Para bu sürede kilitli.`, 'warn'),
      meet(l.sale, { me, say }),
      careful('Parayı iade et', `${l.sale.buyerName} parasının tamamını geri alır. Bu geri alınamaz.`, 'İade et', 'quiet', () => cancel(l.roundId)),
    ],
    odendi: () => [steps(5), note(`${net(l.sale.price)} cüzdanında. Alan: ${l.sale.buyerName}.`), ...verdict(l.sale)],
    iade: () => [note('Satış iptal edildi, para alıcıya döndü. Ürün sende.'), ...verdict(l.sale), button('Yeniden koy', '', () => relist(l))],
    satilmadi: () => [note(`${tl(l.floor)} en düşük fiyatına kadar alan çıkmadı. Ürün sende, bir ücret ödemedin. Daha düşük bir fiyatla yeniden deneyebilirsin.`), button('Yeniden koy', '', () => relist(l))],
    reddedildi: () => [note(`Salon onaylamadı${l.reason ? `: ${l.reason}` : '.'}`, 'warn'), button('Düzenle ve yeniden gönder', '', () => relist(l))],
    geri_cekildi: () => [note('Geri çektin.'), button('Yeniden koy', '', () => relist(l))],
  }[l.status]()
  return card({ photo: l.photo, title: l.item, price: l.sale ? `${lira(l.sale.price)} fiyatına satıldı` : `${tl(l.start)} ile başlar, en az ${tl(l.floor)}`, children: body })
}

export function sellList(listings, actions) {
  const out = [button('Ürün koy', 'primary', actions.create)]
  if (!listings.length) {
    const how = el('ol', 'how')
    how.append(...[
      'Ürünün fotoğrafını çek, adını ve fiyatını yaz.',
      'Salon onaylayınca ürünün sıraya girer.',
      'Fiyat yüksekten başlar ve düşer. İlk AL diyen alır.',
      'Alanın parası kilitlenir. Ürünü elden verirsin, o onaylar, para cüzdanına geçer.',
    ].map((t) => el('li', '', t)))
    return [el('h1', '', 'Elindekini sat'), how, note('Koymak ücretsiz. Satılırsa salon %2,5 alır.'), ...out]
  }
  // Yeniden gönderilen ürünün eski, sonuçsuz kartı gizlenir
  const closed = ['geri_cekildi', 'reddedildi', 'satilmadi']
  const shown = listings.filter((l, i) => !closed.includes(l.status) || !listings.slice(0, i).some((n) => n.item === l.item))
  return [...out, ...shown.map((l) => listingCard(l, actions))]
}

export function buyList(bought, { me, say, minutes, confirm, dispute, play }) {
  if (!bought.length) return [el('h1', '', 'Henüz ürün almadın'), note('Satış sırasında AL dediğin ürünler burada durur. Paran, ürünü teslim alana kadar kilitli kalır.'), button('Oyuna dön', 'primary', play)]
  return [el('h1', '', 'Aldıkların'), ...bought.map((s) => {
    const children = {
      teslim: () => [
        note(`${s.sellerName} ile buluş. Ürünü eline alıp kontrol et, sonra onayla.`),
        meet(s, { me, say }),
        careful('Teslim aldım', `${lira(s.price)} satıcıya geçecek. Ürün elindeyse onayla, sonra geri alınamaz.`, 'Elimde, parayı gönder', 'primary', () => confirm(s.id)),
        problem(s, dispute),
        note(`${minutes(s)} içinde bir şey yapmazsan para satıcıya geçer.`, 'note small'),
      ],
      sorun: () => [
        note('Sorunu bildirdin. Para kilitli, salon karar verecek.', 'warn'),
        meet(s, { me, say }),
        careful('Çözüldü, teslim aldım', `${lira(s.price)} satıcıya geçecek. Bu geri alınamaz.`, 'Parayı gönder', '', () => confirm(s.id)),
      ],
      odendi: () => [note('Teslim aldın, para satıcıya geçti.'), ...verdict(s)],
      iade: () => [note(`Satış iptal edildi. ${lira(s.price)} cüzdanına geri döndü.`), ...verdict(s)],
    }[s.state]()
    return card({ photo: s.photo, title: s.item, price: lira(s.price), children })
  })]
}

/** Yazılanlar taslakta durur; sekme değişse de kaybolmaz. */
export function sellForm(draft, { submit, cancel, fail }) {
  const form = el('form', 'sell')
  const field = (label, control, id) => {
    const l = el('label', '', label)
    l.htmlFor = control.id = id
    const box = el('div')
    box.append(l, control)
    return box
  }
  const input = (key, attrs) => {
    const i = el(key === 'about' ? 'textarea' : 'input')
    Object.assign(i, { value: draft[key], autocomplete: 'off', ...attrs })
    return i
  }

  const drop = el('label', 'drop')
  drop.htmlFor = 'photo'
  const img = el('img')
  img.alt = ''
  const dropText = el('span')
  drop.append(img, dropText)
  const file = el('input')
  Object.assign(file, { type: 'file', accept: 'image/*', id: 'photo' })
  const showPhoto = () => {
    const src = draft.image ?? (draft.photo && `/api/photo?v=${draft.photo}`)
    img.hidden = !src
    if (draft.image) img.src = draft.image
    else if (draft.photo) setImageSrc(img, `/api/photo?v=${draft.photo}`)
    dropText.textContent = src ? 'Değiştir' : 'Fotoğraf çek veya seç'
  }
  file.onchange = async () => {
    if (!file.files[0]) return
    fail(null)
    try { draft.image = await shrink(file.files[0]); showPhoto() } catch (e) { fail(e.message) }
  }
  showPhoto()

  const item = input('item', { maxLength: 60, placeholder: 'Nadir Pokémon kartı' })
  const about = input('about', { maxLength: 140, rows: 2, placeholder: 'Durumu nasıl? Kusuru varsa yaz.' })
  const start = input('start', { inputMode: 'numeric', placeholder: '5000' })
  const floor = input('floor', { inputMode: 'numeric', placeholder: '1500' })
  const hint = note('', 'note small')
  const earn = note('', 'earn')
  const send = el('button', 'primary', 'Onaya gönder')
  send.id = 'send'

  const update = () => {
    for (const i of [start, floor]) i.value = i.value.replace(/\D/g, '').slice(0, 5)
    Object.assign(draft, { item: item.value, about: about.value, start: start.value, floor: floor.value })
    const ok = Number(draft.floor) > 0 && Number(draft.start) > Number(draft.floor)
    earn.textContent = ok ? `Satılırsa eline en az ${net(BigInt(draft.floor) * UNIT)}, en çok ${net(BigInt(draft.start) * UNIT)} geçer.` : 'Satılırsa salon %2,5 alır. Satılmazsa bir şey ödemezsin.'
  }
  form.oninput = update
  item.onchange = async () => {
    hint.textContent = ''
    const name = cleanText(item.value, 60)
    if (!name) return
    const m = await api(`/api/market?item=${encodeURIComponent(name)}`).catch(() => null)
    if (m?.count) hint.textContent = `Bu addaki ürünün orta fiyatı ${lira(m.price)} (${m.count} alıcı).`
  }
  update()

  const prices = el('div', 'grid')
  prices.append(field('Başlangıç fiyatı (₺)', start, 'start'), field('En düşük fiyat (₺)', floor, 'floor'))
  form.append(drop, file, field('Ürünün adı', item, 'item'), hint, field('Açıklama', about, 'about'), prices,
    note('Fiyat başlangıçtan düşmeye başlar, en düşük fiyatın altına inmez. Başlangıcı umduğundan yüksek tut.', 'note small'),
    earn, send, button('Vazgeç', 'quiet', cancel))
  form.onsubmit = (e) => { e.preventDefault(); submit() }
  return [el('h1', '', 'Ürününü koy'), form]
}
