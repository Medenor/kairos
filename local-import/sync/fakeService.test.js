import test from 'node:test'
import assert from 'node:assert/strict'
import { startFakeService } from './fakeService.js'
import { MONTHLY_ID, MONTHLY_Q, sampleMonthly } from '../../src/providers/fixtures/sampleProviders.js'

async function withService(fn) {
  const service = await startFakeService({ workspaceId: 'ws-fake' })
  try {
    await fn(service)
  } finally {
    await service.close()
  }
}

const call = async (service, path, init) => {
  const response = await fetch(`${service.url.replace('/api/v1', '')}${path}`, init)
  return { status: response.status, body: response.status === 204 ? null : await response.json() }
}

test('answers health and resolves the default workspace like the backend', () =>
  withService(async (service) => {
    assert.deepEqual(await call(service, '/health'), { status: 200, body: { status: 'ok' } })
    const { status, body } = await call(service, '/api/v1/workspaces/default')
    assert.equal(status, 200)
    assert.equal(body.id, 'ws-fake')
  }))

test('keeps versions, conflicts and duplicate keys per record type', () =>
  withService(async (service) => {
    const post = (type, key, payload) => call(service, '/api/v1/workspaces/ws-fake/records', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ record_type: type, logical_key: key, payload }),
    })
    const created = await post('quota_state', 'p:q', { value: 1 })
    assert.equal(created.status, 201)
    assert.equal((await post('quota_state', 'p:q', { value: 2 })).body.error.code, 'DUPLICATE_LOGICAL_KEY')
    // The same key under another record type is a different record.
    assert.equal((await post('snapshot', 'p:q', { value: 2 })).status, 201)
    service.put('p:q', { value: 9 })
    const put = await call(service, `/api/v1/workspaces/ws-fake/records/${created.body.id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expected_version: created.body.version, payload: { value: 3 } }),
    })
    assert.equal(put.status, 200)
  }))

test('can drop connections and expose the dashboard records through helpers', () =>
  withService(async (service) => {
    const provider = sampleMonthly()
    service.seedProvider(provider)
    service.seedManual(provider, MONTHLY_Q, 40, '2026-12-23T11:00:00.000Z', '2026-12-30T00:00:00.000Z')
    assert.equal(service.quotaValue(MONTHLY_ID, MONTHLY_Q), 40)
    assert.equal(service.quotaStamp(MONTHLY_ID, MONTHLY_Q), '2026-12-23T11:00:00.000Z')
    assert.equal(service.quotaReset(MONTHLY_ID, MONTHLY_Q), '2026-12-30T00:00:00.000Z')
    assert.equal(service.readingRows().length, 1)
    assert.equal(service.statusRecord('codex'), null)
    service.setOffline(true)
    await assert.rejects(() => fetch(`${service.url}/workspaces/default`))
    service.setOffline(false)
    assert.equal((await fetch(`${service.url}/workspaces/default`)).status, 200)
  }))
