// Satıcı ilanları ve teslim bekleyen satışlar. Para ve kurallar kontrattadır; burada yalnızca
// ürünün fotoğrafı, açıklaması, salon onayı ve sırası tutulur.
import { randomHex } from './random.mjs'

export const DELIVERY = ['yok', 'teslim', 'sorun', 'odendi', 'iade']
const MAX_WAITING = 3, MAX_OPEN = 40, MAX_KEPT = 80

export class UserError extends Error {}
export const cleanText = (s, max) => String(s ?? '').replace(/[\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

export function createMarket({ store, contract, onChange, codeOf }) {
  let listings = [] // sıra, onay sırasıdır
  let names = {}
  let talks = {} // tur no -> [{ from, text, at }]: alıcı, satıcı ve salonun yazdıkları
  const orders = new Map() // tur no -> { id, r }
  let saving = null

  const saved = store?.load()
  if (saved?.contract === contract) {
    names = saved.names
    talks = saved.talks ?? {}
    listings = saved.listings
  }
  function changed() {
    onChange()
    save()
  }
  function save() {
    if (!store) return
    clearTimeout(saving)
    saving = setTimeout(() => {
      store.save({ contract, names, talks, listings: listings.map((l) => ({ ...l, starting: false })) })
    }, 500)
  }
  const find = (id) => {
    const l = listings.find((x) => x.id === id)
    if (!l) throw new UserError('İlan bulunamadı.')
    return l
  }
  /** Ürünün o anki durumu; satıştan sonrasını zincir belirler. */
  function status(l) {
    if (!l.roundId) return l.status
    const order = orders.get(l.roundId)
    if (order) return DELIVERY[order.r.delivery]
    return l.unsold ? 'satilmadi' : 'satista'
  }
  const open = (l) => ['bekliyor', 'sirada', 'satista', 'teslim', 'sorun'].includes(status(l))
  const queue = () => listings.filter((l) => l.status === 'sirada' && !l.roundId)

  return {
    changed, find, status, queue, orders,
    names: () => names,
    setName(address, name) { if (names[address] !== name) { names[address] = name; save() } },
    add(l) {
      if (listings.some((x) => x.id === l.id)) throw new UserError('Bu ilan zaten gönderilmiş.')
      const waiting = listings.filter((x) => ['bekliyor', 'sirada'].includes(status(x)))
      if (waiting.filter((x) => x.seller === l.seller).length >= MAX_WAITING) throw new UserError(`Aynı anda en çok ${MAX_WAITING} ürün bekletebilirsin.`)
      if (waiting.length >= MAX_OPEN) throw new UserError('Sıra dolu. Biraz sonra yeniden dene.')
      if (l.photoOf) l.photo = listings.find((x) => x.id === l.photoOf && x.seller === l.seller)?.photo ?? null
      delete l.photoOf
      l.version = l.photo ? randomHex(8).slice(2) : null
      listings.push(l)
      while (listings.length > MAX_KEPT) {
        const i = listings.findIndex((x) => !open(x))
        if (i < 0) break
        listings.splice(i, 1)
      }
      changed()
      return l
    },
    review(id, ok, reason) {
      const l = find(id)
      if (l.status !== 'bekliyor') throw new UserError('Bu ilan artık onay beklemiyor.')
      l.status = ok ? 'sirada' : 'reddedildi'
      l.reason = ok ? null : cleanText(reason, 100) || null
      if (ok) listings = [...listings.filter((x) => x !== l), l]
      changed()
    },
    withdraw(id, seller) {
      const l = find(id)
      if (l.seller !== seller) throw new UserError('Bu ilan sana ait değil.')
      if (l.roundId || l.starting || !['bekliyor', 'sirada'].includes(l.status)) throw new UserError('Ürün satışa çıktı, artık geri çekilemez.')
      l.status = 'geri_cekildi'
      changed()
    },
    /** Zincirdeki satış kaydını günceller. Geriden gelen bir okuma durumu geri alamaz. */
    setOrder(id, r) {
      const old = orders.get(id)
      if (old && old.r.delivery >= r.delivery) return false
      orders.set(id, { id, r })
      changed()
      return true
    },
    say(id, from, text, at) {
      const clean = cleanText(text, 200)
      if (!clean) throw new UserError('Bir mesaj yaz.')
      const talk = talks[id] ??= []
      if (talk.some((m) => m.from === from && m.at >= at)) throw new UserError('Bu mesaj zaten gönderildi.')
      if (talk.filter((m) => m.from === from).length >= 30) throw new UserError('Bu satış için mesaj sınırına ulaştın.')
      talk.push({ from, text: clean, at })
      changed()
    },
    /** Satıcının bugüne kadar teslim ettiği ürün sayısı. */
    delivered: (seller) => [...orders.values()].filter(({ r }) => r.seller === seller && r.delivery === 3).length,
    byRound: (id) => listings.find((l) => l.roundId === id),
    photo: (version) => listings.find((l) => l.version === version)?.photo,
    /** secret: buluşma kodu ve mesajlar yalnızca alıcıya, satıcıya ve salona gönderilir. */
    view(l, nameOf, secret = false) {
      const order = orders.get(l.roundId)
      return {
        id: l.id, item: l.item, about: l.about, seller: l.seller, sellerName: nameOf(l.seller), start: l.start, floor: l.floor,
        photo: l.version, status: status(l), reason: l.reason ?? null, place: queue().indexOf(l) + 1, roundId: l.roundId ?? null,
        sale: order ? this.sale(order, nameOf, secret) : null,
      }
    },
    sale({ id, r }, nameOf, secret = false) {
      const l = this.byRound(id)
      return {
        id, item: r.item, price: String(r.salePrice), buyer: r.buyer, buyerName: nameOf(r.buyer), seller: r.seller, sellerName: nameOf(r.seller),
        state: DELIVERY[r.delivery], deliverEnd: Number(r.deliverEnd), photo: l?.version ?? null,
        ...(secret && { code: codeOf(id), talk: (talks[id] ?? []).map((m) => ({ from: m.from, name: m.from === 'salon' ? 'Salon' : nameOf(m.from), text: m.text })) }),
      }
    },
    all: () => listings,
  }
}
