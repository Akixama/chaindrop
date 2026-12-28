// Simulates the largest transactions on devnet. Nothing is sent. Run: npm run probe
import { Connection, Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js'
import { buildWithdraw } from '../src/withdraw.ts'
import { buildMessage, CHUNK_BYTES, encodeChunk, encodeManifest, LIBRARY, MEMO_PROGRAM_ID } from '../src/protocol.ts'

setTimeout(() => { console.log('timed out'); process.exit(1) }, 45_000).unref()
const url = process.env.RPC ?? 'https://api.devnet.solana.com'
const c = new Connection(url, 'confirmed')
const file = Keypair.generate().publicKey

// Any funded account works as payer: signatures are not checked in simulation.
let payer: PublicKey | undefined
for (const s of await c.getSignaturesForAddress(MEMO_PROGRAM_ID, { limit: 10 })) {
  const tx = await c.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 1 })
  const k = tx?.transaction.message.accountKeys[0].pubkey
  if (k && (await c.getBalance(k)) > 1e7) { payer = k; break }
}
if (!payer) throw new Error('no funded payer found')
const { blockhash } = await c.getLatestBlockhash()
const manifest = encodeManifest({
  address: file.toBase58(), chunkCount: 36183, storedBytes: 104857600, size: 104857600, encoding: 'raw', sha256: 'f'.repeat(64),
  mime: 'a/' + 'b'.repeat(78), name: '\u6587'.repeat(40), seal: { round: 99999999, key: 'x'.repeat(620), meta: 'y'.repeat(700) },
})
const cases: [string, PublicKey[], string][] = [
  ['chunk', [file], encodeChunk(36183, crypto.getRandomValues(new Uint8Array(CHUNK_BYTES)))],
  ['sealed manifest', [file, LIBRARY], manifest],
]
// Draining a wallet completely must be valid.
const balance = await c.getBalance(payer)
const drain = buildWithdraw(payer, Keypair.generate().publicKey, balance, blockhash).compileMessage()
const sim = await c.simulateTransaction(new VersionedTransaction(drain), { sigVerify: false, replaceRecentBlockhash: true })
console.log(JSON.stringify({ name: 'withdraw everything', err: sim.value.err }))

await Promise.all(cases.map(async ([name, tags, memo]) => {
  const raw = Buffer.concat([buildMessage(payer, tags, memo, blockhash), Buffer.alloc(64)])
  const body = { jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: [raw.toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true }] }
  const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
  console.log(JSON.stringify({ name, size: raw.length, ...(r.error ?? { err: r.result.value.err, cu: r.result.value.unitsConsumed, fee: r.result.value.fee }) }))
}))
