/** Moving parts, all made from the same chunks: shapes, clocks, the scroll story and the seal demo. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { roundFor, roundOpens } from './protocol.ts'
import { lock, unlock } from './seal.ts'

export type Shape = 'page' | 'cut' | 'chain' | 'shelf' | 'up' | 'coin' | 'lock' | 'open'
type Cell = [x: number, y: number, shade: number]

const inPage = (c: number, r: number, w: number, fold: number) => c - (w - fold - 1) <= r || c < w - fold
const noise = (a: number, b: number) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1

/** Every shape is drawn on a 30 x 20 grid. */
function cellsFor(shape: Shape): Cell[] {
  const out: Cell[] = []
  const page = (x0: number, y0: number, w: number, h: number, fold: number, gap = 1, shade?: (c: number, r: number) => number) => {
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++)
        if (inPage(c, r, w, fold)) out.push([x0 + c * gap, y0 + r * gap, shade ? shade(c, r) : 0.45 + noise(r, c) * 0.55])
  }
  if (shape === 'page') page(8, 1, 14, 18, 4)
  if (shape === 'cut') page(1, 0, 14, 18, 4, 1.1, (c, r) => 0.4 + noise(r, c) * 0.6)
  if (shape === 'cut') for (const c of out) {
    c[0] = 1 + (c[0] - 1) * 1.85 + (noise(c[0], c[1]) - 0.5) * 1.6
    c[1] = c[1] * 0.98 + (noise(c[1], c[0]) - 0.5) * 1.6
  }
  if (shape === 'chain') {
    // Blocks in a row; the bright cells are this file, the dim ones are everyone else's.
    for (let b = 0; b < 4; b++) {
      for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) out.push([b * 8 + c, 7 + r, noise(b * 7 + r, c) > 0.45 ? 1 : 0.28])
      if (b < 3) out.push([b * 8 + 6.5, 9.5, 0.6])
    }
  }
  if (shape === 'shelf') for (let i = 0; i < 8; i++) page((i % 4) * 7.4 + 1, Math.floor(i / 4) * 10 + 1, 6, 8, 2)
  if (shape === 'up') {
    const arrow = (c: number, r: number) => {
      const dx = Math.abs(c - 6.5)
      return (r >= 4 && r <= 9 && dx <= r - 3.4) || (r > 9 && r < 15 && dx < 1.6)
    }
    page(8, 1, 14, 18, 4, 1, (c, r) => (arrow(c, r) ? 1 : 0.24))
  }
  if (shape === 'coin') {
    for (let r = 0; r < 19; r++)
      for (let c = 0; c < 19; c++) {
        const d = Math.hypot(c - 9, r - 9)
        if (d > 9.4) continue
        const mark = inPage(c - 6, r - 5, 7, 2) && c >= 6 && c < 13 && r >= 5 && r < 14
        out.push([c + 5.5, r + 0.5, d > 7.6 ? 0.85 : mark ? 1 : 0.2])
      }
  }
  if (shape === 'lock' || shape === 'open') {
    const lift = shape === 'open' ? -2 : 0
    for (let r = 0; r < 11; r++)
      for (let c = 0; c < 15; c++) {
        const hole = (Math.hypot(c - 7, r - 4) < 1.7 || (Math.abs(c - 7) < 0.6 && r > 4 && r < 8))
        out.push([c + 7.5, r + 8.5, hole ? 0.12 : 0.5 + noise(r, c) * 0.5])
      }
    for (let r = 0; r < 9; r++)
      for (let c = 0; c < 11; c++) {
        const d = r < 5 ? Math.hypot(c - 5, r - 5) : Math.abs(c - 5)
        const cutAway = shape === 'open' && c > 5 && r > 5
        if (d > 3.2 && d < 5.4 && !cutAway) out.push([c + 9.5, r + lift, 0.9])
      }
  }
  return out
}

const COUNT = 330

/** One flock of cells. When `shape` changes, the same cells fly to the new shape. */
export function Formation({ shape, className = '' }: { shape: Shape; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const goal = useRef<Cell[]>([])
  useEffect(() => {
    const cells = cellsFor(shape)
    // Extra cells stack behind others, so nothing pops in or out.
    goal.current = Array.from({ length: COUNT }, (_, i) => cells[Math.floor((i * cells.length) / COUNT)])
  }, [shape])

  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')!
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const flock = Array.from({ length: COUNT }, (_, i) => ({
      x: noise(i, 1) * 30, y: noise(i, 2) * 20, vx: 0, vy: 0, a: 0, pull: 0.016 + noise(i, 3) * 0.022,
    }))
    const mouse = { x: -99, y: -99 }
    const move = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect()
      mouse.x = ((e.clientX - b.left) / b.width) * 30
      mouse.y = ((e.clientY - b.top) / b.height) * 20
    }
    let raf = 0
    let visible = true
    let last = 0
    const frame = (now: number) => {
      raf = 0
      const steps = Math.min(4, Math.max(1, Math.round((now - last) / 16.7)))
      last = now
      const dpr = devicePixelRatio
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      const s = Math.min(w / 31, h / 21)
      g.setTransform(dpr, 0, 0, dpr, (w - s * 30) * dpr * 0.5, (h - s * 20) * dpr * 0.5)
      g.clearRect(-w, -h, w * 3, h * 3)
      g.fillStyle = '#ff6a45'
      flock.forEach((c, i) => {
        const [tx, ty, shade] = goal.current[i]
        if (still) Object.assign(c, { x: tx, y: ty, a: shade })
        else for (let k = 0; k < steps; k++) {
          const dx = c.x - mouse.x
          const dy = c.y - mouse.y
          const d = Math.hypot(dx, dy)
          const push = d < 3.4 && d > 0 ? (3.4 - d) * 0.05 : 0
          c.vx = (c.vx + (tx - c.x) * c.pull + (push * dx) / (d || 1)) * 0.83
          c.vy = (c.vy + (ty - c.y) * c.pull + (push * dy) / (d || 1)) * 0.83
          c.x += c.vx
          c.y += c.vy
          c.a += (shade - c.a) * 0.06
        }
        const glint = still ? 1 : 0.86 + 0.14 * Math.sin(now / 700 - tx * 0.42 - ty * 0.3)
        g.globalAlpha = Math.max(0, Math.min(1, c.a * glint))
        g.fillRect(c.x * s, c.y * s, s - 1.5, s - 1.5)
      })
      if (visible && !still) raf = requestAnimationFrame(frame)
    }
    const kick = () => { if (!raf) raf = requestAnimationFrame(frame) }
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (visible) kick()
    })
    io.observe(canvas)
    const poll = still ? setInterval(kick, 400) : 0
    addEventListener('pointermove', move, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(poll)
      io.disconnect()
      removeEventListener('pointermove', move)
    }
  }, [])
  return <canvas ref={ref} className={`formation ${className}`} aria-hidden="true" />
}

/** Seconds since 1970, ticking. */
export function useNow(): number {
  const [now, set] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const t = setInterval(() => set(Date.now() / 1000), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

const FONT: Record<string, string> = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111',
}

/** A countdown whose digits are chunks that switch on and off. */
export function CellClock({ until }: { until: number }) {
  const left = Math.max(0, Math.ceil(until - useNow()))
  const days = Math.floor(left / 86400)
  const groups: [number, string][] = [
    ...(days ? [[days, days === 1 ? 'day' : 'days'] as [number, string]] : []),
    [Math.floor(left / 3600) % 24, 'hours'], [Math.floor(left / 60) % 60, 'minutes'], [left % 60, 'seconds'],
  ]
  return (
    <div className="clock" role="timer" aria-label={groups.map(([n, l]) => `${n} ${l}`).join(' ')}>
      {groups.map(([n, label]) => (
        <div key={label}>
          <div className="digits">
            {[...String(n).padStart(2, '0')].map((d, i) => (
              <svg key={i} viewBox="0 0 17 29" aria-hidden="true">
                {[...FONT[d]].map((on, k) => <rect key={k} x={(k % 3) * 6} y={Math.floor(k / 3) * 6} width="5" height="5" className={on === '1' ? 'on' : ''} style={{ transitionDelay: `${k * 14}ms` }} />)}
              </svg>
            ))}
          </div>
          <span>{label}</span>
        </div>
      ))}
    </div>
  )
}

export function timeLeft(until: number, now: number): string {
  const s = Math.max(0, Math.ceil(until - now))
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

const STORY: { shape: Shape; title: string; text: string }[] = [
  { shape: 'page', title: 'Start with a file.', text: 'A song, a build, a letter, a small game. It never leaves your browser in one piece.' },
  { shape: 'cut', title: 'Cut it up.', text: 'The file becomes chunks of 3,276 bytes, each the right size to fill one Solana transaction.' },
  { shape: 'chain', title: 'Write it into blocks.', text: 'The chunks land in blocks beside everyone else’s trades. Each one carries the same address, so they can be found again.' },
  { shape: 'lock', title: 'Lock it, if you like.', text: 'Pick a date and the file is encrypted first. The key does not exist anywhere until that moment.' },
  { shape: 'open', title: 'It opens by itself.', text: 'A public network releases the key on time. Every browser can then rebuild the file and check it, byte for byte.' },
]

/** The shape follows the scroll position. */
export function Story() {
  const ref = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState(0)
  useEffect(() => {
    const items = [...ref.current!.querySelectorAll('li')]
    const on = () => {
      const middle = innerHeight * 0.55
      const i = items.findLastIndex((el) => el.getBoundingClientRect().top < middle)
      setStep(Math.max(0, i))
    }
    on()
    addEventListener('scroll', on, { passive: true })
    return () => removeEventListener('scroll', on)
  }, [])
  return (
    <div className="story" ref={ref}>
      <div className="storyart"><Formation shape={STORY[step].shape} /></div>
      <ol>{STORY.map((s, i) => <li key={s.title} className={i === step ? 'now' : ''}><h3>{s.title}</h3><p>{s.text}</p></li>)}</ol>
    </div>
  )
}

const FIVE: { shape: Shape; text: string }[] = [
  { shape: 'page', text: 'You made a drawing, and you want to keep it safe.' },
  { shape: 'cut', text: 'So you cut it into puzzle pieces.' },
  { shape: 'chain', text: 'You glue each piece into a giant notebook that people all over the world look after together.' },
  { shape: 'page', text: 'Your friend finds the pieces in the notebook and puts the drawing back together.' },
  { shape: 'lock', text: 'Want it to be a surprise? Put it in a box with a clock on it.' },
  { shape: 'open', text: 'When the clock rings, the box pops open for everybody. No peeking before!' },
]

/** The whole idea as a picture book. Turns its own pages until someone takes over. */
export function LikeFive() {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  const [auto, setAuto] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.4 })
    io.observe(ref.current!)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!auto || !seen) return
    const t = setTimeout(() => setAt((at + 1) % FIVE.length), 4600)
    return () => clearTimeout(t)
  }, [auto, seen, at])
  const go = (i: number) => {
    setAuto(false)
    setAt((i + FIVE.length) % FIVE.length)
  }
  return (
    <div className="five" ref={ref}>
      <h2>Explain it like I’m five.</h2>
      <Formation shape={FIVE[at].shape} />
      <p key={at} aria-live={auto ? 'off' : 'polite'}>{FIVE[at].text}</p>
      <div className="row center">
        <button className="button quiet" onClick={() => go(at - 1)}>Back</button>
        <span className="num dim">{at + 1} of {FIVE.length}</span>
        <button className="button quiet" onClick={() => go(at + 1)}>Next</button>
      </div>
    </div>
  )
}

const SECONDS = 15

/** A real time lock, made and opened in the visitor's browser. */
export function SealDemo({ children }: { children?: ReactNode }) {
  const [text, setText] = useState('gm from the past')
  const [state, set] = useState<{ at: 'write' | 'locking' | 'locked' | 'open' | 'error'; cipher: string; until: number; result: string }>({ at: 'write', cipher: '', until: 0, result: '' })
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const run = async () => {
    set({ at: 'locking', cipher: '', until: 0, result: '' })
    try {
      const round = roundFor(Date.now() / 1000 + SECONDS)
      const locked = await lock(round, new TextEncoder().encode(text))
      const until = roundOpens(round)
      const cipher = locked.replace(/-----[^-]+-----|\s/g, '').slice(-64 - text.length)
      if (!alive.current) return
      set({ at: 'locked', cipher, until, result: '' })
      await new Promise((r) => setTimeout(r, Math.max(0, until * 1000 - Date.now()) + 900))
      const result = new TextDecoder().decode(await unlock(locked))
      if (alive.current) set({ at: 'open', cipher, until, result })
    } catch {
      if (alive.current) set({ at: 'error', cipher: '', until: 0, result: '' })
    }
  }
  const shown = state.at === 'open' ? state.result : text
  // Keep words whole; while locked, show the real lock's characters in their place.
  let n = 0
  const words = shown.split(' ').filter(Boolean).map((w) => [...w].map((ch) => ({ i: n, ch: state.at === 'locked' ? state.cipher[n++] : (n++, ch) })))
  return (
    <div className="demo">
      <div>
        <h2>Seal something for {SECONDS} seconds.</h2>
        <p>Type a message and lock it. This is a real time lock running in your browser, with no wallet and no SOL needed. Until the clock runs out, we can’t open it either.</p>
        <form onSubmit={(e) => { e.preventDefault(); void run() }}>
          <input value={text} maxLength={28} aria-label="Message to seal" disabled={state.at === 'locking' || state.at === 'locked'}
            onChange={(e) => { setText(e.target.value); set({ at: 'write', cipher: '', until: 0, result: '' }) }} />
          <button className="button" disabled={!text.trim() || state.at === 'locking' || state.at === 'locked'}>
            {state.at === 'locking' ? 'Locking…' : state.at === 'locked' ? 'Sealed' : state.at === 'open' ? 'Seal it again' : 'Seal it'}
          </button>
        </form>
        {children}
      </div>
      <div className={`letters ${state.at}`} aria-live="polite">
        <div className="tiles" role="img" aria-label={state.at === 'locked' ? 'Sealed message' : shown}>
          {words.map((word) => <div key={word[0].i}>{word.map(({ i, ch }) => <span key={i} style={{ animationDelay: `${i * 35}ms` }}><i key={state.at + ch}>{ch}</i></span>)}</div>)}
        </div>
        {state.at === 'locked' ? <CellClock until={state.until} /> : (
          <p>{state.at === 'open' ? 'The key was published, and it opened.' : state.at === 'error' ? 'Could not reach the drand network. Try again.' : 'Your message, readable by anyone.'}</p>
        )}
      </div>
    </div>
  )
}
