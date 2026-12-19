// Yerel ağı başlatır ve hazır olana kadar bekler.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = await res.json()
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result
}

export async function startLocalChain(port) {
  const url = `http://127.0.0.1:${port}`
  const taken = await rpc(url, 'eth_chainId').then(() => true, () => false)
  if (taken) throw new Error(`${port} portunda zaten bir ağ çalışıyor. Önce onu kapat.`)

  const cli = path.join(root, 'node_modules/hardhat/dist/src/cli.js')
  const child = spawn(process.execPath, [cli, 'node', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, HARDHAT_DISABLE_TELEMETRY_PROMPT: 'true' },
  })
  let errors = ''
  child.stderr.on('data', (d) => { errors = (errors + d).slice(-4000) })
  process.on('exit', () => child.kill())

  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`Yerel ağ açılamadı:\n${errors}`)
    const ok = await rpc(url, 'eth_chainId').then(() => true, () => false)
    if (ok) return { url, stop: () => child.kill() }
    await new Promise((r) => setTimeout(r, 250))
  }
  child.kill()
  throw new Error(`Yerel ağ 30 saniyede hazır olmadı:\n${errors}`)
}
