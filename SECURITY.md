# Security

## Report a problem

Please do not open a public issue. Use **Security → Report a vulnerability** in this repository, or the contact form on
[finchain-solutions.com](https://finchain-solutions.com). Never send a private key or a seed phrase, to us or anyone else.

## Trust model

| What | Where it lives | What it can do |
|---|---|---|
| Wallet key | In the user's wallet. The interface never sees it | Everything |
| Trading key (API wallet) | `sessionStorage` of one tab, up to 7 days | Trade and change leverage. It **cannot** withdraw, but its holder can lose the money by trading |
| Builder address | Public setting of the build | Receives the fee each user has approved, up to the approved maximum |

There is no server, so there is no database of users or keys to steal. The remaining risk is the page itself:

- **Script injection** would expose the trading key. The build ships a Content Security Policy that runs only its own
  scripts and connects only to the exchange's four addresses. No analytics, no fonts or scripts from other hosts.
- **A compromised host or domain** can serve a different page. Protect the DNS and hosting accounts with hardware keys.
- **A malicious dependency** would run with the page. Versions are locked; review `package-lock.json` changes, and install
  with `npm ci --ignore-scripts`.

`frame-ancestors` does not work from a `<meta>` tag. Have your host send these headers:

```
Content-Security-Policy: frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

## If a trading key may be exposed

Open the API page of the Hyperliquid app and remove the key there. **Disconnect** erases it from this browser but does not
cancel it on the exchange, where it stays valid until it expires or is replaced.

## Status

This code has had no independent security audit. Commission one before real users trade through your copy.
