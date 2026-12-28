import { Connection } from '@solana/web3.js'
import { GENESIS, MAINNET, NETWORK } from './network.ts'

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export const connect = (url: string) =>
  new Connection(url, { commitment: 'confirmed', disableRetryOnRateLimit: true })

/** Retries rate limits and network drops with backoff. */
export async function retry<T>(fn: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (i + 1 >= attempts) throw e
      await sleep(Math.min(8000, 500 * 2 ** i) + Math.random() * 300)
    }
  }
}

export class WrongNetwork extends Error {}

/** The app signs without asking, so it must only ever talk to the network it was built for. */
export async function assertNetwork(url: string): Promise<void> {
  const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname)
  if (local && !MAINNET) return
  if ((await connect(url).getGenesisHash()) !== GENESIS) throw new WrongNetwork(`That server is not on Solana ${NETWORK}.`)
}
