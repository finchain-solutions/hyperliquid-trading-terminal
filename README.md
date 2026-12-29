# Hyperliquid Trading Terminal

A non-custodial trading interface for perpetuals on [Hyperliquid](https://hyperliquid.xyz), ready to carry your brand and
your fee. It shows the price, the costs, the margin and the liquidation price **before** the order is signed.

**[Open the live demo](https://finchain-solutions.github.io/hyperliquid-trading-terminal/)**: practice money on live prices. No wallet, no registration.

![The terminal in demo mode: chart, order book, order ticket and an open position](docs/terminal.jpg)

> Independent project by [FinChain Solutions](https://finchain-solutions.com). Not affiliated with or endorsed by
> Hyperliquid. Not investment advice. Trading perpetuals with leverage can lose your whole deposit.

## Who it is for

- **Wallets, communities and brokers** that want perpetuals under their own brand, and earn a fee on each trade.
- **Funds and trading teams** that want their own limits: maximum order, leverage, slippage and price deviation.
- **Developers** who need a tested base for signing, order books and order status on Hyperliquid.

The full specification, with the needs behind each requirement: [English](docs/SPEC.md) · [українською](docs/SPEC.uk.md).

## Run it yourself

Needs Node.js 22.18 or newer.

```bash
npm ci
npm run dev
```

Open the address it prints. You start with $10,000 of practice money.

## What it does

| Area | Details |
|---|---|
| Markets | All perpetuals of the main exchange, plus the HIP-3 exchanges you list, such as shares and indices. Search, chart, order book with grouping, trades |
| Orders | Market with a slippage cap, limit, post-only, immediate-or-cancel, stop, take profit, scale (a ladder of limits) |
| Size | In dollars, in coins, as a share of the free balance, or by the loss you accept at the stop |
| Before you sign | Expected fill from the live book, margin, liquidation price, the exchange fee and the interface fee on separate lines |
| Positions | Close 25, 50 or 100%, set take profit and stop loss, change leverage and margin mode |
| Modes | Demo, Testnet, and Mainnet once you enable it |
| Keys | `B` buy, `S` sell, `M` market, `L` limit, `/` markets, `Shift`+`C` cancel limits. They work on any keyboard layout |

## Decisions that protect the user

- **An order is never sent twice.** If the answer is lost, the terminal asks the exchange about that exact order by its own
  id. It shows "status unknown" until it knows, and never retries by itself.
- **Orders expire.** Each one is valid for 15 seconds, so a slow network cannot execute it at a price nobody expects.
- **Stops stay.** "Cancel limits" does not touch stop losses and take profits.
- **Stale prices block market orders.** No data for ten seconds, and the button is off.
- **The fee is a choice.** The user approves the interface fee in the wallet and can withdraw it from the order ticket.
- **An extra digit is caught.** A limit far on the losing side of the market is refused.

## How it is built

A static page: React, TypeScript, [Lightweight Charts](https://github.com/tradingview/lightweight-charts), viem. No server.

```
browser ── market data, signed orders ──> Hyperliquid API
   └── wallet: approves a trading key once; the key signs orders and cannot withdraw
```

| Folder | Contents |
|---|---|
| `src/core` | Order building, risk maths, live and demo execution. No interface code |
| `src/hl` | Exchange client: markets, order book, signing, socket, account |
| `src/wallet` | Wallet discovery (EIP-6963), trading key, fee approval |
| `src/ui` | React components |

## Make it yours

Copy `.env.example` to `.env.local`:

| Setting | Meaning |
|---|---|
| `VITE_APP_NAME` | Your name in the header |
| `VITE_BUILDER_ADDRESS`, `VITE_BUILDER_FEE` | Who receives the interface fee and how much. `10` is 0.01%, the maximum is `100` (0.1%) |
| `VITE_HIP3_DEXS` | Extra exchanges to list |
| `VITE_MAX_ORDER_USD`, `VITE_MAX_LEVERAGE`, … | Limits checked before signing |
| `VITE_ENABLE_MAINNET` | `true` adds the Mainnet mode |

Colours are variables at the top of `src/styles.css`. `npm run build` writes a static site to `dist/`, for any host.
The exchange asks a builder address to hold a minimum deposit before it can earn; see its
[builder codes page](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes).

These limits live in the browser. They protect a user from mistakes, not an owner from a user who edits the page.

## What was checked, and what was not

Checked:

- 59 automated tests, including the signature examples of the official Python SDK.
- Testnet recovers the right address from our order, cancel and approval signatures. We sent them from new, empty accounts.
- The liquidation formula against 483 live positions on 29 December 2026: the 90th-percentile error was 0.0000%. Repeat it with `npm run check:liq`.
- The order book against exchange snapshots, and the demo in a browser on desktop and phone sizes.

Not checked:

- **No order has been filled on Testnet or Mainnet with this code.** Do that first, with a small amount.
- The approval flow was tested with a simulated wallet, not with each real one.
- There has been no independent security audit.

Known limits: a stop or take-profit order only reduces a position, so stop-entry orders are not supported. The liquidation
price is not estimated for portfolio-margin accounts. The demo has no queue, funding or market impact, and runs only while
the page is open. Spot, TWAP and trailing stops are not included.

## Before you go live

1. Trade every order type on Testnet, then on Mainnet with small sums.
2. Get an independent security review, and set the headers from [SECURITY.md](SECURITY.md).
3. Ask a lawyer. Many countries restrict leveraged derivatives for private clients, and earning a fee may need a licence.
   This project has no country blocking or identity checks.

## Need this for your business?

FinChain Solutions builds payment, fintech and Web3 products: branded trading interfaces, wallets, risk controls and
back-office tools. [Tell us what you need](https://finchain-solutions.com).

## Licence

[MIT](LICENSE). Charts by [TradingView](https://www.tradingview.com/) Lightweight Charts, Apache 2.0; keep its attribution
logo on the chart or credit it elsewhere on the page.
