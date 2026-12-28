import { getConsumedPct, quotaResetKey, quotaTimeKey } from '../utils.js'

export const READING_PREFIX = 'quota-reading:'
export const READINGS_STORAGE_KEY = 'kairos:quota-readings'
export const PENDING_CREATE = 'create'
export const PENDING_CORRECTION = 'correction'

// A reading row written by the automatic local sync carries the kind of source it came from. Anything else
// in `source` is ignored, so the row stays valid and is simply not attributed.
export const READING_SOURCES = Object.freeze(['codex', 'claude', 'orca-claude', 'orca-codex'])

export function readingSource(reading) {
  return READING_SOURCES.includes(reading?.source) ? reading.source : null
}

// A single ordering for history overlays and source badges.
export function isNewerReading(reading, previous) {
  if (!previous) return true
  const time = Date.parse(reading.readAt) - Date.parse(previous.readAt)
  if (time) return time > 0
  const consumption = getConsumedPct(reading, reading.value) - getConsumedPct(previous, previous.value)
  return consumption ? consumption > 0 : reading.id < previous.id
}

// Every open Claude Code session repeats the limits of its own last response, and the capture can only stamp
// them with the time it saw them. An idle session therefore reports an old, lower usage as if it were new.
// Usage cannot fall before its reset, so a lower Claude Code reading for the same exact reset is such a repeat.
export function isStaleRepeat(reading, previous) {
  return reading.source === 'claude' && Boolean(reading.resetAt && previous?.resetAt) &&
    Date.parse(reading.resetAt) === Date.parse(previous.resetAt) &&
    getConsumedPct(reading, reading.value) < getConsumedPct({ type: reading.type }, previous.value)
}

export function validReading(reading) {
  return Boolean(reading &&
    typeof reading.id === 'string' && /^quota-reading:[\w-]+$/.test(reading.id) &&
    typeof reading.providerId === 'string' && typeof reading.quotaId === 'string' &&
    typeof reading.label === 'string' && typeof reading.readAt === 'string' &&
    Number.isFinite(Date.parse(reading.readAt)) &&
    (reading.resetAt === undefined || (typeof reading.resetAt === 'string' && Number.isFinite(Date.parse(reading.resetAt)))) &&
    ['currency', 'remaining_pct', 'consumed_pct'].includes(reading.type) &&
    Number.isFinite(reading.value) && reading.value >= 0 &&
    (reading.type === 'currency' ? typeof reading.currency === 'string' : reading.value <= 100))
}

// The value and stamp must come from the same user action. Live shared state stores
// them in separate records that can arrive independently.
export function readingsFromWrites(provider, writes) {
  const values = new Map(writes.filter((write) => write.providerId === provider.id).map((write) => [write.key, write.value]))
  return provider.quotas.flatMap((quota) => {
    const value = values.get(quota.id)
    const readAt = values.get(quotaTimeKey(quota.id))
    const resetAt = values.get(quotaResetKey(quota.id))
    if (!Number.isFinite(value) || !readAt) return []
    return [{
      providerId: provider.id, quotaId: quota.id, label: quota.label, type: quota.type,
      currency: quota.currency ?? null, value, readAt, ...(resetAt && { resetAt }),
    }]
  })
}

export function correctedReading(reading, value, readAt) {
  const { resetAt: _resetAt, ...rest } = reading
  return { ...rest, value, readAt }
}

export function loadReadings(storage) {
  try {
    const rows = JSON.parse(storage?.getItem(READINGS_STORAGE_KEY) ?? '[]')
    if (!Array.isArray(rows)) return []
    return rows.filter((row) => typeof row?.workspace === 'string' && validReading(row.reading)).map((row) => {
      // Preview builds used a boolean. Only unscoped rows are known to have never synced.
      const pending = row.pending === true
        ? (row.workspace ? PENDING_CORRECTION : PENDING_CREATE)
        : row.pending
      return { ...row, pending }
    })
  } catch {
    return []
  }
}
