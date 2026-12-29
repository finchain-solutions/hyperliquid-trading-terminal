import { useMemo, useState } from 'react'
import { disconnect, resetDemo, selectMarket, start } from '../app.ts'
import { compactUsd, fmtPrice, pct, usd } from '../lib/num.ts'
import { config, useStore } from '../store.ts'
import type { Mode } from '../store.ts'
import { Modal, shortCoin, tone } from './bits.tsx'
import { ConnectDialog } from './Connect.tsx'

const change = (mark: number, prev: number) => (prev > 0 ? mark / prev - 1 : 0)

function MarketPicker({ onClose }: { onClose: () => void }) {
  const markets = useStore(s => s.markets)
  const ctxs = useStore(s => s.ctxs)
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return markets
      .filter(m => m.coin.toLowerCase().includes(needle))
      .sort((a, b) => (ctxs[b.coin]?.volume ?? 0) - (ctxs[a.coin]?.volume ?? 0))
      .slice(0, 150)
  }, [markets, ctxs, q])
  const pick = (coin: string) => { selectMarket(coin); onClose() }
  return (
    <Modal title="Markets" onClose={onClose}>
      <input className="search" type="search" placeholder="Search, for example ETH or NVDA" value={q} onChange={e => setQ(e.target.value)}
        aria-label="Search markets" onKeyDown={e => { if (e.key === 'Enter' && list[0]) pick(list[0].coin) }} />
      <div className="scroll tall">
        <table>
          <thead><tr><th>Market</th><th>Price</th><th>24h</th><th className="wide">Volume</th><th className="wide">Funding, 1h</th></tr></thead>
          <tbody>
            {list.map(m => {
              const c = ctxs[m.coin]
              if (!c) return null
              const d = change(c.mark, c.prevDay)
              return (
                <tr key={m.coin} className="pick" onClick={() => pick(m.coin)}>
                  <td><button className="link">{shortCoin(m.coin)}</button> <small>{m.maxLeverage}x{m.dex && ` · ${m.dex}`}</small></td>
                  <td>{fmtPrice(c.mark)}</td><td className={tone(d)}>{pct(d)}</td>
                  <td className="wide">{compactUsd(c.volume)}</td><td className="wide">{pct(c.funding, 4)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {list.length === 0 && <p className="empty">No market matches “{q}”.</p>}
      </div>
    </Modal>
  )
}

const MODES: [Mode, string][] = [['demo', 'Demo'], ['testnet', 'Testnet'], ...(config.mainnetEnabled ? [['mainnet', 'Mainnet'] as [Mode, string]] : [])]

export function Header({ picker, setPicker }: { picker: boolean; setPicker: (v: boolean) => void }) {
  const { mode, coin, stale, book, user, account } = useStore()
  const ctx = useStore(s => s.ctxs[s.coin])
  const market = useStore(s => s.markets.find(m => m.coin === s.coin))
  const [connecting, setConnecting] = useState(false)
  const d = ctx ? change(ctx.mark, ctx.prevDay) : 0
  const switchTo = (m: Mode) => { sessionStorage.setItem('terminal.mode', m); void start(m) }
  return (
    <header className="top">
      <div className="bar">
        <strong className="brand">{config.appName}</strong>
        <select value={mode} onChange={e => switchTo(e.target.value as Mode)} aria-label="Trading mode" className={`mode ${mode}`}>
          {MODES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        <span className={stale ? 'status bad' : 'status'} role="status">{!stale ? 'Live' : book ? 'Data is stale' : 'Connecting…'}</span>
        <span className="grow" />
        {account && <span className="equity">Equity <b>{usd(account.equity)}</b></span>}
        {mode === 'demo'
          ? <button onClick={() => { if (confirm('Reset the demo account to $10,000 and clear its history?')) resetDemo() }}>Reset demo</button>
          : user
            ? <button onClick={disconnect} title="Erases the trading key from this browser">{user.slice(0, 6)}…{user.slice(-4)} · Disconnect</button>
            : <button className="primary" onClick={() => setConnecting(true)}>Connect wallet</button>}
      </div>
      <div className="ticker">
        <button className="market" onClick={() => setPicker(true)} title="Choose a market ( / )">
          {shortCoin(coin)}<small>{market?.dex ? `${market.dex} · ` : ''}perpetual</small><span aria-hidden>▾</span>
        </button>
        {ctx && <dl>
          <div><dt>Mark</dt><dd className="big">{fmtPrice(ctx.mark)}</dd></div>
          <div><dt>24h</dt><dd className={tone(d)}>{pct(d)}</dd></div>
          <div><dt>Oracle</dt><dd>{fmtPrice(ctx.oracle)}</dd></div>
          <div><dt>24h volume</dt><dd>{compactUsd(ctx.volume)}</dd></div>
          <div><dt>Open interest</dt><dd>{compactUsd(ctx.openInterest * ctx.mark)}</dd></div>
          <div title="Positive: longs pay shorts, every hour"><dt>Funding, 1h</dt><dd>{pct(ctx.funding, 4)}</dd></div>
        </dl>}
      </div>
      {picker && <MarketPicker onClose={() => setPicker(false)} />}
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} />}
    </header>
  )
}
