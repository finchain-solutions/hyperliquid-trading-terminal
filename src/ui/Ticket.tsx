import { useEffect, useMemo, useState } from 'react'
import { activeBuilder, availableFor, changeLeverage, submit } from '../app.ts'
import { buildPlan } from '../core/orders.ts'
import type { OrderKind, OrderPlan, Ticket as TicketData } from '../core/orders.ts'
import { quote, sizeByRisk } from '../core/risk.ts'
import type { Quote } from '../core/risk.ts'
import { floorTo, fmt, fmtPrice, parseInput, pct, stripZeros, usd } from '../lib/num.ts'
import type { Tif } from '../hl/types.ts'
import { config, get, midOf, set, useStore } from '../store.ts'
import { Field, Modal, Row, Tabs, shortCoin } from './bits.tsx'
import { FeeConsent } from './Connect.tsx'

type Unit = 'coin' | 'usd' | 'risk'
const KINDS: [OrderKind, string][] = [['market', 'Market'], ['limit', 'Limit'], ['stop', 'Stop'], ['take', 'Take profit'], ['scale', 'Scale']]
const plain = (n: number) => stripZeros(n.toFixed(8))

function LeverageDialog({ onClose }: { onClose: () => void }) {
  const { leverage, mode } = useStore()
  const market = useStore(s => s.markets.find(m => m.coin === s.coin))!
  const max = Math.min(market.maxLeverage, config.limits.maxLeverage)
  const [value, setValue] = useState(Math.min(leverage.value, max))
  const [isolated, setIsolated] = useState(leverage.isolated)
  const [busy, setBusy] = useState(false)
  return (
    <Modal title={`Leverage for ${shortCoin(market.coin)}`} onClose={onClose}>
      <label className="slider"><b>{value}x</b>
        <input type="range" min={1} max={max} value={value} onChange={e => setValue(Number(e.target.value))} aria-label="Leverage" /></label>
      <p className="note">Up to {max}x here{max < market.maxLeverage && ` (the exchange allows ${market.maxLeverage}x)`}.</p>
      {mode === 'demo'
        ? <p className="note">The demo uses cross margin only.</p>
        : <Tabs label="Margin mode" value={isolated ? 'isolated' : 'cross'} onChange={v => setIsolated(v === 'isolated')}
            options={market.onlyIsolated ? [['isolated', 'Isolated']] : [['cross', 'Cross'], ['isolated', 'Isolated']]} />}
      <p>{isolated ? 'Isolated: only the margin of this position can be lost.' : 'Cross: the whole balance backs the position, and can be lost with it.'}</p>
      <button className="primary full" disabled={busy} onClick={async () => { setBusy(true); if (await changeLeverage(value, isolated)) onClose(); else setBusy(false) }}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </Modal>
  )
}

function Costs({ q }: { q: Quote }) {
  const mark = useStore(s => s.ctxs[s.coin]?.mark ?? 0)
  return (
    <dl className="costs">
      <Row k="Expected price">{fmtPrice(q.price)}{q.slippagePct !== null && <small> ({fmt(q.slippagePct, 3)}% from mid)</small>}</Row>
      <Row k="Order value">{usd(q.notional)}</Row>
      <Row k="Margin needed">{usd(q.margin)}</Row>
      <Row k="Liquidation price">{q.liq === null ? 'None' : <>{fmtPrice(Number(q.liq.toPrecision(5)))} <small>({pct(q.liq / mark - 1, 1)})</small></>}</Row>
      <Row k="Exchange fee">{usd(q.exchangeFee, 3)}</Row>
      <Row k="Interface fee">{q.builderFee ? usd(q.builderFee, 3) : 'None'}</Row>
    </dl>
  )
}

function ConfirmDialog({ plan, q, onClose, onSend }: { plan: OrderPlan; q: Quote; onClose: () => void; onSend: (skip: boolean) => void }) {
  const mode = useStore(s => s.mode)
  const [skip, setSkip] = useState(false)
  const buy = plan.orders[0]!.b
  return (
    <Modal title={mode === 'mainnet' ? 'Confirm order with real money' : 'Confirm testnet order'} onClose={onClose}>
      <p className="lead"><b className={buy ? 'up' : 'down'}>{buy ? 'Buy' : 'Sell'}</b> {plain(q.size)} {shortCoin(plan.market.coin)}</p>
      <ul className="legs">
        {plan.orders.map(o => <li key={o.c}>
          {o.b ? 'Buy' : 'Sell'} {o.s} {'trigger' in o.t ? `when the mark price reaches ${o.t.trigger.triggerPx}` : o.t.limit.tif === 'Ioc' ? `now, no ${o.b ? 'higher' : 'lower'} than ${o.p}` : `at ${o.p}`}
          {o.r && ' · reduce only'}
        </li>)}
      </ul>
      <Costs q={q} />
      <label className="check"><input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)} /> Do not ask again until I reload the page</label>
      <button className={`full ${buy ? 'buy' : 'sell'}`} data-focus onClick={() => onSend(skip)}>{buy ? 'Buy' : 'Sell'} {shortCoin(plan.market.coin)}</button>
    </Modal>
  )
}

export function Ticket() {
  const s = useStore()
  const { side, kind, coin, leverage, account } = s
  const market = s.markets.find(m => m.coin === coin)
  const buy = side === 'buy'
  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState<Unit>('usd')
  const [price, setPrice] = useState('')
  const [trigger, setTrigger] = useState('')
  const [tif, setTif] = useState<Tif>('Gtc')
  const [reduceOnly, setReduceOnly] = useState(false)
  const [protect, setProtect] = useState(false)
  const [tp, setTp] = useState('')
  const [sl, setSl] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [count, setCount] = useState('5')
  const [slippage, setSlippage] = useState('0.5')
  const [levOpen, setLevOpen] = useState(false)
  const [confirming, setConfirming] = useState<{ plan: OrderPlan; q: Quote } | null>(null)
  const [skipConfirm, setSkipConfirm] = useState(false)
  const [sending, setSending] = useState(false)

  // Prices of one market make no sense in another.
  useEffect(() => { setPrice(''); setTrigger(''); setTp(''); setSl(''); setFrom(''); setTo(''); setAmount(''); setConfirming(null) }, [coin, s.mode])
  useEffect(() => { setSkipConfirm(false) }, [s.mode])
  useEffect(() => {
    if (!s.pickedPrice) return
    const px = plain(s.pickedPrice.px)
    const k = get().kind
    if (k === 'stop' || k === 'take') setTrigger(px)
    else if (k === 'scale') setFrom(px)
    else { setPrice(px); if (k === 'market') set({ kind: 'limit' }) }
  }, [s.pickedPrice])

  const mid = midOf(s)
  const mark = s.ctxs[coin]?.mark ?? 0
  const opensPosition = (kind === 'market' || kind === 'limit') && !reduceOnly
  const byRisk = unit === 'risk' && opensPosition
  const useProtect = byRisk || (protect && opensPosition)
  const available = availableFor(buy)
  const builder = activeBuilder()
  const refPrice = kind === 'limit' ? parseInput(price) ?? mid : kind === 'scale' ? ((parseInput(from) ?? mid) + (parseInput(to) ?? mid)) / 2
    : kind === 'stop' || kind === 'take' ? parseInput(trigger) ?? mid : mid

  const result = useMemo((): { plan: OrderPlan; q: Quote } | { error: string } | null => {
    if (!market || !mid || !account) return null
    const value = parseInput(amount)
    if (amount.trim() === '') return null
    if (!value) return { error: 'Enter the amount as a plain number, for example 250 or 0.5' }
    try {
      const optional = (text: string, name: string) => {
        if (text.trim() === '') return undefined
        const n = parseInput(text)
        if (!n) throw new Error(`${name} is not a valid price`)
        return n
      }
      const slPx = useProtect ? optional(sl, 'Stop loss') : undefined
      const tpPx = useProtect ? optional(tp, 'Take profit') : undefined
      let size = value
      if (byRisk) {
        if (!slPx) throw new Error('Sizing by risk needs a stop loss price')
        const rate = account.fees.taker * market.feeScale + (builder ? builder.f / 100_000 : 0)
        size = sizeByRisk(value, refPrice, slPx, rate, market.szDecimals)
      } else if (unit !== 'coin') size = value / refPrice
      const slip = parseInput(slippage)
      if (kind === 'market' && (!slip || slip > config.limits.maxSlippagePct)) throw new Error(`Slippage must be above 0 and at most ${config.limits.maxSlippagePct}%`)
      const t: TicketData = { kind, buy, size, reduceOnly: kind === 'stop' || kind === 'take' || reduceOnly }
      if (kind === 'limit') { t.price = optional(price, 'Price'); t.tif = tif }
      if (kind === 'stop' || kind === 'take') t.trigger = optional(trigger, 'Trigger price')
      if (kind === 'scale') {
        t.scale = { from: optional(from, 'First price') ?? 0, to: optional(to, 'Last price') ?? 0, count: Number(count) }
        t.tif = tif
      }
      if (slPx) t.sl = slPx
      if (tpPx) t.tp = tpPx
      const plan = buildPlan(market, t, { mid, mark }, slip ?? 1, builder)
      const q = quote({ plan, account, book: s.book, mark, mid, leverage: leverage.value, isolated: leverage.isolated, limits: config.limits, stale: s.stale, available })
      return { plan, q }
    } catch (e) { return { error: (e as Error).message } }
  }, [market, mid, mark, account, amount, unit, kind, buy, price, trigger, tif, reduceOnly, useProtect, byRisk, tp, sl, from, to, count, slippage,
    builder, refPrice, leverage, s.book, s.stale, available])

  if (!market) return <section className="panel ticket" aria-label="Order ticket"><p className="empty">Loading markets…</p></section>

  const ok = result && 'plan' in result ? result : null
  const blocked = !ok || ok.q.issues.some(i => i.level === 'block')
  const send = async (plan: OrderPlan) => {
    setConfirming(null)
    setSending(true)
    try { if (await submit(plan)) { setAmount(''); setTp(''); setSl('') } } finally { setSending(false) }
  }
  const position = account?.positions.find(p => p.coin === coin)
  const setShare = (share: number) => {
    const reducing = kind === 'stop' || kind === 'take' || reduceOnly
    // A little is left free for fees and price movement.
    const size = reducing ? Math.abs(position?.szi ?? 0) * share : ((available ?? 0) * leverage.value * share * 0.985) / (refPrice || 1)
    setUnit('coin')
    setAmount(size > 0 ? floorTo(size, market.szDecimals) : '')
  }
  return (
    <section className="panel ticket" aria-label="Order ticket">
      <div className="sides" role="group" aria-label="Side">
        <button className="buy" aria-pressed={buy} onClick={() => set({ side: 'buy' })}>Buy / Long</button>
        <button className="sell" aria-pressed={!buy} onClick={() => set({ side: 'sell' })}>Sell / Short</button>
      </div>
      <Tabs label="Order type" value={kind} options={KINDS} onChange={k => set({ kind: k })} />
      <div className="line">
        <button onClick={() => setLevOpen(true)}>{leverage.isolated ? 'Isolated' : 'Cross'} {leverage.value}x</button>
        <span className="note">Available {available === null ? '—' : usd(available)}</span>
      </div>

      {kind === 'limit' && <Field label="Price" value={price} onChange={setPrice} placeholder={fmtPrice(mid).replaceAll(',', '')} suffix="USD" />}
      {(kind === 'stop' || kind === 'take') && <Field label="Trigger price" value={trigger} onChange={setTrigger} suffix="mark" />}
      {kind === 'scale' && <div className="pair">
        <Field label="First price" value={from} onChange={setFrom} /><Field label="Last price" value={to} onChange={setTo} />
        <Field label="Orders" value={count} onChange={setCount} />
      </div>}

      <Field label={byRisk ? 'Loss if the stop is hit' : 'Size'} value={amount} onChange={setAmount} suffix={
        <select value={byRisk ? 'risk' : unit === 'risk' ? 'usd' : unit} onChange={e => { setUnit(e.target.value as Unit); setAmount('') }} aria-label="Size unit">
          <option value="usd">USD</option><option value="coin">{shortCoin(coin)}</option>
          {opensPosition && <option value="risk">USD at risk</option>}
        </select>} />
      <div className="shares">{[0.1, 0.25, 0.5, 1].map(x => <button key={x} onClick={() => setShare(x)}>{x === 1 ? 'Max' : `${x * 100}%`}</button>)}</div>

      {opensPosition && <label className="check"><input type="checkbox" checked={useProtect} disabled={byRisk} onChange={e => setProtect(e.target.checked)} /> Take profit / stop loss</label>}
      {useProtect && <div className="pair">
        <Field label="Take profit" value={tp} onChange={setTp} placeholder="optional" />
        <Field label="Stop loss" value={sl} onChange={setSl} placeholder={byRisk ? 'required' : 'optional'} />
      </div>}
      {kind !== 'stop' && kind !== 'take' && <label className="check"><input type="checkbox" checked={reduceOnly} onChange={e => setReduceOnly(e.target.checked)} /> Reduce only</label>}
      {kind === 'market' && <Field label="Maximum slippage" value={slippage} onChange={setSlippage} suffix="%" />}
      {(kind === 'limit' || kind === 'scale') && <label className="field"><span>Time in force</span>
        <select value={kind === 'scale' && tif === 'Ioc' ? 'Gtc' : tif} onChange={e => setTif(e.target.value as Tif)}>
          <option value="Gtc">Until cancelled</option><option value="Alo">Post only</option>{kind === 'limit' && <option value="Ioc">Immediate or cancel</option>}
        </select></label>}

      {ok && <Costs q={ok.q} />}
      <div aria-live="polite">
        {result && 'error' in result && <p className="issue block">{result.error}</p>}
        {ok?.q.issues.map(i => <p key={i.text} className={`issue ${i.level}`}>{i.text}</p>)}
      </div>
      <button className={`full send ${buy ? 'buy' : 'sell'}`} disabled={blocked || sending || !s.ready}
        onClick={() => { if (!ok) return; if (s.mode === 'demo' || skipConfirm) void send(ok.plan); else setConfirming(ok) }}>
        {!s.ready ? 'Connect a wallet to trade' : sending ? 'Sending…' : `${buy ? 'Buy' : 'Sell'} ${ok ? `${plain(ok.q.size)} ` : ''}${shortCoin(coin)}`}
      </button>
      <FeeConsent />
      {s.mode === 'demo' && <p className="note">Practice money on live prices. Real fills can be worse: the demo has no queue, no funding and no market impact.</p>}
      {levOpen && <LeverageDialog onClose={() => setLevOpen(false)} />}
      {confirming && <ConfirmDialog {...confirming} onClose={() => setConfirming(null)} onSend={skip => { setSkipConfirm(skip); void send(confirming.plan) }} />}
    </section>
  )
}
