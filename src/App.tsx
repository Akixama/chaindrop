import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { readManifest, type Download, type FileInfo, type LibraryFile } from './download.ts'
import { ago, bytes, count, duration, explorer, kindOf, short, sol } from './format.ts'
import { CellClock, Formation, LikeFive, SealDemo, Story, timeLeft, useNow, type Shape } from './motion.tsx'
import { ChunkMap, Crossing, FileMark, PageArt } from './pieces.tsx'
import { CHUNK_BYTES, LAMPORTS_PER_TX, LIBRARY, roundOpens } from './protocol.ts'
import { BUNDLE_SIZE, BUNDLE_TIP, CHUNKS_PER_SECOND, COIN, DEFAULT_RPC, MAINNET, NETWORK, SENDS_PER_SECOND } from './network.ts'
import { assertNetwork, WrongNetwork } from './rpc.ts'
import {
  clearUpload, connection, openDownload, pauseUpload, privateKey, rpcUrl, saveRpc, startUpload, useBalance,
  useLibrary, useUpload, wallet, type Library,
} from './store.ts'
import { seal } from './seal.ts'
import { chunksFor, lamportsFor, prepare, secondsFor, type Prepared } from './upload.ts'
import { parseAddress, withdrawAll } from './withdraw.ts'

const me = wallet.publicKey.toBase58()

function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, '').split('/')
  const [route, set] = useState(read)
  useEffect(() => {
    const on = () => {
      set(read())
      scrollTo(0, 0)
    }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return route
}

export default function App() {
  const [page, id] = useRoute()
  const library = useLibrary()
  const balance = useBalance()
  const up = useUpload()
  const [fileShape, setFileShape] = useState<Shape>('page')
  const shapes: Record<string, Shape> = { library: 'shelf', upload: 'up', wallet: 'coin', how: 'chain', f: fileShape }
  const link = (to: string, label: string) => (
    <a href={`#/${to}`} aria-current={page === to ? 'page' : undefined}>{label}</a>
  )
  return (
    <>
      <header>
        <a className="logo" href="#/"><img src="/favicon.svg" alt="" width="16" height="20" />chaindrop</a>
        <nav>{link('library', 'Library')}{link('wallet', 'Wallet')}{link('how', 'How it works')}</nav>
        <a className="balance" href="#/wallet">{balance === null ? NETWORK : `${sol(balance)} ${COIN}`}</a>
        <a className="button small" href="#/upload">
          {up?.status === 'sending' ? `Uploading ${Math.floor((up.done / up.have.length) * 100)}%` : 'Drop a file'}
        </a>
      </header>
      {page !== '' && <Formation className="headart" shape={shapes[page] ?? 'cut'} />}
      <main key={page + (id ?? '')}>
        {page === '' && <Home library={library} />}
        {page === 'library' && <LibraryPage library={library} />}
        {page === 'upload' && <UploadPage balance={balance} />}
        {page === 'wallet' && <WalletPage balance={balance} />}
        {page === 'how' && <How />}
        {page === 'f' && id && <FilePage signature={id} onShape={setFileShape} />}
        {!['', 'library', 'upload', 'wallet', 'how', 'f'].includes(page) && (
          <PageHead title="Nothing here.">That page does not exist. <a href="#/library">Open the library</a>.</PageHead>
        )}
      </main>
      <footer>
        <span>{MAINNET ? 'chaindrop runs on Solana mainnet. Fees are paid in real SOL.' : 'chaindrop runs on Solana devnet with test SOL. Devnet can be reset, so keep your own copy.'}</span>
        <a href={explorer('address', LIBRARY.toBase58())} target="_blank" rel="noreferrer">Library on the explorer</a>
      </footer>
    </>
  )
}

function PageHead({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="pagehead">
      <div><h1>{title}</h1><p>{children}</p></div>
      {action}
    </div>
  )
}

function Home({ library }: { library: Library }) {
  const files = library.files ?? []
  return (
    <>
      <section className="hero">
        <h1>Files that live <em>inside Solana.</em></h1>
        <p>chaindrop keeps your file inside Solana itself, cut into small pieces and tucked into transactions. Share it right away, or seal it until a date you pick. When the time comes it opens for everyone at once, and nobody can peek early, not even us.</p>
        <div className="row center">
          <a className="button" href="#/upload">Drop a file</a>
          <a className="button quiet" href="#/library">Browse the library</a>
        </div>
        <Crossing />
        <dl className="numbers">
          <div><dt>bytes of file per transaction</dt><dd>{count(CHUNK_BYTES)}</dd></div>
          <div><dt>SOL to store 1 MB</dt><dd>{(lamportsFor(1e6) / 1e9).toFixed(4)}</dd></div>
          {files.length > 0
            ? <div><dt>{files.length === 1 ? 'file' : 'files'} in the library</dt><dd>{count(files.length)}</dd></div>
            : <div><dt>largest file you can drop</dt><dd>100 MB</dd></div>}
        </dl>
      </section>
      <section><LikeFive /></section>
      <section><SealDemo /></section>
      <section><Story /></section>
      <section>
        <div className="sectionhead"><h2>Latest drops.</h2><a href="#/library">See all</a></div>
        <Wall library={library} files={files.slice(0, 4)} ghosts={4} />
      </section>
      <section>
        <h2>What a seal is good for.</h2>
        <ul className="uses">
          <li><b>Releases</b><span>Publish the album, build or chapter today. It opens for everyone in the same second.</span></li>
          <li><b>Predictions</b><span>Write your call now and let it open after the event. Nobody can say you edited it.</span></li>
          <li><b>Giveaways</b><span>Seal the answer before the game starts, so players know it was never changed.</span></li>
          <li><b>Letters</b><span>Leave something for a birthday, an anniversary or next year’s you.</span></li>
        </ul>
      </section>
      <section>
        <h2>Compared with the usual ways.</h2>
        <div className="tablewrap"><table>
          <thead><tr><th /><th>Cloud link</th><th>Torrent</th><th>chaindrop</th></tr></thead>
          <tbody>
            <tr><th>Who has to keep it online</th><td>The company</td><td>Someone seeding</td><td>Solana’s record keepers</td></tr>
            <tr><th>Who can remove it</th><td>You or the company</td><td>Nobody directly</td><td>Nobody directly</td></tr>
            <tr><th>Can prove when it was made</th><td>No</td><td>No</td><td>Yes, by its block</td></tr>
            <tr><th>Can open at a set time</th><td>If you trust the company</td><td>No</td><td>Yes, by time lock</td></tr>
          </tbody>
        </table></div>
      </section>
      <section className="closing">
        <h2>What will you leave on the chain?</h2>
        <a className="button" href="#/upload">Drop a file</a>
      </section>
    </>
  )
}

/** The library as pages on a wall. Ghost pages fill the gaps while it is young. */
function Wall({ library, files, ghosts = 8 }: { library: Library; files: LibraryFile[]; ghosts?: number }) {
  const now = useNow()
  const waiting = !library.files
  const empty = Math.max(0, ghosts - files.length)
  return (
    <ul className="wall">
      {files.map(({ signature, manifest: m, time }, i) => {
        const opens = m.seal ? roundOpens(m.seal.round) : 0
        const sealed = opens > now
        return (
          <li key={signature} style={{ '--i': i } as CSSProperties}>
            <a href={`#/f/${signature}`}>
              <PageArt hash={m.sha256} hollow={sealed} />
              <b>{m.name}</b>
              <span className="num">{sealed ? <em>Opens in {timeLeft(opens, now)}</em> : m.seal ? 'Opened' : `${bytes(m.size)}, ${ago(time)}`}</span>
            </a>
          </li>
        )
      })}
      {Array.from({ length: empty }, (_, i) => (
        <li key={`ghost${i}`} className="ghost" style={{ '--i': files.length + i } as CSSProperties}>
          <a href="#/upload" tabIndex={i ? -1 : 0} aria-hidden={i > 0}>
            <PageArt hash={GHOST} hollow />
            <b>{i > 0 ? '\u00a0' : waiting ? library.error || `Reading ${NETWORK}…` : files.length ? 'Yours could be next' : 'Be the first drop'}</b>
            <span className="num">{i > 0 || waiting ? '\u00a0' : 'Drop a file'}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
const GHOST = '8'.repeat(64)

function LibraryPage({ library }: { library: Library }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [error, setError] = useState('')
  const kindFor = (f: LibraryFile) => (f.manifest.seal ? 'sealed' : kindOf(f.manifest.mime))
  const files = (library.files ?? []).filter(
    (f) => (kind === 'all' || kindFor(f) === kind) && f.manifest.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const labels: Record<string, string> = { all: 'All', sealed: 'Sealed', video: 'Video', audio: 'Audio', image: 'Images', page: 'Games and pages', text: 'Text', other: 'Other' }
  const filtering = kind !== 'all' || query.trim() !== ''
  return (
    <>
      <PageHead
        title="Everything on the wall."
        action={
          <form className="open" onSubmit={(e) => {
            e.preventDefault()
            const text = String(new FormData(e.currentTarget).get('sig')).trim()
            const sig = /[1-9A-HJ-NP-Za-km-z]{80,90}/.exec(text)?.[0]
            if (sig) location.hash = `#/f/${sig}`
            else setError('That is not a file link or signature.')
          }}>
            <input name="sig" placeholder="Paste a file link or signature" aria-label="File link or signature" onChange={() => setError('')} />
            <button className="button quiet">Open</button>
            {error && <p className="error">{error}</p>}
          </form>
        }
      >Every drop, read straight from the chain. Each page is drawn from its file’s own hash.</PageHead>
      <div className="filters">
        <input type="search" placeholder="Search by name" aria-label="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} />
        {Object.entries(labels).map(([k, label]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
      </div>
      {filtering && library.files && !files.length ? <p className="empty">Nothing matches that.</p> : <Wall key={kind} library={library} files={files} ghosts={filtering ? 0 : 8} />}
    </>
  )
}

function UploadPage({ balance }: { balance: number | null }) {
  const up = useUpload()
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const [sealing, setSealing] = useState(false)
  const [when, setWhen] = useState(() => localTime(Date.now() + 86_400_000))
  const [label, setLabel] = useState('')

  const take = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      setPrepared(await prepare(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }

  const start = async () => {
    if (!prepared) return
    if (!sealing) return startUpload(prepared)
    const at = new Date(when).getTime()
    if (!(at > Date.now() + 60_000)) return setError('Pick a time at least a minute from now.')
    if (at > Date.now() + 366 * 86_400_000) return setError('Seals can last up to one year.')
    setBusy(true)
    setError('')
    try {
      startUpload(await seal(prepared, Math.floor(at / 1000), label))
    } catch {
      setError('Could not make the lock. Try again.')
    }
    setBusy(false)
  }

  if (up) return <UploadProgress />

  const m = prepared?.manifest
  const short_ = prepared && balance !== null && balance < prepared.lamports + 890_880
  return (
    <>
      <PageHead title="Drop a file.">Uploads are public and nobody can delete them. Don’t upload anything private.</PageHead>
      <label
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          void take(e.dataTransfer.files[0])
        }}
      >
        <input type="file" onChange={(e) => void take(e.target.files?.[0])} />
        {m ? <FileMark hash={m.sha256} size={72} /> : <FileMark hash={'0'.repeat(64)} size={72} />}
        <b>{busy ? 'Reading the file…' : m ? m.name : 'Drop a file, or click to choose'}</b>
        <span className="dim">{m ? 'Click to choose a different one' : 'Small files work best. A 1 MB file takes about ' + duration(secondsFor(chunksFor(1e6))) + '.'}</span>
      </label>
      {error && <p className="error">{error}</p>}
      {prepared && m && (
        <>
          <fieldset className="when">
            <legend>Who can open it?</legend>
            <label><input type="radio" name="when" checked={!sealing} onChange={() => setSealing(false)} /><b>Everyone, now</b><span>It appears in the library as soon as it lands.</span></label>
            <label><input type="radio" name="when" checked={sealing} onChange={() => setSealing(true)} /><b>Everyone, later</b><span>Encrypted until the time you pick. You can’t change it or open it early.</span></label>
          </fieldset>
          {sealing && (
            <div className="sealform">
              <label>Opens at<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
              <div className="filters">{([['10 minutes', 6e5], ['1 hour', 36e5], ['1 day', 864e5], ['1 week', 6048e5]] as const).map(([t, ms]) => <button key={t} onClick={() => setWhen(localTime(Date.now() + ms))}>{t}</button>)}</div>
              <label>Public title<input value={label} maxLength={80} placeholder="Sealed file" onChange={(e) => setLabel(e.target.value)} /></label>
              <p className="dim">People see this title, the size and the countdown. The real name and contents stay hidden.</p>
            </div>
          )}
          <dl className="numbers left">
            <div><dt>{m.encoding === 'gz' ? `on chain, from ${bytes(m.size)}` : 'on chain'}</dt><dd>{bytes(m.storedBytes)}</dd></div>
            <div><dt>transactions</dt><dd>{count(m.chunkCount + 1)}</dd></div>
            <div><dt>{COIN} in fees</dt><dd>{sol(prepared.lamports)}</dd></div>
            <div><dt>estimated time</dt><dd>{duration(secondsFor(m.chunkCount))}</dd></div>
          </dl>
          {short_ ? (
            <p>Your wallet needs {MAINNET ? '' : 'free '}{COIN} first. <a href="#/wallet">{MAINNET ? 'Add some' : 'Get some'}</a>, then come back.</p>
          ) : (
            <button className="button" disabled={busy} onClick={() => void start()}>{busy ? 'Locking…' : `${sealing ? 'Seal and upload' : 'Upload'} for ${sol(prepared.lamports)} ${COIN}`}</button>
          )}
        </>
      )}
    </>
  )
}

/** A Date in the format datetime-local inputs use. */
function localTime(ms: number): string {
  const d = new Date(ms)
  return new Date(ms - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function UploadProgress() {
  const up = useUpload()!
  const m = up.prepared.manifest
  const left = (up.have.length - up.done) / CHUNKS_PER_SECOND
  const title = { sending: 'Writing to the chain.', done: 'It’s on chain.', stopped: 'Upload stopped.' }[up.status]
  return (
    <>
      <PageHead title={title} action={
        up.status === 'sending' ? <button className="button quiet" onClick={pauseUpload}>Pause</button>
          : up.status === 'done' ? <div className="row"><a className="button" href={`#/f/${up.signature}`} onClick={() => setTimeout(clearUpload)}>Open the file</a><button className="button quiet" onClick={clearUpload}>Upload another</button></div>
            : <div className="row"><button className="button" onClick={() => startUpload(up.prepared)}>Resume</button><button className="button quiet" onClick={clearUpload}>Choose another file</button></div>
      }>
        {up.status === 'stopped' ? up.error : up.status === 'sending' ? (m.seal ? 'Keep this tab open until it finishes. A sealed upload can’t resume once the tab closes.' : 'Keep this tab open. If it closes, pick the same file again and it will carry on.') : m.name}
      </PageHead>
      <p className="num">
        {count(up.done)} of {count(up.have.length)} chunks confirmed
        {up.status === 'sending' && <span className="dim">, {up.done === up.have.length ? 'writing the manifest' : `about ${duration(left + 4)} left`}</span>}
      </p>
      <ChunkMap have={up.have} version={up.done} />
    </>
  )
}

type OnShape = (shape: Shape) => void

function FilePage({ signature, onShape }: { signature: string; onShape: OnShape }) {
  const [info, setInfo] = useState<FileInfo | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    readManifest(connection, signature).then((i) => live && setInfo(i), (e: Error) => live && setError(e.message))
    return () => void (live = false)
  }, [signature])
  if (error) return <PageHead title="File not found.">{error} <a href="#/library">Back to the library</a>.</PageHead>
  if (!info) return <PageHead title="Finding the file.">Reading its manifest from {NETWORK}…</PageHead>
  return <OpenFile info={info} onShape={onShape} />
}

function useDownload(info: FileInfo): Download {
  const d = useMemo(() => openDownload(info), [info])
  useSyncExternalStore(useCallback((fn: () => void) => d.subscribe(fn), [d]), () => d.version)
  return d
}

function OpenFile({ info, onShape }: { info: FileInfo; onShape: OnShape }) {
  const d = useDownload(info)
  const status = d.status
  const sealedFile = !!info.manifest.seal
  useEffect(() => {
    onShape(status === 'reading' ? 'cut' : !sealedFile ? 'page' : status === 'done' ? 'open' : 'lock')
  }, [status, sealedFile, onShape])
  const opens = info.manifest.seal ? roundOpens(info.manifest.seal.round) : 0
  const m = info.manifest
  const url = useMemo(
    // Never the uploader's type: opening a stored HTML file on this origin could read the wallet key.
    () => (d.file ? URL.createObjectURL(new Blob([d.file as BlobPart], { type: 'application/octet-stream' })) : ''),
    [d.file],
  )
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  return (
    <>
      <div className="filehead">
        <FileMark hash={m.sha256} size={64} />
        <div>
          <h1>{d.name}</h1>
          <p>
            {d.status === 'done' ? (sealedFile ? 'The time came and the seal opened. The hash matches.' : 'Rebuilt from the chain. The hash matches.')
              : d.status === 'sealed' ? `Sealed until ${new Date(opens * 1000).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' })}. Nobody can open it before then.`
              : d.status === 'failed' ? <span className="error">{d.error}</span>
                : `Reading it out of Solana, ${count(d.received)} of ${count(m.chunkCount)} chunks`}
          </p>
        </div>
        <div className="row">
          {url && <a className="button" href={url} download={d.name}>Download</a>}
          <Copy text={location.href} label="Copy link" className="button quiet" />
        </div>
      </div>
      {d.status === 'sealed' && <div className="sealedstage"><CellClock until={opens} /><p>All the bytes are here, but the key does not exist yet. Leave this open and it will unlock by itself.</p></div>}
      <Preview d={d} />
      <ChunkMap have={d.have} version={d.received} />
      <dl className="facts">
        <div><dt>Size</dt><dd>{bytes(d.file?.length ?? m.size)}{m.encoding === 'gz' && ` (${bytes(m.storedBytes)} compressed)`}</dd></div>
        <div><dt>Uploaded</dt><dd>{ago(info.time)}</dd></div>
        <div><dt>Uploaded by</dt><dd><a href={explorer('address', info.uploader)} target="_blank" rel="noreferrer">{info.uploader === me ? 'you' : short(info.uploader)}</a></dd></div>
        <div><dt>File address</dt><dd><a href={explorer('address', m.address)} target="_blank" rel="noreferrer">{short(m.address)}</a></dd></div>
        <div><dt>Manifest</dt><dd><a href={explorer('tx', info.signature)} target="_blank" rel="noreferrer">{short(info.signature)}</a></dd></div>
        <div><dt>SHA-256</dt><dd>{m.sha256.slice(0, 16)}… <Copy text={m.sha256} label="Copy" /></dd></div>
      </dl>
    </>
  )
}

function Preview({ d }: { d: Download }) {
  const m = d.info.manifest
  const kind = kindOf(d.mime)
  const [run, setRun] = useState(false)
  const [streaming, setStreaming] = useState(() => !!navigator.serviceWorker?.controller)
  useEffect(() => {
    // The first visit has no active worker yet; it takes over within a moment.
    const on = () => setStreaming(true)
    navigator.serviceWorker?.addEventListener('controllerchange', on)
    return () => navigator.serviceWorker?.removeEventListener('controllerchange', on)
  }, [])
  const media = kind === 'video' || kind === 'audio' || kind === 'image'
  const blob = useMemo(() => (media && d.file ? URL.createObjectURL(new Blob([d.file as BlobPart], { type: d.mime })) : ''), [media, d.file, d.mime])
  useEffect(() => () => void (blob && URL.revokeObjectURL(blob)), [blob])
  const text = useMemo(() => ((kind === 'text' || kind === 'page') && d.file ? new TextDecoder().decode(d.file) : ''), [kind, d.file])

  if (m.seal && !d.file) return null
  if (kind === 'video' || kind === 'audio') {
    const src = streaming && !m.seal && m.encoding === 'raw' ? `/_play/${d.info.signature}` : blob
    if (!src) return <div className="stage waiting">Plays when the file has arrived</div>
    return kind === 'video' ? <video className="stage" src={src} controls autoPlay muted playsInline /> : <audio src={src} controls />
  }
  if (!d.file) return kind === 'other' ? null : <div className="stage waiting">Reading…</div>
  if (kind === 'image') return <img className="stage" src={blob} alt={d.name} />
  if (kind === 'text') return <pre className="stage text">{text.slice(0, 50_000)}</pre>
  if (kind === 'page') {
    return run ? (
      // Sandboxed without allow-same-origin, so an uploaded page cannot reach the wallet key.
      <iframe className="stage page" title={d.name} sandbox="allow-scripts allow-pointer-lock" srcDoc={text} />
    ) : (
      <div className="stage waiting"><p>This file is a web page or game. It runs in a locked frame, away from your wallet.</p><button className="button" onClick={() => setRun(true)}>Run it</button></div>
    )
  }
  return null
}

function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text).catch(() => {
    const t = document.createElement('textarea')
    t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'
    document.body.appendChild(t); t.select()
    try { document.execCommand('copy') } catch { throw new Error('copy failed') }
    finally { document.body.removeChild(t) }
  })
}

function Copy({ text, label, className = 'textbutton' }: { text: string; label: string; className?: string }) {
  const [state, set] = useState('')
  const timer = useRef(0)
  return (
    <button className={className} onClick={() => {
      copyText(text).then(() => set('Copied'), () => set('Copy failed'))
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => set(''), 1500)
    }}>{state || label}</button>
  )
}

/** File bytes a balance can pay for, after the minimum a Solana wallet has to keep while in use. */
const roomFor = (balance: number) => Math.max(0, Math.floor((balance - 890_880) / (LAMPORTS_PER_TX + (MAINNET ? BUNDLE_TIP / BUNDLE_SIZE : 0))) - 1) * CHUNK_BYTES

function WalletPage({ balance }: { balance: number | null }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const funded = !!balance && balance > 1_000_000
  const room = roomFor(balance ?? 0)
  const tank = useMemo(() => new Uint8Array(300).fill(1, 0, Math.min(300, Math.ceil(room / 1e6))), [room])
  const step = (done: boolean, now: boolean) => (done ? 'done' : now ? 'now' : '')
  return (
    <>
      <PageHead title={MAINNET ? 'Top up, drop, take the rest back.' : 'Fill it with test SOL.'}>
        {MAINNET ? 'This browser has its own small wallet for uploads. Send it a little SOL, and withdraw what’s left whenever you like.' : 'This browser has its own wallet. Test SOL is free, and every bit of it turns into room on the chain.'}
      </PageHead>
      <ol className="fund">
        <li className={step(copied || funded, !copied)}>
          <b>Copy your address</b>
          <span className="address">{me}</span>
          <button className="button quiet" onClick={() => copyText(me).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy address'}</button>
        </li>
        <li className={step(funded, copied)}>
          <b>{MAINNET ? 'Send a little SOL' : 'Ask the faucet'}</b>
          <span>{MAINNET ? `From Phantom or any wallet. 0.01 SOL holds about ${bytes(roomFor(1e7))}.` : 'Paste the address at Solana’s own faucet and choose devnet.'}</span>
          {!MAINNET && <a className="button" href="https://faucet.solana.com" target="_blank" rel="noreferrer">Open the faucet</a>}
        </li>
        <li className={step(funded, copied)}>
          <b>{funded ? 'You’re ready' : 'Wait for it to land'}</b>
          <span>{funded ? 'Your wallet can pay for uploads.' : 'This page checks every 10 seconds.'}</span>
          {funded && <a className="button" href="#/upload">Drop a file</a>}
        </li>
      </ol>
      <section>
        <h2>{balance === null ? 'Checking your wallet.' : room ? `Room for about ${bytes(room)}.` : 'No room yet.'}</h2>
        <p className="dim">{balance === null ? '–' : sol(balance)} {COIN}. Each square is 1 MB you could store{room > 300e6 ? ', and there is more than fits here' : ''}.</p>
        <ChunkMap have={tank} version={room} />
      </section>
      <Calculator />
      <section>
        <h2>Keep in mind.</h2>
        <p className="dim">{MAINNET
          ? 'This wallet signs uploads without asking and its key lives in this browser. Keep only what you need for uploads here. If you clear your browser data without a backup, the SOL in it is gone for good.'
          : 'The wallet signs uploads without asking, so only ever send it devnet SOL. Clearing your browser data deletes it.'}</p>
        <Backup />
      </section>
      <Withdraw balance={balance} />
      <section>
        <h2>Connection.</h2>
        <p className="dim">Everyone here shares one connection to Solana. Paste a {NETWORK} RPC address of your own for more reliable uploads.</p>
        <form className="open" onSubmit={async (e) => {
          e.preventDefault()
          const url = String(new FormData(e.currentTarget).get('rpc')).trim() || DEFAULT_RPC
          setBusy(true)
          setError('')
          try {
            await assertNetwork(url)
            saveRpc(url)
          } catch (err) {
            setError(err instanceof WrongNetwork ? err.message : 'Could not connect to that address.')
            setBusy(false)
          }
        }}>
          <input name="rpc" defaultValue={rpcUrl === DEFAULT_RPC ? '' : rpcUrl} placeholder="Shared connection" aria-label="RPC address" />
          <button className="button quiet" disabled={busy}>{busy ? 'Checking…' : 'Save'}</button>
          {error && <p className="error">{error}</p>}
        </form>
      </section>
    </>
  )
}

function Backup() {
  const [sure, setSure] = useState(false)
  if (!sure) return <button className="button quiet backup" onClick={() => setSure(true)}>Back up this wallet</button>
  return (
    <div className="backup row">
      <p className="dim">Anyone with this key can take the SOL in it. Save it somewhere private. Phantom can import it.</p>
      <Copy text={privateKey()} label="Copy private key" className="button quiet" />
      <button className="textbutton" onClick={() => setSure(false)}>Cancel</button>
    </div>
  )
}

function Withdraw({ balance }: { balance: number | null }) {
  const up = useUpload()
  const [to, setTo] = useState('')
  const [checked, setChecked] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')
  const amount = Math.max(0, (balance ?? 0) - LAMPORTS_PER_TX)
  if (!amount && !sent) return null
  const submit = async () => {
    setError('')
    try {
      const address = parseAddress(to)
      // First press shows exactly what will happen; the second one sends.
      if (checked !== address.toBase58()) return setChecked(address.toBase58())
      setBusy(true)
      setSent(await withdrawAll(connection, wallet, address))
      setTo('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setChecked('')
    setBusy(false)
  }
  return (
    <section>
      <h2>Take it back.</h2>
      <p className="dim">Send everything left in this wallet to another one.</p>
      <form className="open" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <input value={to} placeholder="Your main wallet’s address" aria-label="Address to send to" disabled={busy} onChange={(e) => { setTo(e.target.value); setChecked(''); setSent('') }} />
        <button className={`button ${checked ? '' : 'quiet'}`} disabled={busy || !to.trim() || up?.status === 'sending'}>
          {busy ? 'Sending…' : checked ? `Send ${sol(amount)} ${COIN}` : 'Withdraw'}
        </button>
        {checked && !busy && <p className="full">This sends everything to {short(checked)}. It can’t be undone.</p>}
        {up?.status === 'sending' && <p className="full dim">Wait for your upload to finish first.</p>}
        {error && <p className="error">{error}</p>}
        {sent && <p className="full">Sent. <a href={explorer('tx', sent)} target="_blank" rel="noreferrer">See the transaction</a>.</p>}
      </form>
    </section>
  )
}

function Calculator() {
  const [power, setPower] = useState(6)
  const size = Math.round(10 ** power)
  return (
    <section>
      <h2>What does a file cost?</h2>
      <input className="slider" type="range" min="4" max="8" step="0.01" value={power} aria-label="File size" aria-valuetext={bytes(size)} onChange={(e) => setPower(Number(e.target.value))} />
      <dl className="numbers left">
        <div><dt>file size</dt><dd>{bytes(size)}</dd></div>
        <div><dt>transactions</dt><dd>{count(chunksFor(size) + 1)}</dd></div>
        <div><dt>{COIN} in fees</dt><dd>{(lamportsFor(size) / 1e9).toFixed(5)}</dd></div>
        <div><dt>to upload</dt><dd>{duration(secondsFor(chunksFor(size)))}</dd></div>
      </dl>
    </section>
  )
}

/** To scale: what fills a full 4,096-byte transaction. */
function Anatomy() {
  const parts: [string, number, string][] = [
    ['Your file', 3780, 'One 3,276-byte chunk. Written as text it takes up about 15% more.'],
    ['Addresses', 96, 'Who paid, which file this belongs to, and the Memo program.'],
    ['Signature', 64, 'Proof that the uploader sent it.'],
    ['Everything else', 156, 'A recent block, limits, the chunk’s number, and room for a tip.'],
  ]
  const [at, setAt] = useState(0)
  return (
    <section>
      <h2>Inside one transaction.</h2>
      <div className="anatomy">
        {parts.map(([name, n], i) => <button key={name} aria-pressed={i === at} aria-label={name} style={{ flexGrow: n }} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onClick={() => setAt(i)} />)}
      </div>
      <div className="anatomytext"><b>{parts[at][0]}</b><span className="num">{count(parts[at][1])} of 4,096 bytes</span><span>{parts[at][2]}</span></div>
    </section>
  )
}

function How() {
  const qa: [string, ReactNode][] = [
    ['Is there a server?', 'We don’t run one. The site is static files, and your browser talks to a public Solana RPC server to read and write the chain.'],
    ['Is there a Solana program?', 'No custom one. Chunks are written with the Memo program, which has been on Solana for years.'],
    ['Who holds the key to a sealed file?', 'Nobody. The file is encrypted, and its key is locked to a future moment of drand, a public network run by many independent organisations. When that moment comes, the network publishes what is needed to open it. You would have to break the network’s cryptography, or get most of its operators to cheat, to open a file early.'],
    ['Can I open my own sealed file early?', 'Not from the chain. You still have the original on your disk, of course.'],
    ['Will my file stay forever?', MAINNET ? 'It becomes part of Solana’s history, which many independent operators archive. Nobody can honestly promise forever, so keep your own copy of anything precious.' : 'Not on devnet. Devnet is a test network: it can be reset, and servers clear old history. Keep your own copy.'],
    ['Who can see my file?', 'Everyone, once it is open. It is listed in the library. We can take a file off this site’s list, but neither you nor we can delete it from the chain.'],
    ['Why do uploads take a while?', MAINNET ? 'Every chunk is its own transaction. They go out in groups of five through Jito, a service that passes them to block producers for a small tip, which is part of the price you see. If Jito is busy, the rest goes the slower way, about one a second.' : `This site’s connection sends about ${SENDS_PER_SECOND} transactions a second. Reading is much faster, because one request returns up to 1,000 chunks.`],
    ['Can an uploaded page steal my wallet?', 'Pages run in a sandboxed frame that cannot read this site’s storage. Even so, only keep in this wallet what you need for uploads.'],
  ]
  return (
    <>
      <PageHead title="The chain is the hard drive.">What happens to a file between your disk and someone else’s screen.</PageHead>
      <ol className="steps">
        <li><b>Compress.</b><span>Text and documents are gzipped first. Video and audio stay as they are, so they can stream.</span></li>
        <li><b>Lock, if asked.</b><span>Sealed files are encrypted here, in your browser, before anything is sent. The key is locked to the time you chose and then thrown away.</span></li>
        <li><b>Write backwards.</b><span>The last chunk goes first. Solana lists newest transactions first, so a reader gets the start of the file straight away.</span></li>
        <li><b>Resend.</b><span>Networks drop transactions. Every chunk is checked, and missing ones are sent again.</span></li>
        <li><b>Sign off.</b><span>A final manifest records the name, size and SHA-256 hash. Its signature is the share link.</span></li>
        <li><b>Rebuild.</b><span>The reader ignores anything written after the manifest, then checks the hash before offering the download.</span></li>
      </ol>
      <Anatomy />
      <section>
        <h2>Questions.</h2>
        {qa.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
      </section>
    </>
  )
}
