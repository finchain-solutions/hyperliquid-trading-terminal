import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { exchange, info, serverNow } from '../hl/client.ts'
import type { BuilderFee, Hex, Network } from '../hl/types.ts'
import { signAccountAction } from './wallet.ts'
import type { WalletOption } from './wallet.ts'

/**
 * The agent key signs orders so the wallet does not pop up each time. It can trade but cannot withdraw.
 * It lives in sessionStorage: gone when the tab closes, readable by any script on this page. That is why the page
 * loads no third-party scripts, and why the key expires.
 */
export interface Session { network: Network; user: Hex; key: Hex; expires: number }

const STORE = 'terminal.agent'
const AGENT_NAME = 'terminal'
export const AGENT_DAYS = 7

export function loadSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') as Session | null
    if (s && s.expires > Date.now() && /^0x[0-9a-f]{64}$/.test(s.key)) return s
  } catch { /* damaged entry: start over */ }
  sessionStorage.removeItem(STORE)
  return null
}
export const forgetSession = () => sessionStorage.removeItem(STORE)

async function sendSigned(network: Network, nonce: number, signed: { action: unknown; signature: unknown }): Promise<void> {
  const reply = await exchange(network, { action: signed.action, nonce, signature: signed.signature }, 15_000)
  if (reply.status === 'err') throw new Error(String(reply.response))
}

const chainName = (n: Network) => (n === 'mainnet' ? 'Mainnet' : 'Testnet')

/** Always a fresh key: the exchange may forget the used nonces of an old agent, which would allow replays. */
export async function approveAgent(w: WalletOption, user: Hex, network: Network): Promise<Session> {
  const key = generatePrivateKey()
  const nonce = Math.floor(serverNow())
  const expires = nonce + AGENT_DAYS * 86_400_000
  const signed = await signAccountAction(w, user, 'ApproveAgent', 'approveAgent', {
    hyperliquidChain: chainName(network),
    agentAddress: privateKeyToAccount(key).address.toLowerCase(),
    agentName: `${AGENT_NAME} valid_until ${expires}`,
    nonce,
  })
  await sendSigned(network, nonce, signed)
  const session = { network, user, key, expires }
  sessionStorage.setItem(STORE, JSON.stringify(session))
  return session
}

/** Tenths of a basis point to the percent string the user signs: 50 -> "0.05%". */
export const feeToPercent = (f: number) => `${Number((f / 1000).toFixed(4))}%`

/** Approving zero revokes an earlier approval. */
export async function approveBuilderFee(w: WalletOption, user: Hex, network: Network, builder: BuilderFee, fee: number): Promise<void> {
  const nonce = Math.floor(serverNow())
  await sendSigned(network, nonce, await signAccountAction(w, user, 'ApproveBuilderFee', 'approveBuilderFee', {
    hyperliquidChain: chainName(network), maxFeeRate: feeToPercent(fee), builder: builder.b, nonce,
  }))
}

export const approvedBuilderFee = (network: Network, user: Hex, builder: Hex) =>
  info<number>(network, { type: 'maxBuilderFee', user, builder })
