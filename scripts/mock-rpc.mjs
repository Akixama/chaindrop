// In-memory stand-in for a devnet RPC, for tests: checks signatures and size,
// and drops some transactions on purpose. PORT, DROP (0-1), FAST=1 for quick expiry.
import http from 'node:http'
import { MessageV1, PublicKey, SystemInstruction, Transaction } from '@solana/web3.js'
import { createPublicKey, randomBytes, verify } from 'node:crypto'
const { default: bs58 } = await import('bs58')

const DROP = Number(process.env.DROP ?? 0)
const t0 = Date.now()
const height = () => 1000 + Math.floor((Date.now() - t0) / (process.env.FAST ? 40 : 400))
const txs = [] // oldest first
const bySig = new Map()
const spent = new Map()
const ctx = (value) => ({ context: { slot: height() }, value })
const MEMO = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo'
export const stats = { calls: {}, dropped: 0 }

// Native ed25519: far faster than the JS verifier in web3.js.
const spki = Buffer.from('302a300506032b6570032100', 'hex')
const validSignature = (message, sig, key) =>
  verify(null, message, createPublicKey({ key: Buffer.concat([spki, key.toBuffer()]), format: 'der', type: 'spki' }), sig)

const land = (raw) => {
  if (raw.length > 4096) throw new Error('too large')
  const message = raw.subarray(0, -64)
  const sig = raw.subarray(-64)
  const tx = MessageV1.deserialize(message)
  if (!validSignature(message, sig, tx.staticAccountKeys[0])) throw new Error('bad signature')
  const signature = bs58.encode(sig)
  const memo = new TextDecoder().decode(tx.compiledInstructions[0].data)
  const keys = tx.staticAccountKeys.map((k) => k.toBase58())
  if (keys[tx.compiledInstructions[0].programIdIndex] !== MEMO) throw new Error('not a memo')
  const rec = { signature, memo, keys, slot: height(), blockTime: Math.floor(Date.now() / 1000) }
  if (!bySig.has(signature)) {
    bySig.set(signature, rec)
    txs.push(rec)
  }
  return signature
}

const methods = {
  getGenesisHash: () => 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  getSlot: height,
  getBlockHeight: height,
  getBalance: ([key]) => ctx(5e9 - (spent.get(key) ?? 0)),
  getLatestBlockhash: () => ctx({ blockhash: bs58.encode(randomBytes(32)), lastValidBlockHeight: height() + (150) }),
  sendTransaction: ([b64]) => {
    const raw = Buffer.from(b64, 'base64')
    if (raw.length > 4096) throw new Error('too large')
    if (raw[0] !== 0x81) {
      // A plain transfer, from the withdraw form.
      const t = Transaction.from(raw)
      if (!t.verifySignatures()) throw new Error('bad signature')
      const { lamports } = SystemInstruction.decodeTransfer(t.instructions[0])
      const from = t.feePayer.toBase58()
      const total = (spent.get(from) ?? 0) + Number(lamports) + 5000
      if (total > 5e9) throw new Error('insufficient funds')
      spent.set(from, total)
      const signature = bs58.encode(t.signature)
      bySig.set(signature, { signature, slot: height() })
      return signature
    }
    if (Math.random() < DROP) {
      stats.dropped++
      return bs58.encode(raw.subarray(-64))
    }
    return land(raw)
  },
  // BUNDLES: 'land' (some still miss), 'miss' (accepted, never land) or 'refuse'.
  sendBundle: ([list]) => {
    if (process.env.BUNDLES === 'refuse') throw new Error('refused')
    if (list.length > 5) throw new Error('too many')
    const tipped = list.filter((b64) => MessageV1.deserialize(Buffer.from(b64, 'base64').subarray(0, -64)).compiledInstructions.length === 2)
    if (tipped.length !== 1) throw new Error('no tip')
    stats.bundles = (stats.bundles ?? 0) + 1
    if (process.env.BUNDLES === 'miss' || Math.random() < 0.3) return 'missed'
    for (const b64 of list) land(Buffer.from(b64, 'base64'))
    return 'landed'
  },
  getSignatureStatuses: ([sigs]) =>
    ctx(sigs.map((s) => (bySig.has(s) ? { slot: bySig.get(s).slot, confirmations: 1, err: null, confirmationStatus: 'confirmed' } : null))),
  getSignaturesForAddress: ([addr, { limit = 1000, before } = {}]) => {
    new PublicKey(addr)
    let list = txs.filter((t) => t.keys.includes(addr)).reverse()
    if (before) list = list.slice(list.findIndex((t) => t.signature === before) + 1)
    return list.slice(0, limit).map((t) => ({
      signature: t.signature, slot: t.slot, err: null, blockTime: t.blockTime,
      memo: process.env.NO_MEMO ? null : `[${Buffer.byteLength(t.memo)}] ${t.memo}`, confirmationStatus: 'confirmed',
    }))
  },
  // Helius only. Turn on with BULK=1.
  getTransactionsForAddress: ([addr, { limit, filters, paginationToken }]) => {
    if (!process.env.BULK) throw new Error('Method not found')
    const { gte, lte } = filters.slot
    const list = txs.filter((t) => t.keys.includes(addr) && t.slot >= gte && t.slot <= lte).reverse()
    const from = Number(paginationToken ?? 0)
    const data = list.slice(from, from + limit).map((t) => methods.getTransaction([t.signature]))
    return { data, paginationToken: from + limit < list.length ? String(from + limit) : null }
  },
  getTransaction: ([sig]) => {
    const t = bySig.get(sig)
    if (!t) return null
    return {
      slot: t.slot, blockTime: t.blockTime, version: 1,
      meta: { err: null, fee: 5000, preBalances: [], postBalances: [], innerInstructions: [], logMessages: [] },
      transaction: {
        signatures: [sig],
        message: {
          accountKeys: t.keys.map((k, i) => ({ pubkey: k, signer: i === 0, writable: true, source: 'transaction' })),
          instructions: [{ program: 'spl-memo', programId: MEMO, parsed: t.memo, stackHeight: null }],
          recentBlockhash: bs58.encode(randomBytes(32)),
        },
      },
    }
  },
}

export const server = http.createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', '*')
  if (req.method !== 'POST') return res.end()
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => {
    const { id, method, params } = JSON.parse(body)
    stats.calls[method] = (stats.calls[method] ?? 0) + 1
    let out
    try {
      out = { jsonrpc: '2.0', id, result: methods[method](params ?? []) }
    } catch (e) {
      out = { jsonrpc: '2.0', id, error: { code: -32000, message: String(e.message) } }
    }
    res.setHeader('content-type', 'application/json')
    if (method === 'sendBundle' && out.error) res.statusCode = 400
    // Slow the bulk reads a little so streaming is visible.
    setTimeout(() => res.end(JSON.stringify(out)), method === 'getSignaturesForAddress' ? Number(process.env.READ_DELAY ?? (process.env.FAST ? 0 : 2500)) : 0)
  })
})
server.listen(Number(process.env.PORT ?? 8899), '127.0.0.1')
