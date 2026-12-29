import { create } from 'zustand'
import { readConfig } from './config.ts'
import type { OrderKind } from './core/orders.ts'
import type { Account, Book, Ctx, Market, Trade } from './hl/types.ts'
import type { Hex } from './hl/types.ts'

export type Mode = 'demo' | 'testnet' | 'mainnet'
export const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const
export type Interval = (typeof INTERVALS)[number]

export interface Toast { id: string; tone: 'info' | 'good' | 'bad' | 'wait'; title: string; text?: string }

export interface State {
  mode: Mode
  coin: string
  interval: Interval
  /** significant figures of the book; null is full precision */
  grouping: 3 | 4 | null
  markets: Market[]
  loadError: string | null
  ctxs: Record<string, Ctx>
  book: Book | null
  best: { bid: number | null; ask: number | null }
  trades: Trade[]
  stale: boolean
  account: Account | null
  user: Hex | null
  /** the agent is approved and can sign orders */
  ready: boolean
  /** highest interface fee the user has approved, in tenths of a basis point */
  feeApproved: number
  leverage: { value: number; isolated: boolean }
  toasts: Toast[]
  side: 'buy' | 'sell'
  kind: OrderKind
  /** price clicked in the book, handed to the ticket */
  pickedPrice: { px: number; n: number } | null
}

export const config = readConfig(import.meta.env)

const saved = (() => {
  try { return JSON.parse(localStorage.getItem('terminal.view') ?? '{}') as Partial<State> } catch { return {} }
})()

export const useStore = create<State>(() => ({
  mode: 'demo',
  coin: typeof saved.coin === 'string' ? saved.coin : 'BTC',
  interval: INTERVALS.includes(saved.interval as Interval) ? (saved.interval as Interval) : '15m',
  grouping: null,
  markets: [], loadError: null, ctxs: {}, book: null, best: { bid: null, ask: null }, trades: [], stale: true,
  account: null, user: null, ready: false, feeApproved: 0,
  leverage: { value: 5, isolated: false },
  toasts: [], side: 'buy', kind: 'market', pickedPrice: null,
}))

export const get = useStore.getState
export const set = useStore.setState

useStore.subscribe((s, p) => {
  if (s.coin !== p.coin || s.interval !== p.interval)
    localStorage.setItem('terminal.view', JSON.stringify({ coin: s.coin, interval: s.interval }))
})

export const marketOf = (coin: string) => get().markets.find(m => m.coin === coin)

/** Mid price from the live best bid and ask, falling back to the slower price feed. */
export function midOf(s: State): number {
  const { bid, ask } = s.best
  if (bid && ask) return (bid + ask) / 2
  const c = s.ctxs[s.coin]
  return c?.mid ?? c?.mark ?? 0
}

export function toast(t: Omit<Toast, 'id'> & { id?: string }): string {
  const id = t.id ?? crypto.randomUUID()
  set(s => ({ toasts: [...s.toasts.filter(x => x.id !== id), { ...t, id }].slice(-5) }))
  // Failures and open questions stay until dismissed.
  if (t.tone === 'good' || t.tone === 'info')
    setTimeout(() => set(s => ({ toasts: s.toasts.filter(x => x.id !== id || x.tone === 'wait' || x.tone === 'bad') })), 6_000)
  return id
}
export const dismiss = (id: string) => set(s => ({ toasts: s.toasts.filter(x => x.id !== id) }))
