import { info } from './client.ts'
import type { Socket } from './socket.ts'
import type { Account, Fill, Hex, Network, OpenOrder, Position } from './types.ts'

interface RawState {
  marginSummary: { accountValue: string }
  crossMarginSummary: { accountValue: string }
  crossMaintenanceMarginUsed: string
  withdrawable: string
  assetPositions: { position: any }[]
}
interface RawSpot {
  balances: { coin: string; token: number; total: string }[]
  tokenToAvailableAfterMaintenance?: [number, string][]
}

/** How the account shares collateral. It decides which feed holds the real balance. */
export type AccountMode = 'separate' | 'unified' | 'portfolio'
export const accountMode = (raw: string): AccountMode =>
  raw === 'unifiedAccount' ? 'unified' : raw === 'portfolioMargin' ? 'portfolio' : 'separate'

function toPosition({ position: p }: { position: any }): Position {
  return {
    coin: p.coin, szi: Number(p.szi), entry: Number(p.entryPx), value: Number(p.positionValue), upnl: Number(p.unrealizedPnl),
    liq: p.liquidationPx == null ? null : Number(p.liquidationPx), leverage: p.leverage.value,
    isolated: p.leverage.type === 'isolated', margin: Number(p.marginUsed),
    // The exchange reports funding paid as positive.
    funding: -Number(p.cumFunding?.sinceOpen ?? 0),
  }
}
export function toOrder(o: any): OpenOrder {
  return {
    oid: o.oid, coin: o.coin, buy: o.side === 'B', px: Number(o.limitPx), sz: Number(o.sz), reduceOnly: Boolean(o.reduceOnly),
    trigger: o.isTrigger ? Number(o.triggerPx) : null, type: o.orderType ?? 'Limit', time: o.timestamp,
  }
}
export function toFill(f: any): Fill {
  return {
    id: `${f.tid}-${f.time}-${f.side}`, coin: f.coin, buy: f.side === 'B', px: Number(f.px), sz: Number(f.sz), fee: Number(f.fee),
    builderFee: Number(f.builderFee ?? 0), pnl: Number(f.closedPnl), dir: f.dir, time: f.time,
  }
}

export interface LiveParts {
  mode: AccountMode
  states: Record<string, RawState>
  orders: Record<string, OpenOrder[]>
  spot: RawSpot | null
  fills: Fill[]
  fees: Account['fees']
  available: number | null
}

export function assemble(p: LiveParts): Account {
  const states = Object.values(p.states)
  const usdc = Number(p.spot?.balances.find(b => b.token === 0)?.total ?? 0)
  const unifiedCushion = p.spot?.tokenToAvailableAfterMaintenance?.find(([t]) => t === 0)?.[1]
  return {
    // In a unified account one USDC balance already includes margin and open profit.
    equity: p.mode === 'separate' ? states.reduce((n, s) => n + Number(s.marginSummary.accountValue), 0) : usdc,
    available: p.available,
    cushion: dex => {
      if (p.mode === 'portfolio') return null
      if (p.mode === 'unified') return unifiedCushion === undefined ? null : Number(unifiedCushion)
      const s = p.states[dex]
      return s ? Number(s.crossMarginSummary.accountValue) - Number(s.crossMaintenanceMarginUsed) : null
    },
    positions: states.flatMap(s => s.assetPositions.map(toPosition)),
    orders: Object.values(p.orders).flat().sort((a, b) => b.time - a.time),
    fills: p.fills,
    fees: p.fees,
  }
}

/** Follows an account by its real address. An agent's address would return empty data. */
export function followAccount(
  socket: Socket, network: Network, user: Hex, dexs: string[], onChange: (a: Account) => void, onError: (text: string) => void,
): { stop(): void; setAvailable(v: number | null): void; setFees(): void } {
  const parts: LiveParts = {
    mode: 'separate', states: {}, orders: {}, spot: null, fills: [], fees: { taker: 0.00045, maker: 0.00015 }, available: null,
  }
  let modeKnown = false
  let stopped = false
  const emit = () => { if (modeKnown && !stopped && dexs.every(d => parts.states[d])) onChange(assemble(parts)) }
  const mine = (d: { user?: string }) => d.user?.toLowerCase() === user
  const loadMode = (attempt = 0): void => {
    info<string>(network, { type: 'userAbstraction', user })
      .then(m => { parts.mode = accountMode(m); modeKnown = true; emit() })
      .catch(() => {
        if (attempt === 2) onError('Could not read the account type. Retrying.')
        if (!stopped) setTimeout(() => loadMode(attempt + 1), 3_000)
      })
  }
  const setFees = () => {
    info<{ userCrossRate: string; userAddRate: string }>(network, { type: 'userFees', user })
      .then(f => { parts.fees = { taker: Number(f.userCrossRate), maker: Number(f.userAddRate) }; emit() })
      .catch(() => onError('Could not read your fee rate. Showing the base rate.'))
  }
  loadMode()
  setFees()
  const offs = [
    ...dexs.flatMap(dex => [
      socket.on({ type: 'clearinghouseState', user, dex }, d => { if (mine(d) && d.dex === dex) { parts.states[dex] = d.clearinghouseState; emit() } }),
      socket.on({ type: 'openOrders', user, dex }, d => { if (mine(d) && d.dex === dex) { parts.orders[dex] = d.orders.map(toOrder); emit() } }),
    ]),
    socket.on({ type: 'spotState', user }, d => { if (mine(d)) { parts.spot = d.spotState; emit() } }),
    socket.on({ type: 'userFills', user }, d => {
      if (!mine(d)) return
      const fresh: Fill[] = d.fills.map(toFill)
      const byId = new Map((d.isSnapshot ? fresh : [...fresh, ...parts.fills]).map(f => [f.id, f]))
      parts.fills = [...byId.values()].sort((a, b) => b.time - a.time).slice(0, 200)
      emit()
    }),
  ]
  return {
    stop() { stopped = true; offs.forEach(f => f()) },
    setAvailable(v) { parts.available = v; emit() },
    setFees,
  }
}
