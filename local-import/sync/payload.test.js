// What leaves the machine (feature 010, FR-012): only allowlisted fields go to the shared-state service,
// nothing identifying, no listening port and no request to any other host.
import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createReader } from '../read.js'
import { captureClaude } from '../capture-claude.js'
import { NOW, claudeInput, makeFixture, orcaPoint, orcaReadings, orcaSeries, rollout, writeRollout } from '../adapters/fixtures.js'
import { runSync } from './run.js'
import { createSyncClient } from './apiClient.js'
import { CLAUDE_ID, WEEKLY_ID, baseConfig, claudeProvider, codexProvider } from './sync.testkit.js'
import { startFakeService } from './fakeService.js'

const STATE_FIELDS = ['value']
const READING_FIELDS = ['id', 'providerId', 'quotaId', 'label', 'type', 'currency', 'value', 'readAt', 'resetAt', 'source', 'window']
const KEY_PATTERNS = {
  quota_state: new RegExp(`^p_[a-z2-7]{12}:(q_[a-z2-7]{8}|__ts_q_[a-z2-7]{8}|__reset_q_[a-z2-7]{8})$`),
  snapshot: /^quota-reading:sync-[0-9a-f]{16}$/,
}

test('a run sends only allowlisted fields to the configured service and opens no port', async (t) => {
  const root = await makeFixture(t)
  const codexHome = join(root, 'codex-home-with-a-private-name')
  await writeRollout(codexHome, 'a', `${rollout()}\n`)
  const claudeDir = join(root, 'claude-private-dir')
  await mkdir(claudeDir, { mode: 0o700 })
  const sources = [
    { id: 'my-codex', label: 'Private Codex label', kind: 'codex', codexHome },
    { id: 'my-claude', label: 'Private Claude label', kind: 'claude', capturePath: join(claudeDir, 'quota.json') },
  ]
  await captureClaude(sources[1], claudeInput(12, 34), NOW - 1000)
  const readingsPath = join(root, 'private-orca-readings.json')
  const account = 'private-orca-selector'
  sources.push({ id: 'my-app', kind: 'orca-codex', label: 'Private Orca label', readingsPath, account })
  await writeFile(readingsPath, JSON.stringify(orcaReadings({
    [`local|codex|${account}|session`]: orcaSeries(300, orcaPoint(18, -500)),
    [`local|codex|${account}|weekly`]: orcaSeries(10080, orcaPoint(22, -500, null)),
    'unrelated-private-source': 'private raw data',
  })))

  const service = await startFakeService()
  t.after(() => service.close())
  service.seedProvider(codexProvider())
  service.seedProvider(claudeProvider())

  // Spy on the network and the listening sockets from here on (the fake service is already listening).
  const urls = []
  const fetchImpl = (url, init) => {
    urls.push(String(url))
    return globalThis.fetch(url, init)
  }
  const listens = []
  const originalListen = net.Server.prototype.listen
  net.Server.prototype.listen = function (...args) {
    listens.push(args)
    return originalListen.apply(this, args)
  }
  t.after(() => { net.Server.prototype.listen = originalListen })

  const client = createSyncClient({ apiBase: service.url, workspaceId: service.workspaceId, fetchImpl })
  const config = baseConfig(service.url)
  config.mappings['my-app'] = config.mappings['my-codex']
  const result = await runSync({ config, sources, reader: createReader(sources, { now: () => NOW }), client, now: NOW })
  assert.deepEqual(result.sources.map(({ outcome }) => outcome), ['ok', 'ok', 'ok'])
  assert.ok(service.readingRows().some(row => row.source === 'orca-codex'))

  assert.deepEqual(listens, [])
  const origin = new URL(service.url).origin
  assert.ok(urls.length > 0)
  for (const url of urls) assert.equal(new URL(url).origin, origin)

  const writes = service.writes()
  assert.ok(writes.length >= 12)
  for (const { body, headers } of writes) {
    assert.equal(headers.authorization, undefined)
    assert.equal(headers.cookie, undefined)
    assert.match(body.logical_key, KEY_PATTERNS[body.record_type], body.logical_key)
    const fields = Object.keys(body.payload)
    if (body.record_type === 'quota_state') {
      assert.deepEqual(fields, STATE_FIELDS)
      assert.ok(typeof body.payload.value === 'number' || /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(body.payload.value))
    } else {
      assert.equal(body.record_type, 'snapshot')
      for (const field of fields) assert.ok(READING_FIELDS.includes(field), `unexpected field ${field}`)
      assert.ok(['codex', 'claude', 'orca-codex'].includes(body.payload.source))
      assert.deepEqual([WEEKLY_ID, CLAUDE_ID].includes(body.payload.providerId), true)
    }
  }

  // Nothing identifying, whatever the field: not the labels, ids, paths, session or capture contents.
  const sent = JSON.stringify(writes.map(({ body }) => body))
  for (const secret of ['Private Codex label', 'Private Claude label', 'my-codex', 'my-claude', 'private fixture identifier',
    'codex-home-with-a-private-name', 'claude-private-dir', root, 'session_id', 'transcript', 'sessions/', 'rollout',
    'my-app', 'Private Orca label', 'private-orca-readings.json', account, 'private raw data', 'windowMinutes']) {
    assert.equal(sent.includes(secret), false, `payload contains ${secret}`)
  }
})
