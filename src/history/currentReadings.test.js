import assert from 'node:assert/strict'
import test from 'node:test'
import { currentReadings, readingsForPace } from './currentReadings.js'

const quota = { id: 'q_week', label: 'Weekly', type: 'remaining_pct' }
const provider = { id: 'p_test', quotas: [quota] }
const older = '2026-12-14T12:00:00.000Z'
const newer = '2026-12-15T12:00:00.000Z'
const now = new Date('2026-12-16T12:00:00.000Z')
const history = [{
  id: 'quota-reading:test', providerId: provider.id, quotaId: quota.id,
  label: quota.label, type: quota.type, currency: null, value: 30, readAt: newer,
}]
const stateAt = (value, stamp) => ({ p_test: { q_week: value, __ts_q_week: stamp } })

test('synced history supplies a newer value and timestamp to the editable field', () => {
  for (const stamp of [older, newer]) {
    const state = stateAt(55, stamp)
    assert.deepEqual(currentReadings(state, [provider], history, now), stateAt(30, newer))
    assert.equal(state.p_test.q_week, 55)
  }
})

test('history respects cleared fields, newer live readings, and quota type changes', () => {
  for (const [state, entries] of [
    [stateAt(null, null), history],
    [stateAt(55, now.toISOString()), history],
    [stateAt(55, older), [{ ...history[0], type: 'consumed_pct' }]],
  ]) {
    assert.equal(currentReadings(state, [provider], entries, now), state)
  }
})

test('pace uses a recent live reading while its history record is catching up', () => {
  const reading = readingsForPace(provider, stateAt(22, now.toISOString()).p_test, history).at(-1)
  assert.equal(reading.value, 22)
  assert.equal(reading.readAt, now.toISOString())
  assert.equal(history.length, 1)
  assert.equal(readingsForPace(provider, stateAt(30, newer).p_test, history).length, 1)
})

test('effective quota reset follows the selected history row including corrections and old rows', () => {
  const key = '__reset_q_week'
  const oldReset = '2026-12-17T12:00:00.000Z'
  const newReset = '2026-12-18T12:00:00.000Z'
  const state = stateAt(55, older)
  state.p_test[key] = oldReset
  assert.equal(currentReadings(state, [provider], [{ ...history[0], resetAt: newReset }], now).p_test[key], newReset)
  assert.equal(currentReadings(state, [provider], history, now).p_test[key], undefined)
  assert.equal(currentReadings(state, [provider], [], now).p_test[key], oldReset)
  const liveMatches = stateAt(30, newer)
  liveMatches.p_test[key] = oldReset
  assert.equal(currentReadings(liveMatches, [provider], history, now).p_test[key], undefined)
  assert.equal(readingsForPace(provider, { ...state.p_test, __ts_q_week: now.toISOString() }, history, now).at(-1).resetAt, oldReset)
})
