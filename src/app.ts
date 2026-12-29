import { privateKeyToAccount } from 'viem/accounts'
import type { Broker, OrderOutcome } from './core/broker.ts'
import { DemoBroker, emptyDemo } from './core/demo.ts'
import type { DemoState } from './core/demo.ts'
import { LiveBroker, httpTransport } from './core/live.ts'
import { buildPlan, newCloid } from './core/orders.ts'
import type { OrderPlan } from './core/orders.ts'
import { followAccount } from './hl/account.ts'
import { inflate, readL2 } from './hl/book.ts'
import type { RawL2 } from './hl/book.ts'
import { URLS, info, noteServerTime } from './hl/client.ts'
import { mergeCtx, parseMarkets } from './hl/markets.ts'
import type { RawCtx, RawMeta } from './hl/markets.ts'
import { Socket } from './hl/socket.ts'
import type { Book, Candle, Network, OpenOrder, Position, Trade } from './hl/types.ts'
import { config, dismiss, get, marketOf, set, toast } from './store.ts'
import type { Interval, Mode } from './store.ts'
import { approveAgent, approveBuilderFee, approvedBuilderFee, forgetSession, loadSession } from './wallet/agent.ts'
import type { Session } from './wallet/agent.ts'
import { connectWallet } from './wallet/wallet.ts'
import type { WalletOption } from './wallet/wallet.ts'

/** Everything that talks to the outside world. Components read the store and call the functions exported here. */

const DEMO_STORE = 'terminal.demo'

let socket: Socket | null = null
let offMarket: (() => void)[] = []
let offPrices: () => void = () => {}
let live: ReturnType<typeof followAccount> | null = null
let broker: Broker | null = null
let demo: DemoBroker | null = null
let wallet: WalletOption | null = null
let generation = 0
/** Price updates arrive many times a second; the store gets them in batches. */
let pendingCtx: Record<string, RawCtx> = {}

/** Demo runs on real mainnet prices. */
export const networkOf = (m: Mode): Network => (m === 'testnet' ? 'testnet' : 'mainnet')
const net = () => networkOf(get().mode)

/** Compressed messages decode asynchronously; the queue keeps them in the order they arrived. */
function inOrder<T>(work: (data: T) => Promise<void>): (data: T) => void {
  let tail = Promise.resolve()
  return data => { tail = tail.then(() => work(data)).catch(() => {}) }
}

export async function start(mode: Mode): Promise<void> {
  const mine = ++generation
  stopAll()
  set({
    mode, markets: [], ctxs: {}, book: null, best: { bid: null, ask: null }, trades: [], stale: true, account: null,
    user: null, ready: false, feeApproved: 0, loadError: null,
  })
  const network = networkOf(mode)
  try {
    const dexNames = (await info<({ name: string } | null)[]>(network, { type: 'perpDexs' })).map(d => d?.name ?? '')
    const wanted = ['', ...config.hip3Dexs.filter(d => dexNames.includes(d))]
    const loaded = await Promise.all(wanted.map(async dex => {
      const [meta, ctxs] = await info<[RawMeta, RawCtx[]]>(network, { type: 'metaAndAssetCtxs', dex })
      return { dex, meta, ctxs }
    }))
    if (mine !== generation) return
    const usdc = loaded.filter(l => l.meta.collateralToken === 0)
    const markets = usdc.flatMap(l => parseMarkets(l.meta, l.dex, dexNames.indexOf(l.dex)))
    const ctxs = Object.fromEntries(usdc.flatMap(l => l.meta.universe.map((u, i) => [u.name, mergeCtx(undefined, l.ctxs[i] ?? {})])))
    const coin = markets.some(m => m.coin === get().coin) ? get().coin : 'BTC'
    set({ markets, ctxs, coin })
  } catch {
    if (mine === generation) set({ loadError: 'Could not load markets from the exchange.' })
    return
  }

  socket = new Socket(URLS[network].ws)
  offPrices = socket.on({ type: 'fastAssetCtxs' }, inOrder(async (raw: string) => {
    const update = await inflate<Record<string, RawCtx>>(raw)
    if (mine !== generation) return
    for (const c in update) pendingCtx[c] = { ...pendingCtx[c], ...update[c] }
  }))
  watchMarket()
  if (mode === 'demo') startDemo()
  else {
    const s = loadSession()
    if (s && s.network === network) startLive(s)
  }
}

function stopAll(): void {
  offMarket.forEach(f => f())
  offMarket = []
  offPrices()
  live?.stop()
  live = null
  socket?.close()
  socket = null
  broker = null
  demo = null
  pendingCtx = {}
}

setInterval(() => {
  if (!socket) return
  const s = get()
  const stale = Date.now() - socket.lastMessage > 10_000 || !s.book
  if (stale !== s.stale) set({ stale })
  const changed = Object.entries(pendingCtx)
  if (changed.length) {
    pendingCtx = {}
    const ctxs = { ...s.ctxs }
    for (const [c, raw] of changed) if (ctxs[c]) ctxs[c] = mergeCtx(ctxs[c], raw)
    set({ ctxs })
  }
  if (demo && !stale) {
    demo.tick()
    set({ account: demo.account() })
  }
}, 400)

function watchMarket(): void {
  if (!socket) return
  offMarket.forEach(f => f())
  const { coin, grouping } = get()
  set({ book: null, best: { bid: null, ask: null }, trades: [] })
  let current = true
  let book: Book | null = null
  const seen = new Set<string>()
  offMarket = [
    () => { current = false },
    // "l2" sends changes about twice a second. The older "l2Book" feed can be many seconds behind.
    socket.on({ type: 'l2', c: coin, ...(grouping ? { s: grouping } : {}) }, inOrder(async (raw: RawL2) => {
      if (!current) return
      const next = await readL2(book, raw)
      if (!current || !next || next.coin !== coin) return
      book = next
      set({ book })
    })),
    socket.on({ type: 'bbo', coin }, d => {
      if (d.coin !== coin) return
      noteServerTime(d.time)
      set({ best: { bid: d.bbo[0] ? Number(d.bbo[0].px) : null, ask: d.bbo[1] ? Number(d.bbo[1].px) : null } })
    }),
    socket.on({ type: 'trades', coin }, (list: any[]) => {
      const fresh: Trade[] = []
      for (const t of list) {
        const id = `${t.time}-${t.tid}`
        if (t.coin !== coin || seen.has(id)) continue
        seen.add(id)
        fresh.push({ id, px: Number(t.px), sz: Number(t.sz), buy: t.side === 'B', time: t.time })
      }
      if (fresh.length) set(s => ({ trades: [...fresh, ...s.trades].sort((a, b) => b.time - a.time).slice(0, 60) }))
    }),
    socket.on({ type: 'activeAssetCtx', coin }, d => { if (d.coin === coin) pendingCtx[coin] = { ...pendingCtx[coin], ...d.ctx } }),
  ]
  followLeverage()
}

/** Leverage and free margin for the market on screen. */
function followLeverage(): void {
  const { coin, user } = get()
  const m = marketOf(coin)
  if (!m) return
  if (demo) { set({ leverage: { value: demo.leverageOf(coin), isolated: false } }); return }
  set({ leverage: { value: Math.min(5, m.maxLeverage), isolated: m.onlyIsolated } })
  if (!socket || !user || !live) return
  live.setAvailable(null)
  offMarket.push(socket.on({ type: 'activeAssetData', user, coin }, d => {
    if (d.coin !== coin || d.user?.toLowerCase() !== user) return
    set({ leverage: { value: d.leverage.value, isolated: d.leverage.type === 'isolated' } })
    sideAvailable = [Number(d.availableToTrade[0]), Number(d.availableToTrade[1])]
    live?.setAvailable(Math.min(...sideAvailable))
  }))
}
let sideAvailable: [number, number] = [0, 0]
/** Closing the other side frees margin, so the exchange reports a different amount for buying and for selling. */
export function availableFor(buy: boolean): number | null {
  const a = get().account
  if (!a) return null
  if (!demo) return a.available === null ? null : sideAvailable[buy ? 0 : 1]
  const pos = a.positions.find(p => p.coin === get().coin)
  const frees = pos && Math.sign(pos.szi) !== (buy ? 1 : -1) ? pos.margin : 0
  return (a.available ?? 0) + frees
}

export function selectMarket(coin: string): void {
  if (coin === get().coin || !marketOf(coin)) return
  set({ coin, pickedPrice: null })
  watchMarket()
}
export function setGrouping(grouping: 3 | 4 | null): void {
  set({ grouping })
  watchMarket()
}

const STEP: Record<Interval, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14_400, '1d': 86_400 }
const toCandle = (c: any): Candle => ({
  time: c.t / 1000, open: Number(c.o), high: Number(c.h), low: Number(c.l), close: Number(c.c), volume: Number(c.v),
})
export function followCandles(coin: string, interval: Interval, onHistory: (c: Candle[]) => void, onCandle: (c: Candle) => void): () => void {
  let on = true
  const s = socket
  const load = () => {
    const endTime = Date.now()
    info<any[]>(net(), { type: 'candleSnapshot', req: { coin, interval, startTime: endTime - STEP[interval] * 1000 * 600, endTime } })
      .then(list => { if (on) onHistory(list.map(toCandle)) })
      .catch(() => { if (on) setTimeout(() => on && load(), 5_000) })
  }
  load()
  const off = s?.on({ type: 'candle', coin, interval }, c => { if (on && c.s === coin && c.i === interval) onCandle(toCandle(c)) })
  // After a gap in the connection the missing candles have to be loaded again.
  if (s) s.onReconnect = load
  return () => { on = false; off?.() }
}

// ---- account ----

function startDemo(): void {
  let state: DemoState = emptyDemo()
  try {
    const s = JSON.parse(localStorage.getItem(DEMO_STORE) ?? 'null') as DemoState | null
    if (s && Number.isFinite(s.cash) && Array.isArray(s.orders) && s.positions) state = s
  } catch { /* damaged entry: start a new demo account */ }
  const d = (demo = new DemoBroker(state, {
    market: marketOf,
    mark: c => get().ctxs[c]?.mark,
    book: c => (c === get().coin ? get().book : null),
  }, () => {
    localStorage.setItem(DEMO_STORE, JSON.stringify(d.state))
    set({ account: d.account() })
  }))
  broker = d
  set({ account: d.account(), ready: true, feeApproved: config.builder?.f ?? 0 })
  followLeverage()
}

export function resetDemo(): void {
  localStorage.removeItem(DEMO_STORE)
  startDemo()
  toast({ tone: 'info', title: 'Demo account reset to $10,000' })
}

function startLive(s: Session): void {
  if (!socket) return
  const mine = generation
  live?.stop()
  live = followAccount(socket, s.network, s.user, [...new Set(get().markets.map(m => m.dex))],
    account => { if (mine === generation) set({ account }) },
    text => toast({ tone: 'info', title: text }))
  broker = new LiveBroker(privateKeyToAccount(s.key), s.network, httpTransport(s.network, s.user), cloids =>
    cloids.forEach(id => toast({ id, tone: 'wait', title: 'Order status unknown', text: 'The answer was lost. Checking with the exchange. Do not send it again.' })))
  set({ user: s.user, ready: true })
  watchMarket()
  if (config.builder)
    approvedBuilderFee(s.network, s.user, config.builder.b).then(f => { if (mine === generation) set({ feeApproved: f }) }).catch(() => {})
}

export async function connect(w: WalletOption): Promise<void> {
  const mine = generation
  const user = await connectWallet(w)
  const session = await approveAgent(w, user, net())
  if (mine !== generation) { forgetSession(); return }
  wallet = w
  startLive(session)
}

export const canAskWallet = () => wallet !== null

export async function setInterfaceFee(fee: number): Promise<void> {
  const { user } = get()
  if (!wallet || !user || !config.builder) return
  await approveBuilderFee(wallet, user, net(), config.builder, fee)
  set({ feeApproved: fee })
}

export function disconnect(): void {
  forgetSession()
  wallet = null
  void start(get().mode)
}

// ---- orders ----

/** Orders carry the interface fee only if the user has approved at least that much. */
export const activeBuilder = () => (config.builder && get().feeApproved >= config.builder.f ? config.builder : null)

const TONE: Record<OrderOutcome['state'], 'good' | 'info' | 'bad' | 'wait'> = {
  filled: 'good', resting: 'good', waiting: 'info', rejected: 'bad', cancelled: 'bad', notPlaced: 'bad', unknown: 'wait',
}
const TITLE: Record<OrderOutcome['state'], string> = {
  filled: 'order filled', resting: 'order placed', waiting: 'TP/SL set', rejected: 'order rejected', cancelled: 'order cancelled',
  notPlaced: 'order not placed', unknown: 'order status unknown',
}

export async function submit(plan: OrderPlan): Promise<boolean> {
  if (!broker) return false
  const name = `${plan.orders[0]!.b ? 'Buy' : 'Sell'} ${plan.market.coin.split(':').at(-1)}`
  let out: OrderOutcome[]
  try {
    out = await broker.submit(plan)
  } catch (e) {
    toast({ tone: 'bad', title: `${name}: not sent`, text: e instanceof Error ? e.message : String(e) })
    return false
  }
  // One message per different result, not one per order of a ladder.
  const groups = new Map<string, OrderOutcome[]>()
  for (const o of out) {
    dismiss(o.cloid)
    const k = `${o.state}|${o.text}`
    groups.set(k, [...(groups.get(k) ?? []), o])
  }
  for (const g of groups.values())
    toast({ tone: TONE[g[0]!.state], title: `${name}: ${TITLE[g[0]!.state]}${g.length > 1 ? ` (${g.length})` : ''}`, text: g[0]!.text })
  return out[0]!.state !== 'rejected' && out[0]!.state !== 'notPlaced'
}

export async function cancelOrders(orders: OpenOrder[]): Promise<void> {
  const list = orders.flatMap(order => { const market = marketOf(order.coin); return market ? [{ order, market }] : [] })
  if (!broker || !list.length) return
  const error = await broker.cancel(list).catch(e => String(e))
  toast(error ? { tone: 'bad', title: 'Cancel failed', text: error } : { tone: 'info', title: list.length === 1 ? 'Order cancelled' : `${list.length} orders cancelled` })
}

export async function changeLeverage(value: number, isolated: boolean): Promise<boolean> {
  const m = marketOf(get().coin)
  if (!broker || !m) return false
  const error = await broker.setLeverage(m, value, isolated).catch(e => String(e))
  if (error) { toast({ tone: 'bad', title: 'Leverage not changed', text: error }); return false }
  set({ leverage: { value, isolated } })
  return true
}

const refOf = (coin: string) => {
  const s = get()
  const c = s.ctxs[coin]
  if (!c?.mark) throw new Error('No live price for this market')
  const mid = coin === s.coin && s.best.bid && s.best.ask ? (s.best.bid + s.best.ask) / 2 : c.mid ?? c.mark
  return { mid, mark: c.mark }
}

export function closePlan(p: Position, share: number): OrderPlan {
  const m = marketOf(p.coin)
  if (!m) throw new Error('This market is not available here')
  if (get().stale) throw new Error('Market data is not live. Check your connection.')
  return buildPlan(m, { kind: 'market', buy: p.szi < 0, size: Math.abs(p.szi) * share, reduceOnly: true },
    refOf(p.coin), config.limits.maxSlippagePct, activeBuilder())
}

export function protectPlan(p: Position, tp: number | undefined, sl: number | undefined): OrderPlan {
  const m = marketOf(p.coin)
  if (!m) throw new Error('This market is not available here')
  const one = (kind: 'take' | 'stop', trigger: number) =>
    buildPlan(m, { kind, buy: p.szi < 0, size: Math.abs(p.szi), trigger }, refOf(p.coin), 0, activeBuilder())
  const plans = [...(tp ? [one('take', tp)] : []), ...(sl ? [one('stop', sl)] : [])]
  if (!plans.length) throw new Error('Enter a take profit or a stop loss')
  if (sl && p.liq !== null && (p.szi > 0 ? sl <= p.liq : sl >= p.liq))
    throw new Error('Stop loss is beyond the liquidation price and would never trigger')
  return { ...plans[0]!, orders: plans.flatMap(x => x.orders).map(o => ({ ...o, c: newCloid() })) }
}
