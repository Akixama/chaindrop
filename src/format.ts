import { MAINNET } from './network.ts'

export function bytes(n: number): string {
  if (n < 1000) return `${n} B`
  if (n < 1e6) return `${(n / 1e3).toFixed(1)} kB`
  if (n < 1e9) return `${(n / 1e6).toFixed(2)} MB`
  return `${(n / 1e9).toFixed(2)} GB`
}
export const count = (n: number) => n.toLocaleString('en-US')
export const sol = (lamports: number) => (lamports / 1e9).toFixed(lamports < 1e7 ? 6 : 4)
export const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`

export function ago(unix: number | null): string {
  if (!unix) return 'time unknown'
  const s = Math.max(0, Date.now() / 1000 - unix)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.ceil(seconds))} s`
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`
}

export type Kind = 'video' | 'audio' | 'image' | 'page' | 'text' | 'other'
export function kindOf(mime: string): Kind {
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'text/html') return 'page'
  if (mime.startsWith('text/') || mime === 'application/json') return 'text'
  return 'other'
}

export const explorer = (kind: 'tx' | 'address', id: string) => `https://explorer.solana.com/${kind}/${id}${MAINNET ? '' : '?cluster=devnet'}`
