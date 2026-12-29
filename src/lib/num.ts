/**
 * Prices and sizes travel to the exchange as decimal strings, and the signature covers those exact characters.
 * Rounding happens here and nowhere else.
 */

const PLAIN = /^\d+(\.\d+)?$/

/** Parses what a person typed. Accepts a comma as the decimal separator. Returns null for anything unclear. */
export function parseInput(text: string): number | null {
  const t = text.trim().replace(',', '.')
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** "1.500" -> "1.5", "2.0" -> "2". The exchange hashes the short form. */
export function stripZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s
}

function toPlain(n: number): string {
  if (!Number.isFinite(n) || n < 0) throw new Error(`Not a valid amount: ${n}`)
  // 12 decimals hides binary noise (0.1 + 0.2), and the exchange never needs more than 8.
  return n.toFixed(12)
}

/** Cuts to `decimals` places, never rounds up: a size must not grow past what was asked for. */
export function floorTo(n: number, decimals: number): string {
  const [int, frac = ''] = toPlain(n).split('.')
  return stripZeros(decimals > 0 ? `${int}.${frac.slice(0, decimals)}` : int!)
}

export type Rounding = 'nearest' | 'down' | 'up'

/**
 * Exchange rule for perpetual prices: at most 5 significant figures and at most (6 - szDecimals) decimals;
 * whole numbers are always allowed.
 */
export function roundPrice(px: number, szDecimals: number, mode: Rounding = 'nearest'): string {
  if (!(px > 0) || !Number.isFinite(px)) throw new Error(`Not a valid price: ${px}`)
  const magnitude = Math.floor(Math.log10(px)) + 1
  const decimals = Math.max(0, Math.min(5 - magnitude, 6 - szDecimals))
  const scale = 10 ** decimals
  const scaled = px * scale
  const eps = Math.max(1, scaled) * 1e-12
  const r = mode === 'nearest' ? Math.round(scaled) : mode === 'down' ? Math.floor(scaled + eps) : Math.ceil(scaled - eps)
  if (r <= 0) throw new Error(`Price is below one tick: ${px}`)
  return stripZeros((r / scale).toFixed(decimals))
}

/** Last check before signing. */
export function assertWire(s: string): string {
  if (!PLAIN.test(s) || stripZeros(s) !== s) throw new Error(`Not in exchange number format: ${s}`)
  return s
}

const nf = new Map<string, Intl.NumberFormat>()
export function fmt(n: number, min = 2, max = min): string {
  const key = `${min}/${max}`
  let f = nf.get(key)
  if (!f) nf.set(key, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max })))
  return f.format(n)
}
export const usd = (n: number, d = 2) => `${n < 0 ? '−' : ''}$${fmt(Math.abs(n), d)}`
export const signedUsd = (n: number) => `${n > 0 ? '+' : ''}${usd(n)}`
export const pct = (n: number, d = 2) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n) * 100, d)}%`
export function compactUsd(n: number): string {
  return `$${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)}`
}
export function fmtPrice(px: number): string {
  if (!(px > 0)) return '—'
  const d = Math.max(0, Math.min(8, 5 - (Math.floor(Math.log10(px)) + 1)))
  return fmt(px, 0, d)
}
