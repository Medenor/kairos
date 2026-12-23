import { normalizeObservation, WINDOWS } from '../src/localImport/model.js'

const FAILURES = new Set(['missing', 'unreadable', 'incompatible', 'no_snapshot', 'scan_limited'])

const readOrca = async (source, options) => (await import('./adapters/orca.js')).readOrca(source, options)

const defaultAdapters = {
  'orca-claude': readOrca,
  'orca-codex': readOrca,
  codex: async (source, options) => (await import('./adapters/codex.js')).readCodex(source, options),
  claude: async (source, options) => (await import('./adapters/claude.js')).readClaude(source, options),
}

export function createReader(sources, { adapters = defaultAdapters, now = Date.now } = {}) {
  const sourcesById = new Map(sources.map(source => [source.id, source]))
  let busy = false

  return {
    hasSource: sourceId => sourcesById.has(sourceId),
    async read(sourceId, requestSignal) {
      if (busy) return null
      busy = true

      const observedNow = now()
      const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(2500)])
      const envelope = { schemaVersion: 1, sourceId, scope: 'complete' }
      const fallback = () => signal.aborted
        ? { ...envelope, scope: 'limited', reason: 'scan_limited' }
        : { ...envelope, reason: 'unreadable' }

      // Keep the reader reserved until the adapter has stopped, even if the request times out.
      const operation = Promise.resolve().then(async () => {
        signal.throwIfAborted()
        const source = sourcesById.get(sourceId)
        const adapter = Object.hasOwn(adapters, source.kind) ? adapters[source.kind] : null
        const result = await adapter?.(source, { now: observedNow, signal })
        const scope = result?.scope === 'limited' ? 'limited' : 'complete'
        if (result?.windows) {
          const windows = Object.fromEntries(WINDOWS.map(window => [
            window, normalizeObservation(window, result.windows[window], observedNow),
          ]))
          return { ...envelope, scope, windows }
        }
        const reason = FAILURES.has(result?.reason) ? result.reason : 'incompatible'
        return { ...envelope, scope, reason }
      }).catch(fallback).finally(() => { busy = false })

      let onAbort
      const aborted = new Promise(resolve => {
        onAbort = () => resolve(fallback())
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        return await Promise.race([operation, aborted])
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
    },
  }
}
