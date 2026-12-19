// Hardhat yalnızca yerel deneme ağı ve standart ağ yapılandırması için kullanılır; derlemeyi scripts/build.mjs yapar.
import { defineConfig } from 'hardhat/config'
import { MONAD_TESTNET, parseRpcUrls } from './src/config/monad.mjs'

export default defineConfig({
  solidity: {
    version: '0.8.30',
    settings: {
      optimizer: { enabled: true, runs: 1000 },
      viaIR: true,
      evmVersion: 'cancun',
    },
  },
  networks: {
    monadTestnet: {
      type: 'http',
      chainId: MONAD_TESTNET.chainId,
      url: parseRpcUrls(process.env.RPC_URL)[0],
    },
  },
})
