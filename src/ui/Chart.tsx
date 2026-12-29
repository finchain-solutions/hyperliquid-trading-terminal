import { CandlestickSeries, ColorType, HistogramSeries, LineStyle, createChart } from 'lightweight-charts'
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts'
import { useEffect, useRef, useState } from 'react'
import { followCandles } from '../app.ts'
import type { Candle } from '../hl/types.ts'
import { fmt } from '../lib/num.ts'
import { INTERVALS, set, useStore } from '../store.ts'
import { Tabs } from './bits.tsx'

const UP = '#35c9a5'
const DOWN = '#ff7a66'
const MUTED = '#87a09d'
const AMBER = '#f2b84b'

export function Chart() {
  const { coin, interval, mode, markets } = useStore()
  const account = useStore(s => s.account)
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candles = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null)
  const [loading, setLoading] = useState(true)
  const ready = markets.length > 0

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: MUTED, fontSize: 11 },
      grid: { vertLines: { color: '#17282b' }, horzLines: { color: '#17282b' } },
      rightPriceScale: { borderColor: '#1f3235' },
      timeScale: { borderColor: '#1f3235', timeVisible: true, rightOffset: 6 },
      crosshair: { mode: 0 },
      localization: { locale: 'en-GB' },
    })
    candles.current = c.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false })
    volume.current = c.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    c.priceScale('volume').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    chart.current = c
    return () => { c.remove(); chart.current = candles.current = volume.current = null }
  }, [])

  useEffect(() => {
    if (!ready) return
    setLoading(true)
    let last = 0
    // The library prints UTC. Shift the bars to the user's clock, except daily ones, which are UTC days.
    const shift = interval === '1d' ? 0 : new Date().getTimezoneOffset() * 60
    const time = (c: Candle) => (c.time - shift) as UTCTimestamp
    const bar = (c: Candle) => ({ time: time(c), open: c.open, high: c.high, low: c.low, close: c.close })
    const vol = (c: Candle) => ({ time: time(c), value: c.volume, color: c.close >= c.open ? '#35c9a540' : '#ff7a6640' })
    candles.current?.setData([])
    volume.current?.setData([])
    return followCandles(coin, interval, list => {
      const px = list.at(-1)?.close ?? 1
      const precision = Math.max(0, Math.min(8, 5 - (Math.floor(Math.log10(px)) + 1)))
      candles.current?.applyOptions({ priceFormat: { type: 'custom', minMove: 10 ** -precision, formatter: (p: number) => fmt(p, precision) } })
      candles.current?.setData(list.map(bar))
      volume.current?.setData(list.map(vol))
      const first = last === 0
      last = list.at(-1)?.time ?? 0
      if (first) chart.current?.timeScale().setVisibleLogicalRange({ from: list.length - 110, to: list.length + 6 })
      setLoading(false)
    }, c => {
      // Updates that arrive before the history, or older than it, would be out of order.
      if (!last || c.time < last) return
      last = c.time
      candles.current?.update(bar(c))
      volume.current?.update(vol(c))
    })
  }, [coin, interval, mode, ready])

  // Entry, liquidation and order lines. Rebuilt only when one of them changes, not on every price update.
  const position = account?.positions.find(p => p.coin === coin)
  const lines = [
    ...(position ? [{ px: position.entry, color: MUTED, title: position.szi > 0 ? 'Long' : 'Short', dash: false }] : []),
    ...(position?.liq ? [{ px: Number(position.liq.toPrecision(5)), color: AMBER, title: 'Liq.', dash: true }] : []),
    ...(account?.orders.filter(o => o.coin === coin).map(o => ({
      px: o.trigger ?? o.px, color: o.buy ? UP : DOWN, title: o.trigger ? (/take/i.test(o.type) ? 'TP' : 'SL') : o.buy ? 'Buy' : 'Sell', dash: true,
    })) ?? []),
  ]
  const key = JSON.stringify(lines)
  useEffect(() => {
    const series = candles.current
    if (!series) return
    const made = (JSON.parse(key) as typeof lines).map(l => series.createPriceLine({
      price: l.px, color: l.color, title: l.title, lineWidth: 1, axisLabelVisible: true, lineStyle: l.dash ? LineStyle.Dashed : LineStyle.Solid,
    }))
    return () => { if (candles.current === series) made.forEach(l => series.removePriceLine(l)) }
  }, [key])

  return (
    <section className="panel chart" aria-label="Price chart">
      <div className="head">
        <Tabs label="Interval" value={interval} options={INTERVALS.map(i => [i, i] as const)} onChange={i => set({ interval: i })} />
        {loading && <span className="note">Loading candles…</span>}
      </div>
      <div ref={box} className="canvas" />
    </section>
  )
}
