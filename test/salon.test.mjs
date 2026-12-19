// Satıcının yolu ve sunucunun kapanıp açılması: ilanlar, kilitli para ve alıcının hakkı kaybolmamalı.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicClient, encodeAbiParameters, encodeFunctionData, http, keccak256, parseEther, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { rpc, startLocalChain } from '../src/server/localchain.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { abi } = JSON.parse(fs.readFileSync(path.join(root, 'build/KacPara.json')))
const base = 'http://127.0.0.1:8793'
const PIXEL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=='
const key = generatePrivateKey()
const seller = { account: privateKeyToAccount(generatePrivateKey()), name: 'Satıcı' }
const buyer = { account: privateKeyToAccount(generatePrivateKey()), name: 'Alıcı' }
let chain, server, config, files

async function open() {
  server = spawn(process.execPath, ['src/server/main.mjs'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '8793', PIN: '123456', ROOM: 'deneme', RPC_URL: chain.url, HOST_PRIVATE_KEY: key },
  })
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => { if (`${d}`.includes('hazır')) resolve() })
    server.once('exit', () => reject(new Error('Sunucu açılamadı.')))
  })
  config = await call('/api/config')
}
const close = () => new Promise((r) => { server.removeAllListeners('exit'); server.once('exit', r); server.kill() })
async function call(url, data, headers = {}) {
  const res = await fetch(base + url, data && { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}
const operator = (data) => call('/api/operator', data, { 'x-pin': '123456' })
const mine = async (p, reader = p) => {
  const pass = await reader.account.signMessage({ message: `Kaç Para? hesabım: ${config.contract}` })
  return (await fetch(`${base}/api/mine?a=${p.account.address}`, { headers: { 'x-pass': pass } })).json()
}
async function say(p, id, text) {
  const at = Date.now()
  const signature = await p.account.signMessage({ message: `Kaç Para? mesaj ${config.contract} ${id} ${at}\n${text}` })
  const data = { id, text, at, signature }
  await call('/api/message', data)
  return data
}
async function until(check, label) {
  for (let i = 0; i < 300; i++) {
    const out = await check()
    if (out) return out
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Zaman aşımı: ${label}`)
}
async function send(p, functionName, args, value = 0n) {
  const { nonce, fees } = await call(`/api/account?a=${p.account.address}`)
  const raw = await p.account.signTransaction({
    type: 'eip1559', chainId: config.chainId, to: config.contract, nonce, value, gas: BigInt(config.gas[functionName]),
    maxFeePerGas: BigInt(fees.maxFeePerGas), maxPriorityFeePerGas: BigInt(fees.maxPriorityFeePerGas),
    data: encodeFunctionData({ abi, functionName, args }),
  })
  return call('/api/tx', { raw })
}
async function list(item, start, floor, signedFloor = floor) {
  const id = generatePrivateKey()
  const unit = BigInt(config.unit)
  const hash = keccak256(encodeAbiParameters(
    ['address', 'uint256', 'bytes32', 'address', 'bytes32', 'uint128', 'uint128'].map((type) => ({ type })),
    [config.contract, BigInt(config.chainId), id, seller.account.address, keccak256(toHex(item)), BigInt(start) * unit, BigInt(signedFloor) * unit]))
  const signature = await seller.account.signMessage({ message: { raw: hash } })
  await call('/api/list', { id, seller: seller.account.address, item, about: '', start, floor, signature, image: PIXEL })
  return id
}

before(async () => {
  chain = await startLocalChain(8571)
  await rpc(chain.url, 'hardhat_setBalance', [privateKeyToAccount(key).address, toHex(parseEther('100'))])
  await rpc(chain.url, 'evm_setAutomine', [false])
  await rpc(chain.url, 'evm_setIntervalMining', [200])
  const id = await createPublicClient({ transport: http(chain.url) }).getChainId()
  files = [`build/deployment-${id}.json`, `build/salon-${id}.json`].map((f) => path.join(root, f))
  for (const f of files) fs.rmSync(f, { force: true })
  await open()
  for (const p of [seller, buyer]) await call('/api/join', { address: p.account.address, name: p.name, code: 'deneme' })
})
after(async () => {
  await close()
  for (const f of files) fs.rmSync(f, { force: true })
  chain.stop()
  setTimeout(() => process.exit(), 500).unref()
})

test('satıcının imzalamadığı fiyatla ilan açılamaz', async () => {
  await assert.rejects(list('Sahte fiyat', 900, 100, 500))
})

test('ilan onaysız satışa çıkmaz; sunucu yeniden açılınca ilan ve kilitli satış kaybolmaz', async () => {
  const sold = await list('Kask', 900, 200)
  const waiting = await list('Plak', 500, 100)
  await assert.rejects(operator({ action: 'start', listing: sold, guessSec: 10, fallSec: 60, prize: 0.01 }))
  await operator({ action: 'review', id: sold, ok: true })
  await operator({ action: 'start', listing: sold, guessSec: 10, fallSec: 60, prize: 0.01 })

  const round = BigInt((await until(async () => (await mine(seller)).listings.find((l) => l.id === sold && l.roundId), 'satış')).roundId)
  const pub = createPublicClient({ transport: http(chain.url) })
  const top = BigInt(900) * BigInt(config.unit)
  await until(async () => (await send(buyer, 'buy', [round], top).catch(() => ({}))).ok, 'alım')
  await until(async () => (await mine(buyer)).bought[0]?.state === 'teslim', 'kilitli para')

  // Mesaj ve buluşma kodu yalnızca iki tarafa açıktır
  const sent = await say(buyer, Number(round), 'Nerede buluşalım?')
  await assert.rejects(call('/api/message', sent), /zaten/)
  await assert.rejects(call('/api/message', { ...sent, at: sent.at + 1 }), /ait değil/)
  const stranger = { account: privateKeyToAccount(generatePrivateKey()) }
  await assert.rejects(say(stranger, Number(round), 'Ben alıcıyım'), /ait değil/)
  const peek = (await mine(buyer, stranger)).bought[0]
  assert.equal(peek.code, undefined)
  assert.equal(peek.talk, undefined)
  const code = (await mine(buyer)).bought[0].code
  assert.match(code, /^\d{4}$/)
  assert.ok(BigInt((await mine(buyer)).balance) > 0n)
  await new Promise((r) => setTimeout(r, 900)) // kayıt dosyaya yazılsın

  await close()
  await open()
  const after = await mine(seller)
  assert.equal(after.listings.find((l) => l.id === sold).status, 'teslim')
  assert.equal(after.listings.find((l) => l.id === waiting).status, 'bekliyor')
  assert.ok(after.listings.find((l) => l.id === waiting).photo)
  const bought = (await mine(buyer)).bought[0]
  assert.equal(bought.code, code)
  assert.equal(after.listings.find((l) => l.id === sold).sale.code, code)
  assert.deepEqual(after.listings.find((l) => l.id === sold).sale.talk.map((m) => m.text), ['Nerede buluşalım?'])
  assert.equal(bought.state, 'teslim')
  assert.equal(bought.sellerName, 'Satıcı')

  const old = await pub.getBalance({ address: seller.account.address })
  assert.ok((await send(buyer, 'confirmDelivery', [round])).ok)
  await until(async () => (await mine(seller)).listings.find((l) => l.id === sold).status === 'odendi', 'ödeme')
  await assert.rejects(say(buyer, Number(round), 'Geç mesaj'), /sonuçlandı/)
  const price = BigInt(bought.price)
  assert.equal(await pub.getBalance({ address: seller.account.address }) - old, price - (price * 250n) / 10_000n)
})
