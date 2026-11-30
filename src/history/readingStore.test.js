import test from 'node:test'
import assert from 'node:assert/strict'
import { createReadingStore } from './readingStore.js'
import { readingsFromWrites } from './readings.js'
import { readingWrites, stateWrite } from '../providers/stateEffects.js'

test('capture requires a value and its stamp from the same action', () => {
  const provider = { id: 'p_demo', quotas: [{ id: 'q_demo', label: 'Usage', type: 'consumed_pct' }] }
  const now = new Date('2026-11-26T13:00:00Z')
  const [value, stamp] = readingWrites(provider.id, 'q_demo', 0, now)
  assert.deepEqual(readingsFromWrites(provider, [stamp]), [])
  assert.deepEqual(readingsFromWrites(provider, [value]), [])
  assert.deepEqual(readingsFromWrites(provider, [stateWrite(provider.id, '__last_reset_date', '2026-11-20')]), [])
  assert.equal(readingsFromWrites(provider, [value, stamp])[0].value, 0)
})

test('independent readings and offline corrections survive reload and sync by workspace', async () => {
  const server = new Map()
  const local = new Map()
  const storage = {
    getItem: (key) => local.get(key),
    setItem: (key, value) => local.set(key, value),
    removeItem: (key) => local.delete(key),
  }
  const api = {
    syncPull: async (workspace) => ({ items: [...server.values()].filter((record) => record.workspace_id === workspace) }),
    createRecord: async (workspace, record) => {
      const saved = { ...record, workspace_id: workspace, id: record.logical_key, version: 1 }
      server.set(saved.id, saved)
      return saved
    },
    updateRecord: async (workspace, id, update) => {
      const existing = server.get(id)
      assert.equal(existing.workspace_id, workspace)
      assert.equal(existing.version, update.expected_version)
      const saved = { ...existing, payload: update.payload, version: existing.version + 1 }
      server.set(id, saved)
      return saved
    },
  }
  const first = { id: 'quota-reading:first', providerId: 'p_demo', quotaId: 'q_demo', label: 'Usage', type: 'consumed_pct', currency: null, value: 88, readAt: '2026-11-26T13:00:00Z' }
  const second = { ...first, id: 'quota-reading:second', value: 5, readAt: '2026-11-28T13:00:00Z' }
  const offline = createReadingStore({ storage, api })
  offline.save([first])
  offline.save([second])
  const connected = createReadingStore({ storage, api })
  connected.setWorkspace('demo')
  await connected.tick()
  assert.deepEqual([...server.values()].map(({ payload }) => payload.value), [88, 5])

  connected.correct(first.id, 55, first.readAt)
  // Simulate closing before the debounce fired by loading a new store.
  const reloaded = createReadingStore({ storage, api })
  reloaded.setWorkspace('demo')
  await reloaded.tick()
  assert.equal(server.get(first.id).payload.value, 55)
  assert.equal(server.size, 2)
  reloaded.setWorkspace('another-workspace')
  await reloaded.tick()
  assert.deepEqual(reloaded.getSnapshot().readings, [])
  connected.setWorkspace('')
})

test('the reading list keeps its identity until a reading changes, across incremental and full pulls', async () => {
  const records = new Map()
  const copy = (record) => JSON.parse(JSON.stringify(record))
  const api = {
    // Every pull returns fresh objects, as a decoded HTTP response does.
    syncPull: async () => ({ items: [...records.values()].map(copy) }),
    createRecord: async (workspace, record) => {
      const saved = { ...record, workspace_id: workspace, id: record.logical_key, version: 1 }
      records.set(saved.id, copy(saved))
      return saved
    },
  }
  const store = createReadingStore({ storage: null, api })
  const first = { id: 'quota-reading:stable', providerId: 'p_demo', quotaId: 'q_demo', label: 'Usage', type: 'consumed_pct', currency: null, value: 12, readAt: '2026-11-26T13:00:00Z' }
  store.setWorkspace('demo')
  store.save([first])
  await store.tick()
  const settled = store.getSnapshot().readings
  await store.tick()
  await store.refresh()
  assert.equal(store.getSnapshot().readings, settled)

  records.get(first.id).payload.value = 13
  await store.tick()
  const changed = store.getSnapshot().readings
  assert.notEqual(changed, settled)
  assert.deepEqual(changed.map((reading) => reading.value), [13])
  store.setWorkspace('')
})
