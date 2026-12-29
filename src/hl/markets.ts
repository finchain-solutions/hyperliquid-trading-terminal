import type { Ctx, Market, Tier } from './types.ts'

interface RawAsset {
  name: string
  szDecimals: number
  maxLeverage: number
  marginTableId: number
  isDelisted?: boolean
  onlyIsolated?: boolean
  marginMode?: string
  growthMode?: string
  deployerFeeScale?: string
}
export interface RawMeta {
  universe: RawAsset[]
  marginTables: [number, { marginTiers: { lowerBound: string; maxLeverage: number }[] }][]
  collateralToken: number
}
export type RawCtx = Partial<Record<'markPx' | 'oraclePx' | 'prevDayPx' | 'dayNtlVlm' | 'funding' | 'openInterest', string>> & {
  midPx?: string | null
}

/** The deduction makes maintenance margin continuous across tier borders, as the exchange does. */
export function buildTiers(raw: { lowerBound: string | number; maxLeverage: number }[]): Tier[] {
  let deduction = 0
  let previous = 0
  return raw.map(t => {
    const rate = 1 / (2 * t.maxLeverage)
    const lowerBound = Number(t.lowerBound)
    deduction += lowerBound * (rate - previous)
    previous = rate
    return { lowerBound, rate, deduction }
  })
}

/** HIP-3 exchanges multiply the user's fee: see "Fees" in the exchange documentation. */
export function feeScale(asset: Pick<RawAsset, 'growthMode' | 'deployerFeeScale'>): number {
  if (asset.deployerFeeScale === undefined) return 1
  const s = Number(asset.deployerFeeScale)
  return (s < 1 ? s + 1 : s * 2) * (asset.growthMode === 'enabled' ? 0.1 : 1)
}

export function parseMarkets(meta: RawMeta, dex: string, dexIndex: number): Market[] {
  const tables = new Map(meta.marginTables)
  const base = dexIndex === 0 ? 0 : 100_000 + dexIndex * 10_000
  return meta.universe.flatMap((u, i) => {
    if (u.isDelisted) return []
    // Table ids below 50 are not listed: the id itself is the maximum leverage of a single tier.
    const tiers = tables.get(u.marginTableId)?.marginTiers ?? [{ lowerBound: 0, maxLeverage: u.maxLeverage }]
    return [{
      coin: u.name,
      dex,
      asset: base + i,
      szDecimals: u.szDecimals,
      maxLeverage: u.maxLeverage,
      onlyIsolated: Boolean(u.onlyIsolated) || u.marginMode === 'strictIsolated' || u.marginMode === 'noCross',
      tiers: buildTiers(tiers),
      feeScale: feeScale(u),
    }]
  })
}

/** Merges a partial update into the previous context. Omitted fields have not changed. */
export function mergeCtx(prev: Ctx | undefined, raw: RawCtx): Ctx {
  const pick = (v: string | undefined, old: number | undefined) => (v === undefined ? old ?? 0 : Number(v))
  return {
    mark: pick(raw.markPx, prev?.mark),
    mid: raw.midPx === undefined ? prev?.mid ?? null : raw.midPx === null ? null : Number(raw.midPx),
    oracle: pick(raw.oraclePx, prev?.oracle),
    prevDay: pick(raw.prevDayPx, prev?.prevDay),
    volume: pick(raw.dayNtlVlm, prev?.volume),
    funding: pick(raw.funding, prev?.funding),
    openInterest: pick(raw.openInterest, prev?.openInterest),
  }
}
