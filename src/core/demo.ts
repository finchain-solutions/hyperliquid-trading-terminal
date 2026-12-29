import type { Account, Book, Fill, Market, OpenOrder, OrderWire } from '../hl/types.ts'
import type { Broker, OrderOutcome } from './broker.ts'
import type { OrderPlan } from './orders.ts'
import { liquidationPrice, maintenance } from './risk.ts'

/** Live prices the demo trades against. */
export interface DemoFeed {
  market(coin: string): Market | undefined
  mark(coin: string): number | undefined
  /** the book, only for the market on screen */
  book(coin: string): Book | null
}

interface DemoOrder { oid: number; coin: string; w: OrderWire; left: number; time: number; parent: number | null; active: boolean; builder: number }
interface DemoPosition { szi: number; entry: number }
export interface DemoState {
  cash: number
  nextId: number
  positions: Record<string, DemoPosition>
  leverage: Record<string, number>
  orders: DemoOrder[]
  fills: Fill[]
}

export const DEMO_CASH = 10_000
const TAKER = 0.00045
const MAKER = 0.00015
/** Used when the book of a market is not on screen. */
const BLIND_SLIPPAGE = 0.0005
const DEFAULT_LEVERAGE = 5
const EPS = 1e-9

export const emptyDemo = (): DemoState => ({ cash: DEMO_CASH, nextId: 1, positions: {}, leverage: {}, orders: [], fills: [] })

/**
 * A practice account. It receives the same exchange-format orders as the live broker and fills them on real prices.
 * Not modelled: queue position (a resting order fills as soon as the price touches it), funding, market impact,
 * isolated margin.
 */
export class DemoBroker implements Broker {
  state: DemoState
  private feed: DemoFeed
  private changed: () => void

  constructor(state: DemoState, feed: DemoFeed, changed: () => void = () => {}) {
    this.state = state
    this.feed = feed
    this.changed = changed
  }

  private lev(coin: string): number {
    return Math.min(this.state.leverage[coin] ?? DEFAULT_LEVERAGE, this.feed.market(coin)?.maxLeverage ?? 1)
  }
  private mark(coin: string): number {
    return this.feed.mark(coin) ?? this.state.positions[coin]?.entry ?? 0
  }
  private equity(): number {
    return Object.entries(this.state.positions).reduce((n, [c, p]) => n + p.szi * (this.mark(c) - p.entry), this.state.cash)
  }
  private used(): number {
    return Object.entries(this.state.positions).reduce((n, [c, p]) => n + (Math.abs(p.szi) * this.mark(c)) / this.lev(c), 0)
  }
  private maintenanceTotal(): number {
    return Object.entries(this.state.positions).reduce((n, [c, p]) => {
      const m = this.feed.market(c)
      return m ? n + maintenance(m.tiers, Math.abs(p.szi) * this.mark(c)) : n
    }, 0)
  }

  account(): Account {
    const equity = this.equity()
    const cushion = equity - this.maintenanceTotal()
    const positions = Object.entries(this.state.positions).map(([coin, p]) => {
      const mark = this.mark(coin)
      const m = this.feed.market(coin)
      const value = Math.abs(p.szi) * mark
      return {
        coin, szi: p.szi, entry: p.entry, value, upnl: p.szi * (mark - p.entry),
        liq: m ? liquidationPrice(p.szi, mark, cushion + maintenance(m.tiers, value), m.tiers) : null,
        leverage: this.lev(coin), isolated: false, margin: value / this.lev(coin), funding: 0,
      }
    })
    return {
      equity,
      available: Math.max(0, equity - this.used()),
      cushion: () => cushion,
      positions,
      orders: this.state.orders.map(o => this.view(o)),
      fills: this.state.fills,
      fees: { taker: TAKER, maker: MAKER },
    }
  }

  leverageOf = (coin: string) => this.lev(coin)

  private view(o: DemoOrder): OpenOrder {
    const t = 'trigger' in o.w.t ? o.w.t.trigger : null
    return {
      oid: o.oid, coin: o.coin, buy: o.w.b, px: Number(o.w.p), sz: o.left, reduceOnly: o.w.r, time: o.time,
      trigger: t ? Number(t.triggerPx) : null,
      type: t ? (t.tpsl === 'tp' ? 'Take profit' : 'Stop') + (o.active ? '' : ' (after entry)') : 'Limit',
    }
  }

  private position(coin: string): number { return this.state.positions[coin]?.szi ?? 0 }

  private fill(coin: string, buy: boolean, sz: number, px: number, maker: boolean, builder: number, label?: string): void {
    const m = this.feed.market(coin)
    const p = this.state.positions[coin] ?? { szi: 0, entry: px }
    const delta = buy ? sz : -sz
    const closing = Math.sign(delta) === -Math.sign(p.szi) ? Math.min(sz, Math.abs(p.szi)) : 0
    const pnl = closing * Math.sign(p.szi) * (px - p.entry)
    const builderFee = (sz * px * builder) / 100_000
    const fee = sz * px * (maker ? MAKER : TAKER) * (m?.feeScale ?? 1) + builderFee
    const next = p.szi + delta
    const step = 10 ** -(m?.szDecimals ?? 5) / 2
    let entry = p.entry
    if (p.szi === 0 || Math.sign(next) === -Math.sign(p.szi)) entry = px
    else if (Math.sign(delta) === Math.sign(p.szi)) entry = (p.entry * Math.abs(p.szi) + px * sz) / Math.abs(next)
    if (Math.abs(next) < step) delete this.state.positions[coin]
    else this.state.positions[coin] = { szi: next, entry }
    this.state.cash += pnl - fee
    const side = p.szi > 0 || (p.szi === 0 && buy) ? 'long' : 'short'
    this.state.fills = [{
      id: String(this.state.nextId++), coin, buy, px, sz, fee, builderFee, pnl, time: Date.now(),
      dir: label ?? `${closing > 0 ? (closing < sz ? 'Flip' : 'Close') : 'Open'} ${side}`,
    }, ...this.state.fills].slice(0, 200)
  }

  /** Takes liquidity up to the order's price. Returns the size filled. */
  private take(coin: string, w: OrderWire, want: number, builder: number): { filled: number; avg: number } {
    const limit = Number(w.p)
    const book = this.feed.book(coin)
    const mark = this.mark(coin)
    const levels = book ? (w.b ? book.asks : book.bids)
      : mark ? [{ px: mark * (w.b ? 1 + BLIND_SLIPPAGE : 1 - BLIND_SLIPPAGE), sz: Infinity }] : []
    let left = want
    let cost = 0
    for (const l of levels) {
      if (left <= EPS || (w.b ? l.px > limit : l.px < limit)) break
      const n = Math.min(left, l.sz)
      cost += n * l.px
      left -= n
    }
    const filled = want - left
    if (filled <= EPS) return { filled: 0, avg: 0 }
    this.fill(coin, w.b, filled, cost / filled, false, builder)
    return { filled, avg: cost / filled }
  }

  /** null when the order may go ahead, otherwise the reason it may not. */
  private refuse(coin: string, w: OrderWire, size: number): string | null {
    const pos = this.position(coin)
    if (w.r) return pos === 0 || Math.sign(pos) === (w.b ? 1 : -1) ? 'Reduce only order would increase position.' : null
    const next = pos + (w.b ? size : -size)
    const added = Math.max(0, Math.abs(next) - Math.abs(pos))
    if ((added * Number(w.p)) / this.lev(coin) > this.equity() - this.used()) return 'Insufficient margin to place order.'
    if (size * Number(w.p) < 10) return 'Order must have minimum value of $10.'
    return null
  }

  async submit(plan: OrderPlan): Promise<OrderOutcome[]> {
    const coin = plan.market.coin
    const builder = plan.builder?.f ?? 0
    const out: OrderOutcome[] = []
    const add = (w: OrderWire, left: number, parent: number | null, active: boolean): number => {
      const oid = this.state.nextId++
      this.state.orders = [...this.state.orders, { oid, coin, w, left, time: Date.now(), parent, active, builder }]
      return oid
    }
    const place = (w: OrderWire): { outcome: OrderOutcome; oid: number | null; full: boolean } => {
      const cloid = w.c
      const no = (text: string) => ({ outcome: { cloid, state: 'rejected' as const, text }, oid: null, full: false })
      if ('trigger' in w.t) {
        const bad = this.refuse(coin, w, Number(w.s))
        if (bad) return no(bad)
        return { outcome: { cloid, state: 'waiting', text: 'Waiting for its trigger' }, oid: add(w, Number(w.s), null, true), full: false }
      }
      const size = w.r ? Math.min(Number(w.s), Math.abs(this.position(coin))) : Number(w.s)
      const bad = this.refuse(coin, w, size)
      if (bad) return no(bad)
      const tif = w.t.limit.tif
      const best = (w.b ? this.feed.book(coin)?.asks : this.feed.book(coin)?.bids)?.[0]?.px ?? this.mark(coin)
      const crosses = w.b ? best <= Number(w.p) : best >= Number(w.p)
      if (tif === 'Alo' && crosses) return no('Post only order would have immediately matched.')
      const got = crosses ? this.take(coin, w, size, builder) : { filled: 0, avg: 0 }
      const left = size - got.filled
      if (got.filled > 0 && (left <= EPS || tif === 'Ioc'))
        return { outcome: { cloid, state: 'filled', text: `Filled ${Number(got.filled.toFixed(8))} at ${Number(got.avg.toPrecision(8))}`, filled: got.filled, avgPx: got.avg }, oid: null, full: left <= EPS }
      if (tif === 'Ioc') return no('Order could not immediately match against any resting orders.')
      return { outcome: { cloid, state: 'resting', text: 'Resting on the book', filled: got.filled }, oid: add(w, left, null, true), full: false }
    }

    if (plan.grouping === 'normalTpsl') {
      const [parent, ...children] = plan.orders
      const p = place(parent!)
      out.push(p.outcome)
      for (const c of children) {
        // As on the exchange: children live only if the entry fills completely, or wait while it rests.
        const alive = p.full || p.oid !== null
        if (alive) add(c, Number(c.s), p.oid, p.full)
        out.push({ cloid: c.c, state: alive ? 'waiting' : 'cancelled', text: alive ? (p.full ? 'Waiting for its trigger' : 'Waiting for the entry order') : 'Cancelled: the entry did not fill completely' })
      }
    } else for (const w of plan.orders) out.push(place(w).outcome)
    this.cleanup(coin)
    this.changed()
    return out
  }

  /** Protective orders have no purpose once the position is gone. */
  private cleanup(coin: string): void {
    if (this.position(coin) === 0)
      this.state.orders = this.state.orders.filter(o => o.coin !== coin || !o.w.r || !o.active)
  }

  /** Runs on every price update. */
  tick(): void {
    let touched = false
    for (const o of [...this.state.orders]) {
      if (!o.active || !this.state.orders.some(x => x.oid === o.oid)) continue
      const mark = this.feed.mark(o.coin)
      if (!mark) continue
      const drop = () => { this.state.orders = this.state.orders.filter(x => x.oid !== o.oid) }
      if ('trigger' in o.w.t) {
        const { triggerPx, tpsl } = o.w.t.trigger
        const above = tpsl === 'sl' ? o.w.b : !o.w.b
        if (above ? mark < Number(triggerPx) : mark > Number(triggerPx)) continue
        drop()
        const size = Math.min(o.left, Math.abs(this.position(o.coin)))
        if (size > 0 && !this.refuse(o.coin, o.w, size)) this.take(o.coin, o.w, size, o.builder)
      } else {
        const book = this.feed.book(o.coin)
        const touch = (o.w.b ? book?.asks : book?.bids)?.[0]?.px ?? mark
        if (o.w.b ? touch > Number(o.w.p) : touch < Number(o.w.p)) continue
        drop()
        const size = o.w.r ? Math.min(o.left, Math.abs(this.position(o.coin))) : o.left
        const full = size > 0 && !this.refuse(o.coin, o.w, size)
        if (full) this.fill(o.coin, o.w.b, size, Number(o.w.p), true, o.builder)
        this.state.orders = full
          ? this.state.orders.map(x => (x.parent === o.oid ? { ...x, active: true, parent: null } : x))
          : this.state.orders.filter(x => x.parent !== o.oid)
      }
      this.cleanup(o.coin)
      touched = true
    }
    const open = Object.keys(this.state.positions)
    if (open.length && open.every(c => this.feed.mark(c)) && this.equity() < this.maintenanceTotal()) {
      for (const c of open) {
        const szi = this.position(c)
        this.fill(c, szi < 0, Math.abs(szi), this.mark(c), false, 0, 'Liquidation')
      }
      this.state.orders = []
      touched = true
    }
    if (touched) this.changed()
  }

  async cancel(list: { order: OpenOrder }[]): Promise<string | null> {
    const ids = new Set(list.map(x => x.order.oid))
    this.state.orders = this.state.orders.filter(o => !ids.has(o.oid) && !(o.parent !== null && ids.has(o.parent)))
    this.changed()
    return null
  }

  async setLeverage(market: Market, leverage: number): Promise<string | null> {
    const old = this.state.leverage[market.coin]
    this.state.leverage[market.coin] = leverage
    if (this.equity() < this.used()) {
      if (old === undefined) delete this.state.leverage[market.coin]
      else this.state.leverage[market.coin] = old
      return 'Not enough margin for lower leverage on the open position.'
    }
    this.changed()
    return null
  }
}
