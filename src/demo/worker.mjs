// Canlı sitedeki salon: motor, kontrat ve deneme zinciri bu arka plan iş parçacığında çalışır.
// Sayfa (demo.js) mesajla istek gönderir; ekranların animasyonu böylece hiç takılmaz.
import { custom, defineChain, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import artifact from '../../build/KacPara.json'
import { MONAD_TESTNET } from '../config/monad.mjs'
import { createSalon } from '../salon/engine.mjs'
import { createChain } from './chain.mjs'

const PIN = 'deneme', ROOM = 'deneme'
const chain = defineChain({ id: 10_143_000, name: 'Tarayıcındaki deneme ağı', nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 }, rpcUrls: { default: { http: [] } } })

async function open() {
  const hostKey = generatePrivateKey()
  const net = await createChain({ chainId: chain.id, blockMs: 400, rich: { [privateKeyToAccount(hostKey).address]: parseEther('100000') } })
  const salon = await createSalon({
    artifact, chain, transport: custom(net, { retryCount: 0 }), hostKey, local: true, demo: true, pin: PIN, room: ROOM, joinUrl: `/telefon.html?k=${ROOM}`, faucet: MONAD_TESTNET.faucet,
  })
  salon.run()
  const call = async (method, url, body, headers = {}) => salon.respond({ method, url, headers, read: async () => body ?? {} })
  const operator = async (data) => JSON.parse((await call('POST', '/api/operator', data, { 'x-pin': PIN })).body)
  // Ziyaretçi boş bir salona girmesin: oyuncular ve onaylı bir ürün hazır bekler.
  const { waiting } = await operator({ action: 'botListing' })
  await operator({ action: 'review', id: waiting[0].id, ok: true })
  return { salon, call }
}

const ready = open()
ready.then(({ salon }) => {
  salon.subscribe((state) => postMessage({ state }))
  postMessage({ ready: { pin: PIN, room: ROOM } })
}, (e) => postMessage({ failed: e.message }))

addEventListener('message', async ({ data: { id, method, url, body, headers } }) => {
  const { call } = await ready
  postMessage({ id, response: await call(method, url, body, headers) })
})
