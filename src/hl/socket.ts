type Sub = Record<string, unknown> & { type: string }
type Handler = (data: any) => void

/**
 * One connection per tab. Subscriptions are remembered and sent again after every reconnect; the exchange then
 * replays snapshots, so handlers must accept the same data twice.
 */
export class Socket {
  private ws: WebSocket | null = null
  private subs = new Map<string, { sub: Sub; channel: string; handlers: Set<Handler> }>()
  private retry = 0
  private closed = false
  private timers: ReturnType<typeof setTimeout>[] = []
  private url: string
  lastMessage = 0
  onReconnect: () => void = () => {}

  constructor(url: string) {
    this.url = url
    this.open()
    this.timers.push(setInterval(() => {
      if (this.ws?.readyState !== WebSocket.OPEN) return
      // A half-open connection looks alive but delivers nothing: replace it.
      if (Date.now() - this.lastMessage > 20_000) this.ws.close()
      else this.ws.send('{"method":"ping"}')
    }, 5_000))
  }

  private open(): void {
    if (this.closed) return
    const ws = (this.ws = new WebSocket(this.url))
    // Browsers can hang on a dead route for minutes. Closing it triggers the normal retry.
    const opening = setTimeout(() => ws.close(), 8_000)
    this.timers.push(opening)
    ws.onopen = () => {
      clearTimeout(opening)
      this.lastMessage = Date.now()
      if (this.retry > 0) this.onReconnect()
      this.retry = 0
      for (const { sub } of this.subs.values()) this.send('subscribe', sub)
    }
    ws.onmessage = e => {
      this.lastMessage = Date.now()
      const m = JSON.parse(e.data as string) as { channel: string; data: unknown }
      for (const s of this.subs.values()) if (s.channel === m.channel) for (const h of s.handlers) h(m.data)
    }
    ws.onclose = () => {
      if (this.closed || this.ws !== ws) return
      // The exchange allows 30 new connections a minute per IP: back off, with jitter.
      const wait = Math.min(15_000, 500 * 2 ** this.retry++) * (0.7 + Math.random() * 0.6)
      this.timers.push(setTimeout(() => this.open(), wait))
    }
  }

  private send(method: 'subscribe' | 'unsubscribe', subscription: Sub): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ method, subscription }))
  }

  /** Returns a function that ends the subscription. */
  on(sub: Sub, handler: Handler): () => void {
    const key = JSON.stringify(sub)
    let entry = this.subs.get(key)
    if (!entry) {
      this.subs.set(key, (entry = { sub, channel: sub.type, handlers: new Set() }))
      this.send('subscribe', sub)
    }
    entry.handlers.add(handler)
    return () => {
      entry.handlers.delete(handler)
      if (entry.handlers.size === 0 && this.subs.get(key) === entry) {
        this.subs.delete(key)
        this.send('unsubscribe', sub)
      }
    }
  }

  close(): void {
    this.closed = true
    this.timers.forEach(clearTimeout)
    this.ws?.close()
  }
}
