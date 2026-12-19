// Canlı sitedeki deneme: aynı kontrat ve motor, tarayıcı içi zincirde tam bir tur oynar.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { custom, defineChain, encodeFunctionData, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { createChain } from '../src/demo/chain.mjs'
import { createSalon } from '../src/salon/engine.mjs'

const artifact = JSON.parse(fs.readFileSync(new URL('../build/KacPara.json', import.meta.url)))
const chain = defineChain({ id: 10_143_000, name: 'Test', nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 }, rpcUrls: { default: { http: [] } } })
const me = privateKeyToAccount(generatePrivateKey())
let net, salon, state, config

async function call(method, url, body, headers = {}) {
  const out = await salon.respond({ method, url, headers, read: async () => body ?? {} })
  const data = JSON.parse(out.body)
  if (out.status !== 200) throw new Error(data.error)
  return data
}
const operator = (data) => call('POST', '/api/operator', data, { 'x-pin': '1' })
async function until(check, label) {
  for (let i = 0; i < 400; i++) {
    const out = await check()
    if (out) return out
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Zaman aşımı: ${label} (${state?.round?.phase})`)
}
async function send(functionName, args, value = 0n) {
  const { nonce, fees } = await call('GET', `/api/account?a=${me.address}`)
  const raw = await me.signTransaction({
    type: 'eip1559', chainId: chain.id, to: config.contract, nonce, value, gas: BigInt(config.gas[functionName]),
    maxFeePerGas: BigInt(fees.maxFeePerGas), maxPriorityFeePerGas: BigInt(fees.maxPriorityFeePerGas),
    data: encodeFunctionData({ abi: artifact.abi, functionName, args }),
  })
  return call('POST', '/api/tx', { raw })
}

before(async () => {
  const hostKey = generatePrivateKey()
  net = await createChain({ chainId: chain.id, blockMs: 100, rich: { [privateKeyToAccount(hostKey).address]: parseEther('1000') } })
  salon = await createSalon({ artifact, chain, transport: custom(net, { retryCount: 0 }), hostKey, local: true, demo: true, pin: '1', room: 'a', joinUrl: '/telefon?k=a' })
  salon.run()
  salon.subscribe((s) => { state = s })
  config = await call('GET', '/api/config')
})
after(() => { net.stop(); setTimeout(() => process.exit(), 100).unref() })

test('tarayıcı içi zincirde ürün onaylanır, satılır, ödüller dağılır ve para teslimden sonra satıcıya geçer', async () => {
  await call('POST', '/api/join', { address: me.address, name: 'Jüri', code: 'a' })
  const { waiting } = await operator({ action: 'botListing' })
  assert.equal(waiting.length, 1)
  await operator({ action: 'review', id: waiting[0].id, ok: true })
  await operator({ action: 'botsMayBuy', value: false })
  await operator({ action: 'start', listing: waiting[0].id, guessSec: 10, fallSec: 60, prize: 1 })

  await until(() => state.round?.phase === 'satis', 'satış')
  assert.ok(state.round.entries.length >= 5, 'deneme oyuncuları tahmin etti')
  assert.ok(state.round.entries.every((e) => e.guess === null), 'satıştan önce tahminler gizli')
  const id = BigInt(state.round.id)
  assert.ok((await send('buy', [id], BigInt(state.round.price))).ok)

  await until(() => state.round.phase === 'bitti', 'sonuç')
  const prizes = state.round.entries.filter((e) => e.place).sort((a, b) => a.place - b.place).map((e) => BigInt(e.prize))
  assert.deepEqual(prizes, [parseEther('0.5'), parseEther('0.3'), parseEther('0.2')])

  assert.ok((await send('confirmDelivery', [id])).ok)
  const seller = waiting[0].seller
  await until(async () => (await call('GET', `/api/mine?a=${seller}`)).listings[0].status === 'odendi', 'ödeme')
})

test('zincir, kuralı bozan işlemi geri çevirir', async () => {
  const late = await send('buy', [BigInt(state.round.id)], 1n).catch((e) => ({ ok: false, error: e.message }))
  assert.equal(late.ok, false)
})
