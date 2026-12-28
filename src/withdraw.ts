import { PublicKey, SystemProgram, Transaction, type Connection, type Keypair } from '@solana/web3.js'
import { LAMPORTS_PER_TX } from './protocol.ts'
import { retry, sleep } from './rpc.ts'

export function parseAddress(text: string): PublicKey {
  try {
    const key = new PublicKey(text.trim())
    if (PublicKey.isOnCurve(key.toBytes())) return key
  } catch {
    // reported below
  }
  throw new Error('That is not a Solana wallet address.')
}

/** Everything except the fee. */
export function buildWithdraw(from: PublicKey, to: PublicKey, balance: number, blockhash: string): Transaction {
  const lamports = balance - LAMPORTS_PER_TX
  if (lamports <= 0) throw new Error('There is nothing to send back.')
  const tx = new Transaction({ feePayer: from, recentBlockhash: blockhash })
  return tx.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports }))
}

export async function withdrawAll(connection: Connection, wallet: Keypair, to: PublicKey): Promise<string> {
  if (to.equals(wallet.publicKey)) throw new Error('That is this wallet’s own address.')
  const balance = await retry(() => connection.getBalance(wallet.publicKey))
  const { blockhash, lastValidBlockHeight } = await retry(() => connection.getLatestBlockhash('confirmed'))
  const tx = buildWithdraw(wallet.publicKey, to, balance, blockhash)
  tx.sign(wallet)
  const raw = tx.serialize()
  // The same signed transaction every time, so a resend can never pay twice.
  const signature = await retry(() => connection.sendRawTransaction(raw, { maxRetries: 5 }))
  for (;;) {
    await sleep(2000)
    const { value } = await retry(() => connection.getSignatureStatuses([signature]))
    const s = value[0]
    if (s?.err) throw new Error('Solana rejected the transfer. Nothing was sent.')
    if (s && s.confirmationStatus !== 'processed') return signature
    if (!s && (await retry(() => connection.getBlockHeight('confirmed'))) > lastValidBlockHeight + 10) {
      throw new Error('The network dropped the transfer. Nothing was sent, so you can try again.')
    }
  }
}
