import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  if (env.VITE_NETWORK === 'mainnet' && !env.VITE_RPC) {
    throw new Error('Mainnet needs VITE_RPC in .env.production.local: the public mainnet server blocks websites.')
  }
  return {
    plugins: [react()],
    // @solana/web3.js expects Node globals in the browser.
    define: { global: 'globalThis' },
    resolve: { alias: { buffer: 'buffer/' } },
    optimizeDeps: { include: ['buffer', '@solana/web3.js'] },
    server: { port: 5180 },
  }
})
