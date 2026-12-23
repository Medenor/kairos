import assert from 'node:assert/strict'
import { test } from 'node:test'
import { at, quota, resetSeconds, rollout, writeRollout } from '../../local-import/adapters/fixtures.js'
import { quotaResetKey, quotaTimeKey, RESET_DATE_KEY } from '../../src/utils.js'
import { makeLocalImport, quotaWorkspace } from './local-import.testkit.js'

test('authorized Codex import previews both input modes, discards a draft and saves only the mapped targets', async (t) => {
  const host = await makeLocalImport(t, { id: 'source', label: 'Synthetic Codex', kind: 'codex', codexHome: 'codex' })
  await writeRollout(host.source.codexHome, 'late-append', rollout({
    timestamp: at(-1000), primary: quota(300, 12.5), secondary: quota(10080, 57, resetSeconds(86400000)),
  }) + '\n', '01')
  await writeRollout(host.source.codexHome, 'later-dir', rollout({ timestamp: at(-2000) }) + '\n')
  const { workspace, draft, save } = quotaWorkspace(host.source)
  const before = structuredClone(workspace)

  const discarded = draft(await host.read())
  assert.deepEqual(discarded.fields.map(({ value }) => value), ['12.5', '43'])
  discarded.fields[0].value = '67'
  assert.deepEqual(workspace, before)

  const { next, accepted, skipped } = save(workspace, draft(await host.read()))
  assert.equal(accepted.length, 2)
  assert.deepEqual(skipped, [])
  const primary = next.state.p_primary
  assert.equal(primary.q_short, 12.5)
  assert.equal(primary.q_week, 43)
  assert.equal(primary.q_other, 42)
  assert.equal(primary[quotaTimeKey('q_short')], at(-1000))
  assert.equal(primary[quotaTimeKey('q_week')], at(-1000))
  assert.equal(primary[quotaResetKey('q_short')], at(3600000))
  assert.equal(primary[quotaResetKey('q_week')], at(86400000))
  assert.equal(primary[RESET_DATE_KEY], before.state.p_primary[RESET_DATE_KEY])
  assert.deepEqual(next.state.p_secondary, before.state.p_secondary)
  assert.equal(next.readings.length, 2)
  const repeated = save(next, draft(await host.read(), next))
  assert.equal(repeated.accepted.length, 0)
  assert.deepEqual(repeated.next, next)
})
