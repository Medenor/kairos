// Pure catalogue reducers (research D15). Each takes the catalogue, the quota state and an injected
// `now`/`newId`, and returns either { ok: true, catalogue, state, effects } or
// { ok: false, errors: [{ path, message }], catalogue, state } with the SAME catalogue and state
// references: nothing is half-created on refusal (FR-021). They never read a clock or a global.
import { isProviderId, isQuotaId, newProviderId, newQuotaId } from './ids.js'
import { toTombstone } from './records.js'
import { activeProviders } from './runtime.js'
import { CYCLE_DAYS, LIMITS, PROVIDER_SCHEMA_VERSION, validateProvider } from './schema.js'
import { normalizeName } from './tiebreak.js'
import { applyProviderStateEffects, readingWrites, resetDateWrite } from './stateEffects.js'

const refuse = (catalogue, state, errors) => ({ ok: false, errors, catalogue, state })

// `newId(kind)` with kind 'provider' | 'quota'. Defaults to random ids.
const defaultNewId = (kind) => (kind === 'provider' ? newProviderId() : newQuotaId())

function freshId(kind, newId, taken, isValid) {
  for (let i = 0; i < 100; i += 1) {
    const id = newId(kind)
    if (isValid(id) && !taken.has(id)) {
      taken.add(id)
      return id
    }
  }
  throw new Error(`Could not create a unique ${kind} id`)
}

export function normalizeSchedule(schedule) {
  const type = schedule?.type
  if (type === 'none') return { type, cycleDays: null }
  const cycleDays = CYCLE_DAYS[type] ?? schedule?.cycleDays
  const resetTime = typeof schedule?.resetTime === 'string' ? schedule.resetTime.trim() : schedule?.resetTime
  const resetTimeZone = typeof schedule?.resetTimeZone === 'string' ? schedule.resetTimeZone.trim() : schedule?.resetTimeZone
  return {
    type, cycleDays,
    ...(resetTime ? { resetTime } : {}),
    ...(resetTimeZone ? { resetTimeZone } : {}),
  }
}

// Trim and default form input into the shape validateProvider and the stored record share.
export function normalizeInput(input) {
  const src = input ?? {}
  return {
    name: typeof src.name === 'string' ? src.name.trim() : src.name,
    cost: src.cost ?? null,
    color: src.color ?? null,
    flags: Array.isArray(src.flags) ? src.flags.map((f) => (typeof f === 'string' ? f.trim() : f)).filter((f) => f !== '') : (src.flags ?? []),
    note: src.note ?? '',
    schedule: normalizeSchedule(src.schedule),
    quotas: Array.isArray(src.quotas) ? src.quotas : src.quotas,
    fits: src.fits ?? {},
    surplus: src.surplus ?? null,
  }
}

const activeNames = (catalogue, exceptId) =>
  activeProviders(catalogue).filter((p) => p.id !== exceptId).map((p) => p.name)

function buildQuota(q, id, showWeeklyTrend = q.showWeeklyTrend) {
  const isCurrency = q.type === 'currency'
  return {
    id,
    label: typeof q.label === 'string' ? q.label.trim() : q.label,
    type: q.type,
    currency: isCurrency ? q.currency : null,
    lowBalance: isCurrency ? (q.lowBalance ?? null) : null,
    gates: Array.isArray(q.gates) ? [...q.gates] : null,
    subnote: q.subnote ? q.subnote : null,
    ...(showWeeklyTrend === undefined ? {} : { showWeeklyTrend }),
  }
}

function buildSurplus(surplus, refToId) {
  if (!surplus) return null
  const resolve = (ref) => (ref ? refToId.get(ref) ?? null : null)
  return { tool: surplus.tool, weeklyQuotaId: resolve(surplus.weeklyQuotaId), sessionQuotaId: resolve(surplus.sessionQuotaId) }
}

/**
 * Create a provider from form input. Quotas may carry a `ref` (any string, or an existing `id`) that
 * `surplus.weeklyQuotaId` / `sessionQuotaId` use to designate them; real quota ids are generated here.
 */
export function addProvider({ catalogue, state, input, now, newId = defaultNewId }) {
  const normalized = normalizeInput(input)
  const checked = validateProvider(normalized, { existingNames: activeNames(catalogue), requireValues: true })
  if (!checked.ok) return refuse(catalogue, state, checked.errors)

  const takenProviders = new Set(Object.keys(catalogue.providers))
  const providerId = freshId('provider', newId, takenProviders, isProviderId)
  const takenQuotas = new Set()
  const refToId = new Map()
  const quotas = normalized.quotas.map((q, i) => {
    const id = freshId('quota', newId, takenQuotas, isQuotaId)
    refToId.set(q.ref ?? q.id ?? `#${i}`, id)
    return buildQuota(q, id)
  })

  const stamp = now.toISOString()
  const provider = {
    schemaVersion: PROVIDER_SCHEMA_VERSION,
    id: providerId,
    status: 'active',
    name: normalized.name,
    cost: normalized.cost ? { amount: normalized.cost.amount, currency: normalized.cost.currency } : null,
    color: normalized.color,
    flags: normalized.flags,
    note: normalized.note,
    schedule: normalized.schedule,
    quotas,
    fits: { ...normalized.fits },
    surplus: buildSurplus(normalized.surplus, refToId),
    createdAt: stamp,
    updatedAt: stamp,
  }

  const stateWrites = [
    ...normalized.quotas.flatMap((q, i) => readingWrites(providerId, quotas[i].id, q.value, now)),
    resetDateWrite(providerId, null),
  ]
  const effects = { providerId, stateWrites }
  return {
    ok: true,
    catalogue: {
      ...catalogue,
      providers: { ...catalogue.providers, [providerId]: provider },
      order: [...catalogue.order, providerId],
    },
    state: applyProviderStateEffects(state, effects),
    effects,
  }
}

// --- update -----------------------------------------------------------------------------------

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function scheduleChanged(before, after) {
  return before.type !== after.type || (before.cycleDays ?? null) !== (after.cycleDays ?? null) ||
    (before.resetTime ?? '') !== (after.resetTime ?? '') ||
    (before.resetTimeZone ?? '') !== (after.resetTimeZone ?? '')
}

/**
 * Edit a provider. `patch` holds any of the add-input fields (`quotas` replaces the whole list: an entry
 * with an `id` is an existing quota, one without is new and needs a `value`). Quota readings entered in
 * the patch are written with a fresh stamp. Extra patch keys: `confirmSchedule` and `lastResetDate`.
 * Refusals return the SAME catalogue and state; a schedule change with a recorded reset date returns
 * `needsConfirmation` and applies nothing until the patch carries `confirmSchedule: true`.
 */
export function updateProvider({ catalogue, state, id, patch, now, newId = defaultNewId }) {
  const current = catalogue.providers[id]
  if (!current || current.status !== 'active') {
    return refuse(catalogue, state, [{ path: 'id', message: 'This provider no longer exists.' }])
  }

  const { confirmSchedule = false, lastResetDate, ...fields } = patch ?? {}
  const merged = normalizeInput({
    name: current.name,
    cost: current.cost,
    color: current.color,
    flags: current.flags,
    note: current.note,
    schedule: current.schedule,
    quotas: current.quotas,
    fits: current.fits,
    surplus: current.surplus,
    ...fields,
  })

  const existingById = new Map(current.quotas.map((q) => [q.id, q]))
  const errors = []
  const checked = validateProvider(merged, { existingNames: activeNames(catalogue, id) })
  errors.push(...checked.errors)

  if (Array.isArray(merged.quotas)) {
    merged.quotas.forEach((q, i) => {
      const before = q.id ? existingById.get(q.id) : null
      if (q.id && !before) {
        errors.push({ path: `quotas[${i}].id`, message: 'Unknown quota.' })
      } else if (!before && q.value === undefined) {
        errors.push({ path: `quotas[${i}].value`, message: 'Enter the first reading for a new quota.' })
      } else if (before && before.type !== q.type && q.value === undefined) {
        // The stored number would mean something else under the new type (FR-007): never reinterpret it.
        errors.push({ path: `quotas[${i}].value`, message: 'Confirm or re-enter the value for the new quota type.' })
      }
    })
  }
  if (errors.length > 0) return refuse(catalogue, state, errors)

  const scheduleIsChanging = scheduleChanged(current.schedule, merged.schedule)
  const recordedReset = state?.[id]?.__last_reset_date ?? null
  if (scheduleIsChanging && recordedReset && !confirmSchedule) {
    return {
      ok: false,
      errors: [],
      needsConfirmation: { kind: 'schedule', lastResetDate: recordedReset },
      catalogue,
      state,
    }
  }

  const takenQuotas = new Set(current.quotas.map((q) => q.id))
  const refToId = new Map()
  const stateWrites = []
  const quotas = merged.quotas.map((q, i) => {
    const quotaId = q.id ?? freshId('quota', newId, takenQuotas, isQuotaId)
    refToId.set(q.ref ?? q.id ?? `#${i}`, quotaId)
    refToId.set(quotaId, quotaId)
    if (q.value !== undefined) stateWrites.push(...readingWrites(id, quotaId, q.value, now))
    return buildQuota(q, quotaId, q.showWeeklyTrend ?? existingById.get(quotaId)?.showWeeklyTrend)
  })
  if (scheduleIsChanging && confirmSchedule && lastResetDate !== undefined) stateWrites.push(resetDateWrite(id, lastResetDate))

  const next = {
    ...current,
    name: merged.name,
    cost: merged.cost ? { amount: merged.cost.amount, currency: merged.cost.currency } : null,
    color: merged.color,
    flags: merged.flags,
    note: merged.note,
    schedule: merged.schedule,
    quotas,
    fits: { ...merged.fits },
    surplus: buildSurplus(merged.surplus, refToId),
  }

  const effects = { providerId: id, stateWrites }
  if (sameJson({ ...next, updatedAt: null }, { ...current, updatedAt: null }) && stateWrites.length === 0) {
    return { ok: true, catalogue, state, effects }
  }
  next.updatedAt = now.toISOString()
  return {
    ok: true,
    catalogue: { ...catalogue, providers: { ...catalogue.providers, [id]: next } },
    state: applyProviderStateEffects(state, effects),
    effects,
  }
}

// --- remove -----------------------------------------------------------------------------------

/**
 * Delete a provider: its record becomes a tombstone that keeps only the name at deletion, so history
 * can still name it. Readings stay in the state but are unread (nothing defines the id); its surplus
 * entry is pruned by the caller (`effects.policyPrune`). Recreating a provider with the same name gives
 * a new id and inherits nothing.
 */
export function removeProvider({ catalogue, state, id, now }) {
  const current = catalogue.providers[id]
  if (!current || current.status !== 'active') {
    return refuse(catalogue, state, [{ path: 'id', message: 'This provider no longer exists.' }])
  }
  return {
    ok: true,
    catalogue: {
      ...catalogue,
      providers: { ...catalogue.providers, [id]: toTombstone(current, now.toISOString()) },
      order: catalogue.order.filter((entry) => entry !== id),
    },
    state,
    effects: { providerId: id, stateWrites: [], stateKept: true, policyPrune: id },
  }
}

// --- duplicate and reorder (feature 007, US6) --------------------------------------------------

const COPY_SUFFIX = ' (copy)'

// "X (copy)", then "X (copy 2)", ... made unique among the active names; the base is shortened so the
// result still fits the name limit.
function copyName(name, taken) {
  const wanted = new Set(taken.map(normalizeName))
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? COPY_SUFFIX : ` (copy ${n})`
    const candidate = `${name.slice(0, LIMITS.NAME_MAX - suffix.length)}${suffix}`
    if (!wanted.has(normalizeName(candidate))) return candidate
  }
}

/**
 * Duplicate a provider: new provider and quota ids, the same settings, quota readings copied with a fresh stamp and
 * the recorded reset date copied. The copy has no surplus policy entry (everything off, disclosures to acknowledge
 * again) and no history or runner allowance: those are keyed by the new id and start empty (FR-010).
 */
export function duplicateProvider({ catalogue, state, id, now, newId = defaultNewId }) {
  const source = catalogue.providers[id]
  if (!source || source.status !== 'active') {
    return refuse(catalogue, state, [{ path: 'id', message: 'This provider no longer exists.' }])
  }

  const takenProviders = new Set(Object.keys(catalogue.providers))
  const providerId = freshId('provider', newId, takenProviders, isProviderId)
  const takenQuotas = new Set()
  const idMap = new Map()
  const quotas = source.quotas.map((q) => {
    const quotaId = freshId('quota', newId, takenQuotas, isQuotaId)
    idMap.set(q.id, quotaId)
    return { ...q, id: quotaId, gates: q.gates ? [...q.gates] : null }
  })

  const stamp = now.toISOString()
  const provider = {
    ...source,
    id: providerId,
    name: copyName(source.name, activeNames(catalogue)),
    cost: source.cost ? { ...source.cost } : null,
    flags: [...source.flags],
    schedule: { ...source.schedule },
    quotas,
    fits: { ...source.fits },
    surplus: source.surplus
      ? {
          tool: source.surplus.tool,
          weeklyQuotaId: idMap.get(source.surplus.weeklyQuotaId) ?? null,
          sessionQuotaId: idMap.get(source.surplus.sessionQuotaId) ?? null,
        }
      : null,
    createdAt: stamp,
    updatedAt: stamp,
  }

  const sourceState = state?.[id] ?? {}
  const stateWrites = []
  for (const q of source.quotas) {
    const value = sourceState[q.id]
    if (typeof value === 'number' && Number.isFinite(value)) stateWrites.push(...readingWrites(providerId, idMap.get(q.id), value, now))
  }
  stateWrites.push(resetDateWrite(providerId, sourceState.__last_reset_date ?? null))

  const effects = { providerId, stateWrites }
  // Insert the copy right after the original in the display order.
  const at = catalogue.order.indexOf(id)
  const order = at === -1 ? [...catalogue.order, providerId] : [...catalogue.order.slice(0, at + 1), providerId, ...catalogue.order.slice(at + 1)]
  return {
    ok: true,
    catalogue: { ...catalogue, providers: { ...catalogue.providers, [providerId]: provider }, order },
    state: applyProviderStateEffects(state, effects),
    effects,
  }
}

/**
 * Set the display order. Unknown and duplicate ids are ignored, removed providers never come back, and active
 * providers missing from `ids` are appended in their current order. The order never feeds a rule (FR-014).
 */
export function reorderProviders({ catalogue, ids }) {
  const active = new Set(activeProviders(catalogue).map((p) => p.id))
  const wanted = []
  for (const candidate of ids ?? []) if (active.has(candidate) && !wanted.includes(candidate)) wanted.push(candidate)
  for (const known of catalogue.order) if (active.has(known) && !wanted.includes(known)) wanted.push(known)
  for (const p of activeProviders(catalogue)) if (!wanted.includes(p.id)) wanted.push(p.id)
  const same = wanted.length === catalogue.order.length && wanted.every((entry, i) => entry === catalogue.order[i])
  if (same) return { ok: true, catalogue, effects: { stateWrites: [] } }
  return { ok: true, catalogue: { ...catalogue, order: wanted }, effects: { stateWrites: [] } }
}
