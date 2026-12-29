import type { Limits } from '../config.ts'
import { floorTo } from '../lib/num.ts'
import type { Account, Book, Level, Market, Tier } from '../hl/types.ts'
import type { OrderPlan } from './orders.ts'

export const MIN_ORDER_USD = 10

export interface FillEstimate { avg: number; worst: number; filled: number; complete: boolean }

/** Walks the visible book. `limit` stops the walk at the order's own price cap. */
export function estimateFill(levels: Level[], size: number, buy: boolean, limit = buy ? Infinity : 0): FillEstimate | null {
  let left = size
  let cost = 0
  let worst = 0
  for (const l of levels) {
    if (left <= 0 || (buy ? l.px > limit : l.px < limit)) break
    const take = Math.min(left, l.sz)
    cost += take * l.px
    worst = l.px
    left -= take
  }
  const filled = size - left
  if (filled <= 0) return null
  return { avg: cost / filled, worst, filled, complete: left <= size * 1e-9 }
}

export function maintenance(tiers: Tier[], notional: number): number {
  const t = tiers.findLast(x => notional >= x.lowerBound) ?? tiers[0]!
  return notional * t.rate - t.deduction
}

/**
 * Price at which `equity` (everything that backs this position, valued at `mark`) falls to the position's own
 * maintenance margin. Other positions are assumed to stand still. Returns null when there is no such price.
 */
export function liquidationPrice(szi: number, mark: number, equity: number, tiers: Tier[]): number | null {
  if (szi === 0) return null
  const q = Math.abs(szi)
  const side = Math.sign(szi)
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]!
    const px = (side * q * mark - equity - t.deduction) / (q * (side - t.rate))
    const notional = q * px
    if (px > 0 && notional >= t.lowerBound && notional < (tiers[i + 1]?.lowerBound ?? Infinity)) return px
  }
  return null
}

/** Largest size whose loss at the stop, with both fees, stays within `riskUsd`. Assumes the stop fills at its price. */
export function sizeByRisk(riskUsd: number, entry: number, stop: number, feeRate: number, szDecimals: number): number {
  const perCoin = Math.abs(entry - stop) + (entry + stop) * feeRate
  return perCoin > 0 ? Number(floorTo(riskUsd / perCoin, szDecimals)) : 0
}

export interface Issue { level: 'block' | 'warn'; text: string }

export interface Quote {
  /** expected entry price */
  price: number
  size: number
  notional: number
  slippagePct: number | null
  exchangeFee: number
  builderFee: number
  margin: number
  liq: number | null
  issues: Issue[]
}

export interface QuoteInput {
  plan: OrderPlan
  account: Account
  book: Book | null
  mark: number
  mid: number
  leverage: number
  isolated: boolean
  limits: Limits
  stale: boolean
  /** free margin for this side as reported by the exchange */
  available: number | null
}

export function quote(q: QuoteInput): Quote {
  const { plan, account, book, mark, mid, leverage, limits } = q
  const m: Market = plan.market
  const parents = plan.grouping === 'normalTpsl' ? plan.orders.slice(0, 1) : plan.orders
  const first = parents[0]!
  const buy = first.b
  const isTrigger = 'trigger' in first.t
  const tif = 'limit' in first.t ? first.t.limit.tif : null
  const size = parents.reduce((n, o) => n + Number(o.s), 0)
  const issues: Issue[] = []
  const block = (text: string) => issues.push({ level: 'block', text })
  const warn = (text: string) => issues.push({ level: 'warn', text })

  // Resting orders fill at their own price; the part that crosses the spread fills on the book.
  const limitPx = parents.reduce((n, o) => n + Number(o.p) * Number(o.s), 0) / size
  const levels = buy ? book?.asks : book?.bids
  const est = !isTrigger && parents.length === 1 && levels?.length
    ? estimateFill(levels, size, buy, Number(first.p)) : null
  const isMarket = tif === 'Ioc'
  let price: number
  let takerPart = 0
  if ('trigger' in first.t) {
    price = Number(first.t.trigger.triggerPx)
    takerPart = 1
  } else if (est && tif !== 'Alo') {
    takerPart = est.filled / size
    price = isMarket ? est.avg : (est.avg * est.filled + limitPx * (size - est.filled)) / size
  } else {
    price = isMarket ? mid : limitPx
    takerPart = isMarket ? 1 : 0
  }
  const notional = size * price
  const slippagePct = isMarket && est ? (Math.abs(est.avg - mid) / mid) * 100 : null
  const rate = (account.fees.taker * takerPart + account.fees.maker * (1 - takerPart)) * m.feeScale
  const exchangeFee = notional * rate
  const builderFee = plan.builder ? (notional * plan.builder.f) / 100_000 : 0

  const pos = account.positions.find(p => p.coin === m.coin)
  const before = pos?.szi ?? 0
  const delta = (buy ? 1 : -1) * size
  const after = first.r ? (Math.abs(delta) >= Math.abs(before) ? 0 : before + delta) : before + delta
  const increase = Math.max(0, Math.abs(after) - Math.abs(before))
  const opening = Math.sign(after) === Math.sign(before) || before === 0 ? increase : Math.abs(after)
  const margin = (opening * price) / leverage

  // Liquidation price once this order has filled.
  let liq: number | null = null
  const cushion = account.cushion(m.dex)
  const cost = exchangeFee + builderFee + (isMarket ? Math.abs(price - mark) * size : 0)
  if (after !== 0) {
    if (q.isolated) {
      const flipped = Math.sign(after) !== Math.sign(before)
      const kept = !pos || flipped ? 0 : pos.margin * Math.min(1, Math.abs(after) / Math.abs(before))
      liq = liquidationPrice(after, mark, kept + margin + (after > 0 ? 1 : -1) * opening * (mark - price), m.tiers)
    } else if (cushion !== null) {
      const own = pos && !pos.isolated ? maintenance(m.tiers, Math.abs(before) * mark) : 0
      liq = liquidationPrice(after, mark, cushion + own - cost, m.tiers)
    }
  }

  if (q.stale) (isMarket ? block : warn)('Market data is not live. Check your connection before trading.')
  if (notional > limits.maxOrderUsd) block(`Order is above this interface's limit of $${limits.maxOrderUsd.toLocaleString('en-US')}.`)
  if (!first.r && leverage > Math.min(limits.maxLeverage, m.maxLeverage))
    block(`Leverage is above the limit of ${Math.min(limits.maxLeverage, m.maxLeverage)}x.`)
  if (parents.some(o => Number(o.s) * ('trigger' in o.t ? price : Number(o.p)) < MIN_ORDER_USD) && !first.r)
    block(`Each order must be worth at least $${MIN_ORDER_USD}.`)
  if (first.r) {
    if (before === 0) block('Reduce only: there is no open position to reduce.')
    else if (Math.sign(delta) === Math.sign(before)) block('Reduce only: this side would increase the position.')
    else if (size > Math.abs(before) * (1 + 1e-9)) warn('Size is above the position; only the position will be closed.')
  }
  if (!isTrigger && !isMarket)
    for (const o of parents) {
      const off = (Number(o.p) / mark - 1) * 100
      // Only the losing direction is dangerous: buying far above or selling far below the market.
      if (buy ? off > limits.maxPriceDeviationPct : off < -limits.maxPriceDeviationPct) {
        block(`Price is ${Math.abs(off).toFixed(1)}% ${buy ? 'above' : 'below'} the mark price. Check for an extra digit.`)
        break
      }
    }
  if (isMarket) {
    if (!est) block('No orders on the other side within your slippage limit.')
    else if (!est.complete) warn(`The visible book fills only ${((est.filled / size) * 100).toFixed(0)}% within your slippage limit.`)
    if (slippagePct !== null && slippagePct > 0.5) warn(`Expected fill is ${slippagePct.toFixed(2)}% away from the mid price.`)
  }
  if (tif === 'Alo' && est) block('Post only: this price would fill immediately.')
  if (!first.r && q.available !== null && margin + exchangeFee + builderFee > q.available)
    block('Not enough margin for this size.')
  if (liq !== null && opening > 0) {
    const distance = Math.abs(liq / mark - 1) * 100
    if (after > 0 ? liq >= mark : liq <= mark) block('This position would be liquidated immediately.')
    else if (distance < 5) warn(`Liquidation is only ${distance.toFixed(1)}% away from the mark price.`)
    const sl = plan.orders.find(o => 'trigger' in o.t && o.t.trigger.tpsl === 'sl' && plan.grouping === 'normalTpsl')
    if (sl && 'trigger' in sl.t) {
      const s = Number(sl.t.trigger.triggerPx)
      if (after > 0 ? s <= liq : s >= liq) block('Stop loss is beyond the liquidation price and would never trigger.')
    }
  }
  return { price, size, notional, slippagePct, exchangeFee, builderFee, margin, liq, issues }
}
