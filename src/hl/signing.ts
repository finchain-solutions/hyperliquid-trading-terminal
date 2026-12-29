import { encode } from '@msgpack/msgpack'
import { bytesToHex, concatBytes, hexToBytes, keccak256 } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import type { Hex, Network } from './types.ts'

/**
 * Two signing schemes, both described by the official Python SDK (hyperliquid/utils/signing.py):
 *  - trading actions: msgpack bytes are hashed and the hash is signed as a "phantom agent";
 *  - account actions (approve an agent, approve a fee): a readable EIP-712 message signed by the user's wallet.
 * tests/signing.test.ts checks this file against the SDK's own test vectors.
 */

export interface Signature { r: Hex; s: Hex; v: number }

const ZERO = '0x0000000000000000000000000000000000000000' as const

function uint64(n: number): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, BigInt(n))
  return out
}

export function actionHash(action: unknown, nonce: number, expiresAfter: number | null, vault: Hex | null = null): Hex {
  const parts = [encode(action), uint64(nonce)]
  if (vault) parts.push(Uint8Array.of(1), hexToBytes(vault))
  else parts.push(Uint8Array.of(0))
  if (expiresAfter !== null) parts.push(Uint8Array.of(0), uint64(expiresAfter))
  return keccak256(concatBytes(parts))
}

export function splitSignature(sig: Hex): Signature {
  const bytes = hexToBytes(sig)
  if (bytes.length !== 65) throw new Error('Unexpected signature length')
  const v = bytes[64]!
  return { r: bytesToHex(bytes.slice(0, 32)), s: bytesToHex(bytes.slice(32, 64)), v: v < 27 ? v + 27 : v }
}

export async function signTradingAction(
  agent: PrivateKeyAccount, action: unknown, nonce: number, expiresAfter: number | null, network: Network,
  vault: Hex | null = null,
): Promise<Signature> {
  return splitSignature(await agent.signTypedData({
    domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: ZERO },
    types: { Agent: [{ name: 'source', type: 'string' }, { name: 'connectionId', type: 'bytes32' }] },
    primaryType: 'Agent',
    message: { source: network === 'mainnet' ? 'a' : 'b', connectionId: actionHash(action, nonce, expiresAfter, vault) },
  }))
}

const FIELDS = {
  ApproveAgent: [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'agentAddress', type: 'address' },
    { name: 'agentName', type: 'string' },
    { name: 'nonce', type: 'uint64' },
  ],
  ApproveBuilderFee: [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'maxFeeRate', type: 'string' },
    { name: 'builder', type: 'address' },
    { name: 'nonce', type: 'uint64' },
  ],
  UsdSend: [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'destination', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'time', type: 'uint64' },
  ],
}

/** The message a wallet shows to the user. `chainId` must be the network the wallet is on, or wallets refuse. */
export function accountTypedData(kind: keyof typeof FIELDS, message: Record<string, unknown>, chainId: number) {
  const primaryType = `HyperliquidTransaction:${kind}`
  return {
    domain: { name: 'HyperliquidSignTransaction', version: '1', chainId, verifyingContract: ZERO },
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      [primaryType]: FIELDS[kind],
    },
    primaryType,
    message,
  }
}
