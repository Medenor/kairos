import assert from 'node:assert/strict'
import test from 'node:test'
import { applyReadingCorrection } from './commit.js'
import { draftFrom, now, observedAt, older, other, provider, reset5h, reset7d, save, setup, snapshot } from './commit.testkit.js'
import { applyQuotaUpdate, buildDefaultState, confirmQuotas } from '../stateTransitions.js'
import { currentReadings } from '../history/currentReadings.js'
import { quotaResetKey, quotaTimeKey, RESET_DATE_KEY } from '../utils.js'

test('saving keeps exact resets, source stamps and converted values while leaving independent data unchanged', () => {
  const workspace = setup()
  const draft = draftFrom(workspace)
  assert.deepEqual(draft.fields.map(({ value }) => value), ['0', '82.875'])
  const { next, accepted, skipped } = save(workspace, draft)
  assert.equal(accepted.length, 2)
  assert.deepEqual(skipped, [])
  assert.deepEqual(next.readings.map(({ value, readAt, resetAt }) => ({ value, readAt, resetAt })), [
    { value: 0, readAt: observedAt, resetAt: reset5h },
    { value: 82.875, readAt: observedAt, resetAt: reset7d },
  ])
  assert.equal(next.state[provider.id].q_session, 0)
  assert.equal(next.state[provider.id].q_week, 82.875)
  assert.equal(next.state[provider.id].q_balance, 42)
  assert.equal(next.state[provider.id][RESET_DATE_KEY], workspace.state[provider.id][RESET_DATE_KEY])
  assert.equal(next.state[other.id], workspace.state[other.id])
  assert.equal(next.catalogue, workspace.catalogue)
  assert.equal(workspace.readings.length, 0)
})

test('replays, conflicting equal timestamps and older source values write nothing', () => {
  const workspace = setup()
  for (const [time, value] of [[observedAt, 0], [observedAt, 99], ['2026-12-23T11:30:00Z', 0], ['2026-12-23T12:00:00+01:00', 0]]) {
    const base = structuredClone(workspace)
    base.state[provider.id].q_session = value
    base.state[provider.id][quotaTimeKey('q_session')] = time
    const input = { ...snapshot, windows: { '5h': snapshot.windows['5h'] } }
    const result = save(base, draftFrom(base, input))
    assert.equal(result.next, base)
    assert.equal(result.accepted.length, 0)
    assert.equal(result.skipped[0].status, 'not_newer')
  }
})

test('equal percentages with a newer observation advance the stamp and leave a missing window intact', () => {
  const workspace = setup()
  workspace.state[provider.id].q_session = 0
  const input = { ...snapshot, windows: { '5h': snapshot.windows['5h'] } }
  const { next, accepted } = save(workspace, draftFrom(workspace, input))
  assert.equal(accepted.length, 1)
  assert.equal(next.state[provider.id][quotaTimeKey('q_session')], observedAt)
  assert.equal(next.state[provider.id].q_week, 20)
  assert.equal(next.state[provider.id][quotaResetKey('q_week')], reset7d)
})

test('edits use ordinary validation and the save-time stamp, and clear the imported reset', () => {
  const workspace = setup()
  const draft = draftFrom(workspace)
  draft.fields[0].value = '0.125'
  draft.fields[1].value = '101'
  const { next, accepted, skipped } = save(workspace, draft)
  assert.equal(accepted.length, 1)
  assert.equal(skipped[0].status, 'invalid_value')
  assert.equal(next.state[provider.id].q_session, 0.125)
  assert.equal(next.state[provider.id][quotaTimeKey('q_session')], now.toISOString())
  assert.equal(next.state[provider.id][quotaResetKey('q_session')], undefined)
  assert.equal(next.readings[0].resetAt, undefined)
  assert.equal(next.state[provider.id][quotaResetKey('q_week')], reset7d)
})

test('confirming the current value retains future exact resets and overwriting it clears them', () => {
  const workspace = setup()
  const { next } = save(workspace, draftFrom(workspace))
  const confirmed = confirmQuotas(next.state, provider.id, now, [provider])
  assert.equal(confirmed[provider.id][quotaResetKey('q_session')], reset5h)
  const atReset = confirmQuotas(next.state, provider.id, new Date(reset5h), [provider])
  assert.equal(atReset[provider.id][quotaResetKey('q_session')], undefined)
  assert.equal(atReset[provider.id][quotaResetKey('q_week')], reset7d)
  const overwritten = applyQuotaUpdate(next.state, provider.id, 'q_session', 25, now)
  assert.equal(overwritten[provider.id][quotaResetKey('q_session')], undefined)
  assert.equal(overwritten[provider.id][quotaResetKey('q_week')], reset7d)
  assert.equal(buildDefaultState([provider])[provider.id][quotaResetKey('q_session')], undefined)
})

test('correcting a current imported history row clears its reset even if moved before the live stamp', () => {
  const workspace = setup()
  const { next } = save(workspace, draftFrom(workspace))
  const result = applyReadingCorrection(next, next.readings[0].id, 19, older)
  assert.equal(result.readings[0].value, 19)
  assert.equal(result.state[provider.id].q_session, 19)
  assert.equal(result.state[provider.id][quotaTimeKey('q_session')], older)
  assert.equal(result.readings[0].resetAt, undefined)
  assert.equal(result.readings[1].resetAt, reset7d)
  assert.equal(currentReadings(result.state, [provider], result.readings, now)[provider.id][quotaResetKey('q_session')], undefined)
})
