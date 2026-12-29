export type Hex = `0x${string}`
export type Network = 'mainnet' | 'testnet'
export type Tif = 'Gtc' | 'Ioc' | 'Alo'

/** Key order inside these objects matters: it is part of the signed bytes. Build them only in core/orders.ts. */
export interface OrderWire {
  a: number
  b: boolean
  p: string
  s: string
  r: boolean
  t: { limit: { tif: Tif } } | { trigger: { isMarket: boolean; triggerPx: string; tpsl: 'tp' | 'sl' } }
  c: Hex
}
export interface BuilderFee {
  b: Hex
  /** tenths of a basis point */
  f: number
}
export type Grouping = 'na' | 'normalTpsl'

export interface Tier {
  lowerBound: number
  /** maintenance margin rate: half of the initial margin at the tier's maximum leverage */
  rate: number
  deduction: number
}
export interface Market {
  coin: string
  dex: string
  asset: number
  szDecimals: number
  maxLeverage: number
  onlyIsolated: boolean
  tiers: Tier[]
  /** multiplier on the user's fee rate; differs from 1 on HIP-3 markets */
  feeScale: number
}
export interface Ctx {
  mark: number
  mid: number | null
  oracle: number
  prevDay: number
  volume: number
  funding: number
  openInterest: number
}
export interface Level { px: number; sz: number }
/** bids: best first (highest), asks: best first (lowest) */
export interface Book { coin: string; time: number; bids: Level[]; asks: Level[] }
export interface Trade { id: string; px: number; sz: number; buy: boolean; time: number }
export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }

export interface Position {
  coin: string
  /** signed: negative is short */
  szi: number
  entry: number
  value: number
  upnl: number
  liq: number | null
  leverage: number
  isolated: boolean
  margin: number
  /** funding received since open; negative means paid */
  funding: number
}
export interface OpenOrder {
  oid: number
  coin: string
  buy: boolean
  px: number
  sz: number
  trigger: number | null
  type: string
  reduceOnly: boolean
  time: number
}
export interface Fill {
  id: string
  coin: string
  buy: boolean
  px: number
  sz: number
  fee: number
  builderFee: number
  pnl: number
  dir: string
  time: number
}
export interface Account {
  equity: number
  /** what can still be used as margin; null when the exchange has not told us yet */
  available: number | null
  /** equity above maintenance margin on a dex. null: cannot be estimated for this account type */
  cushion: (dex: string) => number | null
  positions: Position[]
  orders: OpenOrder[]
  fills: Fill[]
  /** the user's own taker and maker rates */
  fees: { taker: number; maker: number }
}
