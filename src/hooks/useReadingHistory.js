import { useEffect, useState, useSyncExternalStore } from 'react'
import { createReadingStore } from '../history/readingStore'
import { READING_PREFIX, readingsFromWrites } from '../history/readings'
import { makeUuid } from '../surplus/store'
import { createRecord, syncPull, updateRecord } from '../services/sharedStateApi'

const api = { createRecord, syncPull, updateRecord }

function browserStorage() {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function useReadingHistory(workspaceId) {
  const [store] = useState(() => createReadingStore({ storage: browserStorage(), api }))
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)

  useEffect(() => {
    store.setWorkspace(workspaceId)
    if (!workspaceId) return undefined
    const timer = setInterval(store.tick, 3000)
    window.addEventListener('pagehide', store.flush)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pagehide', store.flush)
    }
  }, [store, workspaceId])

  useEffect(() => () => store.dispose(), [store])

  return {
    ...snapshot,
    capture(provider, writes) {
      if (!provider) return
      store.save(readingsFromWrites(provider, writes).map((reading) => ({
        ...reading, id: READING_PREFIX + makeUuid(globalThis.crypto),
      })))
    },
    correct: store.correct,
    refresh: store.refresh,
  }
}
