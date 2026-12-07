// Throwaway dev server with synthetic data: `npx vite --config scripts/dev-seed/vite.config.mjs`, then open
// http://127.0.0.1:5199/seed?go=1 (it fills localStorage of that origin, then opens the dashboard).
// The shared-state API is pointed at a dead address on purpose: without that, the app finds a real backend on
// localhost:8888 and loads its data. Never remove the `define` below.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import seed from './seed-data.mjs'

const page = `<!doctype html><meta charset=utf-8><title>seed</title><body style="font:16px system-ui;padding:2rem">
<p id=m>Seeding…</p><script>
const data = ${JSON.stringify(seed)};
try {
  localStorage.clear()
  for (const [k, v] of Object.entries(data)) localStorage.setItem(k, JSON.stringify(v))
  m.innerHTML = 'Seeded synthetic data. <a href="/">Open the dashboard</a>'
  if (location.search.includes('go')) location.replace('/')
} catch (e) { m.textContent = 'Failed: ' + e }
</script>`

export default defineConfig({
  root: resolve(dirname(fileURLToPath(import.meta.url)), '../..'),
  plugins: [react(), {
    name: 'seed-page',
    configureServer(server) {
      server.middlewares.use('/seed', (_request, response) => { response.setHeader('content-type', 'text/html'); response.end(page) })
    },
  }],
  define: { 'import.meta.env.VITE_SHARED_API_BASE_URL': JSON.stringify('http://127.0.0.1:9/api/v1') },
  server: { port: 5199, strictPort: true, host: '127.0.0.1' },
})
