// Kalabalık salon denemesi: sanal telefonlar gerçek sunucuya bağlanıp tam bir tur oynar.
// Kullanım: npm run yuk -- 100          (yerel ağ)
//           npm run yuk -- 50 --uzak    (testnet koşulları: 100 ms gecikme, saniyede 20 sorgu sınırı)
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeAbiParameters, encodeFunctionData, keccak256, parseEther, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { rpc, startLocalChain } from '../src/server/localchain.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { abi } = JSON.parse(fs.readFileSync(path.join(root, 'build/KacPara.json')))
const COUNT = Math.min(150, Math.max(4, Number(process.argv[2] ?? 100)))
const base = 'http://127.0.0.1:8791'
const PIN = '123456', ROOM = 'deneme'

const REMOTE = process.argv.includes('--uzak')
const env = { ...process.env, PORT: '8791', CHAIN_PORT: '8561', PIN, ROOM }
const traffic = { asked: 0, refused: 0 }
if (REMOTE) {
  const chain = await startLocalChain(8561)
  const key = generatePrivateKey()
  await rpc(chain.url, 'hardhat_setBalance', [privateKeyToAccount(key).address, toHex(parseEther('100'))])
  await rpc(chain.url, 'evm_setAutomine', [false])
  await rpc(chain.url, 'evm_setIntervalMining', [400])
  let recent = []
  http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const now = Date.now()
    recent = recent.filter((t) => now - t < 1000)
    traffic.asked++
    await new Promise((r) => setTimeout(r, 100))
    if (recent.length >= 20) { traffic.refused++; res.writeHead(429); return res.end('Rate limit exceeded') }
    recent.push(now)
    const out = await fetch(chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    res.writeHead(out.status, { 'content-type': 'application/json' })
    res.end(await out.text())
  }).listen(8562, '127.0.0.1')
  Object.assign(env, { RPC_URL: 'http://127.0.0.1:8562', HOST_PRIVATE_KEY: key })
}
const server = spawn(process.execPath, ['src/server/main.mjs', ...(REMOTE ? [] : ['--local'])], {
  cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'],
})
process.on('exit', () => server.kill())
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => { if (`${d}`.includes('hazır')) resolve() })
  server.on('exit', () => reject(new Error('Sunucu açılamadı.')))
})

const call = async (url, data, headers = {}) => {
  const res = await fetch(base + url, data && { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}
const operator = (data) => call('/api/operator', data, { 'x-pin': PIN })
const config = await call('/api/config')

let state
const events = []
async function follow(onState) {
  const ctl = new AbortController()
  events.push(ctl)
  const res = await fetch(`${base}/api/events`, { signal: ctl.signal })
  const decoder = new TextDecoder()
  let rest = ''
  ;(async () => {
    for await (const chunk of res.body) {
      rest += decoder.decode(chunk, { stream: true })
      const parts = rest.split('\n\n')
      rest = parts.pop()
      if (parts.length) onState?.(JSON.parse(parts.at(-1).slice(6)))
    }
  })().catch(() => {})
}
const until = async (test, label) => {
  const end = Date.now() + 90_000
  while (!test(state)) {
    if (Date.now() > end) throw new Error(`Zaman aşımı: ${label}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}
async function send(p, functionName, args, value = 0n) {
  const t = Date.now()
  const { nonce, fees } = await call(`/api/account?a=${p.account.address}`)
  const raw = await p.account.signTransaction({
    type: 'eip1559', chainId: config.chainId, to: config.contract, nonce, value, gas: BigInt(config.gas[functionName]),
    maxFeePerGas: BigInt(fees.maxFeePerGas), maxPriorityFeePerGas: BigInt(fees.maxPriorityFeePerGas),
    data: encodeFunctionData({ abi, functionName, args }),
  })
  const res = await call('/api/tx', { raw })
  return { ok: res.ok, ms: Date.now() - t }
}
const report = (label, list) => {
  const ms = list.filter((r) => r.value).map((r) => r.value.ms ?? r.value).sort((a, b) => a - b)
  const failed = list.filter((r) => r.status === 'rejected' || r.value.ok === false)
  console.log(`${label}: ${list.length - failed.length}/${list.length} başarılı, ortanca ${ms[ms.length >> 1]} ms, en yavaş ${ms.at(-1)} ms`)
  for (const m of new Set(failed.map((f) => f.reason?.message).filter(Boolean))) console.log('  hata:', m)
  return failed.length
}

let bad = 0
await follow((s) => { state = s })
const players = Array.from({ length: COUNT }, (_, i) => ({ account: privateKeyToAccount(generatePrivateKey()), name: `Oyuncu ${i + 1}` }))
bad += report('Salona giriş', await Promise.allSettled(players.map(async (p) => {
  const t = Date.now()
  await follow()
  p.ticket = (await call('/api/join', { address: p.account.address, name: p.name, code: ROOM })).ticket
  return Date.now() - t
})))

await operator({ action: 'start', item: 'Yük denemesi', start: 5000, floor: 500, guessSec: 20, fallSec: 20, prize: 1 })
await until((s) => s.round?.phase === 'tahmin', 'tahmin')
const id = BigInt(state.round.id)
bad += report('Mühürleme', await Promise.allSettled(players.map((p, i) => {
  p.guess = BigInt(1000 + i * 30) * 10n ** 13n
  p.salt = generatePrivateKey()
  const hash = keccak256(encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'address' }, { type: 'uint128' }, { type: 'bytes32' }], [id, p.account.address, p.guess, p.salt]))
  return send(p, 'commit', [id, hash, p.ticket.v, p.ticket.r, p.ticket.s])
})))

await until((s) => s.round.phase === 'satis' && Number(s.round.price) < Number(s.round.startPrice) * 0.7, 'satış')
const price = BigInt(state.round.price)
const buys = await Promise.allSettled(players.map((p) => send(p, 'buy', [id], price)))
const winners = buys.filter((b) => b.value?.ok).length
console.log(`Aynı anda ${COUNT} kişi AL dedi: ${winners} kişi aldı`)
if (winners !== 1) bad++

await until((s) => s.round.phase === 'acilis', 'açılış')
const openers = players.filter((p) => p.account.address !== state.round.buyer)
bad += report('Mühür açma', await Promise.allSettled(openers.map((p) => send(p, 'reveal', [id, p.guess, p.salt]))))
await until((s) => s.round.phase === 'bitti' && s.round.entries.filter((e) => e.prize).length === 3, 'ödül')

const r = state.round
const sale = BigInt(r.salePrice)
const gap = (g) => (g > sale ? g - sale : sale - g)
const expected = openers.map((p) => gap(p.guess)).sort((a, b) => (a < b ? -1 : 1)).slice(0, 3).map(String)
const actual = r.entries.filter((e) => e.prize).sort((a, b) => a.place - b.place)
const right = expected.join() === actual.map((e) => e.diff).join() && actual.reduce((s, e) => s + BigInt(e.prize), 0n) === BigInt(r.prize)
console.log(`Ödüller: ${right ? 'doğru kişilere, eksiksiz' : 'YANLIŞ'}`)
if (!right) bad++
const buyer = players.find((p) => p.account.address === r.buyer)
bad += report('Teslim onayı', await Promise.allSettled([send(buyer, 'confirmDelivery', [id])]))
await until((s) => s.history[0]?.state === 'odendi', 'satıcıya ödeme')
if (REMOTE) console.log(`Ağ sorgusu: ${traffic.asked}, hız sınırına takılan: ${traffic.refused}`)
console.log(bad ? `\n${bad} sorun var.` : '\nSorun yok.')
for (const e of events) e.abort()
server.kill()
process.exit(bad ? 1 : 0)
