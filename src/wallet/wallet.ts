import { accountTypedData, splitSignature } from '../hl/signing.ts'
import type { Signature } from '../hl/signing.ts'
import type { Hex } from '../hl/types.ts'

interface Provider { request(args: { method: string; params?: unknown[] }): Promise<unknown> }
export interface WalletOption { id: string; name: string; icon: string; provider: Provider }

/** EIP-6963: every installed wallet announces itself, so several can live side by side. */
export function discoverWallets(onChange: (list: WalletOption[]) => void): () => void {
  const found = new Map<string, WalletOption>()
  const listener = (e: Event) => {
    const d = (e as CustomEvent).detail as { info?: { uuid: string; name: string; icon: string }; provider?: Provider }
    if (!d?.info?.uuid || !d.provider) return
    // Icons come from extensions: accept inline images only.
    const icon = /^data:image\//.test(d.info.icon) ? d.info.icon : ''
    found.set(d.info.uuid, { id: d.info.uuid, name: String(d.info.name).slice(0, 40), icon, provider: d.provider })
    onChange([...found.values()])
  }
  window.addEventListener('eip6963:announceProvider', listener)
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  return () => window.removeEventListener('eip6963:announceProvider', listener)
}

export async function connectWallet(w: WalletOption): Promise<Hex> {
  const accounts = (await w.provider.request({ method: 'eth_requestAccounts' })) as string[]
  const address = accounts[0]?.toLowerCase()
  if (!address || !/^0x[0-9a-f]{40}$/.test(address)) throw new Error('The wallet returned no account')
  return address as Hex
}

/** Asks the wallet to sign a readable account message. Returns the action with the fields the exchange expects. */
export async function signAccountAction(
  w: WalletOption, address: Hex, kind: 'ApproveAgent' | 'ApproveBuilderFee', type: string, message: Record<string, unknown>,
): Promise<{ action: Record<string, unknown>; signature: Signature }> {
  // Wallets refuse to sign for a chain they are not on. The exchange accepts any chain id here.
  const signatureChainId = (await w.provider.request({ method: 'eth_chainId' })) as string
  const data = accountTypedData(kind, message, Number(signatureChainId))
  const sig = (await w.provider.request({ method: 'eth_signTypedData_v4', params: [address, JSON.stringify(data)] })) as Hex
  return {
    action: { type, signatureChainId: `0x${Number(signatureChainId).toString(16)}`, ...message },
    signature: splitSignature(sig),
  }
}
