// Salon sunucusu: motoru Monad Testnet'e veya yerel ağa bağlar, ekranları ve telefonları ağa açar.
// Kullanım: node src/server/main.mjs [--local] [--lan]
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicClient, defineChain, http as httpTransport, keccak256, parseEther, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { MONAD_TESTNET, parseRpcUrls } from '../config/monad.mjs'
import { createSalon } from '../salon/engine.mjs'
import { UserError } from '../salon/market.mjs'
import { rpc, startLocalChain } from './localchain.mjs'
import { remoteTransport } from './rpc.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const LOCAL = process.argv.includes('--local')
const LAN = process.argv.includes('--lan')
const PORT = Number(process.env.PORT ?? 8787)
const PIN = process.env.PIN ?? String(crypto.randomInt(100000, 1000000))
const ROOM = process.env.ROOM ?? crypto.randomBytes(3).toString('hex')
const artifact = JSON.parse(fs.readFileSync(path.join(root, 'build/KacPara.json')))

// ---------------------------------------------------------------- zincir

const hostKey = LOCAL ? generatePrivateKey() : process.env.HOST_PRIVATE_KEY ?? ''
if (!/^0x[0-9a-fA-F]{64}$/.test(hostKey)) {
  console.error('Sunucu cüzdanı yok. Önce "npm run cuzdan" çalıştır.')
  process.exit(1)
}
const hostAddress = privateKeyToAccount(hostKey).address
const localUrl = LOCAL ? (await startLocalChain(Number(process.env.CHAIN_PORT ?? 8546))).url : null
const rpcUrls = LOCAL ? [localUrl] : parseRpcUrls(process.env.RPC_URL)
const transport = LOCAL ? httpTransport(localUrl) : remoteTransport(rpcUrls, Number(process.env.RPC_RPS ?? MONAD_TESTNET.defaultRpcRps))
const probe = createPublicClient({ transport })
const chainId = await probe.getChainId()
if (!LOCAL && chainId === MONAD_TESTNET.mainnetChainId) throw new Error('Bu prototip denetlenmedi; Monad ana ağında çalışmaz.')
const chain = defineChain({
  id: chainId,
  name: LOCAL ? 'Yerel deneme ağı' : MONAD_TESTNET.name,
  nativeCurrency: MONAD_TESTNET.currency,
  rpcUrls: { default: { http: rpcUrls } },
})
if (LOCAL) await rpc(localUrl, 'hardhat_setBalance', [hostAddress, toHex(parseEther('100000'))])

// ---------------------------------------------------------------- kayıt (yalnızca testnet)

const deployFile = path.join(root, `build/deployment-${chainId}.json`)
const salonFile = path.join(root, `build/salon-${chainId}.json`)
const code = keccak256(artifact.bytecode)

/** Aynı cüzdan ve aynı kodla daha önce kurulan kontrat yeniden kullanılır. */
async function savedContract() {
  if (LOCAL || !fs.existsSync(deployFile)) return undefined
  const saved = JSON.parse(fs.readFileSync(deployFile))
  if (saved.host !== hostAddress || saved.code !== code) return undefined
  return (await probe.getCode({ address: saved.contract })) ? saved.contract : undefined
}
async function onReady(contract) {
  if (!LOCAL) return fs.writeFileSync(deployFile, JSON.stringify({ contract, host: hostAddress, code }, null, 1))
  await rpc(localUrl, 'evm_setAutomine', [false])
  await rpc(localUrl, 'evm_setIntervalMining', [400])
}
const store = LOCAL ? null : {
  load: () => (fs.existsSync(salonFile) ? JSON.parse(fs.readFileSync(salonFile)) : null),
  save: (data) => fs.writeFile(salonFile, JSON.stringify(data), (e) => { if (e) console.error('İlanlar kaydedilemedi:', e.message) }),
}

// ---------------------------------------------------------------- adresler

function lanAddress() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.map((i) => ({ name, ...i })))
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
  const real = all.filter((i) => !/vethernet|virtual|vmware|wsl|docker|vpn|tailscale|zerotier/i.test(i.name))
  return (real[0] ?? all[0])?.address
}
const publicUrl = process.env.PUBLIC_URL ?? `http://${(LAN && lanAddress()) || 'localhost'}:${PORT}`
const joinUrl = `${publicUrl}/?k=${ROOM}`

const salon = await createSalon({
  artifact, chain, transport, hostKey, local: LOCAL, deployed: await savedContract(), onReady, store,
  pin: PIN, room: ROOM, joinUrl,
  explorer: chainId === MONAD_TESTNET.chainId ? MONAD_TESTNET.explorer : null,
  faucet: chainId === MONAD_TESTNET.chainId ? MONAD_TESTNET.faucet : null,
})

// ---------------------------------------------------------------- http

const PAGES = {
  '/': 'telefon.html',
  '/telefon': 'telefon.html',
  '/telefon.html': 'telefon.html',
  '/ekran': 'ekran.html',
  '/ekran.html': 'ekran.html',
  '/yonet': 'ekran.html',
  '/demo': 'index.html',
  '/index.html': 'index.html',
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
// Yalnızca açılışta listelenen dosyalar sunulur; adresle başka dosyaya ulaşılamaz.
const files = new Map(Object.entries(PAGES))
for (const f of fs.readdirSync(path.join(root, 'dist/assets'), { recursive: true })) {
  const name = `assets/${f.replaceAll('\\', '/')}`
  if (TYPES[path.extname(name)]) files.set(`/${name}`, name)
}

async function readBody(req, limit = 20_000) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > limit) throw new UserError('İstek çok büyük.')
  }
  try { return JSON.parse(text || '{}') } catch { throw new UserError('İstek okunamadı.') }
}

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x')
  if (req.method === 'GET' && files.has(pathname)) {
    const file = files.get(pathname)
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' })
    return res.end(fs.readFileSync(path.join(root, 'dist', file)))
  }
  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    req.on('close', salon.subscribe((state) => res.write(`data: ${JSON.stringify(state)}\n\n`)))
    return
  }
  const out = await salon.respond({ method: req.method, url: req.url, headers: req.headers, read: (limit) => readBody(req, limit) })
  res.writeHead(out.status, { 'content-type': out.type, 'cache-control': out.cache ?? 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(out.base64 ? Buffer.from(out.body, 'base64') : out.body)
}).listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`
Kaç Para? hazır  (${chain.name}, Chain ID ${chainId})
  Kontrat      ${salon.contract}
  Salon ekranı http://localhost:${PORT}/ekran#${PIN}
  Telefonlar   ${joinUrl}
  Demo portal  http://localhost:${PORT}/demo
`)
})
salon.run()
