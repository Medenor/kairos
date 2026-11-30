import { quotaTimeKey } from '../utils.js'

export const READING_PREFIX = 'quota-reading:'
export const READINGS_STORAGE_KEY = 'kairos:quota-readings'

export function validReading(reading) {
  return Boolean(reading &&
    typeof reading.id === 'string' && /^quota-reading:[\w-]+$/.test(reading.id) &&
    typeof reading.providerId === 'string' && typeof reading.quotaId === 'string' &&
    typeof reading.label === 'string' && typeof reading.readAt === 'string' &&
    Number.isFinite(Date.parse(reading.readAt)) &&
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
    if (!Number.isFinite(value) || !readAt) return []
    return [{
      providerId: provider.id, quotaId: quota.id, label: quota.label, type: quota.type,
      currency: quota.currency ?? null, value, readAt,
    }]
  })
}

export function loadReadings(storage) {
  try {
    const rows = JSON.parse(storage?.getItem(READINGS_STORAGE_KEY) ?? '[]')
    return Array.isArray(rows) ? rows.filter((row) => typeof row?.workspace === 'string' && validReading(row.reading)) : []
  } catch {
    return []
  }
}
