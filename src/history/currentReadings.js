import { getConsumedPct, quotaResetKey, quotaTimeKey } from '../utils.js'
import { validReading } from './readings.js'

function latestReadings(readings) {
  const latest = new Map()
  for (const reading of readings) {
    if (!validReading(reading)) continue
    const key = JSON.stringify([reading.providerId, reading.quotaId, reading.type, reading.currency ?? null])
    const previous = latest.get(key)
    const time = Date.parse(reading.readAt)
    // Match the pace graph's ordering when two percentage readings share an instant.
    if (!previous || time > Date.parse(previous.readAt) ||
      (time === Date.parse(previous.readAt) && getConsumedPct(reading, reading.value) > getConsumedPct(previous, previous.value))) {
      latest.set(key, reading)
    }
  }
  return latest
}

export function currentReadings(state, providers, history, now) {
  const latest = latestReadings(history.filter(({ readAt }) => Date.parse(readAt) <= Number(now)))
  let next = state
  for (const provider of providers) {
    const live = state[provider.id]
    for (const quota of provider.quotas) {
      // An unread or cleared field must stay empty even if its old history survives.
      if (!Number.isFinite(live?.[quota.id])) continue
      const reading = latest.get(JSON.stringify([provider.id, quota.id, quota.type, quota.currency ?? null]))
      const stampKey = quotaTimeKey(quota.id)
      const resetKey = quotaResetKey(quota.id)
      const liveTime = Date.parse(live[stampKey])
      if (!reading || Date.parse(reading.readAt) < liveTime) continue
      if (reading.value === live[quota.id] && reading.readAt === live[stampKey] && reading.resetAt === live[resetKey]) continue
      if (next === state) next = { ...state }
      if (next[provider.id] === live) next[provider.id] = { ...live }
      next[provider.id][quota.id] = reading.value
      next[provider.id][stampKey] = reading.readAt
      if (reading.resetAt) next[provider.id][resetKey] = reading.resetAt
      else delete next[provider.id][resetKey]
    }
  }
  return next
}

// A live reading may arrive before its history record. Include it in the pace chart
// while it is missing, without adding an editable entry to the historical log.
export function readingsForPace(provider, state, history, now = new Date()) {
  const latest = latestReadings(history.filter(({ readAt }) => Date.parse(readAt) <= Number(now)))
  const livePoints = provider.quotas.flatMap((quota) => {
    const resetAt = state[quotaResetKey(quota.id)]
    const reading = {
      id: `quota-reading:live-${quota.id}`,
      providerId: provider.id,
      quotaId: quota.id,
      label: quota.label,
      type: quota.type,
      currency: quota.currency ?? null,
      value: state[quota.id],
      readAt: state[quotaTimeKey(quota.id)],
      ...(resetAt && { resetAt }),
    }
    const previous = latest.get(JSON.stringify([provider.id, quota.id, quota.type, reading.currency]))
    if (!validReading(reading) || (previous && Date.parse(previous.readAt) >= Date.parse(reading.readAt))) return []
    return [reading]
  })
  return livePoints.length ? [...history, ...livePoints] : history
}
