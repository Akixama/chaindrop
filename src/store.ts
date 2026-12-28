/** App state that outlives page changes: wallet, RPC, downloads and the running upload. */
import bs58 from 'bs58'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Keypair, type Connection } from '@solana/web3.js'
import { Download, listLibrary, type FileInfo, type LibraryFile } from './download.ts'
import { fromBase64, toBase64 } from './protocol.ts'
import { DEFAULT_RPC, MAINNET, NETWORK } from './network.ts'
import { connect } from './rpc.ts'
import { upload, type Prepared } from './upload.ts'

// Separate storage per network, so a test wallet is never used with real SOL.
const PREFIX = MAINNET ? 'chaindrop:mainnet:' : 'chaindrop:'
const local = {
  get: (k: string) => localStorage.getItem(PREFIX + k),
  set: (k: string, v: string) => localStorage.setItem(PREFIX + k, v),
  remove: (k: string) => localStorage.removeItem(PREFIX + k),
}

export const rpcUrl = local.get('rpc') ?? DEFAULT_RPC
export const connection: Connection = connect(rpcUrl)
export function saveRpc(url: string) {
  if (url && url !== DEFAULT_RPC) local.set('rpc', url)
  else local.remove('rpc')
  location.reload()
}

function loadWallet(): Keypair {
  const saved = local.get('wallet')
  if (saved) return Keypair.fromSecretKey(fromBase64(saved))
  const fresh = Keypair.generate()
  local.set('wallet', toBase64(fresh.secretKey))
  return fresh
}
export const wallet = loadWallet()
/** In the format Phantom and other wallets import. */
export const privateKey = () => bs58.encode(wallet.secretKey)

/** Balance in lamports, or null until known. */
export function useBalance(): number | null {
  const [balance, set] = useState<number | null>(null)
  useEffect(() => {
    const load = () => {
      if (!document.hidden) connection.getBalance(wallet.publicKey).then(set, () => {})
    }
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [])
  return balance
}

export type Library = { files: LibraryFile[] | null; error: string }
export function useLibrary(): Library {
  const [state, set] = useState<Library>({ files: null, error: '' })
  useEffect(() => {
    const load = () => {
      if (document.hidden) return
      listLibrary(connection).then(
        (files) => set({ files, error: '' }),
        () => set((s) => ({ ...s, error: `Could not reach ${NETWORK}. Trying again shortly.` })),
      )
    }
    load()
    const t = setInterval(load, 20_000)
    return () => clearInterval(t)
  }, [])
  return state
}

const downloads = new Map<string, Download>()
export function openDownload(info: FileInfo): Download {
  let d = downloads.get(info.signature)
  if (!d || d.status === 'failed') {
    d = new Download(connection, info)
    downloads.set(info.signature, d)
  }
  return d
}

// The service worker asks this page for the bytes a media element wants.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', async (e: MessageEvent) => {
    const { play, start, end } = e.data as { play: string; start: number; end: number }
    const port = e.ports[0]
    const d = downloads.get(play)
    const total = d?.info.manifest.storedBytes ?? 0
    // Media only: a stored HTML page must never be served from this origin.
    if (!d || !/^(video|audio)\//.test(d.info.manifest.mime)) return port.postMessage({ error: 'Not open', status: 404 })
    if (start >= total) return port.postMessage({ error: 'Past the end', status: 416 })
    try {
      const bytes = await d.read(start, Math.min(end, start + 512 * 1024, total))
      port.postMessage({ bytes, total, mime: d.info.manifest.mime })
    } catch (err) {
      port.postMessage({ error: String(err) })
    }
  })
  void navigator.serviceWorker.register('/sw.js')
}

export type UploadState = {
  prepared: Prepared
  have: Uint8Array
  done: number
  startedAt: number
  status: 'sending' | 'done' | 'stopped'
  signature: string
  error: string
}

let current: UploadState | null = null
let abort: AbortController | null = null
const listeners = new Set<() => void>()
const change = (next: UploadState | null) => {
  current = next
  for (const fn of listeners) fn()
}
export const useUpload = () =>
  useSyncExternalStore((fn) => (listeners.add(fn), () => listeners.delete(fn)), () => current)

export function startUpload(prepared: Prepared) {
  if (current?.status === 'sending') return
  const have = new Uint8Array(prepared.manifest.chunkCount)
  abort = new AbortController()
  const { signal } = abort
  change({ prepared, have, done: 0, startedAt: Date.now(), status: 'sending', signature: '', error: '' })
  const onChunk = (i: number) => {
    have[i] = 1
    change({ ...current!, done: current!.done + 1 })
  }
  upload(connection, wallet, prepared, local, onChunk, signal).then(
    ({ signature }) => change({ ...current!, status: 'done', signature }),
    (e: unknown) => change({ ...current!, status: 'stopped', error: e instanceof Error ? e.message : String(e) }),
  )
}
export const pauseUpload = () => abort?.abort()
export const clearUpload = () => change(null)

window.addEventListener('beforeunload', (e) => {
  if (current?.status === 'sending') e.preventDefault()
})
