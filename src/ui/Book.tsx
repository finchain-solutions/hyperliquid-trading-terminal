import { useState } from 'react'
import { setGrouping } from '../app.ts'
import { fmt } from '../lib/num.ts'
import type { Level } from '../hl/types.ts'
import { set, useStore } from '../store.ts'
import { Tabs, shortCoin } from './bits.tsx'

const ROWS = 11
const pick = (px: number) => set(s => ({ pickedPrice: { px, n: (s.pickedPrice?.n ?? 0) + 1 } }))

/** Same number of decimals in the whole column, so 142.90 lines up with 142.91. */
const decimals = (prices: number[]) => Math.max(0, ...prices.map(p => (String(p).split('.')[1] ?? '').length))

function Side({ levels, bid, max, digits, places }: { levels: Level[]; bid: boolean; max: number; digits: number; places: number }) {
  let sum = 0
  const rows = levels.slice(0, ROWS).map(l => ({ ...l, total: (sum += l.sz) }))
  if (!bid) rows.reverse()
  return (
    <div className={bid ? 'side bid' : 'side ask'}>
      {rows.map(l => (
        <button key={l.px} onClick={() => pick(l.px)} title="Use this price" style={{ '--depth': `${(l.total / max) * 100}%` } as React.CSSProperties}>
          <span>{fmt(l.px, places)}</span><span>{fmt(l.sz, digits)}</span><span>{fmt(l.total, digits)}</span>
        </button>
      ))}
    </div>
  )
}

function OrderBook() {
  const { book, best, grouping, coin } = useStore()
  const digits = Math.min(4, useStore(s => s.markets.find(m => m.coin === s.coin)?.szDecimals ?? 2))
  if (!book) return <p className="empty">Waiting for the order book…</p>
  const total = (l: Level[]) => l.slice(0, ROWS).reduce((n, x) => n + x.sz, 0)
  const max = Math.max(total(book.bids), total(book.asks), 1e-9)
  const places = decimals([...book.asks.slice(0, ROWS), ...book.bids.slice(0, ROWS)].map(l => l.px))
  const spread = best.bid && best.ask ? best.ask - best.bid : null
  return (
    <>
      <div className="cols"><span>Price</span><span>Size, {shortCoin(coin)}</span><span>Total</span></div>
      <Side levels={book.asks} bid={false} max={max} digits={digits} places={places} />
      <div className="spread">
        <span>Spread {spread !== null ? `${Number(spread.toPrecision(3))} (${fmt((spread / best.bid!) * 100, 3)}%)` : '—'}</span>
        <select aria-label="Group prices" value={grouping ?? ''} onChange={e => setGrouping(e.target.value ? (Number(e.target.value) as 3 | 4) : null)}>
          <option value="">Exact</option><option value="4">Grouped ×10</option><option value="3">Grouped ×100</option>
        </select>
      </div>
      <Side levels={book.bids} bid max={max} digits={digits} places={places} />
    </>
  )
}

function Tape() {
  const { trades, coin } = useStore()
  const digits = Math.min(4, useStore(s => s.markets.find(m => m.coin === s.coin)?.szDecimals ?? 2))
  const places = decimals(trades.map(t => t.px))
  return (
    <>
      <div className="cols"><span>Price</span><span>Size, {shortCoin(coin)}</span><span>Time</span></div>
      <div className="tape">
        {trades.map(t => (
          <div key={t.id}><span className={t.buy ? 'up' : 'down'}>{t.buy ? '▲' : '▼'} {fmt(t.px, places)}</span><span>{fmt(t.sz, digits)}</span>
            <span>{new Date(t.time).toLocaleTimeString('en-GB')}</span></div>
        ))}
      </div>
    </>
  )
}

export function BookPanel() {
  const [tab, setTab] = useState<'book' | 'trades'>('book')
  return (
    <section className="panel book" aria-label="Order book and trades">
      <div className="head"><Tabs label="View" value={tab} options={[['book', 'Order book'], ['trades', 'Trades']]} onChange={setTab} /></div>
      {tab === 'book' ? <OrderBook /> : <Tape />}
    </section>
  )
}
