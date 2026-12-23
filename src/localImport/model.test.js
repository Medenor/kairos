import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeObservation, toQuotaValue, validateBinding } from './model.js'

const now = new Date('2026-12-23T12:00:00Z')
const resetAt = '2026-12-24T12:00:00.000Z'
const observation = (age, usedPct = 12.5) => ({
  observedAt: new Date(Number(now) - age).toISOString(),
  resetAt,
  usedPct,
})

const sources = [{ id: 'local', kind: 'codex', label: 'Local' }]
const session = { id: 'q_session', type: 'consumed_pct', label: 'Session' }
const week = { id: 'q_week', type: 'remaining_pct', label: 'Week' }
const balance = { id: 'q_balance', type: 'currency', label: 'Balance' }
const provider = { id: 'p_provider', name: 'Provider', quotas: [session, week, balance] }
const binding = { sourceId: 'local', windows: { '5h': session.id, '7d': week.id } }

test('a provider or quota rename keeps each binding attached to its ID', () => {
  const renamed = { ...provider, name: 'Renamed', quotas: [{ ...session, label: 'Short window' }, week, balance] }
  const result = validateBinding(renamed, binding, sources)
  assert.equal(result.status, 'valid')
  assert.equal(result.targets['5h'].label, 'Short window')
  assert.equal(result.targets['7d'], week)
})

test('deleted sources and quotas, duplicate targets and currency targets require correction', () => {
  assert.equal(validateBinding(provider, binding, []).status, 'source_missing')
  assert.equal(validateBinding(provider, binding, [...sources, ...sources]).status, 'source_missing')
  assert.equal(validateBinding(null, binding, sources).status, 'provider_missing')
  assert.equal(validateBinding(provider, null, sources).status, 'unbound')
  for (const [windows, status] of [
    [{ '5h': 'q_deleted' }, 'quota_missing'],
    [{ '5h': session.id, '7d': session.id }, 'duplicate_target'],
    [{ '5h': balance.id }, 'incompatible_quota'],
    [{ '5h': session.label }, 'quota_missing'],
  ]) {
    const result = validateBinding(provider, { sourceId: 'local', windows }, sources)
    assert.equal(result.status, 'invalid_mapping')
    assert.equal(result.issues['5h'], status)
  }
  assert.equal(validateBinding({ ...provider, quotas: [session, session] }, binding, sources).issues['5h'], 'quota_missing')
  assert.equal(validateBinding(provider, { sourceId: 'local', windows: { '7d': week.id } }, sources).status, 'valid')
})

test('percentage conversion preserves zeros and fractional precision', () => {
  assert.equal(toQuotaValue(session, 0), 0)
  assert.equal(toQuotaValue(week, 0), 100)
  assert.equal(toQuotaValue(week, 100), 0)
  assert.equal(toQuotaValue(session, 39.125), 39.125)
  assert.equal(toQuotaValue(week, 39.125), 60.875)
  assert.equal(toQuotaValue(balance, 20), null)
})

test('eligibility includes exact freshness boundaries and rejects future or expired readings', () => {
  for (const [window, hours] of [['5h', 5], ['7d', 12]]) {
    const age = hours * 3600000
    assert.deepEqual(normalizeObservation(window, observation(age), now), {
      window, status: 'usable', ...observation(age),
    })
    for (const [input, status] of [
      [observation(age + 1), 'stale'],
      [observation(-1), 'invalid'],
      [{ ...observation(0), resetAt: now.toISOString() }, 'expired'],
      [{ ...observation(age + 1), resetAt: '2026-12-23T11:00:00.000Z' }, 'expired'],
      [{ ...observation(0), resetAt: null }, 'unknown_reset'],
      [{ ...observation(0), observedAt: '2026-11-31T12:00:00Z' }, 'invalid'],
      [null, 'missing'],
    ]) {
      const result = normalizeObservation(window, input, now)
      assert.equal(result.status, status)
      assert.equal('usedPct' in result, false)
    }
  }
})

test('ineligible values retain only diagnostic timestamps', () => {
  for (const value of [-1, 100.1, NaN, Infinity, '0', null]) {
    const { observedAt } = observation(0)
    assert.deepEqual(normalizeObservation('5h', { usedPct: value, observedAt, resetAt }, now), {
      window: '5h', status: 'invalid', observedAt, resetAt,
    })
  }
  for (const usedPct of [0, 100, 19.625]) {
    assert.equal(normalizeObservation('5h', observation(0, usedPct), now).usedPct, usedPct)
  }
  assert.deepEqual(normalizeObservation('5h', { status: 'stale', observedAt: observation(1).observedAt, resetAt }, now), {
    window: '5h', status: 'stale', observedAt: observation(1).observedAt, resetAt,
  })
})
