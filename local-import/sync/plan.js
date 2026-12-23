// Planning half of a sync run (feature 010): load the dashboard's records, then decide per mapped window
// whether the observation may replace what the dashboard shows. Nothing here writes.
import { applyCatalogueRecords, emptyCatalogue } from '../../src/providers/records.js'
import { applyServerRecords } from '../../src/stateTransitions.js'
import { currentReadings } from '../../src/history/currentReadings.js'
import { READING_PREFIX, validReading } from '../../src/history/readings.js'
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'
import { WINDOWS } from '../../src/localImport/model.js'
import { decideWrite, isOrcaSource, toCandidate } from '../../src/localImport/syncRules.js'
import { readingId } from './readingId.js'

export const recordKey = (recordType, logicalKey) => `${recordType}\u0000${logicalKey}`

/** One read of everything a decision needs: catalogue, live state, reading rows, and the record index. */
export async function loadWorld(client, now) {
  const records = await client.list()
  const catalogue = applyCatalogueRecords(emptyCatalogue(), records)
  // In the dashboard's order, so a list built from it reads as the dashboard does.
  const ranked = [...catalogue.order, ...Object.keys(catalogue.providers).filter((id) => !catalogue.order.includes(id))]
  const providers = ranked.map((id) => catalogue.providers[id]).filter((provider) => provider?.status === 'active')
  const { state } = applyServerRecords({ state: {}, recordIndex: {}, weeklyHistory: [], historyIndex: {} }, records, { now: new Date(now) })
  const readings = records
    .filter((record) => record.record_type === 'snapshot' && record.logical_key?.startsWith(READING_PREFIX))
    .map((record) => record.payload)
    .filter(validReading)
  const index = new Map(records.map((record) => [recordKey(record.record_type, record.logical_key), record]))
  return { providers, state, readings, index, now }
}

/** What the dashboard shows for a quota: live state overlaid with the newest reading row, or null. */
export function effectiveReading(world, provider, quota) {
  const live = currentReadings(world.state, [provider], world.readings, world.now)[provider.id]
  if (!Number.isFinite(live?.[quota.id])) return null
  return { readAt: live[quotaTimeKey(quota.id)], value: live[quota.id], resetAt: live[quotaResetKey(quota.id)] }
}

// The stored live state of a quota, without the history overlay.
export function storedState(world, provider, quota) {
  const live = world.state[provider.id]
  return { value: live?.[quota.id], readAt: live?.[quotaTimeKey(quota.id)], resetAt: live?.[quotaResetKey(quota.id)] }
}

/**
 * Plan one mapped window. Returns { window, provider, quota, quotaId, candidate, decision } where `decision`
 * is `{ write: true }` or `{ write: false, reason }`. A half-written earlier reading (its row exists, its
 * live records do not match) is completed rather than treated as a duplicate.
 */
export function planWindow(world, { kind, providerId, window, quotaId, observation }) {
  const provider = world.providers.find(({ id }) => id === providerId)
  const quota = provider?.quotas.find(({ id }) => id === quotaId)
  const candidate = toCandidate(observation, quota, kind)
  let decision = decideWrite(candidate, quota ? effectiveReading(world, provider, quota) : null, world.now)
  if (decision.reason === 'duplicate' && world.index.has(recordKey(
    'snapshot', readingId(provider.id, quota.id, kind, candidate.observedAt),
  ))) {
    const stored = storedState(world, provider, quota)
    if (stored.value !== candidate.value || stored.readAt !== candidate.observedAt || stored.resetAt !== candidate.resetAt) {
      decision = { write: true, repair: true }
    }
  }
  return { window, provider, quota, quotaId, candidate, decision }
}

export const mappedWindows = (mapping) => WINDOWS.filter((window) => mapping.windows[window])

/** Rank writeable plans for one target before any history or live record is written. */
export function outranksPlan(plan, previous) {
  if (!previous) return true
  const difference = Date.parse(plan.candidate.observedAt) - Date.parse(previous.candidate.observedAt)
  return difference > 0 || (difference === 0
    && !isOrcaSource(plan.candidate.source) && isOrcaSource(previous.candidate.source))
}
