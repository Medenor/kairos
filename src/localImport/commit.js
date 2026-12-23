import { quotaEntry } from '../components/quotaEntry.js'
import { currentReadings } from '../history/currentReadings.js'
import { correctedReading, READING_PREFIX, readingsFromWrites, validReading } from '../history/readings.js'
import { readingWrites, stateWrite } from '../providers/stateEffects.js'
import { applyQuotaUpdate } from '../stateTransitions.js'
import { makeUuid } from '../surplus/store.js'
import { quotaResetKey, quotaTimeKey } from '../utils.js'
import { normalizeObservation, toQuotaValue, validateBinding, WINDOWS } from './model.js'

function instant(value) {
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function baselineOf(state, quotaId) {
  return {
    value: state?.[quotaId] ?? null,
    readAt: instant(state?.[quotaTimeKey(quotaId)]),
    resetAt: instant(state?.[quotaResetKey(quotaId)]),
  }
}

function sameBaseline(a, b) {
  return a.value === b.value && a.readAt === b.readAt && a.resetAt === b.resetAt
}

export function createImportDraft({ provider, binding, sources, snapshot, state, readings, now }) {
  const resolved = validateBinding(provider, binding, sources)
  const effective = currentReadings(state, [provider], readings, now)[provider.id]
  const fields = WINDOWS.map((window) => {
    const observation = normalizeObservation(window, snapshot.windows?.[window], now)
    const quota = resolved.targets[window]
    const converted = quota && observation.status === 'usable' ? toQuotaValue(quota, observation.usedPct) : null
    const value = converted === null ? null : String(converted)
    return {
      window,
      quotaId: binding?.windows?.[window] ?? null,
      type: quota?.type ?? null,
      label: quota?.label ?? null,
      observation,
      baseline: quota ? baselineOf(effective, quota.id) : null,
      value,
      initialValue: value,
      status: resolved.issues[window] ?? (quota || observation.status !== 'usable' ? observation.status : 'unmapped'),
    }
  })
  return { providerId: provider.id, binding: structuredClone(binding), scope: snapshot.scope, reason: snapshot.reason, fields }
}

function validateField(field, quota, effective, now) {
  if (!quota || quota.id !== field.quotaId || quota.type !== field.type) return { status: 'mapping_changed' }
  const baseline = baselineOf(effective, quota.id)
  if (!sameBaseline(field.baseline, baseline)) return { status: 'reading_changed' }

  const parsed = quotaEntry(String(field.value ?? ''), undefined, false)
  if (parsed.value === undefined) return { status: 'invalid_value' }
  if (parsed.value !== Number(field.initialValue)) return { value: parsed.value, readAt: now }

  const observation = normalizeObservation(field.window, field.observation, now)
  if (observation.status !== 'usable') return { status: observation.status }
  if (baseline.readAt !== null && Date.parse(observation.observedAt) <= baseline.readAt) return { status: 'not_newer' }
  return {
    value: toQuotaValue(quota, observation.usedPct),
    readAt: new Date(observation.observedAt),
    resetAt: observation.resetAt,
  }
}

export function commitImport(workspace, draft, { runtime, sources, now, makeId = () => makeUuid(globalThis.crypto) }) {
  const providerId = draft.providerId
  const provider = workspace.catalogue.providers[providerId]
  const binding = workspace.bindings[providerId]
  const resolved = validateBinding(provider, binding, sources)
  const sameSource = binding?.sourceId === draft.binding?.sourceId
  const effective = provider && currentReadings(workspace.state, [provider], workspace.readings, now)[providerId]
  const accepted = []
  const skipped = []
  const readings = []
  let state = workspace.state

  for (const field of draft.fields) {
    if (field.initialValue === null) continue
    const { window, quotaId } = field
    const result = runtime !== true ? { status: 'unavailable' }
      : !sameSource || resolved.status === 'source_missing' ? { status: 'mapping_changed' }
        : validateField(field, resolved.targets[window], effective, now)

    if (result.status) {
      skipped.push({ window, quotaId, status: result.status })
      continue
    }

    state = applyQuotaUpdate(state, providerId, quotaId, result.value, result.readAt)
    const writes = readingWrites(providerId, quotaId, result.value, result.readAt)
    if (result.resetAt) {
      state[providerId][quotaResetKey(quotaId)] = result.resetAt
      writes.push(stateWrite(providerId, quotaResetKey(quotaId), result.resetAt))
    }
    const [reading] = readingsFromWrites(provider, writes)
    readings.push({ ...reading, id: READING_PREFIX + makeId() })
    accepted.push({ window, quotaId, status: 'saved' })
  }

  const next = accepted.length ? { ...workspace, state, readings: [...workspace.readings, ...readings] } : workspace
  return { next, accepted, skipped }
}

export function applyReadingCorrection(workspace, id, value, readAt) {
  const reading = workspace.readings.find((row) => row.id === id)
  if (!reading) return workspace
  const replacement = correctedReading(reading, value, readAt)
  if (!validReading(replacement)) return workspace

  const { providerId, quotaId, resetAt } = reading
  const live = workspace.state[providerId]
  const resetKey = quotaResetKey(quotaId)
  let state = workspace.state
  if (live?.[quotaId] === reading.value && instant(live[resetKey]) === instant(resetAt) &&
      instant(live[quotaTimeKey(quotaId)]) === instant(reading.readAt)) {
    const next = { ...live, [quotaId]: replacement.value, [quotaTimeKey(quotaId)]: replacement.readAt }
    delete next[resetKey]
    state = { ...state, [providerId]: next }
  }
  return { ...workspace, state, readings: workspace.readings.map((row) => row.id === id ? replacement : row) }
}
