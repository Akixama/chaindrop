import { type Connection, Keypair, PublicKey } from '@solana/web3.js'
import bs58 from 'bs58'
import {
  chunkAt, CHUNK_BYTES, cleanMime, cleanName, encodeChunk,
  encodeManifest, gzip, LAMPORTS_PER_TX, LIBRARY, MAX_FILE_BYTES, sha256Hex, signTransaction, type Manifest, type Tip,
} from './protocol.ts'
import { decodePage } from './download.ts'
import { createBundles } from './bundles.ts'
import { BUNDLE_SIZE, BUNDLE_TIP, BUNDLE_URLS, CHUNKS_PER_SECOND, COIN, SENDS_PER_SECOND } from './network.ts'
import { retry, sleep } from './rpc.ts'

/** A wallet that keeps any balance must keep at least this much. */
const RENT_MIN = 890_880
const MAX_IN_FLIGHT = 250

export type Prepared = {
  manifest: Manifest
  stored: Uint8Array
  lamports: number
}

/** Where a half-finished upload remembers its address, so it can resume. */
export type ResumeStore = { get(k: string): string | null; set(k: string, v: string): void; remove(k: string): void }

export const chunksFor = (storedBytes: number) => Math.ceil(storedBytes / CHUNK_BYTES)
const tipsFor = (chunks: number) => (BUNDLE_URLS.length ? Math.ceil(chunks / BUNDLE_SIZE) * BUNDLE_TIP : 0)
/** The most an upload costs. Chunks that go out without a tip cost less. */
export const lamportsFor = (storedBytes: number) => (chunksFor(storedBytes) + 1) * LAMPORTS_PER_TX + tipsFor(chunksFor(storedBytes))
export const secondsFor = (chunks: number) => chunks / CHUNKS_PER_SECOND + 4

export async function prepare(file: File): Promise<Prepared> {
  if (file.size === 0) throw new Error('That file is empty.')
  if (file.size > MAX_FILE_BYTES) throw new Error('Files are limited to 100 MB.')
  const raw = new Uint8Array(await file.arrayBuffer())
  const mime = cleanMime(file.type)
  let stored: Uint8Array = raw
  let encoding: Manifest['encoding'] = 'raw'
  // Media is already compressed, and must stay raw to be streamable.
  if (!/^(video|audio)\//.test(mime)) {
    const gz = await gzip(raw)
    if (gz.length < raw.length * 0.95) {
      stored = gz
      encoding = 'gz'
    }
  }
  return {
    stored,
    lamports: lamportsFor(stored.length),
    manifest: {
      address: '',
      chunkCount: chunksFor(stored.length),
      chunkBytes: CHUNK_BYTES,
      storedBytes: stored.length,
      size: raw.length,
      encoding,
      sha256: await sha256Hex(raw),
      mime,
      name: cleanName(file.name),
    },
  }
}

type Pace = { perSecond: number; staleMs: number; pollMs: number; bundleUrls?: string[] }

export async function upload(
  connection: Connection,
  payer: Keypair,
  prepared: Prepared,
  resume: ResumeStore,
  onChunk: (index: number) => void,
  signal: AbortSignal,
  pace: Pace = { perSecond: SENDS_PER_SECOND, staleMs: 30_000, pollMs: 1500, bundleUrls: BUNDLE_URLS },
): Promise<{ signature: string; manifest: Manifest }> {
  const { stored } = prepared
  const count = prepared.manifest.chunkCount
  const key = `resume4:${prepared.manifest.sha256}:${prepared.manifest.encoding}:${stored.length}`
  const done = new Set<number>()
  const saved = resume.get(key)
  const address = saved ? new PublicKey(saved) : Keypair.generate().publicKey
  if (saved) {
    for (const i of await chunksOnChain(connection, address, stored, count)) {
      done.add(i)
      onChunk(i)
    }
  } else {
    resume.set(key, address.toBase58())
  }

  const need = (count - done.size + 1) * LAMPORTS_PER_TX + tipsFor(count - done.size) + RENT_MIN
  const balance = await retry(() => connection.getBalance(payer.publicKey))
  if (balance < need) {
    throw new Error(`This needs ${(need / 1e9).toFixed(4)} ${COIN} and your wallet has ${(balance / 1e9).toFixed(4)}.`)
  }

  const queue: number[] = []
  for (let i = 0; i < count; i++) if (!done.has(i)) queue.push(i) // popped from the end: last chunk first
  const send = makeSender(connection, payer, signal, pace)
  await send(queue, (i) => ({ tags: [address], memo: encodeChunk(i, chunkAt(stored, i)) }), onChunk)

  const manifest = { ...prepared.manifest, address: address.toBase58() }
  const [signature] = await send([0], () => ({ tags: [address, LIBRARY], memo: encodeManifest(manifest) }), () => {})
  resume.remove(key)
  return { signature, manifest }
}

type Item = { tags: PublicKey[]; memo: string }
export type Sent = { i: number; signature: string; raw: Uint8Array; expires: number; at: number; byRpc: boolean }

/** Sends at a fixed pace, polls statuses in bulk, and re-sends anything the network dropped. */
function makeSender(connection: Connection, payer: Keypair, signal: AbortSignal, pace: Pace) {
  let hash = { blockhash: '', lastValidBlockHeight: 0, at: 0 }
  let refreshing: Promise<void> | undefined
  const freshHash = async () => {
    if (Date.now() - hash.at > Math.min(20_000, pace.staleMs)) {
      refreshing ??= retry(() => connection.getLatestBlockhash('confirmed'))
        .then((h) => void (hash = { ...h, at: Date.now() }))
        .finally(() => (refreshing = undefined))
      await refreshing
    }
    return hash
  }

  return async (queue: number[], item: (i: number) => Item, onDone: (i: number) => void): Promise<string[]> => {
    const inFlight = new Map<string, Sent>()
    const confirmed: string[] = []
    let failure: unknown
    let sending = 0

    const sign = (i: number, h: typeof hash, tip?: Tip, byRpc = false): Sent => {
      const { tags, memo } = item(i)
      const raw = signTransaction(payer, tags, memo, h.blockhash, tip)
      const sent = { i, signature: bs58.encode(raw.subarray(-64)), raw, expires: h.lastValidBlockHeight, at: Date.now(), byRpc }
      inFlight.set(sent.signature, sent)
      return sent
    }

    let nextSend = 0
    const turn = async () => {
      const at = Math.max(nextSend, Date.now())
      nextSend = at + 1000 / pace.perSecond
      await sleep(at - Date.now())
    }

    const sendByRpc = async (sent: Sent) => {
      let again = false
      await retry(async () => {
        if (again) await turn() // a refused send queues like any other, so retries can't crowd out new sends
        again = true
        return connection.sendRawTransaction(sent.raw, { skipPreflight: true, maxRetries: 5 })
      })
    }

    const bundles = createBundles({
      urls: queue.length >= BUNDLE_SIZE ? (pace.bundleUrls ?? []) : [],
      pending: (s) => inFlight.has(s.signature),
      async take(tip) {
        const h = await freshHash()
        const room = Math.min(BUNDLE_SIZE, MAX_IN_FLIGHT - inFlight.size)
        return room > 0 ? queue.splice(-room).map((i, n) => sign(i, h, n === 0 ? tip : undefined)) : []
      },
    })

    const poll = async () => {
      const sigs = [...inFlight.keys()].slice(0, 256)
      if (!sigs.length) return
      const { value } = await retry(() => connection.getSignatureStatuses(sigs))
      const stale: string[] = []
      value.forEach((s, n) => {
        const entry = inFlight.get(sigs[n])!
        if (s?.err) throw new Error(`A transaction failed: ${JSON.stringify(s.err)}`)
        if (s && s.confirmationStatus !== 'processed') {
          inFlight.delete(sigs[n])
          confirmed.push(sigs[n])
          if (!entry.byRpc) bundles.landed()
          onDone(entry.i)
        } else if (!s && Date.now() - entry.at > pace.staleMs) stale.push(sigs[n])
      })
      if (!stale.length) return
      const height = await retry(() => connection.getBlockHeight('confirmed'))
      for (const sig of stale) {
        const entry = inFlight.get(sig)!
        if (height > entry.expires + 10) {
          inFlight.delete(sig)
          queue.push(entry.i)
        }
      }
    }

    let lastPoll = 0
    let polling = false
    try {
      while (queue.length || inFlight.size || sending) {
        if (signal.aborted) throw new Error('Upload paused. Pick the same file again to resume.')
        if (failure) throw failure
        const ready = () => bundles.hasGivenUp() || (queue.length > 0 && inFlight.size < MAX_IN_FLIGHT)
        if (ready() && sending < 16) {
          const h = await freshHash()
          await turn()
          let sent = bundles.givenUp()
          if (sent) sent.byRpc = true
          else if (queue.length && inFlight.size < MAX_IN_FLIGHT) sent = sign(queue.pop()!, h, undefined, true)
          if (sent) {
            sending++
            sendByRpc(sent).catch((e) => (failure = e)).finally(() => sending--)
          }
        } else await sleep(150)
        // Checks run beside the sends; waiting for them here would slow every upload.
        if (!polling && Date.now() - lastPoll > pace.pollMs) {
          polling = true
          poll().catch((e) => (failure = e)).finally(() => {
            polling = false
            lastPoll = Date.now()
          })
        }
      }
      if (failure) throw failure
      return confirmed
    } finally {
      bundles.stop()
    }
  }
}

async function chunksOnChain(connection: Connection, address: PublicKey, stored: Uint8Array, count: number) {
  const found = new Set<number>()
  let before: string | undefined
  for (;;) {
    const page = await retry(() => connection.getSignaturesForAddress(address, { limit: 1000, before }))
    for (const d of await decodePage(connection, address, page)) {
      if (d?.kind !== 'chunk' || d.index >= count) continue
      const want = chunkAt(stored, d.index)
      if (want.length === d.bytes.length && want.every((b, i) => b === d.bytes[i])) found.add(d.index)
    }
    if (page.length < 1000) return found
    before = page[page.length - 1].signature
  }
}
