// Monad Testnet'e çıkmadan önce ön kontrol. Hiçbir işlem göndermez, para harcamaz.
import fs from 'node:fs'
import { createPublicClient, formatEther, parseEther, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { GAME_ECONOMICS, MONAD_TESTNET, parseRpcUrls } from '../src/config/monad.mjs'
import { remoteTransport } from '../src/server/rpc.mjs'

const urls = parseRpcUrls(process.env.RPC_URL)
const rps = Number(process.env.RPC_RPS ?? MONAD_TESTNET.defaultRpcRps)
const { bytecode } = JSON.parse(fs.readFileSync(new URL('../build/KacPara.json', import.meta.url)))
const pub = createPublicClient({ transport: remoteTransport(urls, rps), cacheTime: 0 })
const mon = (wei) => `${Number(formatEther(wei)).toFixed(3)} MON`
let bad = 0
const line = (ok, text) => { if (!ok) bad++; console.log(`${ok ? '[tamam]' : '[eksik]'} ${text}`) }

const id = await pub.getChainId()
line(id === MONAD_TESTNET.chainId, `Ağ: ${id === MONAD_TESTNET.chainId ? `${MONAD_TESTNET.name} (Chain ID ${id})` : `beklenmeyen ağ (${id})`}`)

const creationBytes = Math.max(0, (bytecode.length - 2) / 2)
line(creationBytes <= 24_576, `Kontrat bytecode boyutu: ${creationBytes.toLocaleString('tr-TR')} bayt (sınır 24.576)`)

// Bakiye yalnızca bu sorgu için varsayılır; böylece cüzdan boşken de denenebilir.
const probe = privateKeyToAccount(generatePrivateKey()).address
const deployGas = await pub.request({
  method: 'eth_estimateGas', params: [{ from: probe, data: bytecode }, 'latest', { [probe]: { balance: toHex(parseEther('100')) } }],
}).then(BigInt, (e) => { console.log('  ', e.shortMessage ?? e.message); return null })
line(deployGas !== null, deployGas ? `Kontrat Monad'da kuruluyor (${deployGas.toLocaleString('tr-TR')} gaz)` : 'Kontrat kurulumu denenemedi')

const { maxFeePerGas } = await pub.estimateFeesPerGas({ chain: undefined })
const turnGas = GAME_ECONOMICS.gasLimits.commit + GAME_ECONOMICS.gasLimits.buy + GAME_ECONOMICS.gasLimits.reveal
const turn = turnGas * maxFeePerGas
line(turn <= GAME_ECONOMICS.gasReserveWei, `Bir oyuncunun tur başına en yüksek gaz gideri: ${mon(turn)} (gasLimit ${turnGas.toLocaleString('tr-TR')}, ayrılan ${mon(GAME_ECONOMICS.gasReserveWei)})`)

// Sunucunun saniyede yaptığı okumaların aynısı, 10 saniye boyunca.
let reads = 0, failed = 0, slow = 0
const first = await pub.getBlockNumber()
const t0 = Date.now()
while (Date.now() - t0 < 10_000) {
  const t = Date.now()
  try {
    await pub.call({ to: probe, data: '0x' })
    await pub.getLogs({ address: probe, fromBlock: first, toBlock: first + 1n })
    reads += 2
  } catch (e) { failed++; if (failed === 1) console.log('  ', e.shortMessage ?? e.message) }
  slow = Math.max(slow, Date.now() - t)
  await new Promise((r) => setTimeout(r, 180))
}
const last = await pub.getBlockNumber()
const blocks = Number(last - first)
const ms = blocks > 0 ? (Date.now() - t0) / blocks : Infinity
line(failed === 0, `Ağ okuması: ${reads} sorgu, ${failed} hata, en yavaş tur ${slow} ms`)
line(ms < 1000, `Blok süresi: yaklaşık ${Number.isFinite(ms) ? Math.round(ms) : '?'} ms (${blocks} blok)`)

const key = process.env.HOST_PRIVATE_KEY ?? ''
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) line(false, `Sunucu cüzdanı yok. Önce "npm run cuzdan" çalıştır, sonra ${MONAD_TESTNET.faucet} üzerinden test MON al.`)
else {
  const address = privateKeyToAccount(key).address
  const balance = await pub.getBalance({ address })
  const fixed = (deployGas ?? 3_000_000n) * maxFeePerGas + parseEther('1')
  const room = balance > fixed ? Number((balance - fixed) / (GAME_ECONOMICS.fundEachWei + parseEther('0.01'))) : 0
  line(room >= 2, `Sunucu cüzdanı ${address}: ${mon(balance)}, yaklaşık ${room} oyuncuya yeter (1 MON ödül ve gaz payı ayrıldı)`)
}
console.log(bad ? `\n${bad} eksik var.` : '\nHazır: npm run testnet')
process.exit(bad ? 1 : 0)
