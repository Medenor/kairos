// Round trip of the automatic sync (feature 010): a run writes records to the shared-state service, and the
// dashboard's own code reads them as if the user had typed the same reading.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createReader } from '../../local-import/read.js'
import { NOW, makeFixture, rollout, writeRollout } from '../../local-import/adapters/fixtures.js'
import { createSyncClient } from '../../local-import/sync/apiClient.js'
import { startFakeService } from '../../local-import/sync/fakeService.js'
import { runSync } from '../../local-import/sync/run.js'
import { WEEKLY_ID, WEEKLY_Q_WEEK, baseConfig, claudeProvider, codexProvider } from '../../local-import/sync/sync.testkit.js'
import { applyServerRecords, applyQuotaUpdate } from '../../src/stateTransitions.js'
import { currentReadings, readingsForPace } from '../../src/history/currentReadings.js'
import { readingsFromWrites, validReading } from '../../src/history/readings.js'
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'
import { toRuntimeServices } from '../../src/providers/runtime.js'

test('a synced reading looks, to the dashboard, like the same reading typed by hand', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'a', `${rollout()}\n`)
  const sources = [{ id: 'my-codex', label: 'Codex', kind: 'codex', codexHome: root }]
  const service = await startFakeService()
  t.after(() => service.close())
  const provider = codexProvider()
  service.seedProvider(provider)
  service.seedProvider(claudeProvider())

  const client = createSyncClient({ apiBase: service.url, workspaceId: service.workspaceId })
  const config = baseConfig(service.url, { 'my-codex': { providerId: WEEKLY_ID, windows: { '7d': WEEKLY_Q_WEEK } } })
  const result = await runSync({ config, sources, reader: createReader(sources, { now: () => NOW }), client, now: NOW })
  assert.equal(result.sources[0].outcome, 'ok')

  // Another device loads the records exactly as the dashboard does.
  const items = await createSyncClient({ apiBase: service.url, workspaceId: service.workspaceId }).list()
  const folded = applyServerRecords({ state: {}, recordIndex: {}, weeklyHistory: [], historyIndex: {} }, items, { now: new Date(NOW) })
  const history = items.filter((item) => item.record_type === 'snapshot' && item.logical_key.startsWith('quota-reading:')).map((item) => item.payload)
  assert.deepEqual(history.map(validReading), [true])
  const live = currentReadings(folded.state, [provider], history, NOW)[WEEKLY_ID]
  const observedAt = new Date(NOW - 1000).toISOString()
  const resetAt = new Date(NOW + 3600000).toISOString()
  assert.deepEqual(
    [live[WEEKLY_Q_WEEK], live[quotaTimeKey(WEEKLY_Q_WEEK)], live[quotaResetKey(WEEKLY_Q_WEEK)]],
    [43, observedAt, resetAt],
  )

  // The same reading entered by hand: the same live values and the same row, apart from id, source and window.
  const manualState = applyQuotaUpdate({}, WEEKLY_ID, WEEKLY_Q_WEEK, 43, new Date(observedAt))
  assert.equal(manualState[WEEKLY_ID][WEEKLY_Q_WEEK], 43)
  assert.equal(manualState[WEEKLY_ID][quotaTimeKey(WEEKLY_Q_WEEK)], observedAt)
  const [manualRow] = readingsFromWrites(provider, [
    { providerId: WEEKLY_ID, key: WEEKLY_Q_WEEK, value: 43 },
    { providerId: WEEKLY_ID, key: quotaTimeKey(WEEKLY_Q_WEEK), value: observedAt },
    { providerId: WEEKLY_ID, key: quotaResetKey(WEEKLY_Q_WEEK), value: resetAt },
  ])
  const { id: _id, source, window, ...syncedRow } = history[0]
  assert.deepEqual([source, window], ['codex', '7d'])
  assert.deepEqual(syncedRow, manualRow)

  // The pace series is fed the same way: no extra point is invented for the live value.
  const [paceRow] = readingsForPace(toRuntimeServices({ providers: { [provider.id]: provider }, order: [provider.id] })[0], live, history, NOW)
  assert.equal(paceRow.value, 43)
  assert.equal(readingsForPace(provider, live, history, NOW).length, history.length)

  // Weekly history is untouched, and nothing but mapped quota records was written.
  assert.deepEqual(folded.weeklyHistory, [])
  assert.deepEqual(folded.historyIndex, {})
  assert.deepEqual(
    items.map(({ record_type: type, logical_key: key }) => (type === 'routing_config' ? key.split(':')[0] : type)).sort(),
    ['provider', 'provider', 'quota_state', 'quota_state', 'quota_state', 'snapshot'],
  )
})
