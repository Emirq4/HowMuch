// Kontratı derler (build/), bütün ekranları tek klasörde toplar (dist/). Vercel de bunu çalıştırır.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import solc from 'solc'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'build')
fs.mkdirSync(out, { recursive: true })

const input = {
  language: 'Solidity',
  sources: { 'KacPara.sol': { content: fs.readFileSync(path.join(root, 'contracts/KacPara.sol'), 'utf8') } },
  settings: {
    optimizer: { enabled: true, runs: 1000 },
    viaIR: true,
    evmVersion: 'cancun',
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
  },
}
const result = JSON.parse(solc.compile(JSON.stringify(input)))
const errors = (result.errors ?? []).filter((e) => e.severity === 'error')
for (const e of result.errors ?? []) console.log(e.formattedMessage)
if (errors.length) process.exit(1)
const c = result.contracts['KacPara.sol'].KacPara
const creationBytes = c.evm.bytecode.object.length / 2
const runtimeBytes = c.evm.deployedBytecode.object.length / 2
if (runtimeBytes > 24_576) console.warn(`Uyarı: deployed bytecode ${runtimeBytes} bayt (24.576 EVM sınırını aşıyor)`)
fs.writeFileSync(
  path.join(out, 'KacPara.json'),
  JSON.stringify({ abi: c.abi, bytecode: `0x${c.evm.bytecode.object}` }, null, 1),
)

// ---------------------------------------------------------------- ekranlar
const web = path.join(root, 'src/web')
const dist = path.join(root, 'dist')
const assets = path.join(dist, 'assets')
fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(path.join(assets, 'fonts'), { recursive: true })
fs.copyFileSync(path.join(root, 'src/demo/index.html'), path.join(dist, 'index.html'))
fs.copyFileSync(path.join(web, 'lale.svg'), path.join(assets, 'lale.svg'))
for (const page of ['ekran.html', 'telefon.html']) fs.copyFileSync(path.join(web, page), path.join(dist, page))

// Yazı tipleri internetsiz salonda da çalışsın diye projeden sunulur.
for (const name of ['sofia-sans', 'sofia-sans-extra-condensed']) {
  for (const part of ['latin', 'latin-ext']) {
    fs.copyFileSync(
      path.join(root, `node_modules/@fontsource-variable/${name}/files/${name}-${part}-wght-normal.woff2`),
      path.join(assets, `fonts/${name}-${part}.woff2`),
    )
  }
}
await build({
  entryPoints: {
    phone: path.join(web, 'phone.js'), screen: path.join(web, 'screen.js'), style: path.join(web, 'style.css'),
    demo: path.join(root, 'src/demo/demo.js'), worker: path.join(root, 'src/demo/worker.mjs'), 'demo-style': path.join(root, 'src/demo/demo.css'),
  },
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  external: ['/assets/*'],
  outdir: assets,
  logLevel: 'warning',
})
console.log(`Derleme tamam. Kontrat: ${runtimeBytes} bayt runtime / ${creationBytes} bayt creation.`)
