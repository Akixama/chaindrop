/**
 * Time locks. The file is encrypted with a random AES key, and that key is
 * locked to a future drand round. drand is a public network that releases one
 * key every 3 seconds; until a round's key exists, the lock cannot be opened.
 */
import { CHUNK_BYTES, cleanMime, cleanName, fromBase64, gunzip, MAX_FILE_BYTES, roundFor, sha256Hex, toBase64, type Seal } from './protocol.ts'
import { sleep } from './rpc.ts'
import { chunksFor, lamportsFor, type Prepared } from './upload.ts'

const SERVERS = ['https://api.drand.sh', 'https://api2.drand.sh', 'https://api3.drand.sh']

// Loaded on first use: it is large, and most visits never need it.
const load = async () => {
  const t = await import('tlock-js')
  const info = t.defaultChainInfo // quicknet's public key, built in, so making a lock needs no network
  const get = (round: number) =>
    Promise.any(
      SERVERS.map(async (server) => {
        const res = await fetch(`${server}/${info.hash}/public/${round}`, { signal: AbortSignal.timeout(10_000) })
        if (!res.ok) throw new Error(`drand answered ${res.status}`)
        return res.json()
      }),
    )
  // The library checks each key's signature, so it does not matter which server answered.
  const client = {
    options: { disableBeaconVerification: false, noCache: false, chainVerificationParams: { chainHash: info.hash, publicKey: info.public_key } },
    chain: () => ({ baseUrl: SERVERS[0], info: async () => info }),
    get,
    latest: () => Promise.reject(new Error('not used')),
  }
  return { t, client }
}

export async function lock(round: number, bytes: Uint8Array): Promise<string> {
  const { t, client } = await load()
  return t.timelockEncrypt(round, t.Buffer.from(bytes), client)
}

/** The round's key appears about a second after its time, so this retries. */
export async function unlock(locked: string, attempts = 20): Promise<Uint8Array> {
  const { t, client } = await load()
  for (let i = 1; ; i++) {
    try {
      return new Uint8Array(await t.timelockDecrypt(locked, client))
    } catch (e) {
      if (i >= attempts) throw e
      await sleep(Math.min(1000 * i, 10_000))
    }
  }
}

const aes = (key: Uint8Array, use: 'encrypt' | 'decrypt') =>
  crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, [use])

async function encrypt(key: Uint8Array, bytes: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key, 'encrypt'), bytes as BufferSource)
  const out = new Uint8Array(12 + body.byteLength)
  out.set(iv)
  out.set(new Uint8Array(body), 12)
  return out
}

async function decrypt(key: Uint8Array, bytes: Uint8Array): Promise<Uint8Array> {
  const iv = bytes.slice(0, 12)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aes(key, 'decrypt'), bytes.slice(12) as BufferSource))
}

/** `label` is public straight away. The real name, type and contents are not. */
export async function seal(p: Prepared, opensAt: number, label: string): Promise<Prepared> {
  const key = crypto.getRandomValues(new Uint8Array(32))
  const { name, mime, encoding, size, sha256 } = p.manifest
  const round = roundFor(opensAt)
  const [stored, meta, locked] = await Promise.all([
    encrypt(key, p.stored),
    encrypt(key, new TextEncoder().encode(JSON.stringify({ name, mime, encoding, size, sha256 }))),
    lock(round, key),
  ])
  return {
    stored,
    lamports: lamportsFor(stored.length),
    manifest: {
      address: '',
      chunkCount: chunksFor(stored.length),
      chunkBytes: CHUNK_BYTES,
      storedBytes: stored.length,
      size: stored.length,
      encoding: 'raw',
      sha256: await sha256Hex(stored),
      mime: 'application/octet-stream',
      name: cleanName(label || 'Sealed file'),
      seal: { round, key: locked, meta: toBase64(meta) },
    },
  }
}

export async function openSeal(s: Seal, stored: Uint8Array, attempts?: number) {
  const key = await unlock(s.key, attempts)
  const meta = JSON.parse(new TextDecoder().decode(await decrypt(key, fromBase64(s.meta)))) as Record<string, unknown>
  let file = await decrypt(key, stored)
  if (meta.encoding === 'gz') {
    const size = Number(meta.size)
    if (!(size > 0 && size <= MAX_FILE_BYTES)) throw new Error('The sealed file has a bad size.')
    file = await gunzip(file, size)
  }
  if ((await sha256Hex(file)) !== meta.sha256) throw new Error('The opened file does not match its SHA-256 hash.')
  return { file, name: cleanName(String(meta.name)), mime: cleanMime(String(meta.mime)) }
}
