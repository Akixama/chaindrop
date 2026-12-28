import { PublicKey, type ConfirmedSignatureInfo, type Connection } from '@solana/web3.js'
import { decodeMemo, decodeMemoField, gunzip, LIBRARY, roundOpens, sha256Hex, type Decoded, type Manifest } from './protocol.ts'
import { MAINNET, NETWORK } from './network.ts'
import { retry, sleep } from './rpc.ts'
import { openSeal } from './seal.ts'

type Parsed = { transaction: { message: { instructions: object[] } } }

function memoIn(tx: Parsed | null): Decoded | null {
  for (const ix of tx?.transaction.message.instructions ?? []) {
    const d = 'parsed' in ix && typeof ix.parsed === 'string' ? decodeMemo(ix.parsed) : null
    if (d) return d
  }
  return null
}

const noBulk = new Set<string>()

/** Helius returns 100 whole transactions per request with this method; most other servers don't have it. */
async function bulkRead(connection: Connection, address: PublicKey, slots: { gte: number; lte: number }) {
  const found = new Map<string, Decoded | null>()
  let paginationToken: string | undefined
  do {
    const options = {
      transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed',
      sortOrder: 'desc', limit: 100, filters: { slot: slots }, ...(paginationToken && { paginationToken }),
    }
    const reply = await retry(async () => {
      const res = await fetch(connection.rpcEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransactionsForAddress', params: [address.toBase58(), options] }),
      })
      if (res.status === 429 || res.status >= 500) throw new Error(`Server answered ${res.status}`)
      return res.json() as Promise<{ result?: { data: (Parsed & { transaction: { signatures: string[] } })[]; paginationToken?: string | null } }>
    })
    if (!reply.result) return null
    for (const tx of reply.result.data) found.set(tx.transaction.signatures[0], memoIn(tx))
    paginationToken = reply.result.paginationToken ?? undefined
  } while (paginationToken)
  return found
}

/** Manifests already read, so refreshing the library costs nothing extra. */
const known = new Map<string, Decoded | null>()

/** Reads a page of memos. Some servers, Helius included, leave the memo field empty, so those are fetched. */
export async function decodePage(connection: Connection, address: PublicKey, page: ConfirmedSignatureInfo[]) {
  const out = page.map((s) => (s.err ? null : (known.get(s.signature) ?? decodeMemoField(s.memo))))
  let blank = page.flatMap((s, i) => (!s.err && !s.memo && !known.has(s.signature) ? [i] : []))
  const server = connection.rpcEndpoint
  if (blank.length > 2 && !noBulk.has(server)) {
    const slots = blank.map((i) => page[i].slot)
    const found = await bulkRead(connection, address, { gte: Math.min(...slots), lte: Math.max(...slots) }).catch(() => null)
    if (found) {
      for (const i of blank) out[i] = found.get(page[i].signature) ?? null
      blank = blank.filter((i) => !found.has(page[i].signature))
    } else noBulk.add(server)
  }
  let next = 0
  const worker = async () => {
    while (next < blank.length) {
      const i = blank[next++]
      out[i] = memoIn(await retry(() => connection.getParsedTransaction(page[i].signature, { maxSupportedTransactionVersion: 1 })))
    }
  }
  await Promise.all([worker(), worker(), worker()])
  if (address.equals(LIBRARY)) page.forEach((s, i) => out[i] && known.set(s.signature, out[i]))
  return out
}

export type LibraryFile = { signature: string; time: number | null; manifest: Manifest }

/** Left out of this site's lists, by manifest signature. The files stay on the chain and their links still open. */
const UNLISTED = new Set(['4HysdCGq5ZA4oAPW3EB1eUbJNjTz2ELufpWVXBqvytMPzqBHpkVVDxp33ktVNw3u6YTno66HXxanGpJrEwFudwyX'])

export async function listLibrary(connection: Connection): Promise<LibraryFile[]> {
  const sigs = await retry(() => connection.getSignaturesForAddress(LIBRARY, { limit: 1000 }))
  const decoded = await decodePage(connection, LIBRARY, sigs)
  return sigs.flatMap((s, i) => {
    const d = decoded[i]
    return d?.kind === 'manifest' && !UNLISTED.has(s.signature) ? [{ signature: s.signature, time: s.blockTime ?? null, manifest: d.manifest }] : []
  })
}

export type FileInfo = LibraryFile & { uploader: string }

/** The share link is the manifest's signature, so it pins one exact file. */
export async function readManifest(connection: Connection, signature: string): Promise<FileInfo> {
  const tx = await retry(() => connection.getParsedTransaction(signature, { maxSupportedTransactionVersion: 1 }))
  if (!tx) throw new Error(`No transaction with that signature on ${NETWORK}.${MAINNET ? '' : ' Devnet clears old history from time to time.'}`)
  if (!tx.meta?.err) {
    for (const ix of tx.transaction.message.instructions) {
      const d = 'parsed' in ix && typeof ix.parsed === 'string' ? decodeMemo(ix.parsed) : null
      if (d?.kind === 'manifest') {
        const uploader = tx.transaction.message.accountKeys[0].pubkey.toBase58()
        return { signature, time: tx.blockTime ?? null, manifest: d.manifest, uploader }
      }
    }
  }
  throw new Error('That transaction does not hold a file.')
}

/** One file being read. Bytes can be read while later chunks are still arriving. */
export class Download {
  readonly have: Uint8Array
  received = 0
  requests = 0
  /** Goes up on every change. */
  version = 0
  status: 'reading' | 'sealed' | 'done' | 'failed' = 'reading'
  error = ''
  /** Final decoded, hash-checked bytes. */
  file: Uint8Array | null = null
  /** The real name and type. For a sealed file these are only known once it opens. */
  name: string
  mime: string
  private stored: Uint8Array
  private listeners = new Set<() => void>()
  readonly info: LibraryFile

  constructor(connection: Connection, info: LibraryFile) {
    this.info = info
    this.name = info.manifest.name
    this.mime = info.manifest.mime
    this.have = new Uint8Array(info.manifest.chunkCount)
    this.stored = new Uint8Array(info.manifest.storedBytes)
    this.run(connection).catch((e: unknown) => {
      this.status = 'failed'
      this.error = e instanceof Error ? e.message : String(e)
      this.emit()
    })
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private emit() {
    this.version++
    for (const fn of [...this.listeners]) fn()
  }

  private async run(connection: Connection) {
    const { manifest: m, signature } = this.info
    const address = new PublicKey(m.address)
    // Starting before the manifest ignores anything written to the address later.
    let before = signature
    let limit = 250 // a small first page, so playback starts sooner
    while (this.received < m.chunkCount) {
      const page = await retry(() => connection.getSignaturesForAddress(address, { limit, before }))
      this.requests++
      for (const d of await decodePage(connection, address, page)) {
        if (d?.kind !== 'chunk' || d.index >= m.chunkCount || this.have[d.index]) continue
        const at = d.index * m.chunkBytes
        if (d.bytes.length !== Math.min(m.chunkBytes, m.storedBytes - at)) continue
        this.stored.set(d.bytes, at)
        this.have[d.index] = 1
        this.received++
      }
      this.emit()
      if (page.length < limit) break
      limit = page.some((s) => s.memo) ? 1000 : 250 // without memos each page costs extra reads, so show progress sooner
      before = page[page.length - 1].signature
    }
    if (this.received < m.chunkCount) {
      throw new Error(`${m.chunkCount - this.received} of ${m.chunkCount} chunks are missing. ${MAINNET ? 'This server may not keep full history; try another one on the Wallet page.' : 'Devnet may have cleared them.'}`)
    }
    if (m.seal) {
      if ((await sha256Hex(this.stored)) !== m.sha256) throw new Error('The sealed bytes do not match their SHA-256 hash.')
      this.status = 'sealed'
      this.emit()
      const opens = roundOpens(m.seal.round) * 1000 + 1000
      while (Date.now() < opens) await sleep(Math.min(opens - Date.now(), 60_000))
      const { file, name, mime } = await openSeal(m.seal, this.stored)
      this.name = name
      this.mime = mime
      this.file = file
    } else {
      const file = m.encoding === 'gz' ? await gunzip(this.stored, m.size) : this.stored
      if ((await sha256Hex(file)) !== m.sha256) throw new Error('The rebuilt file does not match its SHA-256 hash.')
      this.file = file
    }
    this.status = 'done'
    this.emit()
  }

  /** Waits for the byte at `start`, then returns what is contiguous from there. */
  async read(start: number, end: number): Promise<Uint8Array> {
    const { chunkBytes } = this.info.manifest
    const first = Math.floor(start / chunkBytes)
    while (!this.have[first]) {
      if (this.status === 'failed') throw new Error(this.error)
      await new Promise<void>((resolve) => {
        const off = this.subscribe(() => (off(), resolve()))
      })
    }
    let next = first
    while (next < this.have.length && this.have[next] && next * chunkBytes < end) next++
    return this.stored.slice(start, Math.min(end, next * chunkBytes, this.stored.length))
  }
}
