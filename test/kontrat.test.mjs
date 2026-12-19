import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  createPublicClient, createWalletClient, http, defineChain, encodeAbiParameters, keccak256,
  parseEther, parseSignature, toHex,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { startLocalChain, rpc } from '../src/server/localchain.mjs'

const { abi, bytecode } = JSON.parse(fs.readFileSync(new URL('../build/KacPara.json', import.meta.url)))
const P = { Guess: 1, Ready: 2, Auction: 3, Expired: 4, Reveal: 5, RevealOver: 6, Done: 7, Unsold: 8 }
const START = 1000n, FLOOR = 200n, DROP = 10n, PRIZE = 1_000_000n

let chain, net, pub, host, seller, address, players

const wallet = (key) => createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(net.url) })
const read = (functionName, args = []) => pub.readContract({ address, abi, functionName, args })
const mine = (n) => rpc(net.url, 'hardhat_mine', [toHex(n)])
const phase = () => read('phaseOf', [1n])

async function send(w, functionName, args = [], value = 0n) {
  await pub.simulateContract({ address, abi, functionName, args, value, account: w.account })
  const hash = await w.writeContract({ address, abi, functionName, args, value })
  return pub.waitForTransactionReceipt({ hash })
}
const fails = (p, name) => assert.rejects(p, (e) => {
  assert.match(e.message, new RegExp(name)); return true
})

async function ticket(player) {
  const inner = keccak256(encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }, { type: 'address' }], [address, BigInt(chain.id), player]))
  const { v, r, s } = parseSignature(await host.signMessage({ message: { raw: inner } }))
  return [Number(v), r, s]
}
const salt = keccak256('0x01')
const seal = (player, guess, id = 1n) => keccak256(encodeAbiParameters(
  [{ type: 'uint256' }, { type: 'address' }, { type: 'uint128' }, { type: 'bytes32' }], [id, player, guess, salt]))

async function commit(w, guess) {
  return send(w, 'commit', [1n, seal(w.account.address, guess), ...(await ticket(w.account.address))])
}
const balance = (w) => pub.getBalance({ address: w.account.address })
async function listing(item, start, floor, signer = seller, owner = seller) {
  const id = generatePrivateKey()
  const inner = keccak256(encodeAbiParameters(
    ['address', 'uint256', 'bytes32', 'address', 'bytes32', 'uint128', 'uint128'].map((type) => ({ type })),
    [address, BigInt(chain.id), id, owner.account.address, keccak256(toHex(item)), start, floor]))
  const { v, r, s } = parseSignature(await signer.signMessage({ message: { raw: inner } }))
  return [id, Number(v), r, s]
}
const open = async (over = {}) => send(host, 'createRound',
  ['Kart', seller.account.address, over.start ?? START, over.floor ?? FLOOR, over.drop ?? DROP, 20, 10,
    ...(over.listing ?? await listing('Kart', over.start ?? START, FLOOR))], PRIZE)

async function toAuction() {
  const r = await read('getRound', [1n])
  const now = await pub.getBlockNumber({ cacheTime: 0 })
  await mine(r.auctionStart - now)
  assert.equal(await phase(), P.Auction)
}

before(async () => {
  net = await startLocalChain(8599)
  const id = Number(await rpc(net.url, 'eth_chainId'))
  chain = defineChain({ id, name: 'yerel', nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 }, rpcUrls: { default: { http: [net.url] } } })
  pub = createPublicClient({ chain, transport: http(net.url), pollingInterval: 20, cacheTime: 0 })
})
after(() => net?.stop())

beforeEach(async () => {
  const all = Array.from({ length: 7 }, () => wallet(generatePrivateKey()))
  for (const w of all) await rpc(net.url, 'hardhat_setBalance', [w.account.address, toHex(parseEther('100'))])
  ;[host, seller, ...players] = all
  const hash = await host.deployContract({ abi, bytecode })
  address = (await pub.waitForTransactionReceipt({ hash })).contractAddress
})

test('tam tur: en yakın üç tahmin 50/30/20 paylaşır, satıcı parasını teslimde alır', async () => {
  await open()
  const guesses = [700n, 810n, 795n, 300n]
  for (let i = 0; i < 4; i++) await commit(players[i], guesses[i])
  await toAuction()
  await mine(19)
  const buyer = players[4]
  await send(buyer, 'buy', [1n], START)
  const r = await read('getRound', [1n])
  assert.equal(r.salePrice, 800n) // 20 blok x 10
  const before = await Promise.all(players.slice(0, 4).map((p) => pub.getBalance({ address: p.account.address })))
  const spent = []
  for (let i = 0; i < 4; i++) {
    const rc = await send(players[i], 'reveal', [1n, guesses[i], salt])
    spent.push(rc.gasUsed * rc.effectiveGasPrice)
  }
  await send(host, 'settle', [1n]) // herkes açtı, süre beklenmez
  assert.equal(await phase(), P.Done)
  const won = await Promise.all(players.slice(0, 4).map(async (p, i) =>
    (await pub.getBalance({ address: p.account.address })) - before[i] + spent[i]))
  assert.deepEqual(won, [200_000n, 300_000n, 500_000n, 0n])
  const sellerBefore = await balance(seller)
  assert.equal(await pub.getBalance({ address }), 800n) // para kilitli
  await fails(send(players[0], 'confirmDelivery', [1n]), 'NotAllowed')
  await send(buyer, 'confirmDelivery', [1n])
  assert.equal(await balance(seller) - sellerBefore, 780n)
  assert.equal(await read('credit', [host.account.address]), 20n)
  await fails(send(buyer, 'confirmDelivery', [1n]), 'BadDelivery')
  await fails(send(seller, 'withdraw'), 'NothingToWithdraw')
  assert.equal(await pub.getBalance({ address }), 20n)
  assert.equal(await read('crowdPrice', [1n]), 651n)
})

test('fiyat her blokta düşer, tabanda durur', async () => {
  await open()
  await toAuction()
  assert.equal(await read('currentPrice', [1n]), START)
  await mine(5)
  assert.equal(await read('currentPrice', [1n]), START - 50n)
  await mine(80)
  assert.equal(await read('currentPrice', [1n]), FLOOR)
})

test('fazla ödeme geri döner, eksik ödeme reddedilir, ikinci alış olmaz', async () => {
  await open()
  await toAuction()
  await fails(send(players[0], 'buy', [1n], 5n), 'PriceNotMet')
  const b0 = await pub.getBalance({ address: players[0].account.address })
  const rc = await send(players[0], 'buy', [1n], parseEther('1'))
  const b1 = await pub.getBalance({ address: players[0].account.address })
  const r = await read('getRound', [1n])
  assert.equal(b0 - b1 - rc.gasUsed * rc.effectiveGasPrice, r.salePrice)
  await fails(send(players[1], 'buy', [1n], START), 'WrongPhase')
})

test('alıcı ödül yarışına giremez ve turun erken kapanmasını engellemez', async () => {
  await open()
  await commit(players[0], 990n)
  await commit(players[1], 500n)
  await toAuction()
  await send(players[0], 'buy', [1n], START)
  await fails(send(players[0], 'reveal', [1n, 990n, salt]), 'NotAllowed')
  await fails(send(host, 'settle', [1n]), 'WrongPhase')
  await send(players[1], 'reveal', [1n, 500n, salt])
  await send(host, 'settle', [1n])
  assert.equal((await read('getBest', [1n]))[0].player, players[1].account.address)
})

test('satıcı tahmin edemez ve alamaz', async () => {
  await open()
  await fails(commit(seller, 800n), 'NotAllowed')
  await toAuction()
  await fails(send(seller, 'buy', [1n], START), 'NotAllowed')
})

test('tahmin değiştirilemez, çalınamaz, iki kez açılamaz', async () => {
  await open()
  await commit(players[0], 800n)
  await fails(commit(players[0], 700n), 'AlreadyCommitted')
  await send(players[1], 'commit', [1n, seal(players[0].account.address, 800n), ...(await ticket(players[1].account.address))])
  await toAuction()
  await fails(commit(players[2], 800n), 'WrongPhase')
  await fails(send(players[0], 'reveal', [1n, 800n, salt]), 'WrongPhase')
  await send(players[3], 'buy', [1n], START)
  await fails(send(players[0], 'reveal', [1n, 990n, salt]), 'BadReveal')
  await fails(send(players[1], 'reveal', [1n, 800n, salt]), 'BadReveal')
  await send(players[0], 'reveal', [1n, 800n, salt])
  await fails(send(players[0], 'reveal', [1n, 800n, salt]), 'BadReveal')
})

test('bilet başkasına devredilemez', async () => {
  await open()
  const t = await ticket(players[0].account.address)
  await fails(send(players[1], 'commit', [1n, seal(players[1].account.address, 1n), ...t]), 'BadTicket')
})

test('satılmazsa ödül salona döner ve yeni tur açılabilir', async () => {
  await open()
  await fails(open(), 'WrongPhase')
  await toAuction()
  await mine(200)
  assert.equal(await phase(), P.Expired)
  await fails(send(players[0], 'buy', [1n], START), 'WrongPhase')
  await send(players[0], 'settle', [1n])
  assert.equal(await phase(), P.Unsold)
  assert.equal(await read('credit', [host.account.address]), PRIZE)
  await fails(send(players[0], 'settle', [1n]), 'WrongPhase')
  await open()
  assert.equal(await read('roundCount'), 2n)
})

test('kimse açmazsa ödül salona döner', async () => {
  await open()
  await commit(players[0], 800n)
  await toAuction()
  await send(players[1], 'buy', [1n], START)
  await mine(20)
  await fails(send(players[0], 'reveal', [1n, 800n, salt]), 'WrongPhase')
  const before = await read('credit', [host.account.address])
  await send(host, 'settle', [1n])
  assert.equal(await read('credit', [host.account.address]) - before, PRIZE)
})

test('eşit farkta önce mühürleyen kazanır', async () => {
  await open()
  await commit(players[0], 500n)
  await commit(players[1], 500n)
  await toAuction()
  await send(players[2], 'buy', [1n], START)
  await send(players[1], 'reveal', [1n, 500n, salt])
  await send(players[0], 'reveal', [1n, 500n, salt])
  const b = await read('getBest', [1n])
  assert.equal(b[0].player, players[0].account.address)
  assert.equal(b[1].player, players[1].account.address)
})

test('yalnızca sunucu tur açar; hatalı tur ve dağıtım reddedilir', async () => {
  await fails(send(players[0], 'createRound', ['x', seller.account.address, START, FLOOR, DROP, 20, 10, ...(await listing('x', START, FLOOR))]), 'NotHost')
  await fails(open({ start: FLOOR }), 'BadRound')
  await fails(open({ drop: 0n }), 'BadRound')
  const list = players.slice(0, 3).map((p) => p.account.address)
  await fails(send(host, 'fundMany', [list, 5n], 14n), 'BadAmount')
  const b = await pub.getBalance({ address: list[0] })
  await send(host, 'fundMany', [list, 5n], 15n)
  assert.equal(await pub.getBalance({ address: list[0] }) - b, 5n)
})

test('piyasa fiyatı: şişirilmiş tek satış ve aynı alıcının tekrarı etkisiz kalır', async () => {
  const sell = async (id, buyer, wait) => {
    await open()
    const r = await read('getRound', [id])
    await mine(r.auctionStart - (await pub.getBlockNumber({ cacheTime: 0 })) + BigInt(wait))
    await send(buyer, 'buy', [id], START)
    await send(host, 'settle', [id])
    await send(buyer, 'confirmDelivery', [id])
    return (await read('getRound', [id])).salePrice
  }
  assert.deepEqual(await read('marketPrice', ['Kart']), [0n, 0n])
  const a = await sell(1n, players[0], 50)
  assert.deepEqual(await read('marketPrice', ['Kart']), [a, 1n])
  const b = await sell(2n, players[1], 55)
  await sell(3n, players[2], 0) // şişirilmiş
  assert.deepEqual(await read('marketPrice', ['Kart']), [a, 3n])
  await sell(4n, players[2], 0) // aynı alıcı tekrar
  assert.deepEqual(await read('marketPrice', ['Kart']), [a, 3n])
  await sell(5n, players[3], 60)
  assert.deepEqual(await read('marketPrice', ['Kart']), [(a + b) / 2n, 4n])
  assert.deepEqual(await read('marketPrice', ['Başka']), [0n, 0n])
})

test('ürün yalnızca satıcının imzaladığı şartlarla ve bir kez açılır', async () => {
  const good = await listing('Kart', START, FLOOR)
  await fails(open({ listing: good, floor: 100n }), 'BadListing') // sunucu tabanı düşüremez
  await fails(open({ listing: await listing('Kart', START, FLOOR, players[0]) }), 'BadListing')
  await open({ listing: good })
  await toAuction()
  await mine(200)
  await send(host, 'settle', [1n])
  await fails(open({ listing: good }), 'BadListing')
})

async function sold() {
  await open()
  await toAuction()
  await send(players[0], 'buy', [1n], START)
  return (await read('getRound', [1n])).salePrice
}

test('teslim: satıcı vazgeçerse alıcı tam iade alır, satış piyasa fiyatına girmez', async () => {
  const price = await sold()
  await fails(send(players[1], 'cancelSale', [1n]), 'NotAllowed')
  const before = await balance(players[0])
  await send(seller, 'cancelSale', [1n])
  assert.equal(await balance(players[0]) - before, price)
  await send(host, 'settle', [1n])
  assert.deepEqual(await read('marketPrice', ['Kart']), [0n, 0n])
  await fails(send(players[0], 'confirmDelivery', [1n]), 'BadDelivery')
})

test('teslim: salon yalnızca itirazda karar verir', async () => {
  const price = await sold()
  await fails(send(host, 'resolve', [1n, true]), 'BadDelivery')
  await fails(send(seller, 'dispute', [1n]), 'NotAllowed')
  await send(players[0], 'dispute', [1n])
  await mine(6100)
  await fails(send(seller, 'release', [1n]), 'BadDelivery') // itirazda süre işlemez
  await fails(send(players[0], 'resolve', [1n, false]), 'NotHost')
  const before = await balance(players[0])
  await send(host, 'resolve', [1n, false])
  assert.equal(await balance(players[0]) - before, price)
  await fails(send(host, 'resolve', [1n, true]), 'BadDelivery')
})

test('teslim: alıcı susarsa süre sonunda para satıcıya geçer', async () => {
  const price = await sold()
  await fails(send(players[2], 'release', [1n]), 'BadDelivery')
  await mine(6001)
  await fails(send(players[0], 'dispute', [1n]), 'BadDelivery')
  const before = await balance(seller)
  await send(players[2], 'release', [1n])
  assert.equal(await balance(seller) - before, price - (price * 250n) / 10_000n)
})

test('gaz ölçümü', async () => {
  await open()
  const c = await commit(players[0], 800n)
  await commit(players[1], 700n)
  await toAuction()
  const b = await send(players[2], 'buy', [1n], START)
  const r1 = await send(players[0], 'reveal', [1n, 800n, salt])
  const r2 = await send(players[1], 'reveal', [1n, 700n, salt])
  const s = await send(host, 'settle', [1n])
  const d = await send(players[2], 'confirmDelivery', [1n])
  console.log({ confirm: d.gasUsed, commit: c.gasUsed, buy: b.gasUsed, reveal: [r1.gasUsed, r2.gasUsed], settle: s.gasUsed })
})
