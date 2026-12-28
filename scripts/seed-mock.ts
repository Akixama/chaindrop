// Fills a running mock RPC with files. Run: node scripts/seed-mock.ts <files...>
// Prefix a file with seconds and a colon to seal it, e.g. 3600:notes.txt
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { Keypair } from '@solana/web3.js'
import { connect } from '../src/rpc.ts'
import { seal } from '../src/seal.ts'
import { prepare, upload } from '../src/upload.ts'
const types: Record<string, string> = { '.mp4': 'video/mp4', '.html': 'text/html', '.svg': 'image/svg+xml', '.txt': 'text/plain' }
for (const arg of process.argv.slice(2)) {
  const [, wait, f] = /^(?:(\d+):)?(.+)$/.exec(arg)!
  let p = await prepare(new File([readFileSync(f)], basename(f), { type: types[extname(f)] ?? '' }))
  if (wait) p = await seal(p, Date.now() / 1000 + Number(wait), `Opens later, ${wait}`)
  const { signature } = await upload(connect('http://127.0.0.1:8899'), Keypair.generate(), p, { get: () => null, set() {}, remove() {} }, () => {}, new AbortController().signal, { perSecond: 1000, staleMs: 30000, pollMs: 200 })
  console.log(basename(f), p.manifest.chunkCount, signature)
}
