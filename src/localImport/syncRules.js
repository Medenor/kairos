// Pure rules of the automatic quota sync (feature 010). The agent that writes readings and the
// dashboard that shows them use the same functions, so they cannot disagree on conflicts or staleness.
// Nothing here reads the clock or the disk: `now` is always passed in.
import { READING_SOURCES, isNewerReading, isStaleRepeat, readingSource, validReading } from '../history/readings.js'
import { MAX_AGE, WINDOWS, isPercentageQuota, toQuotaValue, utcInstant } from './model.js'

export const SYNC_SOURCES = READING_SOURCES
export const SOURCE_NAMES = Object.freeze({
  codex: 'Codex', claude: 'Claude Code', 'orca-claude': 'Orca Claude', 'orca-codex': 'Orca Codex',
})
export const isOrcaSource = (kind) => kind === 'orca-claude' || kind === 'orca-codex'
export const readingSourceLabel = (kind) => isOrcaSource(kind) ? 'Orca' : SOURCE_NAMES[kind]
export const STATUS_KEY_PREFIX = 'quota-sync-status:'
export const STATUS_SCHEMA_VERSION = 1
export const MIN_HEARTBEAT_SECONDS = 900
export const SILENT_AFTER_HEARTBEATS = 3
export const PROBLEM_REASONS = Object.freeze([
  'missing', 'unreadable', 'incompatible', 'no_snapshot', 'scan_limited',
  'backend_unreachable', 'backend_rejected', 'mapping_broken',
])

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isPct = (value) => Number.isFinite(value) && value >= 0 && value <= 100

export const statusKey = (kind) => `${STATUS_KEY_PREFIX}${kind}`
export const isSyncSource = (value) => SYNC_SOURCES.includes(value)

/**
 * Turn one normalized window observation into a candidate write for a quota.
 * A window that is not usable, or a quota that is gone or no longer a percentage, keeps its reason in
 * `status` and carries no value: `decideWrite` reports it and nothing is written.
 */
export function toCandidate(window, quota, source) {
  const candidate = { source, quotaId: quota?.id, type: quota?.type }
  if (!quota || !isPercentageQuota(quota)) return { ...candidate, status: 'mapping_broken' }
  if (window?.status !== 'usable') {
    return { ...candidate, status: window?.status ?? 'missing', ...(window?.observedAt && { observedAt: window.observedAt }) }
  }
  return {
    ...candidate,
    status: 'usable',
    value: toQuotaValue(quota, window.usedPct),
    observedAt: window.observedAt,
    resetAt: window.resetAt,
  }
}

/**
 * Decide whether a candidate may replace the dashboard's effective reading of the quota.
 * `effective` is `{ readAt, value, resetAt? }` from the dashboard's own overlay, or null. Returns
 * `{ write: true }` or `{ write: false, reason }`. An observation is only ever written when it is
 * strictly newer than what the dashboard already shows, so a manual entry always wins over an older one.
 * A Claude Code reading must also not be lower than the saved one for the same reset (`isStaleRepeat`).
 */
export function decideWrite(candidate, effective, now) {
  if (candidate?.status !== 'usable') return { write: false, reason: candidate?.status ?? 'invalid' }
  const observed = utcInstant(candidate.observedAt)
  if (!observed || !isPct(candidate.value)) return { write: false, reason: 'invalid' }
  if (Number.isFinite(Number(now)) && Date.parse(observed) > Number(now)) return { write: false, reason: 'invalid' }
  if (candidate.resetAt === undefined || candidate.resetAt === null) return { write: false, reason: 'unknown_reset' }
  if (!utcInstant(candidate.resetAt)) return { write: false, reason: 'invalid' }

  const savedAt = Date.parse(effective?.readAt)
  if (!Number.isFinite(savedAt)) return { write: true }
  const observedAt = Date.parse(observed)
  if (observedAt === savedAt && effective.value === candidate.value
    && Date.parse(effective.resetAt) === Date.parse(candidate.resetAt)) {
    return { write: false, reason: 'duplicate' }
  }
  if (observedAt <= savedAt) return { write: false, reason: 'newer_saved' }
  if (isStaleRepeat(candidate, effective)) return { write: false, reason: 'lower_than_saved' }
  return { write: true }
}

function validTime(value) {
  return utcInstant(value) !== null
}

/** Whether a pulled `quota-sync-status:*` payload is well formed. An invalid one is ignored by readers. */
export function validStatus(status) {
  if (!isObject(status)) return false
  if (status.schemaVersion !== STATUS_SCHEMA_VERSION || !isSyncSource(status.kind)) return false
  if (!validTime(status.checkedAt)) return false
  for (const field of ['lastSuccessAt', 'lastObservedAt']) {
    if (status[field] !== null && !validTime(status[field])) return false
  }
  if (!Number.isInteger(status.heartbeatSeconds) || status.heartbeatSeconds < 60 || status.heartbeatSeconds > 86400) return false
  if (status.scope !== 'complete' && status.scope !== 'limited') return false
  if (status.problem === null) return true
  return isObject(status.problem) && PROBLEM_REASONS.includes(status.problem.reason) && validTime(status.problem.since)
}

/**
 * What the dashboard should say about one source: `ok`, `problem`, `silent` (the agent has not reported for
 * three heartbeat periods, which takes precedence because a recorded problem may be out of date) or `none`
 * (no usable status: show nothing). The age is never negative.
 */
export function sourceState(status, now) {
  if (!validStatus(status)) return { state: 'none' }
  const ageMs = Math.max(0, Number(now) - Date.parse(status.checkedAt))
  const silent = ageMs > SILENT_AFTER_HEARTBEATS * status.heartbeatSeconds * 1000
  return {
    state: silent ? 'silent' : status.problem ? 'problem' : 'ok',
    kind: status.kind,
    checkedAt: status.checkedAt,
    lastSuccessAt: status.lastSuccessAt,
    lastObservedAt: status.lastObservedAt,
    heartbeatSeconds: status.heartbeatSeconds,
    scope: status.scope,
    problem: status.problem,
    ageMs,
  }
}

/** The source of the effective history row of each quota, keyed by provider and quota. */
export function syncedSources(readings, provider, now = Infinity) {
  const newest = new Map()
  for (const reading of readings ?? []) {
    if (!validReading(reading) || Date.parse(reading.readAt) > Number(now)) continue
    if (provider) {
      const quota = provider.quotas.find(({ id }) => id === reading.quotaId)
      if (reading.providerId !== provider.id || quota?.type !== reading.type ||
          (quota.currency ?? null) !== (reading.currency ?? null)) continue
    }
    const key = `${reading.providerId}:${reading.quotaId}`
    if (isNewerReading(reading, newest.get(key))) newest.set(key, reading)
  }
  const result = new Map()
  for (const [key, reading] of newest) {
    const source = readingSource(reading)
    const { readAt, window } = reading
    if (source) result.set(key, { source, readAt, ...(WINDOWS.includes(window) && { window }) })
  }
  return result
}

/**
 * Whether a synced reading has passed the 009 freshness limit of its window. A row without a window uses
 * the longer limit, so it is never called old too early.
 */
export function isOldSync(sync, now) {
  return Number(now) - Date.parse(sync.readAt) > (MAX_AGE[sync.window] ?? MAX_AGE['7d'])
}

/** The names of the sources that are updating normally right now ("Codex and Claude Code"), or null. */
export function automaticSourcesLabel(statuses, now) {
  const healthy = SYNC_SOURCES.filter((kind) => sourceState(statuses?.[kind], now).state === 'ok')
  return healthy.length ? healthy.map((kind) => SOURCE_NAMES[kind]).join(' and ') : null
}

/**
 * Fold pulled records into the valid source statuses, `{ codex?: payload, claude?: payload }`. Any other record
 * is ignored. A deleted or invalid status record removes the entry, so a reader never shows a broken one.
 * Returns the same object when nothing changed.
 */
export function applyStatusRecords(base, items) {
  let next = base
  for (const item of items ?? []) {
    if (item?.record_type !== 'routing_config' || typeof item.logical_key !== 'string' || !item.logical_key.startsWith(STATUS_KEY_PREFIX)) continue
    const kind = item.logical_key.slice(STATUS_KEY_PREFIX.length)
    if (!isSyncSource(kind)) continue
    const usable = !item.deleted_at && validStatus(item.payload) && item.payload.kind === kind
    if (usable && next[kind] === item.payload) continue
    if (!usable && !(kind in next)) continue
    next = { ...next }
    if (usable) next[kind] = item.payload
    else delete next[kind]
  }
  return next
}
