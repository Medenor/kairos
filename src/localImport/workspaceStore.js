import { emptyCatalogue } from '../providers/records.js'
import { removedProviders, toRuntimeServices } from '../providers/runtime.js'
import { currentReadings } from '../history/currentReadings.js'
import { READING_PREFIX, readingsFromWrites } from '../history/readings.js'
import { applyProviderStateEffects, readingWrites, stateWrite } from '../providers/stateEffects.js'
import { LOCAL_WORKSPACE_ID, applyQuotaUpdate, buildDefaultState, confirmQuotas, recordCurrentWeek } from '../stateTransitions.js'
import { quotaResetKey, RESET_DATE_KEY } from '../utils.js'

const STORE = 'workspace'
const KEY = 'local'
export const WORKSPACE_DB = 'kairos-local-quota'
const EMPTY = { revision: 0, catalogue: emptyCatalogue(), state: {}, bindings: {}, readings: [], weeklyHistory: [] }

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WORKSPACE_DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Workspace upgrade is blocked'))
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
  })
}

function transaction(db, update) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, update ? 'readwrite' : 'readonly')
    const records = tx.objectStore(STORE)
    const request = records.get(KEY)
    let change
    let failure
    let saved = false
    request.onsuccess = () => {
      try {
        const current = request.result ?? EMPTY
        change = update ? update(current) : { next: current }
        if (change.next !== current) {
          change.next = { ...change.next, revision: current.revision + 1 }
          records.put(change.next, KEY)
          saved = true
        }
      } catch (error) {
        failure = error
        tx.abort()
      }
    }
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Workspace transaction aborted'))
    tx.oncomplete = () => resolve({ ...change, saved })
  })
}

function withWeeklySnapshot(workspace, time) {
  const { catalogue, state, weeklyHistory } = workspace
  const history = recordCurrentWeek(weeklyHistory, {
    workspaceId: LOCAL_WORKSPACE_ID, state, providers: toRuntimeServices(catalogue),
    removed: removedProviders(catalogue), now: time,
  })
  return history === weeklyHistory ? workspace : { ...workspace, weeklyHistory: history }
}

export function createWorkspaceStore({ indexedDB, channel, now = () => new Date() }) {
  const listeners = new Set()
  let snapshot = { ...EMPTY, loading: true, storageOk: true }
  let database

  function publish(next, storageOk) {
    if (next.revision < snapshot.revision) return
    if (next.revision === snapshot.revision && !snapshot.loading && snapshot.storageOk === storageOk) return
    snapshot = { ...next, loading: false, storageOk }
    for (const listener of listeners) listener()
  }

  async function run(update) {
    try {
      database ??= openDatabase(indexedDB).catch((error) => {
        database = undefined
        throw error
      })
      const { next, result, saved } = await transaction(await database, update)
      publish(next, true)
      if (saved) {
        try {
          channel?.postMessage(next.revision)
        } catch {
          // Other tabs can still refresh from IndexedDB when focused.
        }
      }
      return result
    } catch (error) {
      publish(snapshot, false)
      throw error
    }
  }

  const refresh = () => run().catch(() => {})
  if (channel) channel.onmessage = refresh

  function write(update) {
    return run((current) => {
      const time = now()
      const change = update(current, time)
      if (change.next === current) return change
      return { ...change, next: withWeeklySnapshot(change.next, time) }
    })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh,
    checkpoint: () => run((current) => ({ next: withWeeklySnapshot(current, now()) })).catch(() => {}),
    write,
  }
}

function appendWrites(current, provider, writes) {
  const rows = readingsFromWrites(provider, writes).map((row) => ({
    ...row, id: READING_PREFIX + globalThis.crypto.randomUUID(),
  }))
  return rows.length ? [...current.readings, ...rows] : current.readings
}

export function changeCatalogue(current, now, action, args) {
  const providers = toRuntimeServices(current.catalogue)
  const state = currentReadings(current.state, providers, current.readings, now)
  const result = action({ catalogue: current.catalogue, ...args, state, now })
  if (!result.ok) return { next: current, result }
  // Reducers use effective readings for decisions. Only their explicit writes belong in live state.
  const { catalogue, effects } = result
  const provider = catalogue.providers[effects?.providerId]
  const writes = effects?.stateWrites ?? []
  const readings = provider ? appendWrites(current, provider, writes) : current.readings
  const nextState = applyProviderStateEffects(current.state, effects)
  return { next: { ...current, catalogue, state: nextState, readings }, result }
}

export function updateManualQuota(current, now, providerId, quotaId, value) {
  const provider = current.catalogue.providers[providerId]
  if (provider?.status !== 'active') return { next: current }
  const quota = provider.quotas.find(({ id }) => id === quotaId)
  if (quotaId !== RESET_DATE_KEY && (!quota || !Number.isFinite(value) || value < 0 ||
    (quota.type !== 'currency' && value > 100))) return { next: current }
  return {
    next: {
      ...current,
      state: applyQuotaUpdate(current.state, providerId, quotaId, value, now),
      readings: quota ? appendWrites(current, provider, readingWrites(providerId, quotaId, value, now)) : current.readings,
    },
  }
}

export function confirmManualQuotas(current, now, providerId) {
  const providers = toRuntimeServices(current.catalogue)
  const provider = providers.find(({ id }) => id === providerId)
  if (!provider) return { next: current }
  const effective = currentReadings(current.state, providers, current.readings, now)
  const confirmed = confirmQuotas(effective, providerId, now, providers)[providerId]
  const writes = provider.quotas.flatMap(({ id }) => Number.isFinite(confirmed[id])
    ? [...readingWrites(providerId, id, confirmed[id], now), stateWrite(providerId, quotaResetKey(id), confirmed[quotaResetKey(id)])]
    : [])
  return {
    next: {
      ...current, state: { ...current.state, [providerId]: confirmed },
      readings: appendWrites(current, provider, writes),
    },
  }
}

export function resetWorkspaceQuotas(current) {
  return { next: { ...current, state: { ...current.state, ...buildDefaultState(toRuntimeServices(current.catalogue)) } } }
}
