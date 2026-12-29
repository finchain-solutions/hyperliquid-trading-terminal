import { useEffect, useState } from 'react'
import { cancelOrders, start } from '../app.ts'
import { dismiss, get, set, useStore } from '../store.ts'
import { BookPanel } from './Book.tsx'
import { Chart } from './Chart.tsx'
import { Header } from './Header.tsx'
import { Tables } from './Tables.tsx'
import { Ticket } from './Ticket.tsx'

function Toasts() {
  const toasts = useStore(s => s.toasts)
  return (
    <div className="toasts" role="status">
      {toasts.map(t => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <div><b>{t.title}</b>{t.text && <p>{t.text}</p>}</div>
          <button className="ghost" onClick={() => dismiss(t.id)} aria-label="Dismiss">✕</button>
        </div>
      ))}
    </div>
  )
}

export function App() {
  const loadError = useStore(s => s.loadError)
  const [picker, setPicker] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || document.querySelector('dialog[open]')) return
      // Physical keys, so the shortcuts work on every keyboard layout.
      if (e.shiftKey) {
        if (e.code === 'KeyC') void cancelOrders((get().account?.orders ?? []).filter(o => o.trigger === null))
        return
      }
      if (e.code === 'KeyB') set({ side: 'buy' })
      else if (e.code === 'KeyS') set({ side: 'sell' })
      else if (e.code === 'KeyM') set({ kind: 'market' })
      else if (e.code === 'KeyL') set({ kind: 'limit' })
      else if (e.code === 'Slash') { e.preventDefault(); setPicker(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <>
      <Header picker={picker} setPicker={setPicker} />
      {loadError && <p className="issue block load" role="alert">{loadError} <button onClick={() => void start(get().mode)}>Try again</button></p>}
      <main>
        <Chart /><BookPanel /><Ticket /><Tables />
      </main>
      <footer>
        <span>Keys: <kbd>B</kbd> buy <kbd>S</kbd> sell <kbd>M</kbd> market <kbd>L</kbd> limit <kbd>/</kbd> markets <kbd>Shift</kbd>+<kbd>C</kbd> cancel limits</span>
        <span>Independent interface, not affiliated with Hyperliquid. Nothing here is investment advice.</span>
      </footer>
      <Toasts />
    </>
  )
}
