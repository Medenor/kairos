// Test fixture: an in-memory stand-in for the shared-state service, for the sync tests (feature 010).
// It wraps the runner's fake records API (versions, VERSION_CONFLICT, DUPLICATE_LOGICAL_KEY, a default
// workspace lookup, `setOffline`, `failNext`) and adds helpers that speak the dashboard's records:
// provider definitions, live quota state, reading rows and source status.
import { start } from '../../runner/fixtures/fake-api.js'
import { providerKey } from '../../src/providers/records.js'
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'

export async function startFakeService(options = {}) {
  const api = await start(options)
  const quotaValue = (providerId, quotaId) => api.find(`${providerId}:${quotaId}`, 'quota_state')?.payload?.value
  return {
    ...api,
    seedProvider: (provider) => api.seed(providerKey(provider.id), provider),
    // A value entered by hand, as the dashboard stores it: live state records and one reading row.
    seedManual(provider, quotaId, value, readAt, resetAt = null) {
      const quota = provider.quotas.find(({ id }) => id === quotaId)
      api.seed(`${provider.id}:${quotaId}`, { value }, 'quota_state')
      api.seed(`${provider.id}:${quotaTimeKey(quotaId)}`, { value: readAt }, 'quota_state')
      if (resetAt) api.seed(`${provider.id}:${quotaResetKey(quotaId)}`, { value: resetAt }, 'quota_state')
      const id = `quota-reading:manual-${quotaId}-${Date.parse(readAt)}`
      api.seed(id, {
        id, providerId: provider.id, quotaId, label: quota.label, type: quota.type, currency: null,
        value, readAt, ...(resetAt && { resetAt }),
      }, 'snapshot')
    },
    quotaValue,
    quotaStamp: (providerId, quotaId) => api.find(`${providerId}:${quotaTimeKey(quotaId)}`, 'quota_state')?.payload?.value,
    quotaReset: (providerId, quotaId) => api.find(`${providerId}:${quotaResetKey(quotaId)}`, 'quota_state')?.payload?.value,
    readingRows: () => [...api.records.values()]
      .filter((record) => !record.deleted_at && record.record_type === 'snapshot' && record.logical_key.startsWith('quota-reading:'))
      .map((record) => structuredClone(record.payload)),
    statusRecord: (kind) => api.find(`quota-sync-status:${kind}`, 'routing_config'),
    writes: () => api.requests.filter(({ method }) => method !== 'GET'),
  }
}
