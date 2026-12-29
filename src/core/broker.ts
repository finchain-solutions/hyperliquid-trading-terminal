import type { OrderPlan } from './orders.ts'
import type { Hex, Market, OpenOrder } from '../hl/types.ts'

export type OrderState = 'filled' | 'resting' | 'waiting' | 'rejected' | 'cancelled' | 'notPlaced' | 'unknown'

export interface OrderOutcome {
  cloid: Hex
  state: OrderState
  text: string
  avgPx?: number
  filled?: number
}

export interface Broker {
  submit(plan: OrderPlan): Promise<OrderOutcome[]>
  cancel(orders: { order: OpenOrder; market: Market }[]): Promise<string | null>
  setLeverage(market: Market, leverage: number, isolated: boolean): Promise<string | null>
}
