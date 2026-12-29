import { useEffect, useState } from 'react'
import { canAskWallet, connect, setInterfaceFee } from '../app.ts'
import { AGENT_DAYS, feeToPercent } from '../wallet/agent.ts'
import { discoverWallets } from '../wallet/wallet.ts'
import type { WalletOption } from '../wallet/wallet.ts'
import { config, useStore } from '../store.ts'
import { Modal } from './bits.tsx'

const message = (e: unknown) =>
  (e as { code?: number })?.code === 4001 ? 'You declined the request in your wallet.' : (e as Error)?.message || 'Something went wrong.'

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const mode = useStore(s => s.mode)
  const [wallets, setWallets] = useState<WalletOption[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => discoverWallets(setWallets), [])
  const go = async (w: WalletOption) => {
    setBusy(true)
    setError('')
    try { await connect(w); onClose() } catch (e) { setError(message(e)); setBusy(false) }
  }
  return (
    <Modal title={`Connect to ${mode === 'mainnet' ? 'Mainnet' : 'Testnet'}`} onClose={onClose}>
      <p>Your wallet will ask you to approve a trading key for this browser tab. That key:</p>
      <ul>
        <li>places and cancels orders without a wallet pop-up each time;</li>
        <li>cannot withdraw your funds, but whoever holds it can trade and lose them;</li>
        <li>is erased when you disconnect or close the tab, and expires after {AGENT_DAYS} days.</li>
      </ul>
      {mode === 'mainnet' && <p className="issue warn">Mainnet uses real money. Leverage can lose your whole deposit within minutes.</p>}
      <div className="stack">
        {wallets.map(w => (
          <button key={w.id} className="wallet" disabled={busy} onClick={() => go(w)}>
            {w.icon && <img src={w.icon} alt="" width="22" height="22" />}{w.name}
          </button>
        ))}
      </div>
      {wallets.length === 0 && <p className="empty">No browser wallet found. Install one, reload the page, or use the demo without a wallet.</p>}
      {busy && <p role="status">Confirm the request in your wallet…</p>}
      {error && <p className="issue block" role="alert">{error}</p>}
      <p className="note">The account needs a deposit on the exchange before it can approve a key.</p>
    </Modal>
  )
}

/** Shown in the ticket: the fee is the user's decision and can be withdrawn. */
export function FeeConsent() {
  const { mode, feeApproved, user } = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const b = config.builder
  if (!b || mode === 'demo' || !user) return null
  const on = feeApproved >= b.f
  const run = async (fee: number) => {
    setBusy(true)
    setError('')
    try { await setInterfaceFee(fee) } catch (e) { setError(message(e)) }
    setBusy(false)
  }
  return (
    <div className="consent">
      <span>{on ? `Interface fee of ${feeToPercent(b.f)} is on.` : `This interface asks for a fee of ${feeToPercent(b.f)} per trade.`}</span>
      {canAskWallet()
        ? <button className="link" disabled={busy} onClick={() => run(on ? 0 : b.f)}>{busy ? 'Confirm in wallet…' : on ? 'Withdraw consent' : 'Agree'}</button>
        : <span className="note">Reconnect the wallet to change it.</span>}
      {error && <p className="issue block" role="alert">{error}</p>}
    </div>
  )
}
