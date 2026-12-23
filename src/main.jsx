import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { bootstrapLocalImport } from './localImport/runtime.js'
import { createWorkspaceStore, WORKSPACE_DB } from './localImport/workspaceStore.js'

const runtime = bootstrapLocalImport()
const store = runtime ? createWorkspaceStore({
  indexedDB: window.indexedDB,
  channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel(WORKSPACE_DB) : null,
}) : null
if (store) window.addEventListener('focus', store.refresh)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App runtime={runtime} store={store} />
  </StrictMode>,
)
