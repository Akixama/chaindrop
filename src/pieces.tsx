/** The site's one shape: a page made of chunks. */
import { useEffect, useRef, type CSSProperties } from 'react'

/** A file's own mark, drawn from its hash. */
export function FileMark({ hash, size = 34 }: { hash: string; size?: number }) {
  const cells = []
  for (let i = 0; i < 20; i++) {
    if (i === 3) continue // the folded corner
    const v = parseInt(hash[i], 16)
    cells.push(<rect key={i} x={(i % 4) * 6} y={Math.floor(i / 4) * 6} width="5" height="5" opacity={v < 5 ? 0.18 : v < 10 ? 0.5 : 1} />)
  }
  return <svg className="mark" viewBox="0 0 23 29" width={size * 0.8} height={size} aria-hidden="true">{cells}</svg>
}

/** Big version of a file's mark, for the library wall. Hollow while sealed. */
export function PageArt({ hash, hollow = false }: { hash: string; hollow?: boolean }) {
  const cells = []
  for (let i = 0; i < 80; i++) {
    const c = i % 8
    const r = Math.floor(i / 8)
    if (c - 5 > r) continue
    const v = parseInt(hash[(i * 7) % 64], 16)
    cells.push(<rect key={i} x={c * 6} y={r * 6} width="5" height="5" style={{ '--o': hollow ? 0.5 : 0.16 + (v / 15) * 0.84, '--d': `${(c + r) * 26}ms` } as CSSProperties} />)
  }
  return <svg className={`pageart ${hollow ? 'hollow' : ''}`} viewBox="-1 -1 49 61" aria-hidden="true">{cells}</svg>
}

const POP = 420

/** Every square is one transaction (or a few, for big files). New ones flash in when `version` changes. */
export function ChunkMap({ have, version }: { have: Uint8Array; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const born = useRef<{ have: Uint8Array; at: Float64Array } | null>(null)
  useEffect(() => {
    const canvas = ref.current!
    const squares = Math.min(have.length, 2400)
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (born.current?.have !== have) born.current = { have, at: new Float64Array(squares) }
    const at = born.current.at
    const now = performance.now()
    const filled = new Float32Array(squares)
    let fresh = 0
    for (let i = 0; i < squares; i++) {
      const from = Math.floor((i * have.length) / squares)
      const to = Math.max(from + 1, Math.floor(((i + 1) * have.length) / squares))
      let n = 0
      for (let j = from; j < to; j++) n += have[j]
      filled[i] = n / (to - from)
      if (n && !at[i]) at[i] = now + fresh++
    }
    // A page of chunks lands at once; spread it over a moment so it reads as a wave.
    const spread = Math.min(4, 900 / Math.max(1, fresh))
    for (let i = 0; i < squares; i++) if (at[i] >= now) at[i] = now + (at[i] - now) * spread
    const end = now + fresh * spread + POP
    let raf = 0
    const draw = () => {
      const t = still ? Infinity : performance.now()
      const width = canvas.clientWidth
      const cell = squares > 900 ? 11 : squares > 200 ? 15 : 22
      const cols = Math.max(1, Math.floor(width / cell))
      const rows = Math.ceil(squares / cols)
      const dpr = devicePixelRatio
      canvas.width = width * dpr
      canvas.height = rows * cell * dpr
      canvas.style.height = `${rows * cell}px`
      const g = canvas.getContext('2d')!
      g.scale(dpr, dpr)
      for (let i = 0; i < squares; i++) {
        const x = (i % cols) * cell
        const y = Math.floor(i / cols) * cell
        const size = cell - 2
        g.globalAlpha = 1
        g.fillStyle = '#1d2127'
        g.fillRect(x, y, size, size)
        if (!filled[i] || t < at[i]) continue
        const p = Math.min(1, (t - at[i]) / POP)
        const grow = size * Math.min(1, p * 2.4)
        g.globalAlpha = 0.35 + 0.65 * filled[i]
        g.fillStyle = `color-mix(in srgb, #fff ${Math.round((1 - p) * 85)}%, #ff6a45)`
        g.fillRect(x + (size - grow) / 2, y + (size - grow) / 2, grow, grow)
      }
      if (t < end) raf = requestAnimationFrame(draw)
    }
    draw()
    const ro = new ResizeObserver(() => draw())
    ro.observe(canvas.parentElement!)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [have, version])
  return <canvas ref={ref} className="chunkmap" role="img" aria-label={`${have.reduce((a, b) => a + b, 0)} of ${have.length} chunks`} />
}

const COLS = 13
const ROWS = 17
const LOOP = 13

/** A file breaks into chunks, crosses the chain, and is whole again on the other side. */
export function Crossing() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')!
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const cells: { c: number; r: number; shade: number; delay: number }[] = []
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        if (c - (COLS - 4) > r) continue // folded corner
        const n = Math.abs(Math.sin(r * 12.9898 + c * 78.233) * 43758.5453) % 1
        cells.push({ c, r, shade: 0.45 + n * 0.55, delay: (r * COLS + c) / (ROWS * COLS) + n * 0.03 })
      }
    const ease = (x: number) => x * x * (3 - 2 * x)
    let raf = 0
    const frame = (ms: number) => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      const dpr = devicePixelRatio
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const s = Math.min(h / (ROWS + 2), w / 46)
      const pw = COLS * s
      const top = (h - ROWS * s) / 2
      const left = Math.max(8, w * 0.04)
      const right = w - left - pw
      const mid = h / 2
      const t = still ? 0.42 : (ms / 1000 / LOOP) % 1

      // the chain: one tick per block, moving with the traffic
      const x0 = left + pw + s * 2
      const x1 = right - s * 2
      const gap = s * 3
      const shift = still ? 0 : ((ms / 1000) * s * 2.2) % gap
      for (let x = x0 + shift; x < x1; x += gap) {
        g.globalAlpha = 0.5 * Math.min(1, (x - x0) / 60, (x1 - x) / 60)
        g.fillStyle = '#5b6370'
        g.fillRect(x, mid - s * 1.6, 1, s * 3.2)
      }

      const fade = t > 0.94 ? (1 - t) / 0.06 : t < 0.05 ? t / 0.05 : 1
      for (const { c, r, shade, delay } of cells) {
        const p = Math.min(1, Math.max(0, (t - 0.1 - delay * 0.5) / 0.26))
        const lx = left + c * s
        const y = top + r * s
        const rx = right + c * s
        const lane = mid + ((r % 3) - 1) * s - s / 2
        const squeeze = ease(Math.min(1, p / 0.28)) * ease(Math.min(1, (1 - p) / 0.28))
        // ghost outlines, so both pages keep their shape
        g.globalAlpha = 0.55
        g.fillStyle = '#1b1f25'
        g.fillRect(lx, y, s - 1.5, s - 1.5)
        g.fillRect(rx, y, s - 1.5, s - 1.5)
        g.globalAlpha = shade * fade
        g.fillStyle = p > 0 && p < 1 ? '#ffb199' : '#ff6a45'
        g.fillRect(lx + (rx - lx) * ease(p), y + (lane - y) * squeeze, s - 1.5, s - 1.5)
      }
      g.globalAlpha = 1
      if (!still) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    const ro = new ResizeObserver(() => still && requestAnimationFrame(frame))
    ro.observe(canvas)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])
  return <canvas ref={ref} className="crossing" aria-hidden="true" />
}
