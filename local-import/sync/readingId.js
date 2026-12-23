// Deterministic id of a synced reading row, so a retry or a second run recreates the same key and the
// service answers DUPLICATE_LOGICAL_KEY instead of storing a copy (feature 010, research R3).
import { createHash } from 'node:crypto'

export function readingId(providerId, quotaId, source, observedAt) {
  const digest = createHash('sha256').update(JSON.stringify([providerId, quotaId, source, observedAt])).digest('hex')
  return `quota-reading:sync-${digest.slice(0, 16)}`
}
