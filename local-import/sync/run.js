// Read every mapped source, select one eligible observation per quota, then report the window outcomes.
import { classifyError } from './apiClient.js'
import { SYNC_SOURCES, statusKey } from '../../src/localImport/syncRules.js'
import { mappingIssues } from './config.js'
import { loadWorld, mappedWindows, outranksPlan, planWindow, recordKey } from './plan.js'
import { writeWindow } from './write.js'

export const MAX_ATTEMPTS = 3
const READ_TIMEOUT_MS = 5000
const READER_PROBLEMS = new Set(['missing', 'unreadable', 'incompatible', 'no_snapshot', 'scan_limited'])
// An outcome that confirms the dashboard already holds a reading at least as new as the observation.
const CONFIRMED_SKIPS = new Set(['duplicate', 'newer_saved', 'lower_than_saved'])
const isConfirmed = ({ outcome, reason }) => outcome === 'written' || outcome === 'would_write'
  || (outcome === 'skipped' && CONFIRMED_SKIPS.has(reason))

const backendReason = (error) => {
  const kind = classifyError(error)
  return kind === 'rejected' ? 'backend_rejected' : 'backend_unreachable'
}
const isBackendFailure = (error) => ['network', 'timeout', 'rejected', 'http', 'not_found'].includes(classifyError(error))

async function syncWindow(client, world, loadFresh, entry, dryRun) {
  let current = world
  let plan = entry.plan
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (!plan.decision.write) return { plan, outcome: 'skipped', reason: plan.decision.reason }
    if (dryRun) return { plan, outcome: 'would_write' }
    try {
      await writeWindow(client, current, plan)
      return { plan, outcome: 'written', ...(plan.decision.repair && { reason: 'repaired' }) }
    } catch (error) {
      // A duplicate here is a live-state record another writer just created: decide again, never overwrite it.
      if (!['conflict', 'duplicate'].includes(classifyError(error))) throw error
      current = await loadFresh()
      plan = planWindow(current, entry.request)
    }
  }
  // Another device keeps changing the record: leave it as it is. The next run decides again.
  return { plan, outcome: 'skipped', reason: plan.decision.write ? 'conflict' : plan.decision.reason }
}

function summarize(sourceId, kind, scope, results) {
  const windows = results.map(({ plan, outcome, reason }) => ({
    window: plan.window, quotaId: plan.quotaId, outcome, ...(reason && { reason }),
    ...(plan.candidate.observedAt && { observedAt: plan.candidate.observedAt }),
  }))
  const confirmed = results.filter(result => result.confirmed || isConfirmed(result))
  const lastObservedAt = confirmed.map(({ plan }) => plan.candidate.observedAt).filter(Boolean).sort().at(-1) ?? null
  // One broken target is enough to report the mapping, even when the other window was written.
  const problem = windows.find(({ outcome, reason }) => outcome === 'problem' || reason === 'mapping_broken')
  if (problem) {
    return { sourceId, kind, scope, outcome: 'problem', reason: problem.reason, ...(lastObservedAt && { lastObservedAt }), windows }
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
  const staged = []
  const winners = new Map()
  const issues = mappingIssues(config, sources)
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
      staged.push({ sourceId, kind: mapping.kind ?? null, scope: 'complete', outcome: 'problem', reason: 'mapping_broken', windows: [] })
      continue
    }
    const base = { sourceId, kind: source.kind }
    const invalid = issues.get(sourceId)
    const windows = mappedWindows(mapping)
    if (windows.length > 0 && windows.every(window => invalid[window])) {
      staged.push({ ...base, scope: 'complete', outcome: 'problem', reason: 'mapping_broken',
        windows: windows.map(window => ({ window, quotaId: mapping.windows[window], outcome: 'skipped', reason: 'mapping_broken' })) })
      continue
    }
    const envelope = await reader.read(sourceId, AbortSignal.timeout(READ_TIMEOUT_MS))
    if (!envelope || envelope.reason || !envelope.windows) {
      const reason = envelope?.reason
      staged.push({ ...base, scope: envelope?.scope ?? 'complete', outcome: 'problem', reason: READER_PROBLEMS.has(reason) ? reason : 'unreadable', windows: [] })
      continue
    }
    if (worldProblem) {
      staged.push({ ...base, scope: envelope.scope, outcome: 'problem', reason: worldProblem, windows: [] })
      continue
    }

    const requests = windows.map(window => {
      const request = {
        kind: source.kind, providerId: mapping.providerId, window, quotaId: mapping.windows[window],
        observation: envelope.windows[window],
      }
      const plan = planWindow(world, request)
      if (invalid[window]) plan.decision = { write: false, reason: 'mapping_broken' }
      const target = `${request.providerId}:${request.quotaId}`
      const entry = { request, plan, target }
      if (plan.decision.write && outranksPlan(plan, winners.get(target)?.plan)) winners.set(target, entry)
      return entry
    })
    staged.push({ ...base, scope: envelope.scope, requests })
  }

  for (const entry of winners.values()) {
    try {
      entry.result = await syncWindow(client, world, loadFresh, entry, dryRun)
    } catch (error) {
      if (!isBackendFailure(error)) throw error
      entry.result = { plan: entry.plan, outcome: 'problem', reason: backendReason(error) }
    }
  }

  const results = staged.map(({ requests, ...source }) => {
    if (!requests) return source
    const done = requests.map(({ plan, target, result }) => {
      if (result) return result
      if (!plan.decision.write) return { plan, outcome: 'skipped', reason: plan.decision.reason }
      const winner = winners.get(target).result
      return { plan, outcome: 'skipped', reason: 'superseded', confirmed: isConfirmed(winner) }
    })
    return summarize(source.sourceId, source.kind, source.scope, done)
  })
  const statusRecords = world
    ? Object.fromEntries(SYNC_SOURCES.map((kind) => [kind, world.index.get(recordKey('routing_config', statusKey(kind))) ?? null]))
    : null
  return { dryRun, sources: results, statusRecords }
}
