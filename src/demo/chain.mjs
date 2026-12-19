// Tarayıcının içinde çalışan küçük zincir. Kontratın derlenmiş kodu burada gerçek bir EVM'de çalışır;
// yalnızca oyunun kullandığı RPC yöntemleri vardır. Veri sayfa kapanınca silinir.
import { createBlock } from '@ethereumjs/block'
import { createCustomCommon, Hardfork, Mainnet } from '@ethereumjs/common'
import { SimpleStateManager } from '@ethereumjs/statemanager'
import { createTxFromRLP } from '@ethereumjs/tx'
import { bytesToHex, createAccount, createAddressFromString, hexToBytes } from '@ethereumjs/util'
import { createVM, runTx } from '@ethereumjs/vm'

const GAS_LIMIT = 200_000_000n
const BASE_FEE = 10n ** 9n
const hex = (n) => `0x${BigInt(n).toString(16)}`
const ZERO_HASH = `0x${'00'.repeat(32)}`

export async function createChain({ chainId, blockMs, rich }) {
  const common = createCustomCommon({ chainId, name: 'kac-para-deneme' }, Mainnet, { hardfork: Hardfork.Cancun })
  const state = new SimpleStateManager({ common })
  const vm = await createVM({ common, stateManager: state })
  for (const [address, balance] of Object.entries(rich)) await state.putAccount(createAddressFromString(address), createAccount({ balance }))

  let height = 0
  const pending = []
  const receipts = new Map()
  const logs = []
  const header = (n) => ({ number: n, timestamp: Math.floor(Date.now() / 1000), gasLimit: GAS_LIMIT, baseFeePerGas: BASE_FEE })
  let head = createBlock({ header: header(0) }, { common })

  // Durumu aynı anda tek iş değiştirir; okuma da yarım kalmış bir blok görmez.
  let line = Promise.resolve()
  const turn = (job) => { const out = line.then(job); line = out.catch(() => {}); return out }
  const account = async (address) => (await state.getAccount(createAddressFromString(address))) ?? createAccount({})

  async function mine() {
    const block = createBlock({ header: header(height + 1) }, { common })
    for (const { tx, hash } of pending.splice(0)) {
      let result
      try { result = await runTx(vm, { tx, block }) } catch (e) { console.warn('İşlem bloğa girmedi:', e.message); continue }
      const at = { blockNumber: hex(height + 1), blockHash: ZERO_HASH, transactionHash: hash, transactionIndex: '0x0' }
      const own = result.receipt.logs.map(([address, topics, data], i) => ({ ...at, address: bytesToHex(address), topics: topics.map(bytesToHex), data: bytesToHex(data), logIndex: hex(i), removed: false }))
      logs.push(...own)
      receipts.set(hash, {
        ...at, from: tx.getSenderAddress().toString(), to: tx.to?.toString() ?? null, contractAddress: result.createdAddress?.toString() ?? null,
        status: result.execResult.exceptionError ? '0x0' : '0x1', gasUsed: hex(result.totalGasSpent), cumulativeGasUsed: hex(result.totalGasSpent),
        effectiveGasPrice: hex(BASE_FEE), logs: own, logsBloom: `0x${'00'.repeat(256)}`, type: '0x2',
      })
    }
    height++
    head = block
  }

  /** Durumu değiştirmeden çalıştırır. */
  async function simulate({ from, to, data, input, value = '0x0' }) {
    const caller = createAddressFromString(from ?? `0x${'00'.repeat(20)}`)
    await state.checkpoint()
    try {
      const { execResult } = await vm.evm.runCall({
        caller, origin: caller, to: to ? createAddressFromString(to) : undefined, data: hexToBytes(data ?? input ?? '0x'),
        value: BigInt(value), gasLimit: GAS_LIMIT, block: head, skipBalance: !from,
      })
      if (execResult.exceptionError) {
        throw Object.assign(new Error('execution reverted'), { code: 3, data: bytesToHex(execResult.returnValue) })
      }
      return execResult
    } finally { await state.revert() }
  }

  async function send(raw) {
    const bytes = hexToBytes(raw)
    const tx = createTxFromRLP(bytes, { common })
    const from = tx.getSenderAddress().toString()
    const { nonce, balance } = await account(from)
    const waiting = pending.filter((p) => p.from === from)
    if (tx.nonce < nonce) throw new Error('nonce too low')
    if (tx.nonce !== nonce + BigInt(waiting.length)) throw new Error('nonce too high')
    if (balance < waiting.reduce((a, p) => a + p.tx.value, 0n) + tx.value + tx.gasLimit * tx.maxFeePerGas) throw new Error('insufficient funds')
    const hash = bytesToHex(tx.hash())
    pending.push({ tx, hash, from })
    return hash
  }

  const methods = {
    eth_chainId: () => hex(chainId),
    eth_blockNumber: () => hex(height),
    eth_gasPrice: () => hex(BASE_FEE),
    eth_maxPriorityFeePerGas: () => '0x0',
    eth_getBlockByNumber: () => ({ number: hex(height), hash: ZERO_HASH, parentHash: ZERO_HASH, timestamp: hex(head.header.timestamp), gasLimit: hex(GAS_LIMIT), gasUsed: '0x0', baseFeePerGas: hex(BASE_FEE), transactions: [] }),
    eth_getBalance: async (a) => hex((await account(a)).balance),
    eth_getTransactionCount: async (a) => hex((await account(a)).nonce + BigInt(pending.filter((p) => p.from === a.toLowerCase()).length)),
    eth_getCode: async (a) => bytesToHex(await state.getCode(createAddressFromString(a))),
    eth_call: async (call) => bytesToHex((await simulate(call)).returnValue),
    // Çağrının kendi gazına işlem tabanı, veri bedeli ve güvenlik payı eklenir.
    eth_estimateGas: async (call) => hex(((await simulate(call)).executionGasUsed * 3n) / 2n + 60_000n + BigInt((call.data ?? call.input ?? '0x').length) * 8n),
    eth_sendRawTransaction: send,
    eth_getTransactionReceipt: (hash) => receipts.get(hash) ?? null,
    eth_getTransactionByHash: (hash) => (receipts.has(hash) ? { ...receipts.get(hash), hash, nonce: '0x0', value: '0x0', gas: '0x0', input: '0x' } : null),
    eth_getLogs: ({ address, fromBlock, toBlock }) => logs.filter((l) => l.address === address.toLowerCase() && BigInt(l.blockNumber) >= BigInt(fromBlock) && BigInt(l.blockNumber) <= BigInt(toBlock)),
  }
  const request = ({ method, params = [] }) => {
    if (!Object.hasOwn(methods, method)) return Promise.reject(new Error(`${method} bu zincirde yok`))
    return turn(() => methods[method](...params))
  }
  const timer = setInterval(() => turn(mine), blockMs)
  return { request, stop: () => clearInterval(timer) }
}
