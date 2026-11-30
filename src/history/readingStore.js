import { createRecordSync } from '../sync/recordSync.js'
import { loadReadings, READINGS_STORAGE_KEY, validReading } from './readings.js'

export function createReadingStore({ storage, api }) {
  let workspace = ''
  const rowKey = (scope, id) => JSON.stringify([scope, id])
  const rows = new Map(loadReadings(storage).map((row) => [rowKey(row.workspace, row.reading.id), row]))
  const getRow = (id) => rows.get(rowKey(workspace, id))
  let index = {}
  let snapshot
  let storageOk = true
  const listeners = new Set()

  function publish() {
    snapshot = {
      readings: [...rows.values()].filter((row) => row.workspace === workspace).map((row) => row.reading),
      ...sync.getStatus(),
      storageOk,
    }
    for (const listener of listeners) listener()
  }

  function persist() {
    try {
      storageOk = Boolean(storage)
      storage?.setItem(READINGS_STORAGE_KEY, JSON.stringify([...rows.values()]))
    } catch {
      storageOk = false
    }
    publish()
  }

  function isOwn(item) {
    return item?.record_type === 'snapshot' && item.logical_key === item.payload?.id && validReading(item.payload)
  }

  function acknowledge() {
    for (const [key, row] of rows) {
      if (row.workspace === workspace && row.pending &&
          JSON.stringify(row.reading) === JSON.stringify(index[row.reading.id]?.payload)) {
        rows.set(key, { ...row, pending: false })
      }
    }
  }

  const sync = createRecordSync({
    storage,
    api,
    recordType: 'snapshot',
    dirtyStorageKey: 'kairos:quota-readings:dirty',
    domain: {
      getState: () => index,
      setState(next) {
        index = next
        acknowledge()
        persist()
      },
      getIndex: (state) => state,
      withIndex: (_state, next) => next,
      payloadFor: (_state, key) => getRow(key)?.reading ?? null,
      unsyncedLocalKeys: () => [...rows.values()]
        .filter((row) => row.workspace === workspace && row.pending).map((row) => row.reading.id),
      holdPulled: (item) => isOwn(item) && getRow(item.logical_key)?.pending === true,
      applyRecords(state, items) {
        const next = { ...state }
        for (const item of items.filter(isOwn)) {
          rows.set(rowKey(workspace, item.logical_key), { workspace, reading: item.payload, pending: false })
          next[item.logical_key] = item
        }
        return next
      },
      applySilently(next) {
        index = next
        acknowledge()
        persist()
      },
      reconcileCachedOnFirstPull: true,
      remoteDeletedKeys: (_oldIndex, items) => {
        const present = new Set(items.filter(isOwn).map((item) => item.logical_key))
        return [...rows.values()]
          .filter((row) => row.workspace === workspace && !row.pending && !present.has(row.reading.id))
          .map((row) => row.reading.id)
      },
      dropRemoteDeleted(state, keys) {
        const next = { ...state }
        for (const key of keys) {
          rows.delete(rowKey(workspace, key))
          delete next[key]
        }
        return next
      },
      onConflict: (_key, local, server) => JSON.stringify(local) === JSON.stringify(server.payload) ? { done: true } : { payload: local },
      onChange: publish,
    },
  })

  function save(readings) {
    if (!readings.length || !readings.every(validReading)) return false
    for (const reading of readings) rows.set(rowKey(workspace, reading.id), { workspace, reading, pending: true })
    persist()
    sync.track(readings.map(({ id }) => ({ logicalKey: id, op: 'upsert' })))
    return true
  }

  publish()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setWorkspace(id) {
      if (id === workspace) return
      if (id && !workspace) {
        for (const [key, row] of rows) {
          if (row.workspace) continue
          rows.delete(key)
          rows.set(rowKey(id, row.reading.id), { ...row, workspace: id })
        }
      }
      workspace = id
      sync.setWorkspace(id)
    },
    save,
    correct(id, value, readAt) {
      const row = getRow(id)
      if (!row || row.workspace !== workspace) return false
      return save([{ ...row.reading, value, readAt }])
    },
    refresh: () => sync.refresh({ full: true }),
    tick: sync.tick,
    flush: sync.flush,
    dispose: sync.dispose,
  }
}
