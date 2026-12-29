import type { Config } from '../src/config.ts'
import { readConfig } from '../src/config.ts'
import { buildTiers } from '../src/hl/markets.ts'
import type { Account, Book, Market } from '../src/hl/types.ts'

export const BTC: Market = {
  coin: 'BTC', dex: '', asset: 0, szDecimals: 5, maxLeverage: 40, onlyIsolated: false, feeScale: 1,
  tiers: buildTiers([{ lowerBound: '0.0', maxLeverage: 40 }, { lowerBound: '150000000.0', maxLeverage: 20 }]),
}
export const LIMITS: Config['limits'] = readConfig({}).limits

export const book = (coin = 'BTC'): Book => ({
  coin, time: 1,
  bids: [{ px: 49_999, sz: 0.1 }, { px: 49_990, sz: 0.4 }, { px: 49_900, sz: 5 }],
  asks: [{ px: 50_001, sz: 0.1 }, { px: 50_010, sz: 0.4 }, { px: 50_100, sz: 5 }],
})

export const account = (over: Partial<Account> = {}): Account => ({
  equity: 10_000, available: 10_000, cushion: () => 10_000, positions: [], orders: [], fills: [],
  fees: { taker: 0.00045, maker: 0.00015 }, ...over,
})
