/** Which Solana network this build uses. Set in .env.production.local; see .env.example. */
const env: Record<string, string | undefined> = import.meta.env ?? {} // undefined when tests run in Node

export const MAINNET = env.VITE_NETWORK === 'mainnet'
export const NETWORK = MAINNET ? 'mainnet' : 'devnet'
export const COIN = MAINNET ? 'SOL' : 'test SOL'
export const DEFAULT_RPC = env.VITE_RPC || (MAINNET ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com')
/** Public devnet allows about 40 sends per 10 s per person. Free mainnet plans allow about 1 a second. */
export const SENDS_PER_SECOND = Number(env.VITE_SENDS_PER_SECOND) || (MAINNET ? 1 : 3.5)
/**
 * Jito passes groups of up to five transactions straight to block producers, for a small tip. Each visitor
 * may send one group a second to each region. Only mainnet has it; without it uploads use the RPC alone.
 */
export const BUNDLE_URLS = MAINNET
  ? ['amsterdam', 'dublin', 'frankfurt', 'london', 'ny', 'slc', 'singapore', 'tokyo'].map((r) => `https://${r}.mainnet.block-engine.jito.wtf/api/v1/bundles`)
  : []
export const BUNDLE_SIZE = 5
export const BUNDLE_TIP = 3000
/** For estimates only, and cautious: one region plus the RPC. */
export const CHUNKS_PER_SECOND = BUNDLE_URLS.length ? BUNDLE_SIZE + SENDS_PER_SECOND : SENDS_PER_SECOND
export const GENESIS = MAINNET
  ? '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
  : 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
