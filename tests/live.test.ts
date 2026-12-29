import { privateKeyToAccount } from 'viem/accounts'
import { expect, test } from 'vitest'
import { LiveBroker, ORDER_TTL } from '../src/core/live.ts'
import type { Transport } from '../src/core/live.ts'
import { buildPlan } from '../src/core/orders.ts'
import { UncertainError } from '../src/hl/client.ts'
import type { ExchangeReply, OrderStatusReply } from '../src/hl/client.ts'
import { BTC } from './helpers.ts'

const agent = privateKeyToAccount(`0x${'11'.repeat(32)}`)
const plan = (sl?: number) => buildPlan(BTC, { kind: 'limit', buy: true, size: 0.1, price: 50_000, sl }, { mid: 5e4, mark: 5e4 }, 1, null)
const known = (status: string, sz = '0.1'): OrderStatusReply => ({ status: 'order', order: { status, order: { oid: 7, sz, origSz: '0.1' } } })

/** A fake exchange with its own clock: no real waiting. */
function fake(send: (body: any, n: number) => ExchangeReply, status: (elapsed: number) => OrderStatusReply) {
  let t = 1_800_000_000_000
  const start = t
  const sent: any[] = []
  const net: Transport = {
    send: async body => { sent.push(body); return send(body, sent.length) },
    status: async () => status(t - start),
    now: () => t,
    sleep: async ms => { t += ms },
  }
  return { net, sent, elapsed: () => t - start }
}
const lost = (): never => { throw new UncertainError('timeout') }
const reply = (...statuses: unknown[]): ExchangeReply => ({ status: 'ok', response: { type: 'order', data: { statuses } } })

test('reads normal answers', async () => {
  const { net, sent } = fake(() => reply({ filled: { totalSz: '0.1', avgPx: '50000', oid: 1 } }, 'waitingForTrigger'), lost)
  const out = await new LiveBroker(agent, 'testnet', net).submit(plan(49_000))
  expect(out.map(o => o.state)).toEqual(['filled', 'waiting'])
  expect(sent[0].expiresAfter).toBe(net.now() + ORDER_TTL)
  expect(sent[0].signature.r).toMatch(/^0x[0-9a-f]{64}$/)
})

test('one error for a batch rejects every order in it', async () => {
  const { net } = fake(() => reply({ error: 'Insufficient margin' }), lost)
  const out = await new LiveBroker(agent, 'testnet', net).submit(plan(49_000))
  expect(out.map(o => [o.state, o.text])).toEqual([['rejected', 'Insufficient margin'], ['rejected', 'Insufficient margin']])
})

test('lost answer, order did go through: found by its id and never sent twice', async () => {
  const f = fake(lost, elapsed => (elapsed > 3_000 ? known('filled') : { status: 'unknownOid' }))
  const uncertain: string[][] = []
  const out = await new LiveBroker(agent, 'testnet', f.net, c => uncertain.push(c)).submit(plan())
  expect(out[0]!.state).toBe('filled')
  expect(f.sent).toHaveLength(1)
  expect(uncertain).toEqual([[out[0]!.cloid]])
})

test('lost answer, order never arrived: "not placed" only after it has expired', async () => {
  const f = fake(lost, () => ({ status: 'unknownOid' }))
  const out = await new LiveBroker(agent, 'testnet', f.net).submit(plan())
  expect(out[0]!.state).toBe('notPlaced')
  expect(f.elapsed()).toBeGreaterThan(ORDER_TTL)
  expect(f.sent).toHaveLength(1)
})

test('still offline: stays unknown instead of guessing', async () => {
  const f = fake(lost, () => { throw new Error('offline') })
  const out = await new LiveBroker(agent, 'testnet', f.net).submit(plan())
  expect(out[0]!.state).toBe('unknown')
  expect(f.sent).toHaveLength(1)
})

test('an answer of the wrong shape is checked, not trusted', async () => {
  const f = fake(() => reply({ resting: { oid: 1 } }), () => known('open'))
  const out = await new LiveBroker(agent, 'testnet', f.net).submit(plan(49_000))
  expect(out.map(o => o.state)).toEqual(['resting', 'resting'])
})

test('partial fill then cancel is reported as such', async () => {
  const f = fake(lost, () => known('canceled', '0.04'))
  const out = await new LiveBroker(agent, 'testnet', f.net).submit(plan())
  expect(out[0]).toMatchObject({ state: 'cancelled', filled: 0.060000000000000005 })
})

test('nonces grow even within one millisecond', async () => {
  const f = fake(() => reply({ resting: { oid: 1 } }), lost)
  const broker = new LiveBroker(agent, 'testnet', f.net)
  await Promise.all([broker.submit(plan()), broker.submit(plan()), broker.submit(plan())])
  const n = f.sent.map(b => b.nonce)
  expect(n).toEqual([n[0], n[0] + 1, n[0] + 2])
})

test('cancel reports the exchange error', async () => {
  const f = fake(() => ({ status: 'ok', response: { data: { statuses: [{ error: 'Order was never placed' }] } } }), lost)
  const order = { oid: 5, coin: 'BTC', buy: true, px: 1, sz: 1, trigger: null, type: 'Limit', reduceOnly: false, time: 0 }
  expect(await new LiveBroker(agent, 'testnet', f.net).cancel([{ order, market: BTC }])).toContain('never placed')
  expect(f.sent[0].action).toEqual({ type: 'cancel', cancels: [{ a: 0, o: 5 }] })
})
