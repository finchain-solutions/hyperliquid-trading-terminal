import type { Hex, Network } from './types.ts'

export const URLS: Record<Network, { api: string; ws: string }> = {
  mainnet: { api: 'https://api.hyperliquid.xyz', ws: 'wss://api.hyperliquid.xyz/ws' },
  testnet: { api: 'https://api.hyperliquid-testnet.xyz', ws: 'wss://api.hyperliquid-testnet.xyz/ws' },
}

/** The request left the browser and no clear answer came back. The exchange may have acted on it. */
export class UncertainError extends Error {}

/** How long to wait for each attempt. A single stalled connection must not leave the page empty. */
const READ_ATTEMPTS = [4_000, 8_000, 15_000]

/** Reads are safe to repeat. Orders are not: `exchange` below never retries. */
export async function info<T>(network: Network, body: Record<string, unknown>, attempts = READ_ATTEMPTS): Promise<T> {
  let failure: unknown
  for (const [i, timeoutMs] of attempts.entries()) {
    if (i > 0) await new Promise(r => setTimeout(r, 300 * i))
    let res: Response
    try {
      res = await fetch(`${URLS[network].api}/info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.ok) return (await res.json()) as T
    } catch (e) {
      failure = e
      continue
    }
    failure = new Error(`Exchange info request failed (${res.status})`)
    // The request itself was refused: repeating it cannot help, unless we were only too fast.
    if (res.status < 500 && res.status !== 429) break
  }
  throw failure
}

export interface ExchangeReply { status: 'ok' | 'err'; response: any }

export async function exchange(network: Network, body: unknown, timeoutMs = 8_000): Promise<ExchangeReply> {
  let res: Response
  try {
    res = await fetch(`${URLS[network].api}/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new UncertainError('No answer from the exchange')
  }
  // 4xx: refused before it reached matching. 5xx: a gateway failed somewhere on the way, so the result is unknown.
  if (res.status >= 500) throw new UncertainError(`Exchange gateway error ${res.status}`)
  if (res.status === 429) return { status: 'err', response: 'Too many requests. Wait a few seconds.' }
  if (!res.ok) return { status: 'err', response: (await res.text().catch(() => '')).slice(0, 200) || `Refused (${res.status})` }
  try {
    const reply = (await res.json()) as ExchangeReply
    if (reply?.status !== 'ok' && reply?.status !== 'err') throw new Error()
    return reply
  } catch {
    throw new UncertainError('Unreadable answer from the exchange')
  }
}

export type OrderStatusReply =
  | { status: 'unknownOid' }
  | { status: 'order'; order: { status: string; order: { oid: number; sz: string; origSz: string } } }

export const orderStatus = (network: Network, user: Hex, cloid: Hex) =>
  info<OrderStatusReply>(network, { type: 'orderStatus', user, oid: cloid }, [5_000])

/** The exchange clock minus ours, from timestamps on live messages. Order expiry depends on it. */
const samples: number[] = []
export function noteServerTime(time: number): void {
  samples.push(time - Date.now())
  if (samples.length > 20) samples.shift()
}
/** Delays only ever make a sample smaller, so the largest one is closest to the truth. */
export const serverNow = () => Date.now() + (samples.length ? Math.max(...samples) : 0)
