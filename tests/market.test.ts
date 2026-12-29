import { deflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { MAX_BUILDER_FEE, readConfig } from '../src/config.ts'
import { applyDiff, inflate, readL2 } from '../src/hl/book.ts'
import { buildTiers, feeScale, mergeCtx, parseMarkets } from '../src/hl/markets.ts'
import { book } from './helpers.ts'

test('compressed feed: the example from the documentation', async () => {
  const payload = 'q1ZyCnFWsqpWyk0syg6oULJSsjQ3NTDQM1Wq1VFyDfFAkTI2MzXQMwJLVVRWWfmFuTiiyBuamOoZKdXWAgA='
  expect(await inflate(payload)).toEqual({ BTC: { markPx: '97500.5' }, ETH: { markPx: '3650.25' }, 'xyz:NVDA': { markPx: '145.2' } })
})

test('book diff: indexes point into the previous book, then levels are added or replaced', () => {
  const next = applyDiff(book(), {
    c: 'BTC', t: 2,
    l: [[{ p: '49995', s: '2' }, { p: '49990', s: '0.7' }], [{ p: '50000', s: '1' }]],
    r: [[0], [1, 2]],
  })
  expect(next.bids).toEqual([{ px: 49995, sz: 2 }, { px: 49990, sz: 0.7 }, { px: 49900, sz: 5 }])
  expect(next.asks).toEqual([{ px: 50000, sz: 1 }, { px: 50001, sz: 0.1 }])
  expect(next.time).toBe(2)
})

test('book diff for another market or without a snapshot is ignored', async () => {
  const diff = { c: 'ETH', t: 2, l: [[], []] as [[], []], r: [[0], []] as [number[], number[]] }
  expect(applyDiff(book(), diff)).toEqual(book())
  expect(await readL2(null, { u: diff })).toBeNull()
  const packed = deflateRawSync(JSON.stringify({ ...diff, c: 'BTC' })).toString('base64')
  expect((await readL2(book(), { c: packed }))!.bids).toHaveLength(2)
})

const meta = {
  collateralToken: 0,
  marginTables: [[51, { marginTiers: [{ lowerBound: '0.0', maxLeverage: 10 }, { lowerBound: '3000000.0', maxLeverage: 5 }] }]] as never,
  universe: [
    { name: 'A', szDecimals: 1, maxLeverage: 10, marginTableId: 51 },
    { name: 'GONE', szDecimals: 1, maxLeverage: 10, marginTableId: 51, isDelisted: true },
    { name: 'B', szDecimals: 0, maxLeverage: 3, marginTableId: 3, onlyIsolated: true },
  ],
}

test('markets: delisted ones are hidden but still count in asset ids', () => {
  const main = parseMarkets(meta, '', 0)
  expect(main.map(m => [m.coin, m.asset, m.onlyIsolated])).toEqual([['A', 0, false], ['B', 2, true]])
  expect(parseMarkets(meta, 'xyz', 1).map(m => m.asset)).toEqual([110000, 110002])
  expect(main[1]!.tiers).toEqual([{ lowerBound: 0, rate: 1 / 6, deduction: 0 }])
})

test('maintenance margin is continuous at a tier border', () => {
  const [a, b] = buildTiers([{ lowerBound: '0', maxLeverage: 10 }, { lowerBound: '3000000', maxLeverage: 5 }])
  expect(3e6 * a!.rate - a!.deduction).toBeCloseTo(3e6 * b!.rate - b!.deduction)
})

test('HIP-3 fee multiplier', () => {
  expect(feeScale({})).toBe(1)
  expect(feeScale({ deployerFeeScale: '1.0', growthMode: 'enabled' })).toBeCloseTo(0.2)
  expect(feeScale({ deployerFeeScale: '0.5' })).toBe(1.5)
  expect(feeScale({ deployerFeeScale: '3' })).toBe(6)
})

test('partial price updates keep the old fields; a null mid clears it', () => {
  const a = mergeCtx(undefined, { markPx: '10', midPx: '10.1', funding: '0.001' })
  const b = mergeCtx(a, { markPx: '11', midPx: null })
  expect(b).toMatchObject({ mark: 11, mid: null, funding: 0.001 })
})

test('configuration', () => {
  expect(readConfig({})).toMatchObject({ mainnetEnabled: false, builder: null })
  expect(readConfig({ VITE_ENABLE_MAINNET: 'yes' }).mainnetEnabled).toBe(false)
  const address = `0x${'aB'.repeat(20)}`
  expect(readConfig({ VITE_BUILDER_ADDRESS: address, VITE_BUILDER_FEE: '50' }).builder).toEqual({ b: address.toLowerCase(), f: 50 })
  for (const f of ['0', '', '1.5', String(MAX_BUILDER_FEE + 1)])
    expect(() => readConfig({ VITE_BUILDER_ADDRESS: address, VITE_BUILDER_FEE: f })).toThrow()
  expect(() => readConfig({ VITE_BUILDER_ADDRESS: '0x1' })).toThrow()
  expect(() => readConfig({ VITE_MAX_ORDER_USD: '5k' })).toThrow()
})
