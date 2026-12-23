import assert from 'node:assert/strict'
import test from 'node:test'
import { bootstrapLocalImport } from './runtime.js'

const token = 'a'.repeat(43)
function page({ host = '127.0.0.1:4891', metadata = true, fragment = '#kairos-local-import=' + token } = {}) {
  const calls = []
  return {
    document: { getElementById: () => metadata ? { textContent: '{"schemaVersion":1,"sources":[{"id":"test","label":"Test","kind":"codex","codexHome":"hidden"}]}' } : null },
    location: new URL('http://' + host + '/' + fragment),
    history: { replaceState: (...args) => calls.push(args) },
    calls,
  }
}

test('loopback launcher removes the fragment and exposes only public preset data', () => {
  const browser = page()
  const runtime = bootstrapLocalImport(browser)
  assert.deepEqual(browser.calls, [[null, '', '/']])
  assert.deepEqual(runtime, { capability: token, sources: [{ id: 'test', label: 'Test', kind: 'codex' }] })
})

test('normal deployments never get a local reader, even with a launch fragment', () => {
  assert.equal(bootstrapLocalImport(page({ metadata: false })), null)
  assert.equal(bootstrapLocalImport(page({ host: 'localhost:4891' })), null)
})

test('a reload preserves dedicated mode without retaining authorization', () => {
  assert.equal(bootstrapLocalImport(page({ fragment: '' })).capability, '')
})
