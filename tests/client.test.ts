import { afterEach, expect, test, vi } from 'vitest'
import { UncertainError, exchange, info } from '../src/hl/client.ts'

afterEach(() => vi.unstubAllGlobals())

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })

test('a read is repeated after a stalled connection', async () => {
  // The first request never answers, like a dead route: only its own timeout ends it.
  const stalled = (_: string, o: RequestInit) => new Promise<Response>((_ok, no) => o.signal!.addEventListener('abort', () => no(o.signal!.reason)))
  const fetch = vi.fn().mockImplementationOnce(stalled).mockResolvedValueOnce(reply(200, { a: 1 }))
  vi.stubGlobal('fetch', fetch)
  await expect(info('mainnet', { type: 'meta' }, [20, 1_000])).resolves.toEqual({ a: 1 })
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('a refused read is not repeated', async () => {
  const fetch = vi.fn().mockImplementation(async () => reply(422))
  vi.stubGlobal('fetch', fetch)
  await expect(info('mainnet', { type: 'nonsense' })).rejects.toThrow('422')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('an order is never repeated, whatever happens to the connection', async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError('network'))
  vi.stubGlobal('fetch', fetch)
  await expect(exchange('mainnet', {})).rejects.toThrow(UncertainError)
  expect(fetch).toHaveBeenCalledTimes(1)
})
