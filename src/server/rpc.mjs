// Zincir bağlantısı: hız sınırına uyar, bir adres yanıt vermezse yedeğe geçer.
import { fallback, http } from 'viem'
import { MONAD_TESTNET, parseRpcUrls } from '../config/monad.mjs'

export const TESTNET_RPCS = MONAD_TESTNET.rpcs
export { parseRpcUrls }

/** Saniyede en çok rps istek gönderir; ekranı besleyen okumalar sıranın önüne geçer. */
export function limitedFetch(rps) {
  const urgent = [], normal = []
  let timer = null
  const next = () => {
    const job = urgent.shift() ?? normal.shift()
    if (!job) { clearInterval(timer); timer = null; return }
    job()
  }
  return (url, init) => new Promise((resolve, reject) => {
    // Süre, istek gerçekten gönderilince başlar; sırada beklemek zaman aşımı sayılmaz.
    const job = () => {
      if (init?.signal?.aborted) return reject(init.signal.reason)
      fetch(url, { ...init, signal: AbortSignal.timeout(6_000) }).then(resolve, reject)
    }
    ;(/eth_call|eth_getLogs|eth_sendRaw/.test(String(init?.body)) ? urgent : normal).push(job)
    if (!timer) { timer = setInterval(next, 1000 / rps); next() }
  })
}

export function remoteTransport(urls, rps) {
  return fallback(
    urls.map((url) => http(url, { fetchFn: limitedFetch(rps), retryCount: 1, retryDelay: 250, timeout: 45_000 })),
    { retryCount: 2 },
  )
}
