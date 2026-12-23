import assert from 'node:assert/strict'
import test from 'node:test'
import { commitImport } from './commit.js'
import { binding, draftFrom, now, provider, save, setup, snapshot, sources } from './commit.testkit.js'
import { createWorkspaceStore, updateManualQuota } from './workspaceStore.js'
import { quotaResetKey, quotaTimeKey } from '../utils.js'

test('unavailable sources and ineligible windows leave saved state unchanged and manual entry works', () => {
  const full = snapshot.windows['5h']
  const problems = [
    ...['missing', 'unreadable', 'incompatible', 'no_snapshot', 'scan_limited'].map((reason) => ({ reason })),
    ...['invalid', 'stale', 'expired', 'unknown_reset'].map((status) => ({ windows: {
      '5h': { status, observedAt: full.observedAt, resetAt: full.resetAt },
    } })),
  ]
  for (const problem of problems) {
    const workspace = setup()
    const result = draftFrom(workspace, { schemaVersion: 1, sourceId: binding.sourceId, ...problem })
    assert.equal(result.reason, problem.reason)
    assert.equal(result.fields[0].status, problem.windows?.['5h'].status ?? 'missing')
    assert.equal(result.fields[0].value, null)
    if (problem.windows) assert.equal(result.fields[0].observation.observedAt, full.observedAt)
    assert.equal(save(workspace, result).next, workspace)
    const manual = updateManualQuota(workspace, now, provider.id, 'q_session', 31).next
    assert.equal(manual.state[provider.id].q_session, 31)
    assert.equal(manual.state[provider.id][quotaResetKey('q_session')], undefined)
  }
})

test('confirming after a manual write or effective history correction preserves that change', () => {
  const workspace = setup()
  const draft = draftFrom(workspace)
  const manual = updateManualQuota(workspace, now, provider.id, 'q_session', 31).next
  const corrected = {
    ...workspace,
    readings: [{
      id: 'quota-reading:correction', providerId: provider.id, quotaId: 'q_session',
      label: 'Session', type: 'consumed_pct', value: 31, readAt: '2026-12-23T10:15:00Z',
    }],
  }
  for (const updated of [manual, corrected]) {
    const { next, accepted, skipped } = save(updated, draft)
    assert.deepEqual(accepted.map(({ window }) => window), ['7d'])
    assert.equal(skipped[0].status, 'reading_changed')
    assert.equal(next.state[provider.id].q_session, updated.state[provider.id].q_session)
    assert.equal(next.state[provider.id][quotaTimeKey('q_session')], updated.state[provider.id][quotaTimeKey('q_session')])
  }
})

test('confirming rechecks runtime, source, mapped quota type, and freshness', () => {
  const workspace = setup()
  const draft = draftFrom(workspace)
  for (const [options, status] of [
    [{ runtime: false }, 'unavailable'],
    [{ sources: [] }, 'mapping_changed'],
  ]) {
    const result = save(workspace, draft, options)
    assert.equal(result.next, workspace)
    assert.deepEqual(result.skipped.map((entry) => entry.status), [status, status])
  }
  const changedSource = { ...workspace, bindings: { [provider.id]: { ...binding, sourceId: 'different' } } }
  assert.equal(save(changedSource, draft).next, changedSource)

  const changedType = structuredClone(workspace)
  changedType.catalogue.providers[provider.id].quotas[0].type = 'remaining_pct'
  assert.equal(save(changedType, draft).skipped[0].status, 'mapping_changed')
  const removed = structuredClone(workspace)
  removed.catalogue.providers[provider.id].status = 'removed'
  assert.equal(save(removed, draft).next, removed)
  const expired = save(workspace, draft, { now: new Date(snapshot.windows['5h'].resetAt) })
  assert.equal(expired.skipped[0].status, 'expired')
  assert.deepEqual(expired.accepted.map(({ window }) => window), ['7d'])

  const resetLater = { ...snapshot, windows: { '5h': { ...snapshot.windows['5h'], resetAt: '2026-12-24T11:00:00Z' } } }
  const stale = save(workspace, draftFrom(workspace, resetLater), { now: new Date('2026-12-23T16:00:00.001Z') })
  assert.equal(stale.next, workspace)
  assert.equal(stale.skipped[0].status, 'stale')
})

test('a failed transaction leaves old readings intact and the same draft can retry', async () => {
  let durable = setup()
  let rejectNextPut = true
  const indexedDB = {
    open() {
      const request = { result: { transaction: makeTransaction } }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  }
  function makeTransaction() {
    const request = { result: structuredClone(durable) }
    const tx = {
      objectStore: () => ({
        get: () => request,
        put(next) {
          if (rejectNextPut) {
            rejectNextPut = false
            throw new DOMException('Write blocked', 'QuotaExceededError')
          }
          durable = structuredClone(next)
        },
      }),
      abort() {
        tx.aborted = true
        tx.onabort()
      },
    }
    queueMicrotask(() => {
      request.onsuccess()
      if (!tx.aborted) tx.oncomplete()
    })
    return tx
  }

  const workspace = createWorkspaceStore({ indexedDB, now: () => now })
  await workspace.refresh()
  const before = durable
  const draft = draftFrom(before)
  const confirmation = (current, time) => {
    const { next, accepted } = commitImport(current, draft, { runtime: true, sources, now: time })
    return { next, result: accepted }
  }

  await assert.rejects(workspace.write(confirmation), { name: 'QuotaExceededError' })
  assert.equal(durable, before)
  assert.equal(workspace.getSnapshot().revision, before.revision)
  assert.equal(workspace.getSnapshot().storageOk, false)
  assert.deepEqual(workspace.getSnapshot().readings, before.readings)
  assert.equal((await workspace.write(confirmation)).length, 2)
  assert.equal(durable.readings.length, 2)
  assert.equal(workspace.getSnapshot().storageOk, true)
})
