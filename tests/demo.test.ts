import { beforeEach, expect, test } from 'vitest'
import { DEMO_CASH, DemoBroker, emptyDemo } from '../src/core/demo.ts'
import { buildPlan } from '../src/core/orders.ts'
import type { Ticket } from '../src/core/orders.ts'
import type { Book } from '../src/hl/types.ts'
import { BTC, book } from './helpers.ts'

let mark: number
let b: Book | null
let demo: DemoBroker
beforeEach(() => {
  mark = 50_000
  b = book()
  demo = new DemoBroker(emptyDemo(), { market: () => BTC, mark: () => mark, book: () => b })
})
const send = (t: Partial<Ticket>, fee = 0) => demo.submit(buildPlan(
  BTC, { kind: 'market', buy: true, size: 0.1, ...t }, { mid: mark, mark }, 1,
  fee ? { b: '0x00000000000000000000000000000000000000aa', f: fee } : null))
/** Moves the market: both the mark and the book. */
const move = (px: number) => {
  mark = px
  b = { coin: 'BTC', time: 2, bids: [{ px: px - 1, sz: 10 }], asks: [{ px: px + 1, sz: 10 }] }
  demo.tick()
}

test('buy and sell: cash changes by profit minus both fees', async () => {
  await send({}, 50)
  move(51_000)
  await send({ buy: false, reduceOnly: true }, 50)
  const fees = 0.1 * (50_001 + 50_999) * (0.00045 + 0.0005)
  expect(demo.state.cash).toBeCloseTo(DEMO_CASH + 0.1 * (50_999 - 50_001) - fees, 6)
  expect(demo.account().positions).toEqual([])
  expect(demo.state.fills.map(f => f.dir)).toEqual(['Close long', 'Open long'])
})

test('average entry when adding, unchanged when reducing, new when flipping', async () => {
  await send({})
  move(52_000)
  await send({})
  expect(demo.state.positions.BTC!.entry).toBeCloseTo((50_001 + 52_001) / 2)
  await send({ buy: false, size: 0.05 })
  expect(demo.state.positions.BTC!.entry).toBeCloseTo(51_001)
  await send({ buy: false, size: 0.25 })
  expect(demo.state.positions.BTC).toEqual({ szi: expect.closeTo(-0.1), entry: 51_999 })
  expect(demo.state.fills[0]!.dir).toBe('Flip long')
})

test('stop loss closes the position and removes the take profit', async () => {
  await send({ tp: 55_000, sl: 49_000 })
  expect(demo.account().orders).toHaveLength(2)
  move(49_500)
  expect(demo.account().positions).toHaveLength(1)
  move(48_900)
  expect(demo.account().positions).toEqual([])
  expect(demo.account().orders).toEqual([])
})

test('TP/SL of a resting entry wait for it, and go away when it is cancelled', async () => {
  await send({ kind: 'limit', price: 49_000, sl: 48_000 })
  move(49_500)
  expect(demo.account().orders.map(o => o.type)).toEqual(['Limit', 'Stop (after entry)'])
  const entry = demo.account().orders[0]!
  await demo.cancel([{ order: entry }])
  expect(demo.account().orders).toEqual([])

  await send({ kind: 'limit', price: 49_000, sl: 48_000 })
  move(48_998)
  expect(demo.account().positions[0]).toMatchObject({ szi: 0.1, entry: 49_000 })
  expect(demo.account().orders.map(o => o.type)).toEqual(['Stop'])
  move(47_000)
  expect(demo.account().positions).toEqual([])
})

test('IOC and post-only behave as on the exchange', async () => {
  expect((await send({ kind: 'limit', price: 49_000, tif: 'Ioc' }))[0]).toMatchObject({ state: 'rejected' })
  expect((await send({ kind: 'limit', price: 50_100, tif: 'Alo' }))[0]).toMatchObject({ state: 'rejected' })
  expect((await send({ kind: 'limit', price: 50_001, size: 0.15 }))[0]).toMatchObject({ state: 'resting', filled: 0.1 })
})

test('refuses orders without margin and wrong reduce-only orders', async () => {
  expect((await send({ size: 5 }))[0]!.text).toContain('margin')
  expect((await send({ reduceOnly: true }))[0]!.text).toContain('Reduce only')
  expect(demo.state.cash).toBe(DEMO_CASH)
})

test('a reduce-only order never opens the other side', async () => {
  await send({})
  await send({ buy: false, reduceOnly: true, size: 0.4 })
  expect(demo.account().positions).toEqual([])
})

test('liquidation happens at the price shown to the user', async () => {
  await demo.setLeverage(BTC, 40)
  b = { coin: 'BTC', time: 1, bids: [{ px: 49_999, sz: 100 }], asks: [{ px: 50_001, sz: 100 }] }
  await send({ size: 5 })
  const liq = demo.account().positions[0]!.liq!
  move(liq + 5)
  expect(demo.account().positions).toHaveLength(1)
  move(liq - 5)
  expect(demo.account().positions).toEqual([])
  expect(demo.state.fills[0]!.dir).toBe('Liquidation')
})

test('leverage cannot go below what the open position needs', async () => {
  await demo.setLeverage(BTC, 20)
  b = { coin: 'BTC', time: 1, bids: [], asks: [{ px: 50_001, sz: 100 }] }
  await send({ size: 3 })
  expect(await demo.setLeverage(BTC, 2)).toContain('Not enough margin')
  expect(demo.leverageOf('BTC')).toBe(20)
})

test('state survives a round trip through storage', async () => {
  await send({ sl: 45_000 })
  const copy = new DemoBroker(JSON.parse(JSON.stringify(demo.state)), { market: () => BTC, mark: () => mark, book: () => b })
  expect(copy.account().equity).toBe(demo.account().equity)
  expect(copy.account().orders).toEqual(demo.account().orders)
})
