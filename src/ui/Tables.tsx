import { useState } from 'react'
import { cancelOrders, closePlan, protectPlan, selectMarket, submit } from '../app.ts'
import { compactUsd, fmtPrice, parseInput, signedUsd, stripZeros, usd } from '../lib/num.ts'
import type { Position } from '../hl/types.ts'
import { toast, useStore } from '../store.ts'
import { Field, Modal, Row, Tabs, shortCoin, tone } from './bits.tsx'

const size = (n: number) => stripZeros(Math.abs(n).toFixed(6))
const at = (t: number) => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

function CloseDialog({ p, onClose }: { p: Position; onClose: () => void }) {
  const [share, setShare] = useState(1)
  const [busy, setBusy] = useState(false)
  return (
    <Modal title={`Close ${shortCoin(p.coin)} ${p.szi > 0 ? 'long' : 'short'}`} onClose={onClose}>
      <Tabs label="Part to close" value={String(share)} options={[['0.25', '25%'], ['0.5', '50%'], ['1', '100%']]} onChange={v => setShare(Number(v))} />
      <dl className="costs"><Row k="Size">{size(p.szi * share)}</Row><Row k="Value">{usd(p.value * share)}</Row>
        <Row k="Result before fees" tone={tone(p.upnl)}>{signedUsd(p.upnl * share)}</Row></dl>
      <button className={`full ${p.szi > 0 ? 'sell' : 'buy'}`} disabled={busy} onClick={async () => {
        setBusy(true)
        try { await submit(closePlan(p, share)) } catch (e) { toast({ tone: 'bad', title: 'Not closed', text: (e as Error).message }) }
        onClose()
      }}>{busy ? 'Closing…' : 'Close at market'}</button>
    </Modal>
  )
}

function ProtectDialog({ p, onClose }: { p: Position; onClose: () => void }) {
  const [tp, setTp] = useState('')
  const [sl, setSl] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    try {
      const read = (t: string) => { if (!t.trim()) return undefined; const n = parseInput(t); if (!n) throw new Error('Enter plain numbers'); return n }
      const plan = protectPlan(p, read(tp), read(sl))
      setBusy(true)
      if (await submit(plan)) onClose()
      else setBusy(false)
    } catch (e) { setError((e as Error).message) }
  }
  return (
    <Modal title={`Protect ${shortCoin(p.coin)} ${p.szi > 0 ? 'long' : 'short'}`} onClose={onClose}>
      <dl className="costs"><Row k="Entry">{fmtPrice(p.entry)}</Row><Row k="Mark">{fmtPrice(p.value / Math.abs(p.szi))}</Row>
        <Row k="Liquidation">{p.liq ? fmtPrice(Number(p.liq.toPrecision(5))) : 'None'}</Row></dl>
      <div className="pair"><Field label="Take profit" value={tp} onChange={setTp} placeholder="optional" /><Field label="Stop loss" value={sl} onChange={setSl} placeholder="optional" /></div>
      <p className="note">Covers the current size of {size(p.szi)}. If you add to the position, set it again.</p>
      {error && <p className="issue block" role="alert">{error}</p>}
      <button className="primary full" disabled={busy} onClick={save}>{busy ? 'Sending…' : 'Set TP/SL'}</button>
    </Modal>
  )
}

export function Tables() {
  const { account, mode, user } = useStore()
  const [tab, setTab] = useState<'positions' | 'orders' | 'fills'>('positions')
  const [closing, setClosing] = useState<Position | null>(null)
  const [protecting, setProtecting] = useState<Position | null>(null)
  const positions = account?.positions ?? []
  const orders = account?.orders ?? []
  const fills = account?.fills ?? []
  const limits = orders.filter(o => o.trigger === null)
  const coin = (c: string) => <button className="link" onClick={() => selectMarket(c)}>{shortCoin(c)}</button>
  return (
    <section className="panel tables" aria-label="Account">
      <div className="head">
        <Tabs label="Account view" value={tab} onChange={setTab} options={[
          ['positions', `Positions ${positions.length || ''}`], ['orders', `Orders ${orders.length || ''}`], ['fills', 'Fills']]} />
        {tab === 'orders' && limits.length > 0 && <button onClick={() => cancelOrders(limits)} title="Stops and take profits stay (Shift+C)">Cancel {limits.length} limit</button>}
      </div>
      <div className="scroll">
        {!account && <p className="empty">{mode !== 'demo' && !user ? 'Connect a wallet to see your account.' : 'Loading the account…'}</p>}
        {account && tab === 'positions' && (positions.length === 0 ? <p className="empty">No open positions.</p> : (
          <table><thead><tr><th>Market</th><th>Size</th><th>Value</th><th>Entry</th><th>Mark</th><th>Liquidation</th><th>Profit</th><th>Margin</th><th>Funding</th><th /></tr></thead>
            <tbody>{positions.map(p => (
              <tr key={p.coin}>
                <td>{coin(p.coin)} <small className={p.szi > 0 ? 'up' : 'down'}>{p.szi > 0 ? 'Long' : 'Short'} {p.leverage}x{p.isolated ? ' iso' : ''}</small></td>
                <td>{size(p.szi)}</td><td>{usd(p.value)}</td><td>{fmtPrice(p.entry)}</td><td>{fmtPrice(p.value / Math.abs(p.szi))}</td>
                <td>{p.liq ? fmtPrice(Number(p.liq.toPrecision(5))) : '—'}</td><td className={tone(p.upnl)}>{signedUsd(p.upnl)}</td>
                <td>{usd(p.margin)}</td><td>{mode === 'demo' ? '—' : signedUsd(p.funding)}</td>
                <td className="acts"><button onClick={() => setProtecting(p)}>TP/SL</button><button onClick={() => setClosing(p)}>Close</button></td>
              </tr>))}</tbody></table>
        ))}
        {account && tab === 'orders' && (orders.length === 0 ? <p className="empty">No open orders.</p> : (
          <table><thead><tr><th>Market</th><th>Type</th><th>Side</th><th>Size</th><th>Price</th><th>Trigger</th><th>Placed</th><th /></tr></thead>
            <tbody>{orders.map(o => (
              <tr key={o.oid}><td>{coin(o.coin)}</td><td>{o.type}{o.reduceOnly && <small> reduce</small>}</td><td className={o.buy ? 'up' : 'down'}>{o.buy ? 'Buy' : 'Sell'}</td>
                <td>{size(o.sz)}</td><td>{o.trigger ? 'Market' : fmtPrice(o.px)}</td><td>{o.trigger ? fmtPrice(o.trigger) : '—'}</td><td>{at(o.time)}</td>
                <td className="acts"><button onClick={() => cancelOrders([o])}>Cancel</button></td></tr>))}</tbody></table>
        ))}
        {account && tab === 'fills' && (fills.length === 0 ? <p className="empty">No fills yet.</p> : (
          <table><thead><tr><th>Market</th><th>Direction</th><th>Size</th><th>Price</th><th>Value</th><th>Exchange fee</th><th>Interface fee</th><th>Realised</th><th>Time</th></tr></thead>
            <tbody>{fills.slice(0, 100).map(f => (
              <tr key={f.id}><td>{coin(f.coin)}</td><td className={f.buy ? 'up' : 'down'}>{f.dir}</td><td>{size(f.sz)}</td><td>{fmtPrice(f.px)}</td><td>{f.px * f.sz > 1e5 ? compactUsd(f.px * f.sz) : usd(f.px * f.sz)}</td>
                <td>{usd(f.fee - f.builderFee, 3)}</td><td>{f.builderFee ? usd(f.builderFee, 3) : '—'}</td><td className={tone(f.pnl)}>{f.pnl ? signedUsd(f.pnl) : '—'}</td><td>{at(f.time)}</td></tr>))}</tbody></table>
        ))}
      </div>
      {closing && <CloseDialog p={closing} onClose={() => setClosing(null)} />}
      {protecting && <ProtectDialog p={protecting} onClose={() => setProtecting(null)} />}
    </section>
  )
}
