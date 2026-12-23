import { createRecordSync } from '../sync/recordSync.js'
import { correctedReading, loadReadings, PENDING_CORRECTION, PENDING_CREATE, READINGS_STORAGE_KEY, validReading } from './readings.js'

export function createReadingStore({ storage, api }) {
  let workspace = ''
  const rowKey = (scope, id) => JSON.stringify([scope, id])
  const rows = new Map(loadReadings(storage).map((row) => [rowKey(row.workspace, row.reading.id), row]))
  const getRow = (id) => rows.get(rowKey(workspace, id))
  let index = {}
  let snapshot
  let storageOk = true
  let missingCorrection = false
  const listeners = new Set()

  // Every poll publishes: the list keeps its identity while its readings are unchanged, so the clock
  // and the pace comparisons that depend on it are not recomputed for nothing.
  function currentReadings() {
    const next = [...rows.values()].filter((row) => row.workspace === workspace).map((row) => row.reading)
    const previous = snapshot?.readings
    return previous?.length === next.length && next.every((reading, i) => reading === previous[i]) ? previous : next
  }

  function publish() {
    snapshot = {
      workspace,
      readings: currentReadings(),
      ...sync.getStatus(),
      storageOk,
      missingCorrection,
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
      if (row.workspace !== workspace || !row.pending) continue
      const remote = index[row.reading.id]
      if (!remote) continue
      // A local edit may have landed while the first create was in flight.
      const pending = JSON.stringify(row.reading) === JSON.stringify(remote.payload) ? false : PENDING_CORRECTION
      rows.set(key, { ...row, pending })
    }
  }

  function forgetReading(key) {
    if (getRow(key)?.pending === PENDING_CORRECTION) missingCorrection = true
    rows.delete(rowKey(workspace, key))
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
      holdPulled: (item) => isOwn(item) && Boolean(getRow(item.logical_key)?.pending),
      applyRecords(state, items) {
        const next = { ...state }
        for (const item of items.filter(isOwn)) {
          const known = getRow(item.logical_key)?.reading
          const reading = JSON.stringify(known) === JSON.stringify(item.payload) ? known : item.payload
          rows.set(rowKey(workspace, item.logical_key), { workspace, reading, pending: false })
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
          .filter((row) => row.workspace === workspace && row.pending !== PENDING_CREATE && !present.has(row.reading.id))
          .map((row) => row.reading.id)
      },
      dropRemoteDeleted(state, keys) {
        const next = { ...state }
        for (const key of keys) {
          forgetReading(key)
          delete next[key]
        }
        return next
      },
      onNotFound(key) {
        forgetReading(key)
        delete index[key]
        persist()
        return true
      },
      onConflict: (_key, local, server) => JSON.stringify(local) === JSON.stringify(server.payload) ? { done: true } : { payload: local },
      onChange: publish,
    },
  })

  function save(readings, pending = PENDING_CREATE) {
    if (!readings.length || !readings.every(validReading)) return false
    for (const reading of readings) rows.set(rowKey(workspace, reading.id), { workspace, reading, pending })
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
      missingCorrection = false
      sync.setWorkspace(id)
    },
    save,
    correct(id, value, readAt) {
      const row = getRow(id)
      if (!row) {
        missingCorrection = true
        publish()
        return false
      }
      const pending = row.pending === PENDING_CREATE ? PENDING_CREATE : PENDING_CORRECTION
      return save([correctedReading(row.reading, value, readAt)], pending)
    },
    refresh: () => sync.refresh({ full: true }),
    tick: sync.tick,
    flush: sync.flush,
    dispose: sync.dispose,
  }
}
