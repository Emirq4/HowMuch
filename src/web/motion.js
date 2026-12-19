// Arayüzün bütün hareketleri burada (GSAP). Yöntem: github.com/greensock/gsap-skills
// - Yalnızca transform ve saydamlık oynar, sayfa düzeni yeniden hesaplanmaz.
// - Bir hareket bir değişikliği anlatır; aynı içerik yenilenince hareket tekrarlanmaz.
// - "Hareketi azalt" açıksa her şey son haline anında geçer.
import gsap from 'gsap'
import { DrawSVGPlugin } from 'gsap/DrawSVGPlugin'
import { SplitText } from 'gsap/SplitText'

gsap.registerPlugin(DrawSVGPlugin, SplitText)
gsap.defaults({ duration: 0.5, ease: 'power3.out' })

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const CLEAR = 'transform,opacity,visibility'

// ------------------------------------------------------------- genel

/** Yeni gelen parçalar sırayla yerine oturur. */
export function enter(nodes, vars = {}) {
  if (calm() || !nodes || nodes.length === 0) return
  gsap.from(nodes, { y: 22, autoAlpha: 0, duration: 0.45, stagger: 0.05, clearProps: CLEAR, ...vars })
}
/** Değişen sayı veya yazı kısa bir vuruşla fark edilir. */
export function pulse(node, scale = 1.04) {
  if (!calm()) gsap.fromTo(node, { scale }, { scale: 1, duration: 0.3, overwrite: 'auto' })
}
/** Sonuç damga gibi iner. */
export function stamp(node) {
  if (!calm()) gsap.fromTo(node, { scale: 1.7, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.55, ease: 'back.out(1.8)', overwrite: true })
}
/** Yazı harf harf gelir, bitince sayfa eski yalın haline döner. */
export function spell(node) {
  if (calm() || !node.textContent) return
  const split = SplitText.create(node, { type: 'words,chars' })
  gsap.from(split.chars, { yPercent: 70, autoAlpha: 0, rotation: 8, stagger: { amount: 0.35 }, ease: 'back.out(1.7)', onComplete: () => split.revert() })
}
/** Düğmeler basılınca içe çöker, bırakınca yaylanır. */
export function pressable() {
  let held = null
  addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('button:not(:disabled)')
    if (!b || calm()) return
    held = b
    gsap.to(b, { scale: b.offsetWidth > 260 ? 0.98 : 0.94, duration: 0.1, overwrite: 'auto' })
  })
  const release = () => {
    if (held) gsap.to(held, { scale: 1, ease: 'elastic.out(1.1, 0.45)', overwrite: 'auto', clearProps: 'transform' })
    held = null
  }
  for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, release)
}

// ------------------------------------------------------------- lale

const BUD = { left: [20, 0.8, 0.85], right: [-20, 0.8, 0.85], mid: [0, 0.75, 0.9] }
const BLOOM = { left: [-9, 1, 1], right: [9, 1, 1], mid: [0, 1, 1] }
/** Tahmin mühürlenince tomurcuk açar. İlk çizimde hareketsiz yerleşir. */
export function setTulip(tile, open) {
  if (tile.dataset.open === String(open)) return
  const moves = !calm() && tile.dataset.open !== undefined
  tile.dataset.open = open
  for (const [i, name] of ['mid', 'left', 'right'].entries()) {
    const [rotation, scaleX, scaleY] = (open ? BLOOM : BUD)[name]
    gsap.to(tile.querySelector(`.${name}`), { rotation, scaleX, scaleY, svgOrigin: '30 36', duration: moves ? 1.1 : 0, delay: moves ? i * 0.08 : 0, ease: 'elastic.out(1, 0.5)', overwrite: true })
  }
}
/** Açılan mühür kart gibi döner. */
export function turnOver(node) {
  if (!calm()) gsap.from(node, { rotationY: 90, transformPerspective: 500, ease: 'back.out(1.5)', clearProps: 'transform' })
}
/** Kutlama: lale yaprakları salınarak düşer. */
export function petals(count = 46) {
  if (calm() || document.hidden) return
  const box = document.createElement('div')
  box.className = 'petals'
  box.append(...Array.from({ length: count }, () => document.createElement('i')))
  document.body.append(box)
  const drop = gsap.timeline({ onComplete: () => box.remove() })
  for (const leaf of box.children) {
    const at = gsap.utils.random(0, 1.4), time = gsap.utils.random(2.6, 4.6)
    gsap.set(leaf, { x: gsap.utils.random(0, innerWidth), y: -40, rotation: gsap.utils.random(0, 360), scale: gsap.utils.random(0.7, 1.2) })
    drop.to(leaf, { y: innerHeight + 40, rotation: `+=${gsap.utils.random(-540, 540)}`, duration: time, ease: 'power1.in' }, at)
    drop.to(leaf, { x: `+=${gsap.utils.random(-90, 90)}`, duration: time / 3, repeat: 2, yoyo: true, ease: 'sine.inOut' }, at)
  }
}

// ------------------------------------------------------------- telefon

/** Satış çubuğu blok süresince akar; fiyatın kendisi yalnızca blokla değişir. */
export function drain(bar, part, seconds) {
  gsap.to(bar, { scaleX: part, transformOrigin: 'left', duration: calm() ? 0 : seconds, ease: 'none', overwrite: true })
}
/** Bildirim yukarıdan iner. */
export function slideIn(node) {
  node.hidden = false
  if (!calm()) gsap.fromTo(node, { yPercent: -160 }, { yPercent: 0, duration: 0.6, ease: 'back.out(1.5)', overwrite: true })
}
export function slideOut(node) {
  gsap.to(node, { yPercent: -160, duration: calm() ? 0 : 0.35, ease: 'power2.in', overwrite: true, onComplete: () => { node.hidden = true } })
}

// ------------------------------------------------------------- salon ekranı

const dial = { deg: 0 }
let dialTween = null
/** İbre ve yay tek değerden çizilir; ikisi asla ayrılmaz. */
export function turnDial(deg, seconds, paint) {
  dialTween?.kill()
  dialTween = gsap.to(dial, { deg, duration: calm() ? 0 : seconds ?? 0.9, ease: seconds ? 'none' : 'power3.inOut', onUpdate: () => paint(dial.deg) })
}
export function drawTicks(nodes) {
  if (!calm()) gsap.from(nodes, { opacity: 0, duration: 0.3, stagger: { amount: 0.7 }, ease: 'none' })
}
export function popDot(circle) {
  if (!calm()) gsap.from(circle, { attr: { r: 0 }, duration: 0.6, ease: 'back.out(3)' })
}
/** Kürsü üçüncüden birinciye dolar. */
export function podium(rows) {
  if (calm()) return
  gsap.from([...rows].reverse(), { xPercent: 12, autoAlpha: 0, scale: 0.9, duration: 0.6, stagger: 0.32, ease: 'back.out(1.6)', clearProps: CLEAR })
}
export function drawer(node, show) {
  if (calm()) { gsap.set(node, { xPercent: 0 }); node.hidden = !show; return }
  if (show) {
    node.hidden = false
    gsap.fromTo(node, { xPercent: 100 }, { xPercent: 0, overwrite: true })
  } else if (!node.hidden) gsap.to(node, { xPercent: 100, duration: 0.35, ease: 'power2.in', overwrite: true, onComplete: () => { node.hidden = true } })
}
