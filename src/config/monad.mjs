// Monad Testnet ağ ve oyun ekonomisi parametreleri (tek kaynak / single source of truth).
// Node'a özel modül kullanmaz: sunucu, CLI araçları ve tarayıcı ekranları aynı değerleri paylaşır.

export const MONAD_TESTNET = {
  chainId: 10143,
  mainnetChainId: 143,
  name: 'Monad Testnet',
  currency: { name: 'MON', symbol: 'MON', decimals: 18 },
  // Sağlıklı ve düşük gecikmeli genel uç noktalar önde; biri 429/hata verirse viem fallback sıradakine geçer.
  rpcs: [
    'https://rpc.ankr.com/monad_testnet',
    'https://monad-testnet.drpc.org',
    'https://testnet-rpc.monad.xyz',
    'https://rpc-testnet.monadinfra.com',
  ],
  explorer: 'https://testnet.monadscan.com',
  altExplorer: 'https://testnet.monadexplorer.com',
  faucet: 'https://faucet.monad.xyz',
  blockTimeMs: 400,
  deliveryBlocks: 6000, // ~30-40 dakika (kontrattaki DELIVERY_BLOCKS ile uyumlu)
  defaultRpcRps: 18,
  logChunkBlocks: 100n,
  minLogChunkBlocks: 10n,
  // Asenkron yürütme / reserve balance: 10 MON altı cüzdanın ardışık değer transferleri arasında bekleme.
  reserveBalanceDelayBlocks: 5n,
}

export const GAME_ECONOMICS = {
  unitWei: 10n ** 13n, // 1 oyun ₺ = 0.00001 MON
  maxPriceLira: 10_000,
  feeBps: 250, // %2,5 (kontrattaki FEE_BPS ile uyumlu)
  fundEachWei: 250_000_000_000_000_000n, // 0.25 MON
  gasReserveWei: 120_000_000_000_000_000n, // 0.12 MON
  maxPlayers: 150,
  // Monad işlem ücretini gasUsed yerine gasLimit üzerinden kestiği için sıkı sınırlar kullanılır.
  gasLimits: {
    commit: 200_000n,
    buy: 280_000n,
    reveal: 400_000n,
    confirmDelivery: 320_000n,
    dispute: 120_000n,
    cancelSale: 220_000n,
  },
}

/** Virgülle ayrılmış RPC_URL ortam değişkenini ayrıştırır; boşsa Monad Testnet varsayılanlarını döndürür. */
export function parseRpcUrls(raw) {
  const list = String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return list.length ? list : [...MONAD_TESTNET.rpcs]
}
