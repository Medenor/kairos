import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleWeekly } from '../../../src/providers/fixtures/sampleProviders.js'
import { startTestApp } from '../helpers/test-app.js'

test('us1: records propagate across clients via shared backend', async () => {
  const tctx = await startTestApp()
  try {
    const tokenA = await tctx.login()
    const tokenB = await tctx.login()

    const provider = sampleWeekly()
    provider.quotas[0].showWeeklyTrend = true
    provider.quotas[1].showWeeklyTrend = false
    const key = `provider:${provider.id}`
    const create = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        record_type: 'routing_config',
        logical_key: key,
        payload: provider,
      }),
    })
    assert.equal(create.status, 201)

    const list = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      headers: { authorization: `Bearer ${tokenB}` },
    })
    assert.equal(list.status, 200)
    const body = await list.json()
    assert.deepEqual(body.items.find((it) => it.logical_key === key).payload, provider)
  } finally {
    await tctx.stop()
  }
})

test('us1: reset-date quota_state propagates across clients', async () => {
  const tctx = await startTestApp()
  try {
    const tokenA = await tctx.login()
    const tokenB = await tctx.login()

    const create = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        record_type: 'quota_state',
        logical_key: 'claude:__last_reset_date',
        payload: { value: '2026-04-14' },
      }),
    })
    assert.equal(create.status, 201)

    const list = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      headers: { authorization: `Bearer ${tokenB}` },
    })
    assert.equal(list.status, 200)
    const body = await list.json()
    const resetItem = body.items.find((it) => it.logical_key === 'claude:__last_reset_date')
    assert.ok(resetItem)
    assert.equal(resetItem.record_type, 'quota_state')
    assert.equal(resetItem.payload.value, '2026-04-14')
  } finally {
    await tctx.stop()
  }
})

test('us1: weekly snapshot records sync across clients without touching quota_state records', async () => {
  const tctx = await startTestApp()
  try {
    const tokenA = await tctx.login()
    const tokenB = await tctx.login()

    const createSnapshot = await fetch(
      `${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokenA}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          record_type: 'snapshot',
          logical_key: 'weekly-history:2026-W17',
          payload: {
            schemaVersion: 1,
            workspaceId: tctx.workspaceId,
            weekKey: '2026-W17',
            weekStartDate: '2026-04-20',
            weekEndDate: '2026-04-26',
            capturedAt: '2026-04-24T12:00:00.000Z',
            services: {},
          },
        }),
      }
    )
    assert.equal(createSnapshot.status, 201)

    const list = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      headers: { authorization: `Bearer ${tokenB}` },
    })
    assert.equal(list.status, 200)
    const body = await list.json()
    const snapshotItem = body.items.find((item) => item.logical_key === 'weekly-history:2026-W17')
    assert.ok(snapshotItem)
    assert.equal(snapshotItem.record_type, 'snapshot')
    assert.equal(
      body.items.filter((item) => item.record_type === 'quota_state').some((item) => item.logical_key === 'weekly-history:2026-W17'),
      false
    )
  } finally {
    await tctx.stop()
  }
})
