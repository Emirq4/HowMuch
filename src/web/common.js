export const $ = (id) => document.getElementById(id)

export const UNIT = 10n ** 13n
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 })
export const lira = (wei) => `${number.format(Number(BigInt(wei)) / 1e13)} ₺`
export const mon = (wei) => `${decimal.format(Number(BigInt(wei)) / 1e18)} MON`
export const shortAddress = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '')

/** Statik demo sayfasında (iframe) worker köprüsünü bulur; normal sunucuda null döner. */
function getBridge() {
  try {
    return window.__SALON_BRIDGE__ ?? (window.parent !== window ? window.parent.__SALON_BRIDGE__ : null) ?? null
  } catch {
    return null
  }
}

export function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export async function api(path, options = {}) {
  const bridge = getBridge()
  if (bridge && path.startsWith('/api/')) {
    const body = typeof options.body === 'string' && options.body ? JSON.parse(options.body) : undefined
    const res = await bridge.request(options.method ?? 'GET', path, body, options.headers ?? {})
    const data = JSON.parse(res.body)
    if (res.status < 200 || res.status >= 300) throw new Error(data.error ?? 'Bir şeyler ters gitti.')
    return data
  }
  let res
  try { res = await fetch(path, options) } catch { throw new Error('Sunucuya ulaşılamıyor. Wi-Fi bağlantını kontrol et.') }
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? 'Bir şeyler ters gitti.')
  return data
}
export const post = (path, data, headers = {}) =>
  api(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) })

/** Köprü varsa /api/qr ve /api/photo gibi görselleri worker'dan data URI olarak çözer. */
export async function resolveAsset(path) {
  const bridge = getBridge()
  if (!bridge || !path?.startsWith('/api/')) return path
  const res = await bridge.raw(path)
  if (!res || res.status < 200 || res.status >= 300) return ''
  if (res.base64) return `data:${res.type};base64,${res.body}`
  return `data:${res.type};charset=utf-8,${encodeURIComponent(res.body)}`
}

/** Görsel etiketine (img) yolu güvenli biçimde yükler. */
export function setImageSrc(img, path) {
  if (!img || !path) return
  if (!getBridge() || !path.startsWith('/api/')) {
    img.src = path
    return
  }
  img.dataset.asset = path
  resolveAsset(path).then((src) => {
    if (src && img.dataset.asset === path) img.src = src
  }).catch(() => {})
}

/** Canlı durumu dinler. Bağlantı koparsa tarayıcı kendisi yeniden bağlanır. */
export function listen(onState, onConnection = () => {}) {
  const bridge = getBridge()
  if (bridge) {
    onConnection(true)
    return bridge.subscribe((state) => { onConnection(true); onState(state) })
  }
  const source = new EventSource('/api/events')
  source.onmessage = (e) => { onConnection(true); onState(JSON.parse(e.data)) }
  source.onerror = () => onConnection(false)
  return () => source.close()
}

let audio
/** Tarayıcılar sesi ancak bir dokunuştan sonra açar. */
export function unlockSound() {
  audio ??= new (window.AudioContext ?? window.webkitAudioContext)()
  return audio.resume()
}
export function beep(notes, length = 0.16, volume = 0.2) {
  if (audio?.state !== 'running') return
  notes.forEach((hz, i) => {
    const at = audio.currentTime + i * length
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = hz
    gain.gain.setValueAtTime(volume, at)
    gain.gain.exponentialRampToValueAtTime(0.001, at + length * 1.6)
    osc.connect(gain).connect(audio.destination)
    osc.start(at)
    osc.stop(at + length * 1.7)
  })
}

export const soundOn = () => audio?.state === 'running'
export const muteSound = () => audio?.suspend()

/** Delft çinisi: kapalıyken tomurcuk, tahmin mühürlenince açan lale. */
export function tulip() {
  const box = document.createElement('span')
  box.className = 'tulip'
  box.innerHTML = `<svg viewBox="0 0 60 60" aria-hidden="true">
    <path class="stem" d="M30 56V33M30 52c-9 0-14-5-15-12 8 0 14 4 15 12M30 52c9 0 14-5 15-12-8 0-14 4-15 12"/>
    <path class="petal left" d="M30 35C18 35 14 25 16 11c6 2 12 8 14 24"/>
    <path class="petal right" d="M30 35c12 0 16-10 14-24-6 2-12 8-14 24"/>
    <path class="petal mid" d="M30 36c-8-5-9-18 0-29 9 11 8 24 0 29"/>
  </svg>`
  return box
}
export function petals(count = 46) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const box = el('div', 'petals')
  for (let i = 0; i < count; i++) {
    const p = el('i')
    p.style.cssText = `left:${Math.random() * 100}%;--x:${Math.random() * 30 - 15}vw;--r:${Math.random() * 900 - 450}deg;animation-delay:${Math.random() * 1.6}s;animation-duration:${3 + Math.random() * 2.5}s`
    box.append(p)
  }
  document.body.append(box)
  setTimeout(() => box.remove(), 7500)
}

/** Satıcının geçmişi; salonun kendi ürününde boştur. */
export const trust = (n) => (n == null ? '' : n ? `${n} ürün teslim etti` : 'ilk satışı')

export const cleanText = (s, max) => String(s ?? '').replace(/[\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/** Fotoğrafı küçültür; konum gibi gizli bilgiler de böylece silinir. */
export async function shrink(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Bu fotoğraf açılamadı. JPG veya PNG dene.') })
  const k = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * k))
  canvas.height = Math.max(1, Math.round(bitmap.height * k))
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82)
}

export const secondsLeft = (state, block) => Math.max(0, Math.ceil(((block - state.block) * state.blockMs) / 1000))
