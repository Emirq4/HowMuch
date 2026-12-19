// Statik demo portalı: Web Worker içinde çalışan gerçek EVM'i iki iframe ekranına köprüler.
const $ = (id) => document.getElementById(id)

const PHASE_LABEL = {
  bos: 'Bekliyor',
  tahmin: 'Tahmin açık',
  hazir: 'Satış başlıyor',
  satis: 'Satışta',
  sure_doldu: 'Süre doldu',
  acilis: 'Mühürler açılıyor',
  acilis_bitti: 'Açılış bitti',
  bitti: 'Tur bitti',
  satilmadi: 'Satılmadı',
}

const worker = new Worker('/assets/worker.js', { type: 'module' })
let seq = 0
const pending = new Map()
const subscribers = new Set()
let lastState = null

function sendToWorker(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    worker.postMessage({ id, method, url, body, headers })
  })
}

// Iframe içindeki common.js bu köprüyü bularak HTTP/SSE yerine doğrudan worker'a bağlanır.
window.__SALON_BRIDGE__ = {
  request: (method, url, body, headers) => sendToWorker(method, url, body, headers),
  raw: (url) => sendToWorker('GET', url),
  subscribe(fn) {
    subscribers.add(fn)
    if (lastState) fn(lastState)
    return () => subscribers.delete(fn)
  },
}

function updateStatus(s) {
  const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—')
  $('statusContract').textContent = short(s.contract)
  $('statusBlock').textContent = `#${Number(s.block).toLocaleString('tr-TR')}`
  $('statusPhase').textContent = PHASE_LABEL[s.round?.phase ?? 'bos'] ?? '—'
  $('statusPlayers').textContent = String(s.players.length)
}

worker.onmessage = ({ data }) => {
  if (data.failed) {
    $('statusDot').classList.add('err')
    $('statusText').textContent = 'Demo başlatılamadı'
    $('demoError').hidden = false
    $('demoError').textContent = data.failed
    return
  }
  if (data.ready) {
    $('statusDot').classList.add('ok')
    $('statusText').textContent = 'Tarayıcı içi EVM hazır (~400 ms/blok)'
    $('screenFrame').src = `/ekran.html#${data.ready.pin}`
    $('phoneFrame').src = `/telefon.html?k=${data.ready.room}`
    return
  }
  if (data.state) {
    lastState = data.state
    updateStatus(data.state)
    for (const fn of subscribers) fn(data.state)
    return
  }
  const job = pending.get(data.id)
  if (job) {
    pending.delete(data.id)
    job.resolve(data.response)
  }
}

worker.onerror = (e) => {
  $('statusDot').classList.add('err')
  $('statusText').textContent = 'Worker hatası'
  $('demoError').hidden = false
  $('demoError').textContent = e.message || 'Tarayıcı içi EVM çalıştırılamadı.'
}

// Görünüm seçici: Yan Yana / Salon Ekranı / Telefon
const stage = $('stage')
const buttons = document.querySelectorAll('.view-switch button')
buttons.forEach((btn) => {
  btn.onclick = () => {
    const view = btn.dataset.view
    stage.dataset.view = view
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)))
  }
})
