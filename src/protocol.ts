/**
 * Wire protocol. Files live entirely in Solana transactions: no program is
 * deployed and no account is funded, so the only cost is the base fee.
 *
 * Each transaction holds one Memo instruction that lists the file's own random
 * address as an account. The memo ignores it, but the chain indexes it, so
 * getSignaturesForAddress(address) lists exactly this file. The same call
 * returns each memo, so one request reads up to 1000 chunks.
 *
 *   chunk:    CD3|index|base127
 *   manifest: CD3|M|json
 *
 * Files from before the denser CD3 format use CD2|C|index|base64 and CD2|M|json.
 *
 * Chunks are written last-to-first and the manifest at the very end. The RPC
 * returns newest first, so readers get chunk 0 first and can stream.
 * Manifests also tag LIBRARY, which makes the public file list.
 *
 * Transactions use the v1 format (4096 bytes). web3.js can read it but not
 * write it, so buildMessage() below serializes it.
 */
import { ed25519 } from '@noble/curves/ed25519'
import bs58 from 'bs58'
import { PublicKey, SystemProgram, type Keypair } from '@solana/web3.js'

/** The original Memo program. It skips the logging that makes the newer one fail on long memos. */
export const MEMO_PROGRAM_ID = new PublicKey('Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo')
/** Nobody holds a key for this; it is only a tag. */
export const LIBRARY = new PublicKey(new TextEncoder().encode('chaindrop:public-library:v1:----'))

export const TX_BYTES = 4096
/** 3799 bytes are left for the memo beside a tip: a label, then 252 blocks that each turn 13 file bytes into 15 characters. */
export const CHUNK_BYTES = 3276
/** What a manifest means when it does not say. */
const DEFAULT_CHUNK_BYTES = { 2: 2898, 3: 3354 }
export const LAMPORTS_PER_TX = 5000
export const MAX_FILE_BYTES = 100 * 1024 * 1024
/** A full memo and a tip use about 3,000. Asking for little gets a transaction picked sooner. */
const COMPUTE_UNITS = 10_000
const LOADED_BYTES = 512 * 1024

/** drand quicknet publishes one key every 3 s. A sealed file opens with the key of its round. */
const DRAND_GENESIS = 1692803367
const DRAND_PERIOD = 3
export const roundFor = (unix: number) => Math.ceil((unix - DRAND_GENESIS) / DRAND_PERIOD) + 1
export const roundOpens = (round: number) => DRAND_GENESIS + (round - 1) * DRAND_PERIOD

export type Seal = {
  round: number
  /** The file's AES key, locked to the round. */
  key: string
  /** The real name, type and hash, encrypted with that AES key (base64). */
  meta: string
}

export type Manifest = {
  address: string
  chunkCount: number
  /** File bytes per chunk. Set by the format the file was written in. */
  chunkBytes: number
  storedBytes: number
  size: number
  encoding: 'raw' | 'gz'
  /** Of the finished file, or of the encrypted bytes when sealed. */
  sha256: string
  mime: string
  /** For a sealed file this is the public label. */
  name: string
  seal?: Seal
}

export const encodeChunk = (index: number, bytes: Uint8Array) => `CD3|${index}|${toBase127(bytes)}`
export const encodeManifest = (m: Manifest) => `CD3|M|${JSON.stringify(m)}`

/** Strips delimiters and control characters, and keeps the manifest in one transaction. */
export function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const safe = name.replace(/[|\u0000-\u001f\u007f]|\p{Surrogate}/gu, '_').trim() || 'file'
  const size = (s: string) => new TextEncoder().encode(s).length
  if (size(safe) <= 120) return safe
  const dot = safe.lastIndexOf('.')
  const ext = dot > 0 && size(safe.slice(dot)) <= 12 ? safe.slice(dot) : ''
  let stem = [...(ext ? safe.slice(0, dot) : safe)]
  while (size(stem.join('') + ext) > 120) stem = stem.slice(0, -1)
  return stem.join('') + ext
}

export const cleanMime = (mime: string) =>
  /^[\w.+-]+\/[\w.+-]+$/.test(mime) && mime.length <= 80 ? mime : 'application/octet-stream'

export type Decoded =
  | { kind: 'chunk'; index: number; bytes: Uint8Array }
  | { kind: 'manifest'; manifest: Manifest }

/** Anyone can write memos, so everything is validated. */
export function decodeMemo(memo: string): Decoded | null {
  try {
    // eslint-disable-next-line no-control-regex
    const dense = /^CD3\|(\d+)\|([\x01-\x7f]+)$/.exec(memo)
    if (dense) return { kind: 'chunk', index: Number(dense[1]), bytes: fromBase127(dense[2]) }
    const chunk = /^CD2\|C\|(\d+)\|([\w+/=]+)$/.exec(memo)
    if (chunk) return { kind: 'chunk', index: Number(chunk[1]), bytes: fromBase64(chunk[2]) }
    const format = /^CD([23])\|M\|/.exec(memo)
    if (!format) return null
    const j = JSON.parse(memo.slice(6)) as Manifest
    const chunkBytes = j.chunkBytes ?? DEFAULT_CHUNK_BYTES[format[1] as '2' | '3']
    const count = (n: unknown) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= MAX_FILE_BYTES + 64
    const ok =
      count(j.storedBytes) &&
      count(chunkBytes) &&
      count(j.size) &&
      j.chunkCount === Math.ceil(j.storedBytes / chunkBytes) &&
      /^[0-9a-f]{64}$/.test(j.sha256) &&
      typeof j.name === 'string' &&
      (!j.seal || (count(j.seal.round) && typeof j.seal.key === 'string' && typeof j.seal.meta === 'string'))
    if (!ok) return null
    return {
      kind: 'manifest',
      manifest: {
        address: new PublicKey(j.address).toBase58(),
        chunkCount: j.chunkCount,
        chunkBytes,
        storedBytes: j.storedBytes,
        size: j.size,
        encoding: j.encoding === 'gz' ? 'gz' : 'raw',
        sha256: j.sha256,
        mime: cleanMime(String(j.mime)),
        name: cleanName(j.name),
        ...(j.seal && { seal: { round: j.seal.round, key: j.seal.key, meta: j.seal.meta } }),
      },
    }
  } catch {
    return null // malformed JSON, base64 or address
  }
}

/** RPC memo fields look like "[912] CD2|C|0|...". */
export const decodeMemoField = (field: string | null) =>
  field ? decodeMemo(field.replace(/^\[\d+\] /, '')) : null

function u32(n: number) {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, n, true)
  return b
}

export type Tip = { to: PublicKey; lamports: number }

export function buildMessage(payer: PublicKey, tags: PublicKey[], memo: string, blockhash: string, tip?: Tip): Uint8Array {
  const data = new TextEncoder().encode(memo)
  // Accounts that can change come before the read-only ones, so the tip account sits right after the payer.
  const keys = [payer, ...(tip ? [tip.to] : []), ...tags, MEMO_PROGRAM_ID, ...(tip ? [SystemProgram.programId] : [])]
  const firstTag = tip ? 2 : 1
  const transfer = new Uint8Array(12)
  if (tip) {
    const view = new DataView(transfer.buffer)
    view.setUint32(0, 2, true)
    view.setBigUint64(4, BigInt(tip.lamports), true)
  }
  const parts: ArrayLike<number>[] = [
    [0x81, 1, 0, keys.length - firstTag], // v1; one signer; how many accounts are read-only
    u32(0b1100), // config present: compute limit, loaded-data limit
    bs58.decode(blockhash),
    [tip ? 2 : 1, keys.length],
    ...keys.map((k) => k.toBytes()),
    u32(COMPUTE_UNITS),
    u32(LOADED_BYTES),
    [firstTag + tags.length, tags.length, data.length & 255, data.length >> 8],
    ...(tip ? [[keys.length - 1, 2, transfer.length, 0]] : []),
    tags.map((_, i) => firstTag + i),
    data,
    ...(tip ? [[0, 1], transfer] : []),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  if (out.length + 64 > TX_BYTES) throw new Error('That does not fit in one transaction.')
  return out
}

/** v1 puts signatures after the message. */
export function signTransaction(payer: Keypair, tags: PublicKey[], memo: string, blockhash: string, tip?: Tip): Uint8Array {
  const message = buildMessage(payer.publicKey, tags, memo, blockhash, tip)
  const out = new Uint8Array(message.length + 64)
  out.set(message)
  out.set(ed25519.sign(message, payer.secretKey.slice(0, 32)), message.length)
  return out
}

export const chunkAt = (bytes: Uint8Array, i: number) => bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES)

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(s).arrayBuffer())
}

/** Stops as soon as output passes the declared size, so a zip bomb can't fill memory. */
export async function gunzip(bytes: Uint8Array, size: number): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const out = new Uint8Array(size)
  let at = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.length > size) {
      await reader.cancel()
      throw new Error('File is larger than its manifest says.')
    }
    out.set(value, at)
    at += value.length
  }
  return out.subarray(0, at)
}

/**
 * Memos must be valid text, and one-byte characters 1 to 127 are the densest text there is.
 * Zero is left out because many databases refuse it.
 */
export function toBase127(bytes: Uint8Array): string {
  let s = ''
  for (let at = 0; at < bytes.length; at += 13) {
    const block = bytes.slice(at, at + 13)
    for (let left = Math.ceil((block.length * 8) / Math.log2(127)); left > 0; left--) {
      let rest = 0
      for (let i = 0; i < block.length; i++) {
        const n = rest * 256 + block[i]
        block[i] = Math.floor(n / 127)
        rest = n % 127
      }
      s += String.fromCharCode(rest + 1)
    }
  }
  return s
}

export function fromBase127(s: string): Uint8Array {
  const size = (chars: number) => Math.floor((chars * Math.log2(127)) / 8)
  const out = new Uint8Array(Math.floor(s.length / 15) * 13 + size(s.length % 15))
  for (let at = 0, to = 0; at < s.length; at += 15, to += 13) {
    const block = out.subarray(to, to + 13)
    for (let k = Math.min(at + 15, s.length) - 1; k >= at; k--) {
      let carry = s.charCodeAt(k) - 1
      for (let i = block.length - 1; i >= 0; i--) {
        carry += block[i] * 127
        block[i] = carry & 255
        carry >>= 8
      }
    }
  }
  return out
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
