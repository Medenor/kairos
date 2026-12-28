import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PROBLEM_REASONS,
  applyStatusRecords,
  decideWrite,
  sourceState,
  syncedSources,
  toCandidate,
  validStatus,
  automaticSourcesLabel,
} from './syncRules.js'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const at = (offsetMs = 0) => new Date(NOW + offsetMs).toISOString()
const MIN = 60 * 1000

const consumed = { id: 'q_week', type: 'consumed_pct', label: 'Weekly' }
const remaining = { id: 'q_left', type: 'remaining_pct', label: 'Left' }
const usable = (usedPct, extra = {}) => ({
  window: '7d', status: 'usable', observedAt: at(-MIN), resetAt: at(3600000), usedPct, ...extra,
})

test('a usable window becomes a candidate with the converted value', () => {
  assert.deepEqual(toCandidate(usable(42.5), consumed, 'codex'), {
    source: 'codex', quotaId: 'q_week', type: 'consumed_pct', status: 'usable',
    value: 42.5, observedAt: at(-MIN), resetAt: at(3600000),
  })
  assert.equal(toCandidate(usable(42.5), remaining, 'codex').value, 57.5)
  assert.equal(toCandidate(usable(0), remaining, 'claude').value, 100)
  assert.equal(toCandidate(usable(100), remaining, 'claude').value, 0)
  assert.equal(toCandidate(usable(0), consumed, 'claude').value, 0)
})

test('a window that is not usable carries its reason and no value', () => {
  for (const status of ['stale', 'expired', 'invalid', 'unknown_reset', 'missing']) {
    const candidate = toCandidate({ window: '5h', status, observedAt: at(-MIN) }, consumed, 'codex')
    assert.equal(candidate.status, status)
    assert.equal('value' in candidate, false)
    assert.deepEqual(decideWrite(candidate, null, NOW), { write: false, reason: status })
  }
})

test('a missing, retyped or non-percentage quota is a broken mapping', () => {
  const currency = { id: 'q_cash', type: 'currency', label: 'Cash', currency: 'USD' }
  for (const quota of [undefined, null, currency]) {
    const candidate = toCandidate(usable(10), quota, 'codex')
    assert.equal(candidate.status, 'mapping_broken')
    assert.deepEqual(decideWrite(candidate, null, NOW), { write: false, reason: 'mapping_broken' })
  }
})

test('writes when nothing is saved or the observation is strictly newer', () => {
  const candidate = toCandidate(usable(30), consumed, 'codex')
  assert.deepEqual(decideWrite(candidate, null, NOW), { write: true })
  assert.deepEqual(decideWrite(candidate, { readAt: at(-2 * MIN), value: 20, resetAt: at(3600000) }, NOW), { write: true })
  // An unusable saved stamp counts as nothing saved.
  assert.deepEqual(decideWrite(candidate, { readAt: 'garbage', value: 20 }, NOW), { write: true })
})

test('the same observation is a duplicate, an older or equal one never overwrites a saved reading', () => {
  const candidate = toCandidate(usable(30), consumed, 'codex')
  const same = { readAt: candidate.observedAt, value: 30, resetAt: candidate.resetAt }
  assert.deepEqual(decideWrite(candidate, same, NOW), { write: false, reason: 'duplicate' })
  assert.deepEqual(decideWrite(candidate, { ...same, value: 31 }, NOW), { write: false, reason: 'newer_saved' })
  assert.deepEqual(decideWrite(candidate, { ...same, resetAt: at(7200000) }, NOW), { write: false, reason: 'newer_saved' })
  assert.deepEqual(decideWrite(candidate, { readAt: at(0), value: 99 }, NOW), { write: false, reason: 'newer_saved' })
})

test('an observation after now is invalid, never a negative age', () => {
  const future = toCandidate(usable(30, { observedAt: at(5 * MIN) }), consumed, 'codex')
  assert.deepEqual(decideWrite(future, null, NOW), { write: false, reason: 'invalid' })
  const malformed = { ...toCandidate(usable(30), consumed, 'codex'), value: 140 }
  assert.deepEqual(decideWrite(malformed, null, NOW), { write: false, reason: 'invalid' })
  const noReset = { ...toCandidate(usable(30), consumed, 'codex'), resetAt: undefined }
  assert.deepEqual(decideWrite(noReset, null, NOW), { write: false, reason: 'unknown_reset' })
})

test('a sleep gap or a time zone change does not change a decision', () => {
  const candidate = toCandidate(usable(30), consumed, 'codex')
  const saved = { readAt: at(-3 * MIN), value: 10, resetAt: at(3600000) }
  const before = decideWrite(candidate, saved, NOW)
  // The decision depends on instants only: a long gap before the next run changes nothing about it.
  assert.deepEqual(decideWrite(candidate, saved, NOW + 30 * MIN), before)
  // The same instant written with a +02:00 offset compares equal (parsed, not string order).
  const shifted = new Date(Date.parse(candidate.observedAt) + 2 * 3600000).toISOString().replace('Z', '+02:00')
  assert.deepEqual(
    decideWrite(candidate, { readAt: shifted, value: 30, resetAt: candidate.resetAt }, NOW),
    { write: false, reason: 'duplicate' },
  )
})

const base = (extra = {}) => ({
  schemaVersion: 1, kind: 'codex', checkedAt: at(-MIN), lastSuccessAt: at(-MIN), lastObservedAt: at(-2 * MIN),
  heartbeatSeconds: 900, scope: 'complete', problem: null, ...extra,
})

test('a status within three heartbeats is ok or a problem', () => {
  assert.equal(sourceState(base(), NOW).state, 'ok')
  const broken = base({ problem: { reason: 'incompatible', since: at(-10 * MIN) }, lastSuccessAt: at(-30 * MIN) })
  const state = sourceState(broken, NOW)
  assert.equal(state.state, 'problem')
  assert.equal(state.problem.reason, 'incompatible')
  assert.equal(state.lastSuccessAt, at(-30 * MIN))
})

test('silent after three heartbeat periods and it takes precedence over a problem', () => {
  const edge = base({ checkedAt: at(-45 * MIN) })
  assert.equal(sourceState(edge, NOW).state, 'ok')
  const late = base({ checkedAt: at(-45 * MIN - 1) })
  assert.equal(sourceState(late, NOW).state, 'silent')
  const stale = base({ checkedAt: at(-3 * 3600000), problem: { reason: 'missing', since: at(-4 * 3600000) } })
  const state = sourceState(stale, NOW)
  assert.equal(state.state, 'silent')
  assert.equal(state.problem.reason, 'missing')
  // A longer heartbeat widens the window.
  assert.equal(sourceState(base({ checkedAt: at(-60 * MIN), heartbeatSeconds: 1800 }), NOW).state, 'ok')
})

test('a status that checked in the future is not silent and never has a negative age', () => {
  const state = sourceState(base({ checkedAt: at(10 * MIN) }), NOW)
  assert.equal(state.state, 'ok')
  assert.equal(state.ageMs, 0)
})

test('an invalid or unknown status shows nothing', () => {
  for (const bad of [null, undefined, 'x', [], {}, base({ schemaVersion: 2 }), base({ kind: 'other' }),
    base({ checkedAt: 'soon' }), base({ heartbeatSeconds: 0 }), base({ heartbeatSeconds: 'x' }),
    base({ problem: { reason: 'weird', since: at(-MIN) } }), base({ problem: { reason: 'missing' } }),
    base({ scope: 'huge' }), base({ lastSuccessAt: 'yesterday' })]) {
    assert.equal(sourceState(bad, NOW).state, 'none')
    assert.equal(validStatus(bad), false)
  }
  assert.equal(validStatus(base()), true)
  for (const reason of PROBLEM_REASONS) assert.equal(validStatus(base({ problem: { reason, since: at(-MIN) } })), true)
})

test('the newest reading row with a source decides the badge for a quota', () => {
  const row = (id, readAt, source, quotaId = 'q_week') => ({
    id: `quota-reading:${id}`, providerId: 'p_a', quotaId, label: 'Weekly', type: 'consumed_pct',
    currency: null, value: 10, readAt, ...(source && { source }),
  })
  const map = syncedSources([
    row('1', at(-10 * MIN), 'codex'),
    row('2', at(-2 * MIN), 'claude'),
    row('3', at(-5 * MIN), null),
    row('4', at(-1 * MIN), 'codex', 'q_other'),
    row('5', at(-1 * MIN), 'weird', 'q_third'),
    { id: 'bad' },
  ])
  assert.deepEqual(map.get('p_a:q_week'), { source: 'claude', readAt: at(-2 * MIN) })
  assert.equal(map.get('p_a:q_other').source, 'codex')
  // An unknown source value is ignored, and a manual row newer than a synced one removes the badge.
  assert.equal(map.has('p_a:q_third'), false)
  const manualNewer = syncedSources([row('1', at(-10 * MIN), 'codex'), row('2', at(-MIN), null)])
  assert.equal(manualNewer.has('p_a:q_week'), false)
  // On an exact time and consumption tie the smaller reading ID wins.
  assert.equal(syncedSources([row('1', at(-MIN), 'codex'), row('2', at(-MIN), null)]).get('p_a:q_week').source, 'codex')
})

const record = (kind, payload, extra = {}) => ({ record_type: 'routing_config', logical_key: `quota-sync-status:${kind}`, version: 1, payload, ...extra })

test('status records are folded by kind and anything else is ignored', () => {
  const codex = base()
  const claude = base({ kind: 'claude' })
  const folded = applyStatusRecords({}, [
    record('codex', codex),
    record('claude', claude),
    { record_type: 'quota_state', logical_key: 'quota-sync-status:codex', payload: base({ checkedAt: at(-2 * MIN) }) },
    { record_type: 'routing_config', logical_key: 'provider:p_aaaaaaaaaaaa', payload: {} },
    record('other', base({ kind: 'other' })),
  ])
  assert.deepEqual(folded, { codex, claude })
  // The same records again change nothing and keep the object.
  assert.equal(applyStatusRecords(folded, [record('codex', codex)]), folded)
})

test('an invalid, mismatched or deleted status record removes the entry', () => {
  const codex = base()
  const start = applyStatusRecords({}, [record('codex', codex)])
  assert.deepEqual(applyStatusRecords(start, [record('codex', { nonsense: true })]), {})
  assert.deepEqual(applyStatusRecords(start, [record('codex', base({ kind: 'claude' }))]), {})
  assert.deepEqual(applyStatusRecords(start, [record('codex', codex, { deleted_at: at(0) })]), {})
  const empty = {}
  assert.equal(applyStatusRecords(empty, [record('codex', { nonsense: true })]), empty)
  assert.equal(applyStatusRecords(empty, undefined), empty)
})

test('the automatic update line names only the healthy sources', () => {
  const now = Date.parse('2026-12-23T12:00:00.000Z')
  const status = (kind, extra = {}) => ({
    schemaVersion: 1, kind, checkedAt: new Date(now).toISOString(), lastSuccessAt: null, lastObservedAt: null,
    heartbeatSeconds: 900, scope: 'complete', problem: null, ...extra,
  })
  const broken = status('claude', { problem: { reason: 'missing', since: new Date(now).toISOString() } })
  assert.equal(automaticSourcesLabel({ codex: status('codex'), claude: status('claude') }, now), 'Codex and Claude Code')
  assert.equal(automaticSourcesLabel({ codex: status('codex'), claude: broken }, now), 'Codex')
  assert.equal(automaticSourcesLabel({ codex: status('codex') }, now + 46 * 60 * 1000), null)
  assert.equal(automaticSourcesLabel({ claude: { schemaVersion: 1, kind: 'claude', retired: true } }, now), null)
  assert.equal(automaticSourcesLabel({}, now), null)
})

test('a Claude Code reading lower than the saved one for the same reset is a stale repeat', () => {
  const saved = { readAt: at(-2 * MIN), value: 40, resetAt: at(3600000) }
  const lower = toCandidate(usable(16), consumed, 'claude')
  assert.deepEqual(decideWrite(lower, saved, NOW), { write: false, reason: 'lower_than_saved' })
  assert.deepEqual(decideWrite(toCandidate(usable(16), remaining, 'claude'), { ...saved, value: 60 }, NOW), { write: false, reason: 'lower_than_saved' })
  // Equal usage, a new cycle, a manual entry without a reset and sources that query the provider still write.
  assert.deepEqual(decideWrite(toCandidate(usable(40), consumed, 'claude'), saved, NOW), { write: true })
  assert.deepEqual(decideWrite(lower, { ...saved, resetAt: at(-MIN) }, NOW), { write: true })
  assert.deepEqual(decideWrite(lower, { readAt: saved.readAt, value: 40 }, NOW), { write: true })
  assert.deepEqual(decideWrite(toCandidate(usable(16), consumed, 'orca-claude'), saved, NOW), { write: true })
})
