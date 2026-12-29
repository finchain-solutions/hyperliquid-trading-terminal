import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    // showModal() moves the focus to the first button, which is "Close". Move it to where the work starts.
    ref.current?.showModal()
    ref.current?.querySelector<HTMLElement>('[data-focus], .modal input:not([type=checkbox])')?.focus()
  }, [])
  return (
    <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose() }} aria-label={title}>
      <div className="modal">
        <header><h2>{title}</h2><button className="ghost" onClick={onClose} aria-label="Close">✕</button></header>
        {children}
      </div>
    </dialog>
  )
}

export function Field({ label, suffix, value, onChange, placeholder }: {
  label: string; suffix?: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input inputMode="decimal" autoComplete="off" value={value} placeholder={placeholder ?? '0'}
        onChange={e => onChange(e.target.value)} />
      {suffix && <em>{suffix}</em>}
    </label>
  )
}

export function Tabs<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  )
}

export const Row = ({ k, children, tone }: { k: string; children: ReactNode; tone?: string }) => (
  <div className="row"><dt>{k}</dt><dd className={tone}>{children}</dd></div>
)
/** Sign by colour only would exclude colour-blind users: values also carry + or −. */
export const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : undefined)
export const shortCoin = (coin: string) => coin.split(':').at(-1)!
