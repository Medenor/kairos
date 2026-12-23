// Write half of a sync run (feature 010). It writes exactly the records the contract lists for a mapped
// quota: the reading row, then the value, the reset instant and the reading stamp. The stamp goes last so a
// half-written update looks old, never fresh. It never touches any other record.
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'
import { classifyError } from './apiClient.js'
import { readingId } from './readingId.js'
import { recordKey } from './plan.js'

// Create or update one quota_state record. Skips the write when the stored value already matches.
async function upsertState(client, world, logicalKey, value) {
  const existing = world.index.get(recordKey('quota_state', logicalKey))
  if (existing) {
    if (existing.payload?.value === value) return
    await client.update(existing, { value })
    return
  }
  await client.create('quota_state', logicalKey, { value })
}

/** Reading row payload of a candidate, shaped like a manual entry's row plus `source`. */
export function readingRow(plan) {
  const { provider, quota, candidate } = plan
  return {
    id: readingId(provider.id, quota.id, candidate.source, candidate.observedAt),
    providerId: provider.id,
    quotaId: quota.id,
    label: quota.label,
    type: quota.type,
    currency: null,
    value: candidate.value,
    readAt: candidate.observedAt,
    resetAt: candidate.resetAt,
    source: candidate.source,
    window: plan.window,
  }
}

/**
 * Write one planned window. A VERSION_CONFLICT, or a live-state record created by someone else first, is not
 * handled here: it reaches the caller, which reloads, decides again and retries. A reading row that already
 * exists is a success, not an error.
 */
export async function writeWindow(client, world, plan) {
  const row = readingRow(plan)
  try {
    await client.create('snapshot', row.id, row)
  } catch (error) {
    if (classifyError(error) !== 'duplicate') throw error
  }
  const { provider, quota, candidate } = plan
  await upsertState(client, world, `${provider.id}:${quota.id}`, candidate.value)
  await upsertState(client, world, `${provider.id}:${quotaResetKey(quota.id)}`, candidate.resetAt)
  await upsertState(client, world, `${provider.id}:${quotaTimeKey(quota.id)}`, candidate.observedAt)
}
