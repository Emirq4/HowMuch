// Yalnızca test için yeni bir sunucu cüzdanı açar. Anahtarı ekrana yazmaz, .env dosyasına koyar.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env')
const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
const existing = /^HOST_PRIVATE_KEY=(0x[0-9a-fA-F]{64})\s*$/m.exec(text)
let key = existing?.[1]
if (!key) {
  if (/^HOST_PRIVATE_KEY=\S/m.test(text)) {
    console.error('.env içinde okunamayan bir HOST_PRIVATE_KEY var. Üzerine yazmadım; önce onu düzelt.')
    process.exit(1)
  }
  key = generatePrivateKey()
  const rest = text.replace(/^HOST_PRIVATE_KEY=[ \t]*\r?\n?/m, '')
  fs.writeFileSync(file, `HOST_PRIVATE_KEY=${key}\n${rest}`, { mode: 0o600 })
}
console.log(`
${existing ? 'Var olan test cüzdanın' : 'Yeni test cüzdanı açıldı'}:

  ${privateKeyToAccount(key).address}

1. https://faucet.monad.xyz adresinden bu adrese test MON iste.
2. Sonra "npm run kontrol" çalıştır.

.env dosyasını kimseyle paylaşma ve GitHub'a yükleme. Bu cüzdana gerçek para gönderme.
`)
