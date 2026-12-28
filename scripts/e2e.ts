// Full round trip against the mock RPC. Run: npm test
import assert from 'node:assert/strict'
import { Keypair, PublicKey } from '@solana/web3.js'
const mode = process.argv[2] ?? 'main'
const port = { main: '8898', big: '8897', nomemo: '8896', helius: '8895', land: '8894', miss: '8893', refuse: '8892' }[mode]!
if (mode === 'nomemo' || mode === 'helius') process.env.NO_MEMO = '1'
if (mode === 'helius') process.env.BULK = '1'
process.env.PORT = port
const bundling = ['land', 'miss', 'refuse'].includes(mode)
if (bundling) process.env.BUNDLES = mode
process.env.DROP = '0.03'
process.env.FAST = '1'
const { server, stats } = await import('./mock-rpc.mjs')
const { connect } = await import('../src/rpc.ts')
const { prepare, upload } = await import('../src/upload.ts')
const { seal, openSeal } = await import('../src/seal.ts')
const { Download, listLibrary, readManifest } = await import('../src/download.ts')
const { CHUNK_BYTES, signTransaction, encodeChunk, cleanName, decodeMemo, toBase64, toBase127, fromBase127, sha256Hex, LIBRARY } = await import('../src/protocol.ts')

const c = connect(`http://127.0.0.1:${port}`)
const payer = Keypair.generate()
const mem = new Map<string, string>()
const store = { get: (k: string) => mem.get(k) ?? null, set: (k: string, v: string) => void mem.set(k, v), remove: (k: string) => void mem.delete(k) }
const fast = { perSecond: 1000, staleMs: 2000, pollMs: 200 }
if (bundling) Object.assign(fast, { bundleUrls: Array.from({ length: 4 }, (_, i) => `http://127.0.0.1:${port}/${i}`), perSecond: mode === 'land' ? 1 : 20 })
const never = new AbortController().signal
const random = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536)); return b }
const finish = (d: InstanceType<typeof Download>) => new Promise<void>((r) => { const t = setInterval(() => { if (d.status === 'done' || d.status === 'failed') { clearInterval(t); r() } }, 20) })

async function roundTrip(label: string, file: File) {
  const p = await prepare(file)
  const { signature } = await upload(c, payer, p, store, () => {}, never, fast)
  const info = await readManifest(c, signature)
  assert.equal(info.uploader, payer.publicKey.toBase58())
  const d = new Download(c, info)
  await finish(d)
  assert.equal(info.manifest.name, cleanName(file.name))
  assert.equal(d.status, 'done', d.error)
  assert.deepEqual(Buffer.from(d.file!), Buffer.from(await file.arrayBuffer()))
  console.log('ok', label, `${p.manifest.chunkCount} chunks, ${p.manifest.encoding}, ${d.requests} read request(s)`)
  return info
}

if (mode === 'helius') {
  await roundTrip('Helius-style server', new File([random(1_000_000)], 'h.bin'))
  assert.equal((await listLibrary(c)).length, 1)
  assert.ok((stats.calls as Record<string, number>).getTransaction <= 2, 'should not read one by one')
  console.log('reads', JSON.stringify(stats.calls))
  process.exit(0)
}

if (bundling) {
  const start = Date.now()
  const info = await roundTrip(`bundles ${mode}`, new File([random(300_000)], 'x.bin'))
  const page = await c.getSignaturesForAddress(new PublicKey(info.manifest.address), { limit: 1000 })
  assert.equal(page.length, info.manifest.chunkCount + 1, 'every chunk is paid for once')
  console.log('ok nothing sent twice,', ((Date.now() - start) / 1000).toFixed(1) + 's', JSON.stringify(stats))
  process.exit(0)
}

if (mode === 'nomemo') {
  await roundTrip('RPC without memo fields', new File([random(60_000)], 'n.bin'))
  assert.equal((await listLibrary(c)).length, 1)
  process.exit(0)
}

if (mode === 'big') {
  await roundTrip('video over 1000 chunks', new File([random(3_000_000)], 'v.mp4', { type: 'video/mp4' }))
  console.log(JSON.stringify(stats))
  process.exit(0)
}

for (let n = 0; n < 60; n++) for (const b of [random(n), new Uint8Array(n), new Uint8Array(n).fill(255)]) assert.deepEqual(fromBase127(toBase127(b)), b)
console.log('ok text encoding, every length to 59')

{
  // A file written by the first version of the site must still open.
  const file = random(7000)
  const address = Keypair.generate().publicKey
  const { blockhash } = await c.getLatestBlockhash()
  const write = (tags: PublicKey[], memo: string) => c.sendRawTransaction(signTransaction(payer, tags, memo, blockhash))
  const m = { address: address.toBase58(), chunkCount: 3, storedBytes: 7000, size: 7000, encoding: 'raw', sha256: await sha256Hex(file), mime: 'application/octet-stream', name: 'old.bin' }
  let d: InstanceType<typeof Download>
  do { // the mock drops some transactions on purpose
    for (const i of [2, 1, 0]) await write([address], `CD2|C|${i}|${toBase64(file.subarray(i * 2898, (i + 1) * 2898))}`)
    const signature = await write([address, LIBRARY], `CD2|M|${JSON.stringify(m)}`)
    d = new Download(c, await readManifest(c, signature))
    await finish(d)
  } while (d.status !== 'done')
  assert.deepEqual(d.file, file)
  assert.deepEqual(await d.read(2890, 2910), file.slice(2890, 2898 + 12))
  console.log('ok file in the old format still opens')
}

await Promise.all([
  roundTrip('one byte', new File([new Uint8Array([7])], 'a.bin')),
  roundTrip('exact chunk multiple', new File([random(CHUNK_BYTES * 2)], 'b.bin')),
  roundTrip('text compresses', new File(['hello chain '.repeat(5000)], 'c.txt', { type: 'text/plain' })),
  roundTrip('long unicode name', new File([random(900)], '\u6587\u4ef6|'.repeat(90) + '.png', { type: 'image/png' })),
  (async () => {
    // Uses the real drand network.
    const file = new File(['the answer is 42 '.repeat(3000)], 'secret-name.txt', { type: 'text/plain' })
    const p = await seal(await prepare(file), Math.floor(Date.now() / 1000) + 14, 'Open me later')
    const { signature } = await upload(c, payer, p, store, () => {}, never, fast)
    const info = await readManifest(c, signature)
    assert.equal(info.manifest.name, 'Open me later')
    assert.ok(!JSON.stringify(info).includes('secret-name'))
    const d = new Download(c, info)
    while (d.status === 'reading') await new Promise((r) => setTimeout(r, 20))
    assert.equal(d.status, 'sealed', d.error)
    assert.equal(d.file, null)
    await assert.rejects(openSeal(info.manifest.seal!, new Uint8Array(20), 1), /early/)
    while (d.status === 'sealed') await new Promise((r) => setTimeout(r, 50))
    assert.equal(d.status, 'done', d.error)
    assert.equal(d.name, 'secret-name.txt')
    assert.equal(new TextDecoder().decode(d.file!), await file.text())
    console.log('ok sealed file stayed shut, then opened')
  })(),
  (async () => {
    const file = new File([random(500_000)], 'resume.bin')
    const p = await prepare(file)
    const stop = new AbortController()
    let n = 0
    await assert.rejects(upload(c, payer, p, store, () => { if (++n === 60) stop.abort() }, stop.signal, fast), /paused/)
    const already: number[] = []
    let first = true
    await upload(c, payer, p, store, (i) => { if (first) already.push(i) ; queueMicrotask(() => (first = first && already.length < 60)) }, never, fast)
    assert.ok(already.length >= 60)
    console.log('ok resume after pausing at 60 chunks')
  })(),
])

const lib = await listLibrary(c)
assert.equal(lib.length, 7)
console.log('ok library lists', lib.length)

// Spam written to a file's address after the manifest must not affect it.
const target = lib.find((f) => f.manifest.name === 'b.bin')!
await c.sendRawTransaction(signTransaction(payer, [new PublicKey(target.manifest.address)], encodeChunk(0, random(CHUNK_BYTES)), (await c.getLatestBlockhash()).blockhash))
const d = new Download(c, target)
await finish(d)
assert.equal(d.status, 'done', d.error)
console.log('ok later spam ignored')

assert.equal(decodeMemo('CD2|M|{"address":"x","chunkCount":1}'), null)
assert.ok(new TextEncoder().encode(cleanName('\u{1f600}'.repeat(100) + '.gif')).length <= 120)
console.log('ok bad input rejected\n', JSON.stringify(stats))
server.close()
process.exit(0)
