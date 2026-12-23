export const WINDOWS = Object.freeze(['5h', '7d'])

const HOUR_MS = 60 * 60 * 1000
export const MAX_AGE = Object.freeze({ '5h': 5 * HOUR_MS, '7d': 12 * HOUR_MS })
const DIAGNOSTIC_STATUSES = new Set(['missing', 'invalid', 'stale', 'expired', 'unknown_reset'])

export function utcInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) return null
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return null
  const instant = new Date(time).toISOString()
  return instant.slice(0, 19) === value.slice(0, 19) ? instant : null
}

function isPercentage(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100
}

export function isPercentageQuota(quota) {
  return quota?.type === 'consumed_pct' || quota?.type === 'remaining_pct'
}

export function toQuotaValue(quota, usedPct) {
  if (!isPercentageQuota(quota) || !isPercentage(usedPct)) return null
  return quota.type === 'remaining_pct' ? 100 - usedPct : usedPct
}

export function normalizeObservation(window, observation, now) {
  const observedAt = utcInstant(observation?.observedAt)
  const resetAt = utcInstant(observation?.resetAt)
  const times = {
    ...(observedAt && { observedAt }),
    ...(resetAt && { resetAt }),
  }
  if (!observation) return { window, status: 'missing' }
  if (DIAGNOSTIC_STATUSES.has(observation.status)) return { window, status: observation.status, ...times }
  const age = Number(now) - Date.parse(observedAt)
  let status = 'usable'
  if (!isPercentage(observation.usedPct) || !observedAt || age < 0 || !Number.isFinite(age) || !Object.hasOwn(MAX_AGE, window)) status = 'invalid'
  else if (!resetAt) status = 'unknown_reset'
  else if (Date.parse(resetAt) <= Number(now)) status = 'expired'
  else if (age > MAX_AGE[window]) status = 'stale'
  return { window, status, ...times, ...(status === 'usable' && { usedPct: observation.usedPct }) }
}

export function validateBinding(provider, binding, sources = []) {
  const targets = {}
  const issues = {}
  if (!provider || provider.status === 'removed') return { status: 'provider_missing', targets, issues }
  if (!binding?.sourceId) return { status: 'unbound', targets, issues }
  if (sources.filter(({ id }) => id === binding.sourceId).length !== 1) return { status: 'source_missing', targets, issues }

  const mapped = WINDOWS.map((window) => binding.windows?.[window] ?? null)
  for (const [index, window] of WINDOWS.entries()) {
    const id = mapped[index]
    if (id === null || id === '') continue
    const quotas = provider.quotas.filter((quota) => quota.id === id)
    if (mapped[1 - index] === id) issues[window] = 'duplicate_target'
    else if (quotas.length !== 1) issues[window] = 'quota_missing'
    else if (!isPercentageQuota(quotas[0])) issues[window] = 'incompatible_quota'
    else targets[window] = quotas[0]
  }
  return {
    status: Object.keys(issues).length ? 'invalid_mapping' : Object.keys(targets).length ? 'valid' : 'no_targets',
    targets,
    issues,
  }
}
