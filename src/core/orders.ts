import { assertWire, floorTo, roundPrice } from '../lib/num.ts'
import type { BuilderFee, Grouping, Hex, Market, OrderWire, Tif } from '../hl/types.ts'

export type OrderKind = 'market' | 'limit' | 'stop' | 'take' | 'scale'

export interface Ticket {
  kind: OrderKind
  buy: boolean
  /** in coins */
  size: number
  price?: number
  trigger?: number
  tif?: Tif
  reduceOnly?: boolean
  tp?: number
  sl?: number
  scale?: { from: number; to: number; count: number }
}

/** What both brokers receive: orders already in the exchange format. */
export interface OrderPlan {
  market: Market
  orders: OrderWire[]
  grouping: Grouping
  builder: BuilderFee | null
}

/** Slippage allowance of triggered market orders; the exchange uses the same 10%. */
const TRIGGER_SLIPPAGE = 0.1

export function newCloid(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return `0x${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`
}

function wire(m: Market, buy: boolean, px: string, sz: string, reduceOnly: boolean, t: OrderWire['t']): OrderWire {
  if (Number(sz) <= 0) throw new Error(`Size is below the smallest step of ${m.coin}`)
  return { a: m.asset, b: buy, p: assertWire(px), s: assertWire(sz), r: reduceOnly, t, c: newCloid() }
}

/** The price is a cap: a market order never fills worse than this. */
export function marketLimitPrice(m: Market, buy: boolean, mid: number, slippagePct: number): string {
  const f = slippagePct / 100
  return roundPrice(mid * (buy ? 1 + f : 1 - f), m.szDecimals, buy ? 'down' : 'up')
}

function trigger(m: Market, buy: boolean, px: number, sz: string, tpsl: 'tp' | 'sl'): OrderWire {
  const triggerPx = roundPrice(px, m.szDecimals)
  const worst = Number(triggerPx) * (buy ? 1 + TRIGGER_SLIPPAGE : 1 - TRIGGER_SLIPPAGE)
  return wire(m, buy, roundPrice(worst, m.szDecimals), sz, true, { trigger: { isMarket: true, triggerPx, tpsl } })
}

/** Equal parts in whole size steps; the remainder goes to the first orders, so the parts add up exactly. */
export function splitSize(total: string, count: number, szDecimals: number): string[] {
  const unit = 10 ** szDecimals
  const units = Math.round(Number(total) * unit)
  const base = Math.floor(units / count)
  const extra = units - base * count
  if (base <= 0) throw new Error('Size is too small for this many orders')
  return Array.from({ length: count }, (_, i) => floorTo((base + (i < extra ? 1 : 0)) / unit, szDecimals))
}

/** Checks that TP and SL sit on the right side of the entry price. */
export function assertTpSl(buy: boolean, entry: number, tp?: number, sl?: number): void {
  if (tp !== undefined && (buy ? tp <= entry : tp >= entry))
    throw new Error(`Take profit must be ${buy ? 'above' : 'below'} the entry price`)
  if (sl !== undefined && (buy ? sl >= entry : sl <= entry))
    throw new Error(`Stop loss must be ${buy ? 'below' : 'above'} the entry price`)
}

export function buildPlan(
  market: Market, t: Ticket, ref: { mid: number; mark: number }, slippagePct: number, builder: BuilderFee | null,
): OrderPlan {
  const m = market
  const size = floorTo(t.size, m.szDecimals)
  const reduceOnly = Boolean(t.reduceOnly)
  const done = (orders: OrderWire[], grouping: Grouping = 'na'): OrderPlan => ({ market, orders, grouping, builder })

  if (t.kind === 'stop' || t.kind === 'take') {
    if (!t.trigger) throw new Error('Enter a trigger price')
    // A stop sell waits below the mark, a stop buy above it; a take profit is the mirror image.
    const above = t.kind === 'stop' ? t.buy : !t.buy
    if (above ? t.trigger <= ref.mark : t.trigger >= ref.mark)
      throw new Error(`Trigger price must be ${above ? 'above' : 'below'} the mark price`)
    return done([trigger(m, t.buy, t.trigger, size, t.kind === 'stop' ? 'sl' : 'tp')])
  }

  if (t.kind === 'scale') {
    const s = t.scale
    if (!s || !(s.from > 0) || !(s.to > 0)) throw new Error('Enter both ends of the price range')
    if (!Number.isInteger(s.count) || s.count < 2 || s.count > 20) throw new Error('Use 2 to 20 orders')
    const prices = Array.from({ length: s.count }, (_, i) => s.from + ((s.to - s.from) * i) / (s.count - 1))
    const wires = splitSize(size, s.count, m.szDecimals).map((sz, i) =>
      wire(m, t.buy, roundPrice(prices[i]!, m.szDecimals), sz, reduceOnly, { limit: { tif: t.tif === 'Alo' ? 'Alo' : 'Gtc' } }))
    if (new Set(wires.map(w => w.p)).size !== wires.length) throw new Error('The price range is too narrow for this many orders')
    return done(wires)
  }

  let parent: OrderWire
  if (t.kind === 'market') {
    parent = wire(m, t.buy, marketLimitPrice(m, t.buy, ref.mid, slippagePct), size, reduceOnly, { limit: { tif: 'Ioc' } })
  } else {
    if (!t.price) throw new Error('Enter a price')
    parent = wire(m, t.buy, roundPrice(t.price, m.szDecimals), size, reduceOnly, { limit: { tif: t.tif ?? 'Gtc' } })
  }
  if (t.tp === undefined && t.sl === undefined) return done([parent])
  if (reduceOnly) throw new Error('A reduce-only order cannot carry TP/SL')
  assertTpSl(t.buy, t.kind === 'market' ? ref.mid : Number(parent.p), t.tp, t.sl)
  const children: OrderWire[] = []
  if (t.tp !== undefined) children.push(trigger(m, !t.buy, t.tp, size, 'tp'))
  if (t.sl !== undefined) children.push(trigger(m, !t.buy, t.sl, size, 'sl'))
  return done([parent, ...children], 'normalTpsl')
}

/** The one place where the interface fee is attached. Key order is part of the signature. */
export function planToAction(plan: OrderPlan) {
  return {
    type: 'order',
    orders: plan.orders,
    grouping: plan.grouping,
    ...(plan.builder ? { builder: { b: plan.builder.b, f: plan.builder.f } } : {}),
  }
}
