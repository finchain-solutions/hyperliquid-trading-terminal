# Specification: trading interface for Hyperliquid

Version 1.0 · 29 December 2026 · [Українська версія](SPEC.uk.md)

## 1. Why build it

Hyperliquid matches the orders; anyone can build the interface. A company that brings traders through its own interface
earns a fee on each fill (a **builder code**, up to 0.1% on perpetuals).
[HyperTracker](https://coinmarketman.com/blog/90m-in-builder-fees-the-hyperliquid-leaderboard-ranked--en/) put the
all-time total at about $90 million in July 2026. The income is very uneven: 15 of more than 1,400 builders earned most
of it. An interface alone is not enough; it needs an audience.

### Who orders one

| Client | What they need |
| --- | --- |
| Wallet or fintech app with an audience | Own brand, own fee, no custody of client funds |
| Trading community or school | A simple screen, protection from common mistakes, a visible fee |
| Prop team or fund | A fast ticket, limits, risk-based sizing |
| Owner of a HIP-3 market (stocks, indices) | An interface that lists their markets next to the main ones |

### What the requirements are based on

- The Hyperliquid API documentation, and checks against the live API on 29 December 2026.
- Published criteria for choosing a terminal: [Quote](https://quotemarkets.xyz/resources/compare/hyperliquid-trading-terminals)
  and [Hydromancer](https://hydromancer.xyz/blog/hyperliquid-trading-terminal). Both companies sell their own products.
- An Upwork search. It showed no direct order for such an interface that day, only neighbouring work: trading platforms,
  exchanges, marketing for an app on Hyperliquid. So the client profiles above are our hypothesis, not interview results.

## 2. Problems to solve

| # | Problem | Answer |
| --- | --- | --- |
| P1 | Fear of connecting a wallet to an unknown site | A demo without a wallet; trading with an agent key that cannot withdraw |
| P2 | After a network failure nobody knows if the order went through; a retry doubles the position | An "unknown" state, a check by order ID, no automatic retries |
| P3 | A stale book: on the live API the `l2Book` feed arrived every 5 to 15 seconds | The `l2` diff feed, visible data age, market orders blocked on old data |
| P4 | A hidden interface fee | Exchange fee and interface fee always on separate lines before confirmation |
| P5 | Liquidation because the position was too large | Sizing by dollars at risk, liquidation price before sending |
| P6 | An extra zero in price or size | Limits on size, leverage, price deviation and slippage |

## 3. Scope of version 1

**In:** perpetuals on the main exchange and on selected HIP-3 exchanges with USDC collateral; Demo, Testnet and Mainnet
modes.

**Out:** spot, outcome markets, TWAP, trailing stop, sub-accounts, deposits and withdrawals, copy trading, a mobile app,
a backend. See section 9.

**Left out on purpose:** the "dead man's switch" (`scheduleCancel`). It cancels *all* orders, stop losses included, so a
lost connection would leave the trader with an unprotected position.

## 4. Functional requirements

Priority: **M** must, **S** should.

### Market data

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| MD-1 | M | Market list: price, 24h change, volume, funding, search | Delisted markets are hidden |
| MD-2 | M | 20-level book with depth and grouping | Diffs applied by the API rules; clicking a price fills the ticket |
| MD-3 | M | Candle chart, 1 minute to 1 day | Entry, liquidation and order lines on the chart |
| MD-4 | M | Trade tape | No duplicates after a reconnect |
| MD-5 | M | Reconnect and data age | Subscriptions return after a drop; "stale" after 10 s without data |

### Orders

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| OR-1 | M | Market, Limit (GTC, IOC, Post only), Stop, Take profit | Market is an IOC with a slippage cap; Stop and Take profit only reduce a position |
| OR-2 | M | TP/SL together with an order | One action with `normalTpsl` grouping |
| OR-3 | S | Scale: a ladder of 2 to 20 limit orders | One action, one signature; the parts add up to the size |
| OR-4 | M | Reduce only, cross and isolated margin, leverage | Leverage never above the market's maximum |
| OR-5 | M | Size in coins, dollars, % of available, or by risk | By risk: the loss at the stop, fees included, is not above the amount entered |
| OR-6 | M | Prices and sizes follow exchange rules | 5 significant figures, `6 − szDecimals` decimals; size only rounds down |
| OR-7 | M | Cancel one order or all limit orders; close 25/50/100% of a position; TP/SL for a position | A close is always reduce-only; "cancel limits" never touches stops and take profits |
| OR-8 | M | Keys: B, S, M, L, /, Shift+C | Inactive while typing |

### Before sending

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| PT-1 | M | Expected fill price from the real book | Warning when the visible depth is not enough |
| PT-2 | M | Exchange fee and interface fee shown separately | The rate comes from the user's account |
| PT-3 | M | Liquidation price after the trade | The formula matches the exchange on live positions (check script) |
| PT-4 | M | Operator limits: size, leverage, slippage, price deviation | A breach blocks the button and says why |
| PT-5 | M | Confirmation on Testnet and Mainnet | Can only be turned off for the current session |

### Reliable sending

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| RL-1 | M | A unique `cloid` for every order | Created before sending |
| RL-2 | M | `expiresAfter` on every order | The exchange will not accept the order after that time |
| RL-3 | M | A timeout or network error gives the "unknown" state | The interface asks the exchange by `cloid` and never resends by itself |
| RL-4 | M | "Not placed" only once the order has expired and the exchange does not know it | Covered by tests |
| RL-5 | M | The nonce only grows | Even for two orders in the same millisecond |

### Wallet and interface fee

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| WA-1 | M | Browser wallets (EIP-6963) | The wallet's private key is never requested |
| WA-2 | M | The agent key is created in the browser and expires | Kept in the tab only, erased on disconnect |
| WA-3 | M | Builder code set in configuration, off by default | Added to every order in one place in the code |
| WA-4 | M | The user approves the maximum fee and can revoke it | Without approval, orders go out without the fee |

### Demo

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| DM-1 | M | A notional 10,000 USDC on real prices, no wallet | The default mode |
| DM-2 | M | The same order code as real trading | The demo receives orders already in the exchange format |
| DM-3 | M | States what the demo does not model | Queue position, funding, market impact |

## 5. Non-functional requirements

| ID | Requirement |
| --- | --- |
| NF-1 | A static site without a server: keys and orders never pass through the operator |
| NF-2 | The Content-Security-Policy allows connections to Hyperliquid only; no third-party scripts |
| NF-3 | Mainnet stays off until the operator enables it in configuration |
| NF-4 | One WebSocket connection per tab (API limit: 10 per IP) |
| NF-5 | Works from 360 px wide; readable contrast and keyboard control |
| NF-6 | Signatures checked against the test vectors of the official Python SDK |

## 6. Architecture

```
UI ─► ticket ─► checks ─► order plan (already in exchange format)
                            ├─► DemoBroker: fills on the live book
                            └─► LiveBroker: signed by the agent ─► /exchange ─► reconciled by cloid
WebSocket ─► book, prices, candles, account ─► state store ─► UI
```

## 7. Security

| Threat | Protection | What remains |
| --- | --- | --- |
| Stolen agent key | Cannot withdraw; expires after 7 days; lives in the tab only | A thief can still trade at a loss |
| Malicious code on the page (XSS) | CSP, few dependencies, lockfile | A browser cannot give full protection |
| Duplicate order | RL-1 to RL-4 | — |
| Fake copy of the site | Outside the code | The operator protects domain, DNS and hosting |

## 8. The operator's duties

Before real money: legal advice on the countries where such a service is allowed (perpetuals are restricted in many);
terms of use; an independent security review; a Testnet run with your own account; a builder address with at least 100
USDC in standard mode.

## 9. Next stages

1. TWAP, trailing stop, sub-accounts, dragging orders on the chart.
2. Spot and portfolio margin.
3. Trade history and analytics (needs a server and its own data store).
4. Deposits from other networks, email login (needs a wallet provider).

## 10. Acceptance

The version is accepted when the automated tests pass; signatures match the SDK; the liquidation formula has been checked
on live positions; the Demo scenario has been walked through in a browser; and the README lists what was not verified.
