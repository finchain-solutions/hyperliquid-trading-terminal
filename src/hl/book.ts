import type { Book, Level } from './types.ts'

interface RawBook { coin: string; time: number; levels: [{ px: string; sz: string }[], { px: string; sz: string }[]] }
interface RawDiff {
  c: string
  t: number
  l: [{ p: string; s: string }[], { p: string; s: string }[]]
  r: [number[], number[]]
}
export type RawL2 = { s: RawBook } | { u: RawDiff } | { c: string }

const DEPTH = 20

export function fromSnapshot(raw: RawBook): Book {
  const side = (i: 0 | 1) => raw.levels[i].map(l => ({ px: Number(l.px), sz: Number(l.sz) }))
  return { coin: raw.coin, time: raw.time, bids: side(0), asks: side(1) }
}

/** Removes the levels at the given indexes of the previous book, then adds or replaces levels by price. */
function applySide(old: Level[], updates: { p: string; s: string }[], removed: number[], bids: boolean): Level[] {
  const gone = new Set(removed)
  const byPrice = new Map(old.filter((_, i) => !gone.has(i)).map(l => [l.px, l.sz]))
  for (const u of updates) byPrice.set(Number(u.p), Number(u.s))
  return [...byPrice]
    .filter(([, sz]) => sz > 0)
    .map(([px, sz]) => ({ px, sz }))
    .sort((a, b) => (bids ? b.px - a.px : a.px - b.px))
    .slice(0, DEPTH)
}

export function applyDiff(book: Book, diff: RawDiff): Book {
  if (diff.c !== book.coin) return book
  return {
    coin: book.coin,
    time: diff.t,
    bids: applySide(book.bids, diff.l[0], diff.r[0], true),
    asks: applySide(book.asks, diff.l[1], diff.r[1], false),
  }
}

/** base64 + raw DEFLATE + JSON, the format of every compressed feed. */
export async function inflate<T>(b64: string): Promise<T> {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return JSON.parse(await new Response(stream).text()) as T
}

export async function readL2(prev: Book | null, raw: RawL2): Promise<Book | null> {
  if ('s' in raw) return fromSnapshot(raw.s)
  // A diff without a snapshot belongs to an earlier subscription.
  if (!prev) return null
  return applyDiff(prev, 'u' in raw ? raw.u : await inflate<RawDiff>(raw.c))
}
