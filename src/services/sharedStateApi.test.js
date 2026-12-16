import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

test('shared-state requests distinguish an unreachable backend from an API error', async (t) => {
  const vite = await createServer({
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
  })
  t.after(() => vite.close())
  const { syncPull } = await vite.ssrLoadModule('/src/services/sharedStateApi.js')

  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch')
  })
  await assert.rejects(syncPull('remembered-workspace'), {
    code: 'SHARED_BACKEND_UNREACHABLE',
    message: 'Cannot reach the shared backend. Readings are saved in this browser.',
  })

  fetch.mock.mockImplementation(async () => new Response(
    JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Access denied' } }),
    { status: 403 }
  ))
  await assert.rejects(syncPull('remembered-workspace'), {
    status: 403,
    code: 'FORBIDDEN',
    message: 'Access denied',
  })
})
