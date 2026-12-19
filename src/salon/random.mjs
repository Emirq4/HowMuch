// Hem Node'da hem tarayıcıda çalışan rastgelelik ve karşılaştırma.
import { toHex } from 'viem'

export const randomHex = (bytes) => toHex(crypto.getRandomValues(new Uint8Array(bytes)))
/** min dahil, max hariç. */
export const randomInt = (min, max) => min + (crypto.getRandomValues(new Uint32Array(1))[0] % (max - min))
/** Süresi, kaçıncı harfte ayrıldıklarını belli etmez. */
export function sameText(a, b) {
  let diff = a.length ^ b.length
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i)
  return diff === 0
}
