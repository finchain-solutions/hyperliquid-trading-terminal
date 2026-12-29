import { expect, test } from 'vitest'
import { buildPlan, planToAction, splitSize } from '../src/core/orders.ts'
import type { Ticket } from '../src/core/orders.ts'
import { estimateFill, liquidationPrice, maintenance, quote, sizeByRisk } from '../src/core/risk.ts'
import type { QuoteInput } from '../src/core/risk.ts'
import type { Position } from '../src/hl/types.ts'
import { BTC, LIMITS, account, book } from './helpers.ts'

const REF = { mid: 50_000, mark: 50_000 }
const plan = (t: Partial<Ticket>, builder = null as null | { b: `0x${string}`; f: number }) =>
  buildPlan(BTC, { kind: 'limit', buy: true, size: 0.1, price: 50_000, ...t }, REF, 1, builder)

test('market order is an IOC with a price cap on the safe side', () => {
  const buy = plan({ kind: 'market' }).orders[0]!
  const sell = plan({ kind: 'market', buy: false }).orders[0]!
  expect(buy).toMatchObject({ p: '50500', s: '0.1', t: { limit: { tif: 'Ioc' } } })
  expect(sell.p).toBe('49500')
})

test('key order is the one the exchange hashes', () => {
  const builder = { f: 10, b: '0x00000000000000000000000000000000000000aa' as const }
  const action = planToAction(plan({ sl: 49_000 }, builder))
  expect(Object.keys(action)).toEqual(['type', 'orders', 'grouping', 'builder'])
  expect(Object.keys(action.orders[0]!)).toEqual(['a', 'b', 'p', 's', 'r', 't', 'c'])
  const t = action.orders[1]!.t
  expect('trigger' in t && Object.keys(t.trigger)).toEqual(['isMarket', 'triggerPx', 'tpsl'])
  expect(JSON.stringify(action)).toMatch(/"builder":{"b":"0x[0-9a-f]{40}","f":10}}$/)
  expect(planToAction(plan({}))).not.toHaveProperty('builder')
})

test('TP/SL children close the entry and are reduce-only', () => {
  const p = plan({ tp: 55_000, sl: 48_000 })
  expect(p.grouping).toBe('normalTpsl')
  expect(p.orders.map(o => [o.b, o.r, o.s])).toEqual([[true, false, '0.1'], [false, true, '0.1'], [false, true, '0.1']])
  expect(p.orders[2]!.p).toBe('43200')
  expect(new Set(p.orders.map(o => o.c)).size).toBe(3)
})

test('refuses protection on the wrong side', () => {
  expect(() => plan({ sl: 51_000 })).toThrow('below')
  expect(() => plan({ tp: 49_000 })).toThrow('above')
  expect(() => plan({ buy: false, sl: 49_000 })).toThrow('above')
  expect(() => plan({ reduceOnly: true, sl: 49_000 })).toThrow('reduce-only')
  expect(() => plan({ kind: 'stop', buy: false, trigger: 51_000 })).toThrow('below')
  expect(() => plan({ kind: 'take', buy: false, trigger: 49_000 })).toThrow('above')
  expect(plan({ kind: 'stop', buy: false, trigger: 49_000 }).orders[0]).toMatchObject({ r: true, b: false })
})

test('scale: parts add up exactly and prices span the range', () => {
  expect(splitSize('1', 3, 2)).toEqual(['0.34', '0.33', '0.33'])
  const p = plan({ kind: 'scale', size: 0.1, scale: { from: 49_000, to: 48_000, count: 5 } })
  expect(p.orders.map(o => o.p)).toEqual(['49000', '48750', '48500', '48250', '48000'])
  for (let i = 0; i < 500; i++) {
    const units = 20 + Math.floor(Math.random() * 1e6)
    const n = 2 + (i % 19)
    const parts = splitSize(String(units / 1e5), n, 5)
    expect(parts.reduce((a, x) => a + Math.round(Number(x) * 1e5), 0)).toBe(units)
  }
  expect(() => plan({ kind: 'scale', scale: { from: 50_000, to: 50_001, count: 5 } })).toThrow('narrow')
  expect(() => plan({ kind: 'scale', scale: { from: 1, to: 2, count: 21 } })).toThrow('2 to 20')
})

test('a size below one step is refused, not sent as zero', () => {
  expect(() => plan({ size: 0.000001 })).toThrow('smallest step')
})

test('fill estimate walks the book and respects the cap', () => {
  const asks = book().asks
  expect(estimateFill(asks, 0.5, true)).toMatchObject({ avg: (0.1 * 50_001 + 0.4 * 50_010) / 0.5, worst: 50_010, complete: true })
  expect(estimateFill(asks, 1, true, 50_010)).toMatchObject({ filled: 0.5, complete: false })
  expect(estimateFill(asks, 1, true, 50_000)).toBeNull()
})

test('at the liquidation price, equity equals maintenance margin', () => {
  for (const [szi, equity] of [[1, 5_000], [-1, 5_000], [4_000, 20e6], [-4_000, 20e6]] as const) {
    const liq = liquidationPrice(szi, 50_000, equity, BTC.tiers)!
    expect(equity + szi * (liq - 50_000)).toBeCloseTo(maintenance(BTC.tiers, Math.abs(szi) * liq), 2)
  }
  expect(liquidationPrice(0.01, 50_000, 10_000, BTC.tiers)).toBeNull()
})

test('size by risk: the loss at the stop, with fees, stays within the amount', () => {
  for (let i = 0; i < 300; i++) {
    const entry = 40_000 + Math.random() * 20_000
    const stop = entry * (1 + (Math.random() - 0.5) * 0.1)
    const size = sizeByRisk(100, entry, stop, 0.00055, 5)
    const loss = (s: number) => s * Math.abs(entry - stop) + s * (entry + stop) * 0.00055
    expect(loss(size)).toBeLessThanOrEqual(100 + 1e-6)
    expect(loss(size + 0.00001)).toBeGreaterThan(100 - 1e-6)
  }
})

const ask = (t: Partial<Ticket>, over: Partial<QuoteInput> = {}) => quote({
  plan: plan(t), account: account(), book: book(), mark: 50_000, mid: 50_000, leverage: 5, isolated: false,
  limits: LIMITS, stale: false, available: 10_000, ...over,
})
const blocks = (q: ReturnType<typeof quote>) => q.issues.filter(i => i.level === 'block').map(i => i.text).join(' ')
const long = (over: Partial<Position> = {}): Position => ({
  coin: 'BTC', szi: 0.2, entry: 50_000, value: 10_000, upnl: 0, liq: null, leverage: 5, isolated: false, margin: 2_000, funding: 0, ...over,
})

test('quote keeps the exchange fee and the interface fee apart', () => {
  const q = ask({}, { plan: plan({ kind: 'market' }, { b: '0x00000000000000000000000000000000000000aa', f: 50 }) })
  expect(q.price).toBe(50_001)
  expect(q.exchangeFee).toBeCloseTo(5_000.1 * 0.00045)
  expect(q.builderFee).toBeCloseTo(5_000.1 * 0.0005)
  expect(blocks(q)).toBe('')
})

test('a resting order pays the maker rate, a crossing one the taker rate', () => {
  expect(ask({ price: 49_000 }).exchangeFee).toBeCloseTo(4_900 * 0.00015)
  expect(ask({ price: 50_001 }).exchangeFee).toBeCloseTo(5_000.1 * 0.00045)
})

test('blocks what the specification says it must block', () => {
  expect(blocks(ask({ size: 2 }))).toContain('limit of $50,000')
  expect(blocks(ask({}, { leverage: 25 }))).toContain('Leverage')
  expect(blocks(ask({ size: 0.0001 }))).toContain('at least $10')
  expect(blocks(ask({ price: 56_000 }))).toContain('extra digit')
  expect(blocks(ask({ price: 5_000, size: 0.5 }))).not.toContain('extra digit')
  expect(blocks(ask({ buy: false, price: 40_000 }))).toContain('extra digit')
  expect(blocks(ask({ kind: 'market' }, { stale: true }))).toContain('not live')
  expect(blocks(ask({}, { stale: true }))).toBe('')
  expect(blocks(ask({ tif: 'Alo', price: 50_100 }))).toContain('Post only')
  expect(blocks(ask({}, { available: 900 }))).toContain('Not enough margin')
  expect(blocks(ask({ kind: 'market' }, { book: null }))).toContain('No orders')
})

test('reduce only needs a position on the other side', () => {
  const withLong = { account: account({ positions: [long()] }) }
  expect(blocks(ask({ reduceOnly: true }))).toContain('no open position')
  expect(blocks(ask({ reduceOnly: true }, withLong))).toContain('increase')
  const ok = ask({ reduceOnly: true, buy: false }, withLong)
  expect(blocks(ok)).toBe('')
  expect(ok.margin).toBe(0)
})

test('a stop loss beyond the liquidation price is blocked', () => {
  const thin = { account: account({ cushion: () => 1_100 }), available: 1_100 }
  expect(blocks(ask({ sl: 38_000 }, thin))).toContain('never trigger')
  expect(blocks(ask({ sl: 45_000 }, thin))).toBe('')
})

test('isolated margin: only the margin of this position backs it', () => {
  const cross = ask({}).liq
  const isolated = ask({}, { isolated: true }).liq!
  expect(cross).toBeNull()
  expect(isolated).toBeCloseTo((0.1 * 50_000 - 1_000) / (0.1 * (1 - 1 / 80)), 0)
})

test('flipping a position needs margin only for the new part', () => {
  const q = ask({ buy: false, size: 0.3, price: 50_000 }, { account: account({ positions: [long()] }) })
  expect(q.margin).toBeCloseTo((0.1 * 50_000) / 5, 0)
})
