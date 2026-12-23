// One refresh of the sync (feature 010): read each mapped source with the 009 reader, decide per window
// with the shared rules, write what is allowed and report one result per source.
import { classifyError } from './apiClient.js'
import { SYNC_SOURCES, statusKey } from '../../src/localImport/syncRules.js'
import { loadWorld, mappedWindows, planWindow, recordKey } from './plan.js'
import { writeWindow } from './write.js'

export const MAX_ATTEMPTS = 3
const READ_TIMEOUT_MS = 5000
const READER_PROBLEMS = new Set(['missing', 'unreadable', 'incompatible', 'no_snapshot', 'scan_limited'])
// An outcome that confirms the dashboard already holds a reading at least as new as the observation.
const CONFIRMED_SKIPS = new Set(['duplicate', 'newer_saved'])

const backendReason = (error) => {
  const kind = classifyError(error)
  return kind === 'rejected' ? 'backend_rejected' : 'backend_unreachable'
}
const isBackendFailure = (error) => ['network', 'timeout', 'rejected', 'http', 'not_found'].includes(classifyError(error))

async function syncWindow(client, world, loadFresh, request, { dryRun }) {
  let current = world
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const plan = planWindow(current, request)
    if (!plan.decision.write) return { plan, outcome: 'skipped', reason: plan.decision.reason }
    if (dryRun) return { plan, outcome: 'would_write' }
    try {
      await writeWindow(client, current, plan)
      return { plan, outcome: 'written', ...(plan.decision.repair && { reason: 'repaired' }) }
    } catch (error) {
      // A duplicate here is a live-state record another writer just created: decide again, never overwrite it.
      if (!['conflict', 'duplicate'].includes(classifyError(error))) throw error
      current = await loadFresh()
    }
  }
  // Another device keeps changing the record: leave it as it is. The next run decides again.
  return { plan: planWindow(current, request), outcome: 'skipped', reason: 'conflict' }
}

function summarize(sourceId, kind, scope, results) {
  const windows = results.map(({ plan, outcome, reason }) => ({
    window: plan.window, quotaId: plan.quotaId, outcome, ...(reason && { reason }),
    ...(plan.candidate.observedAt && { observedAt: plan.candidate.observedAt }),
  }))
  const confirmed = windows.filter(({ outcome, reason }) => outcome === 'written' || outcome === 'would_write'
    || (outcome === 'skipped' && CONFIRMED_SKIPS.has(reason)))
  const lastObservedAt = confirmed.map(({ observedAt }) => observedAt).filter(Boolean).sort().at(-1) ?? null
  // One broken target is enough to report the mapping, even when the other window was written.
  if (windows.some(({ reason }) => reason === 'mapping_broken')) {
    return { sourceId, kind, scope, outcome: 'problem', reason: 'mapping_broken', ...(lastObservedAt && { lastObservedAt }), windows }
  }
  if (confirmed.length > 0) return { sourceId, kind, scope, outcome: 'ok', lastObservedAt, windows }
  return { sourceId, kind, scope, outcome: 'skipped', reason: windows.find(({ reason }) => reason)?.reason ?? 'missing', windows }
}

/**
 * runSync({ config, sources, reader, client, now, dryRun })
 *   config   validated sync config; sources the 009 presets; reader a 009 reader; client a sync API client.
 * Returns { dryRun, sources: [{ sourceId, kind, scope, outcome: 'ok' | 'skipped' | 'problem', reason?, windows,
 * lastObservedAt? }], statusRecords }. `statusRecords` holds the stored status record of each kind (or null),
 * and is null itself when the service could not be read. A source problem is a result, never a thrown error.
 */
export async function runSync({ config, sources, reader, client, now = Date.now(), dryRun = false }) {
  const clock = typeof now === 'function' ? now : () => now
  const results = []
  let world = null
  let worldProblem = null
  try {
    world = await loadWorld(client, clock())
  } catch (error) {
    if (!isBackendFailure(error)) throw error
    worldProblem = backendReason(error)
  }
  const loadFresh = () => loadWorld(client, clock())

  for (const [sourceId, mapping] of Object.entries(config.mappings)) {
    const source = sources.find(({ id }) => id === sourceId)
    if (!source) {
      results.push({ sourceId, kind: mapping.kind ?? null, scope: 'complete', outcome: 'problem', reason: 'mapping_broken', windows: [] })
      continue
    }
    const base = { sourceId, kind: source.kind }
    const envelope = await reader.read(sourceId, AbortSignal.timeout(READ_TIMEOUT_MS))
    if (!envelope || envelope.reason || !envelope.windows) {
      const reason = envelope?.reason
      results.push({ ...base, scope: envelope?.scope ?? 'complete', outcome: 'problem', reason: READER_PROBLEMS.has(reason) ? reason : 'unreadable', windows: [] })
      continue
    }
    if (worldProblem) {
      results.push({ ...base, scope: envelope.scope, outcome: 'problem', reason: worldProblem, windows: [] })
      continue
    }

    const done = []
    let failure = null
    for (const window of mappedWindows(mapping)) {
      try {
        done.push(await syncWindow(client, world, loadFresh, {
          kind: source.kind, providerId: mapping.providerId, window, quotaId: mapping.windows[window],
          observation: envelope.windows[window],
        }, { dryRun }))
      } catch (error) {
        if (!isBackendFailure(error)) throw error
        failure = backendReason(error)
        break
      }
    }
    results.push(failure
      ? { ...base, scope: envelope.scope, outcome: 'problem', reason: failure, windows: [] }
      : summarize(sourceId, source.kind, envelope.scope, done))
  }
  const statusRecords = world
    ? Object.fromEntries(SYNC_SOURCES.map((kind) => [kind, world.index.get(recordKey('routing_config', statusKey(kind))) ?? null]))
    : null
  return { dryRun, sources: results, statusRecords }
}
