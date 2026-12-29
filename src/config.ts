import type { BuilderFee } from './hl/types.ts'

type Env = Record<string, string | boolean | undefined>

export interface Limits {
  maxOrderUsd: number
  maxLeverage: number
  maxSlippagePct: number
  maxPriceDeviationPct: number
}

export interface Config {
  appName: string
  mainnetEnabled: boolean
  hip3Dexs: string[]
  builder: BuilderFee | null
  limits: Limits
}

/** 0.1% on perpetuals, in tenths of a basis point. The exchange rejects anything above it. */
export const MAX_BUILDER_FEE = 100

function positive(env: Env, key: string, fallback: number): number {
  const raw = env[key]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${key} must be a positive number, got "${raw}"`)
  return n
}

/** Fails loudly on a bad value: a typo in a fee or a limit must not reach users as a silent default. */
export function readConfig(env: Env): Config {
  const address = String(env.VITE_BUILDER_ADDRESS ?? '').trim().toLowerCase()
  let builder: BuilderFee | null = null
  if (address) {
    if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error('VITE_BUILDER_ADDRESS is not an address')
    const f = Number(env.VITE_BUILDER_FEE)
    if (!Number.isInteger(f) || f < 1 || f > MAX_BUILDER_FEE)
      throw new Error(`VITE_BUILDER_FEE must be a whole number from 1 to ${MAX_BUILDER_FEE}`)
    builder = { b: address as `0x${string}`, f }
  }
  return {
    appName: String(env.VITE_APP_NAME || 'Perps Terminal'),
    mainnetEnabled: env.VITE_ENABLE_MAINNET === 'true',
    hip3Dexs: String(env.VITE_HIP3_DEXS ?? 'xyz').split(',').map(s => s.trim()).filter(Boolean),
    builder,
    limits: {
      maxOrderUsd: positive(env, 'VITE_MAX_ORDER_USD', 50_000),
      maxLeverage: positive(env, 'VITE_MAX_LEVERAGE', 20),
      maxSlippagePct: positive(env, 'VITE_MAX_SLIPPAGE_PCT', 2),
      maxPriceDeviationPct: positive(env, 'VITE_MAX_PRICE_DEVIATION_PCT', 10),
    },
  }
}
