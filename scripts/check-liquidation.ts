/**
 * Compares our liquidation price with the one the exchange reports, on live public accounts that have just traded.
 * Read-only. Prints totals only, never an address. Needs Node.js 22.18 or newer.
 */
import { liquidationPrice, maintenance } from '../src/core/risk.ts'
import { info } from '../src/hl/client.ts'
import { parseMarkets } from '../src/hl/markets.ts'
import type { RawMeta } from '../src/hl/markets.ts'

const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE']
const LISTEN_MS = 25_000
const MAX_ACCOUNTS = 60

const users = new Set<string>()
const ws = new WebSocket('wss://api.hyperliquid.xyz/ws')
ws.onopen = () => COINS.forEach(coin => ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } })))
ws.onmessage = e => {
  const m = JSON.parse(e.data as string)
  if (m.channel === 'trades') for (const t of m.data) for (const u of t.users) users.add(u)
}
console.log(`Collecting active accounts for ${LISTEN_MS / 1000} s…`)
await new Promise(r => setTimeout(r, LISTEN_MS))
ws.close()

const [meta] = await info<[RawMeta, unknown]>('mainnet', { type: 'metaAndAssetCtxs' })
const markets = new Map(parseMarkets(meta, '', 0).map(m => [m.coin, m]))
const errors = new Map<string, number[]>()

for (const user of [...users].slice(0, MAX_ACCOUNTS)) {
  const [mode, perp, spot] = await Promise.all([
    info<string>('mainnet', { type: 'userAbstraction', user }),
    info<any>('mainnet', { type: 'clearinghouseState', user }),
    info<any>('mainnet', { type: 'spotClearinghouseState', user }),
  ])
  // Portfolio margin depends on every asset of the account; the terminal does not estimate it.
  if (mode === 'portfolioMargin') continue
  const shared = spot.tokenToAvailableAfterMaintenance?.find((x: [number, string]) => x[0] === 0)?.[1]
  const cushion = shared !== undefined
    ? Number(shared)
    : Number(perp.crossMarginSummary.accountValue) - Number(perp.crossMaintenanceMarginUsed)
  for (const { position: p } of perp.assetPositions) {
    const market = markets.get(p.coin)
    if (!p.liquidationPx || !market) continue
    const szi = Number(p.szi)
    const notional = Number(p.positionValue)
    const cross = p.leverage.type === 'cross'
    const equity = cross ? cushion + maintenance(market.tiers, notional) : Number(p.marginUsed)
    const ours = liquidationPrice(szi, notional / Math.abs(szi), equity, market.tiers)
    const key = `${shared !== undefined ? 'unified' : 'separate'} account, ${p.leverage.type} margin`
    errors.set(key, [...(errors.get(key) ?? []), ours === null ? Infinity : Math.abs(ours / Number(p.liquidationPx) - 1) * 100])
  }
}

let total = 0
let bad = false
for (const [key, list] of errors) {
  list.sort((a, b) => a - b)
  const at = (q: number) => list[Math.min(list.length - 1, Math.floor(list.length * q))]!
  total += list.length
  if (at(0.9) > 0.5) bad = true
  console.log(`${key}: ${list.length} positions, error median ${at(0.5).toFixed(4)}%, 90th percentile ${at(0.9).toFixed(4)}%`)
}
console.log(`${total} positions compared.`)
if (total === 0 || bad) process.exitCode = 1
