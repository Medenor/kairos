import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyError, createSyncClient, health, resolveWorkspace } from './apiClient.js'
import { startFakeService } from './fakeService.js'

async function withService(fn) {
  const service = await startFakeService()
  try {
    await fn(service, createSyncClient({ apiBase: service.url, workspaceId: service.workspaceId, timeoutMs: 500 }))
  } finally {
    await service.close()
  }
}

test('passes record types through and filters lists by type', () =>
  withService(async (service, client) => {
    const state = await client.create('quota_state', 'p:q', { value: 3 })
    const reading = await client.create('snapshot', 'quota-reading:sync-0123456789abcdef', { id: 'r' })
    const status = await client.create('routing_config', 'quota-sync-status:codex', { schemaVersion: 1 })
    assert.deepEqual([state, reading, status].map((r) => r.record_type), ['quota_state', 'snapshot', 'routing_config'])
    assert.equal((await client.list()).length, 3)
    assert.deepEqual((await client.list('snapshot')).map((r) => r.logical_key), ['quota-reading:sync-0123456789abcdef'])
    assert.equal((await client.getByKey('quota_state', 'p:q')).payload.value, 3)
    assert.equal(await client.getByKey('quota_state', 'nope'), null)
    const updated = await client.update(state, { value: 4 })
    assert.equal(updated.version, 2)
    assert.equal(service.quotaValue('p', 'q'), 4)
  }))

test('sends no credentials and no cookies', () =>
  withService(async (service, client) => {
    await client.create('quota_state', 'p:q', { value: 3 })
    await client.list()
    for (const { headers } of service.requests) {
      assert.equal(headers.authorization, undefined)
      assert.equal(headers.cookie, undefined)
    }
  }))

test('maps failures to conflict, duplicate, rejected, network and timeout', () =>
  withService(async (service, client) => {
    const record = await client.create('quota_state', 'p:q', { value: 1 })
    await assert.rejects(() => client.create('quota_state', 'p:q', { value: 2 }), (e) => classifyError(e) === 'duplicate')
    // Another device updates the record first.
    await client.update(record, { value: 6 })
    await assert.rejects(() => client.update(record, { value: 7 }), (e) => classifyError(e) === 'conflict' && e.serverRecord.version === 2)

    service.failNext(403, { code: 'LAN_ONLY', message: 'Access denied' })
    await assert.rejects(() => client.list(), (e) => classifyError(e) === 'rejected')
    service.failNext(500)
    await assert.rejects(() => client.list(), (e) => classifyError(e) === 'http')

    service.setDelay(1500)
    await assert.rejects(() => client.list(), (e) => classifyError(e) === 'timeout')
    service.setDelay(0)
    service.setOffline(true)
    await assert.rejects(() => client.list(), (e) => classifyError(e) === 'network')
  }))

test('checks health and resolves the default workspace without credentials', async () => {
  const service = await startFakeService({ workspaceId: 'ws-found' })
  try {
    assert.equal(await health(service.url), true)
    assert.equal(await resolveWorkspace(service.url), 'ws-found')
    service.setOffline(true)
    await assert.rejects(() => resolveWorkspace(service.url, { timeoutMs: 300 }), (e) => classifyError(e) === 'network')
    assert.equal(await health(service.url, { timeoutMs: 300 }), false)
  } finally {
    await service.close()
  }
})
