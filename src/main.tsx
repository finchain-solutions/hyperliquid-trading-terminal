import { createRoot } from 'react-dom/client'
import { start } from './app.ts'
import { config } from './store.ts'
import { App } from './ui/App.tsx'
import './styles.css'

document.title = config.appName
createRoot(document.getElementById('root')!).render(<App />)

// Continue a session of this tab if there is one, otherwise open the demo.
const last = sessionStorage.getItem('terminal.mode')
void start(last === 'testnet' || (last === 'mainnet' && config.mainnetEnabled) ? last : 'demo')
