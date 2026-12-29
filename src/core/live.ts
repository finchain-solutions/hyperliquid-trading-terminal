import type { PrivateKeyAccount } from 'viem/accounts'
import { UncertainError, exchange, orderStatus, serverNow } from '../hl/client.ts'
import type { ExchangeReply, OrderStatusReply } from '../hl/client.ts'
import { signTradingAction } from '../hl/signing.ts'
import type { Hex, Market, Network, OpenOrder } from '../hl/types.ts'
import type { Broker, OrderOutcome } from './broker.ts'
import { planToAction } from './orders.ts'
import type { OrderPlan } from './orders.ts'

/** After this time the exchange refuses the order, which is what makes a lost answer resolvable. */
export const ORDER_TTL = 15_000
/** Extra wait after expiry before we call an order "not placed". */
const GRACE = 5_000
const GIVE_UP = 60_000

export interface Transport {
  send(body: unknown): Promise<ExchangeReply>
  status(cloid: Hex): Promise<OrderStatusReply>
  now(): number
  sleep(ms: number): Promise<void>
}

export function httpTransport(network: Network, user: Hex): Transport {
  return {
    send: body => exchange(network, body),
    status: cloid => orderStatus(network, user, cloid),
    now: serverNow,
    sleep: ms => new Promise(r => setTimeout(r, ms)),
  }
}

function fromReplyStatus(cloid: Hex, s: any): OrderOutcome {
  if (s?.filled) {
    const { totalSz, avgPx } = s.filled
    return { cloid, state: 'filled', text: `Filled ${totalSz} at ${avgPx}`, filled: Number(totalSz), avgPx: Number(avgPx) }
  }
  if (s?.resting) return { cloid, state: 'resting', text: 'Resting on the book' }
  if (s?.error) return { cloid, state: 'rejected', text: String(s.error) }
  if (s === 'waitingForFill' || s === 'waitingForTrigger') return { cloid, state: 'waiting', text: 'Waiting for its trigger' }
  return { cloid, state: 'unknown', text: 'The exchange sent an answer this interface does not know' }
}

function fromHistory(cloid: Hex, r: Extract<OrderStatusReply, { status: 'order' }>): OrderOutcome {
  const { status, order } = r.order
  const filled = Number(order.origSz) - Number(order.sz)
  if (status === 'open') return { cloid, state: 'resting', text: 'Resting on the book', filled }
  if (status === 'filled') return { cloid, state: 'filled', text: 'Filled', filled: Number(order.origSz) }
  if (status === 'triggered') return { cloid, state: 'waiting', text: 'Triggered' }
  if (/rejected/i.test(status)) return { cloid, state: 'rejected', text: `Rejected: ${status}` }
  if (/cancel/i.test(status)) return { cloid, state: 'cancelled', text: filled > 0 ? `Cancelled after filling ${filled}` : 'Cancelled', filled }
  return { cloid, state: 'unknown', text: `Exchange status: ${status}` }
}

export class LiveBroker implements Broker {
  private lastNonce = 0
  private agent: PrivateKeyAccount
  private network: Network
  private net: Transport
  /** Called when an order's fate is not known yet, so the screen can say so while we find out. */
  private onUncertain: (cloids: Hex[]) => void

  constructor(agent: PrivateKeyAccount, network: Network, net: Transport, onUncertain: (cloids: Hex[]) => void = () => {}) {
    this.agent = agent
    this.network = network
    this.net = net
    this.onUncertain = onUncertain
  }

  private nonce(): number {
    return (this.lastNonce = Math.max(this.lastNonce + 1, Math.floor(this.net.now())))
  }

  private async send(action: unknown): Promise<{ reply: ExchangeReply | null; expires: number }> {
    const nonce = this.nonce()
    const expires = Math.floor(this.net.now()) + ORDER_TTL
    const signature = await signTradingAction(this.agent, action, nonce, expires, this.network)
    try {
      return { reply: await this.net.send({ action, nonce, signature, expiresAfter: expires }), expires }
    } catch (e) {
      if (e instanceof UncertainError) return { reply: null, expires }
      throw e
    }
  }

  async submit(plan: OrderPlan): Promise<OrderOutcome[]> {
    const cloids = plan.orders.map(o => o.c)
    const { reply, expires } = await this.send(planToAction(plan))
    if (reply?.status === 'err')
      return cloids.map(cloid => ({ cloid, state: 'rejected', text: String(reply.response) }))
    const statuses: unknown = reply?.response?.data?.statuses
    if (Array.isArray(statuses) && statuses.length > 0) {
      // One error may stand for the whole batch.
      if (statuses.length === cloids.length) return cloids.map((c, i) => fromReplyStatus(c, statuses[i]))
      if (statuses.length === 1 && statuses[0]?.error) return cloids.map(c => fromReplyStatus(c, statuses[0]))
    }
    this.onUncertain(cloids)
    return Promise.all(cloids.map(c => this.reconcile(c, expires)))
  }

  /** Finds out what happened to an order without ever sending it again. */
  async reconcile(cloid: Hex, expires: number): Promise<OrderOutcome> {
    const start = this.net.now()
    while (this.net.now() - start < GIVE_UP) {
      const askedAt = this.net.now()
      try {
        const r = await this.net.status(cloid)
        if (r.status === 'order') return fromHistory(cloid, r)
        if (r.status === 'unknownOid' && askedAt > expires + GRACE)
          return { cloid, state: 'notPlaced', text: 'Not placed: the order expired before reaching the exchange. It is safe to try again.' }
      } catch { /* still offline: keep asking */ }
      await this.net.sleep(1_500)
    }
    return { cloid, state: 'unknown', text: 'Could not confirm. Check open orders and positions before you try again.' }
  }

  private async simple(action: unknown): Promise<string | null> {
    const { reply } = await this.send(action)
    if (!reply) return 'No answer from the exchange. Check the tables below for the current state.'
    if (reply.status === 'err') return String(reply.response)
    const failed = reply.response?.data?.statuses?.find?.((s: any) => s?.error)
    return failed ? String(failed.error) : null
  }

  cancel(list: { order: OpenOrder; market: Market }[]): Promise<string | null> {
    if (!list.length) return Promise.resolve(null)
    return this.simple({ type: 'cancel', cancels: list.map(x => ({ a: x.market.asset, o: x.order.oid })) })
  }

  setLeverage(market: Market, leverage: number, isolated: boolean): Promise<string | null> {
    return this.simple({ type: 'updateLeverage', asset: market.asset, isCross: !isolated, leverage })
  }
}
