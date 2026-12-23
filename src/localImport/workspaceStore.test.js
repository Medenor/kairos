import assert from 'node:assert/strict'
import test from 'node:test'
import { now, observedAt, older, other, provider, reset5h, reset7d, setup } from './commit.testkit.js'
import { confirmManualQuotas, resetWorkspaceQuotas } from './workspaceStore.js'
import { quotaResetKey, quotaTimeKey, RESET_DATE_KEY } from '../utils.js'

test('confirming quotas keeps a future reset, clears an expired one and records history rows', () => {
  const workspace = setup()
  workspace.state[provider.id][quotaResetKey('q_week')] = now.toISOString()
  const { next } = confirmManualQuotas(workspace, now, provider.id)
  const live = next.state[provider.id]

  assert.equal(live.q_session, 15)
  assert.equal(live[quotaTimeKey('q_session')], now.toISOString())
  assert.equal(live[quotaResetKey('q_session')], reset5h)
  assert.equal(live[quotaResetKey('q_week')], undefined)
  assert.deepEqual(next.readings.map(({ quotaId, value, readAt, resetAt }) => [quotaId, value, readAt, resetAt]), [
    ['q_session', 15, now.toISOString(), reset5h],
    ['q_week', 20, now.toISOString(), undefined],
    ['q_balance', 42, now.toISOString(), undefined],
  ])
  assert.equal(next.state[other.id], workspace.state[other.id])
})

test('confirming uses the effective history reading and its reset', () => {
  const workspace = setup()
  workspace.readings = [{
    id: 'quota-reading:newer', providerId: provider.id, quotaId: 'q_week', label: 'Weekly',
    type: 'remaining_pct', currency: null, value: 63, readAt: observedAt, resetAt: reset7d,
  }]
  workspace.state[provider.id][quotaResetKey('q_week')] = older
  const { next } = confirmManualQuotas(workspace, now, provider.id)

  assert.equal(next.state[provider.id].q_week, 63)
  assert.equal(next.state[provider.id][quotaResetKey('q_week')], reset7d)
})

test('resetting all quotas clears live values and resets but keeps history and bindings', () => {
  const workspace = setup()
  workspace.readings = confirmManualQuotas(workspace, now, provider.id).next.readings
  const { next } = resetWorkspaceQuotas(workspace)

  for (const id of [provider.id, other.id]) {
    for (const quotaId of ['q_session', 'q_week', 'q_balance']) {
      assert.equal(next.state[id][quotaId], null)
      assert.equal(next.state[id][quotaTimeKey(quotaId)], null)
      assert.equal(next.state[id][quotaResetKey(quotaId)], undefined)
    }
    assert.equal(next.state[id][RESET_DATE_KEY], null)
  }
  assert.equal(next.readings, workspace.readings)
  assert.equal(next.bindings, workspace.bindings)
})
