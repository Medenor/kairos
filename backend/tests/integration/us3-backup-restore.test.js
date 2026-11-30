import test from 'node:test'
import assert from 'node:assert/strict'
import { startTestApp } from '../helpers/test-app.js'

test('us3: backup then restore after destructive change', async () => {
  const tctx = await startTestApp()
  try {
    const token = await tctx.login()
    const createRecord = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        record_type: 'snapshot',
        logical_key: 'restore-target',
        payload: { value: 1 },
      }),
    })
    assert.equal(createRecord.status, 201)

    const backup = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/backups`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    })
    const snapshot = await backup.json()

    // Destructive change: hard delete rows for test simulation.
    tctx.app.db.exec(`DELETE FROM shared_records WHERE workspace_id='${tctx.workspaceId}';`)

    const restore = await fetch(
      `${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/backups/${snapshot.id}/restore`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      }
    )
    assert.equal(restore.status, 202)

    const list = await fetch(`${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}/records`, {
      headers: { authorization: `Bearer ${token}` },
    })
    const body = await list.json()
    assert.ok(body.items.some((it) => it.logical_key === 'restore-target'))
  } finally {
    await tctx.stop()
  }
})

test('us3: provider definitions, readings and the weekly snapshot are backed up and restored together (feature 007, SC-008)', async () => {
  const tctx = await startTestApp()
  try {
    const token = await tctx.login()
    const base = `${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}`
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    const create = async (record_type, logical_key, payload) => {
      const response = await fetch(`${base}/records`, { method: 'POST', headers, body: JSON.stringify({ record_type, logical_key, payload }) })
      assert.equal(response.status, 201, logical_key)
    }
    const providerId = 'p_backupaaaaaa'
    const definition = { schemaVersion: 1, id: providerId, status: 'active', name: 'Backed up', quotas: [
      { id: 'q_weekly22', label: 'Weekly', type: 'consumed_pct', showWeeklyTrend: true },
      { id: 'q_session2', label: 'Session', type: 'remaining_pct', showWeeklyTrend: false },
    ] }
    await create('routing_config', `provider:${providerId}`, definition)
    await create('routing_config', 'catalogue-order', { schemaVersion: 1, ids: [providerId], updatedAt: '2026-03-04T10:00:00.000Z' })
    await create('quota_state', `${providerId}:q_weekly22`, { value: 42 })
    await create('snapshot', 'weekly-history:2026-W10', { schemaVersion: 2, weekKey: '2026-W10', providers: { [providerId]: { providerId, name: 'Backed up' } } })

    const backup = await (await fetch(`${base}/backups`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json()
    tctx.app.db.exec(`DELETE FROM shared_records WHERE workspace_id='${tctx.workspaceId}';`)
    const restore = await fetch(`${base}/backups/${backup.id}/restore`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    assert.equal(restore.status, 202)

    const items = (await (await fetch(`${base}/records`, { headers })).json()).items
    const byKey = Object.fromEntries(items.map((item) => [item.logical_key, item.payload]))
    assert.deepEqual(byKey[`provider:${providerId}`], definition)
    assert.deepEqual(byKey['catalogue-order'].ids, [providerId])
    assert.deepEqual(byKey[`${providerId}:q_weekly22`], { value: 42 })
    assert.equal(byKey['weekly-history:2026-W10'].providers[providerId].name, 'Backed up')
  } finally {
    await tctx.stop()
  }
})

test('us3: a restore reaches the device that made the undone change (versions go forward, pull sees the rows)', async () => {
  const tctx = await startTestApp()
  try {
    const token = await tctx.login()
    const base = `${tctx.baseUrl}/api/v1/workspaces/${tctx.workspaceId}`
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    const key = 'provider:p_restoreaaaaa'
    const created = await (await fetch(`${base}/records`, { method: 'POST', headers, body: JSON.stringify({ record_type: 'routing_config', logical_key: key, payload: { status: 'active' } }) })).json()
    const backup = await (await fetch(`${base}/backups`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json()
    // The device deletes the provider (tombstone, version 2) after the backup.
    const tomb = await fetch(`${base}/records/${created.id}`, { method: 'PUT', headers, body: JSON.stringify({ payload: { status: 'removed' }, expected_version: created.version }) })
    assert.ok(tomb.status < 300, `tombstone write ${tomb.status}`)
    const tombVersion = (await tomb.json()).version
    const before = new Date().toISOString()
    await fetch(`${base}/backups/${backup.id}/restore`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })

    const items = (await (await fetch(`${base}/records?since=${encodeURIComponent(before)}`, { headers })).json()).items
    const record = items.find((item) => item.logical_key === key)
    assert.ok(record, 'an incremental pull since before the restore returns the restored record')
    assert.equal(record.payload.status, 'active')
    assert.ok(record.version > tombVersion, `restored version ${record.version} must exceed the client's ${tombVersion}`)
    const list = await (await fetch(`${base}/backups`, { headers })).json()
    assert.ok(list.items.some((item) => item.id === backup.id && item.status === 'restored'), 'the backup record survives the restore')
  } finally {
    await tctx.stop()
  }
})

async function readingWorkspace(tctx) {
  const workspace = tctx.workspaceId
  const token = await tctx.login()
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const base = `${tctx.baseUrl}/api/v1/workspaces/${workspace}`
  const request = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) })
    const data = await response.json()
    if (!response.ok) throw Object.assign(new Error(data.error?.message), { status: response.status, details: data.error?.details })
    return data
  }
  const api = {
    syncPull: (_, cursor) => request(cursor ? `/sync/pull?cursor=${encodeURIComponent(cursor)}` : '/sync/pull'),
    createRecord: (_, body) => request('/records', { method: 'POST', body }),
    updateRecord: (_, id, body) => request(`/records/${id}`, { method: 'PUT', body }),
  }
  const disk = new Map()
  const storage = { getItem: (key) => disk.get(key), setItem: (key, value) => disk.set(key, value), removeItem: (key) => disk.delete(key) }
  return { workspace, request, api, storage }
}

test('restored quota readings replace an acknowledged browser cache and preserve an offline reading', async () => {
  const { createReadingStore } = await import('../../../src/history/readingStore.js')
  const { historyPeriods } = await import('../../../src/history/periods.js')
  const tctx = await startTestApp()
  try {
    const { workspace, request, api, storage } = await readingWorkspace(tctx)
    const browser = createReadingStore({ storage, api })
    browser.setWorkspace(workspace)
    await browser.tick()

    const thursday = {
      id: 'quota-reading:thursday', providerId: 'p_sample', quotaId: 'q_sample', label: 'Weekly',
      type: 'consumed_pct', value: 88, readAt: '2026-11-26T13:00:00Z',
    }
    const saturday = { ...thursday, id: 'quota-reading:saturday', value: 5, readAt: '2026-11-28T13:00:00Z' }
    const pending = { ...saturday, id: 'quota-reading:offline', value: 3 }
    browser.save([thursday])
    await browser.flush()
    const backup = await request('/backups', { method: 'POST' })
    browser.save([saturday])
    await browser.flush()
    browser.save([pending])
    browser.setWorkspace('')

    await request(`/backups/${backup.id}/restore`, { method: 'POST' })
    assert.deepEqual((await request('/records')).items.map((item) => item.logical_key), [thursday.id])

    const reopened = createReadingStore({ storage, api })
    reopened.setWorkspace(workspace)
    await reopened.tick()
    assert.deepEqual(reopened.getSnapshot().readings.map(({ id }) => id).sort(), [pending.id, thursday.id])

    // Move Thursday's reading from before the Friday reset to after it.
    const moved = '2026-11-27T16:00:00.000Z'
    assert.equal(reopened.correct(thursday.id, 88, moved), true)
    await reopened.flush()
    const secondDevice = createReadingStore({ storage: null, api })
    secondDevice.setWorkspace(workspace)
    await secondDevice.tick()
    const readings = secondDevice.getSnapshot().readings
    assert.equal(readings.find(({ id }) => id === thursday.id).readAt, moved)
    const periods = historyPeriods({
      readings, resetDate: '2026-11-20', resetTime: '16:00', resetTimeZone: 'Europe/Brussels',
      cycleDays: 7, now: new Date('2026-11-28T18:00:00Z'),
    })
    assert.equal(periods[0].peaks[0].amount, 88)
    assert.deepEqual(periods[1].peaks, [])
  } finally {
    await tctx.stop()
  }
})

for (const timing of ['while connected', 'after reopen', 'during conflict retry']) {
  test(`a missing correction target leaves the sync queue ${timing}`, async () => {
    const { createReadingStore } = await import('../../../src/history/readingStore.js')
    const tctx = await startTestApp()
    let browser
    try {
      const { workspace, request, api, storage } = await readingWorkspace(tctx)
      const backup = await request('/backups', { method: 'POST' })
      const restore = () => request(`/backups/${backup.id}/restore`, { method: 'POST' })
      browser = createReadingStore({ storage, api })
      browser.setWorkspace(workspace)
      await browser.tick()

      const removed = {
        id: 'quota-reading:removed', providerId: 'p_sample', quotaId: 'q_sample', label: 'Weekly',
        type: 'consumed_pct', value: 88, readAt: '2026-11-26T13:00:00Z',
      }
      assert.equal(browser.save([removed]), true)
      await browser.flush()
      let attempts = 0
      if (timing === 'during conflict retry') {
        const { items: [record] } = await request('/records')
        const update = api.updateRecord
        await update(workspace, record.id, { expected_version: record.version, payload: { ...removed, value: 89 } })
        api.updateRecord = async (...args) => {
          if (++attempts === 2) await restore()
          return update(...args)
        }
      } else {
        await restore()
        assert.deepEqual((await request('/records')).items, [])
      }

      assert.equal(browser.correct(removed.id, 91, removed.readAt), true)
      const fresh = { ...removed, id: 'quota-reading:new', value: 5 }
      assert.equal(browser.save([fresh]), true)
      assert.equal(browser.correct(fresh.id, 6, fresh.readAt), true)
      if (timing === 'after reopen') {
        browser.setWorkspace('')
        browser = createReadingStore({ storage, api })
        browser.setWorkspace(workspace)
      }
      await browser.refresh()
      await browser.refresh()

      const rows = (await request('/records')).items
      assert.deepEqual(rows.map(({ payload }) => payload), [{ ...fresh, value: 6 }])
      assert.deepEqual(browser.getSnapshot().readings, [{ ...fresh, value: 6 }])
      assert.equal(browser.getSnapshot().syncStatus, 'ready')
      assert.equal(browser.getSnapshot().missingCorrection, true)
      if (timing === 'during conflict retry') assert.equal(attempts, 2)
    } finally {
      browser?.setWorkspace('')
      await tctx.stop()
    }
  })
}
