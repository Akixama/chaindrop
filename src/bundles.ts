/**
 * The fast lane: groups of chunks sent through Jito. A group lands whole or not at all. Retries re-send the
 * same signed transactions, and Solana accepts each one only once, so nobody pays twice. Groups that keep
 * missing are handed back to the RPC, and if none land the fast lane closes.
 */
import { PublicKey } from '@solana/web3.js'
import { BUNDLE_TIP } from './network.ts'
import { toBase64, type Tip } from './protocol.ts'
import { sleep } from './rpc.ts'
import type { Sent } from './upload.ts'

const TIP_ACCOUNTS = [
  '96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5', 'HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe',
  'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY', 'ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49',
  'DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh', 'ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt',
  'DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL', '3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT',
]
const EVERY = 1050 // Jito allows one group a second per region
const RETRY_AFTER = 3000
const TRIES = 4
const BLOCKED_AFTER = 4

type Group = { txs: Sent[]; tries: number; next: number }

export function createBundles({ urls, pending, take }: {
  urls: string[]
  pending: (s: Sent) => boolean
  /** Signs the next few chunks. The first one carries the tip. */
  take: (tip: Tip) => Promise<Sent[]>
}) {
  const groups = new Set<Group>()
  const missed: Sent[] = []
  let open = urls.length > 0
  let proven = false
  let misses = 0
  let lanes = urls.length
  let count = 0

  const giveUp = (g: Group) => {
    groups.delete(g)
    missed.push(...g.txs)
  }
  const close = () => {
    open = false
    for (const g of groups) giveUp(g)
  }

  const next = async (): Promise<Group | undefined> => {
    for (const g of groups) {
      if (!g.txs.every(pending)) groups.delete(g)
      else if (Date.now() >= g.next) {
        if (g.tries < TRIES) return g
        giveUp(g)
        if (++misses >= (proven ? 10 : 3)) return void close()
      }
    }
    // Until one group has landed, risk only one per region.
    if (!proven && count >= urls.length) return
    const n = count++
    const txs = await take({ to: new PublicKey(TIP_ACCOUNTS[n % TIP_ACCOUNTS.length]), lamports: BUNDLE_TIP })
    if (!txs.length) return void count--
    if (!open) return void missed.push(...txs) // closed while signing: the RPC sends these
    const g = { txs, tries: 0, next: 0 }
    groups.add(g)
    return g
  }

  const lane = async (url: string) => {
    let refused = 0
    while (open && refused < BLOCKED_AFTER) {
      const g = await next()
      if (!g) {
        await sleep(100)
        continue
      }
      const started = Date.now()
      g.next = started + RETRY_AFTER
      const ok = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendBundle', params: [g.txs.map((t) => toBase64(t.raw)), { encoding: 'base64' }] }),
        signal: AbortSignal.timeout(5000),
      }).then((r) => r.ok, () => false)
      if (ok) {
        g.tries++
        refused = 0
      } else {
        refused++
        g.next = 0 // another region can take it now
      }
      await sleep(started + EVERY * (ok ? 1 : 2) - Date.now())
    }
  }
  for (const url of urls) {
    // A lane that breaks must never break the upload: the RPC carries on without it.
    void lane(url).catch(() => {}).finally(() => {
      if (--lanes === 0) close()
    })
  }

  return {
    landed() {
      proven = true
      misses = 0
    },
    hasGivenUp: () => missed.some(pending),
    givenUp(): Sent | undefined {
      while (missed.length) {
        const s = missed.shift()!
        if (pending(s)) return s
      }
    },
    stop: () => void (open = false),
  }
}
