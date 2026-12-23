import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApiClientError } from '../../runner/api-client.js'
import { PROBLEM_REASONS, validStatus } from '../../src/localImport/syncRules.js'
import { runSync } from './run.js'
import { buildStatus, heartbeatSeconds, loadLocalStatuses, needsPublish, recordStatuses, retireStatuses, saveLocalStatuses } from './status.js'
import { MIN, NOW, SOURCES, at, fakeReader, observation, startWorld } from './sync.testkit.js'

async function withWorld(fn) {
  const world = await startWorld()
  const dir = await mkdtemp(join(tmpdir(), 'kairos-sync-status-'))
  try {
    await fn(world, join(dir, 'sync-status.json'))
  } finally {
    await world.close()
    await rm(dir, { force: true, recursive: true })
  }
}

const good = { windows: { '5h': observation(10), '7d': observation(20) } }
// One refresh and its status, at an instant `now` (a number).
async function refresh(world, localFile, raw, now = NOW, { client = world.client } = {}) {
  const result = await runSync({
    config: world.config, sources: SOURCES, reader: fakeReader(raw, { now }), client, now,
  })
  const recorded = await recordStatuses({ client, result, localFile, now, intervalSeconds: world.config.intervalSeconds })
  return { result, recorded }
}
const remote = (world, kind) => world.service.statusRecord(kind)
const statusWrites = (world) => world.service.writes().filter(({ body }) => body.logical_key.startsWith('quota-sync-status:'))

test('the heartbeat is the larger of 15 minutes and the refresh interval', () => {
  assert.equal(heartbeatSeconds(300), 900)
  assert.equal(heartbeatSeconds(60), 900)
  assert.equal(heartbeatSeconds(900), 900)
  assert.equal(heartbeatSeconds(1800), 1800)
})

test('the first run creates one status record per source kind', () => withWorld(async (world, local) => {
  await refresh(world, local, { codex: good, claude: good })
  for (const kind of ['codex', 'claude']) {
    const record = remote(world, kind)
    assert.equal(record.record_type, 'routing_config')
    assert.equal(validStatus(record.payload), true)
    assert.deepEqual(record.payload, {
      schemaVersion: 1, kind, checkedAt: at(0), lastSuccessAt: at(0), lastObservedAt: at(-2 * MIN),
      heartbeatSeconds: 900, scope: 'complete', problem: null,
    })
  }
}))

test('an unchanged status is not rewritten before the heartbeat and is rewritten after it', () => withWorld(async (world, local) => {
  await refresh(world, local, { codex: good, claude: good })
  const first = remote(world, 'codex').version
  const before = statusWrites(world).length
  await refresh(world, local, { codex: good, claude: good }, NOW + 5 * MIN)
  await refresh(world, local, { codex: good, claude: good }, NOW + 10 * MIN)
  assert.equal(statusWrites(world).length, before)
  assert.equal(remote(world, 'codex').version, first)
  assert.equal(remote(world, 'codex').payload.checkedAt, at(0))

  await refresh(world, local, { codex: good, claude: good }, NOW + 15 * MIN)
  assert.equal(remote(world, 'codex').version, first + 1)
  assert.equal(remote(world, 'codex').payload.checkedAt, at(15 * MIN))
  assert.equal(remote(world, 'codex').payload.lastSuccessAt, at(15 * MIN))
}))

test('a changed problem is published at once, with the time it started', () => withWorld(async (world, local) => {
  await refresh(world, local, { codex: good, claude: good })
  const broken = { reason: 'incompatible' }
  await refresh(world, local, { codex: broken, claude: good }, NOW + 5 * MIN)
  const problem = remote(world, 'codex').payload
  assert.deepEqual(problem.problem, { reason: 'incompatible', since: at(5 * MIN) })
  // The last good time is kept, not moved by the failed run.
  assert.equal(problem.lastSuccessAt, at(0))
  assert.equal(problem.lastObservedAt, at(-2 * MIN))
  assert.equal(problem.checkedAt, at(5 * MIN))

  // The same problem later keeps its start and is not rewritten before the heartbeat.
  const version = remote(world, 'codex').version
  await refresh(world, local, { codex: broken, claude: good }, NOW + 10 * MIN)
  assert.equal(remote(world, 'codex').version, version)
  // A different problem replaces it with a new start.
  await refresh(world, local, { codex: { reason: 'missing' }, claude: good }, NOW + 20 * MIN)
  assert.deepEqual(remote(world, 'codex').payload.problem, { reason: 'missing', since: at(20 * MIN) })
  // Recovery clears the problem and advances the success times.
  await refresh(world, local, { codex: good, claude: good }, NOW + 25 * MIN)
  const healed = remote(world, 'codex').payload
  assert.equal(healed.problem, null)
  assert.equal(healed.lastSuccessAt, at(25 * MIN))
}))

test('success times advance only on success, and a source with nothing usable is not a problem', () => withWorld(async (world, local) => {
  await refresh(world, local, { codex: good, claude: good })
  const stale = { windows: { '5h': observation(10, { observedAt: at(-13 * 60 * MIN) }), '7d': observation(20, { observedAt: at(-13 * 60 * MIN) }) } }
  await refresh(world, local, { codex: stale, claude: good }, NOW + 15 * MIN)
  const payload = remote(world, 'codex').payload
  assert.equal(payload.problem, null)
  assert.equal(payload.checkedAt, at(15 * MIN))
  assert.equal(payload.lastSuccessAt, at(0))
  assert.equal(payload.lastObservedAt, at(-2 * MIN))
}))

test('every reason a source can report is accepted by the shared validator', () => {
  for (const reason of PROBLEM_REASONS) {
    const status = buildStatus({
      kind: 'codex', entries: [{ sourceId: 's', kind: 'codex', scope: 'complete', outcome: 'problem', reason, windows: [] }],
      previous: null, now: NOW, intervalSeconds: 300,
    })
    assert.equal(validStatus(status), true, reason)
    assert.equal(status.problem.reason, reason)
  }
})

test('two sources of one kind publish one status: a problem wins and the newest observation is kept', () => {
  const entries = [
    { sourceId: 'a', kind: 'codex', scope: 'complete', outcome: 'ok', lastObservedAt: at(-5 * MIN), windows: [] },
    { sourceId: 'b', kind: 'codex', scope: 'limited', outcome: 'problem', reason: 'unreadable', windows: [] },
    { sourceId: 'c', kind: 'codex', scope: 'complete', outcome: 'ok', lastObservedAt: at(-3 * MIN), windows: [] },
  ]
  const status = buildStatus({ kind: 'codex', entries, previous: null, now: NOW, intervalSeconds: 300 })
  assert.equal(status.problem.reason, 'unreadable')
  assert.equal(status.scope, 'limited')
  assert.equal(status.lastObservedAt, at(-3 * MIN))
  assert.equal(status.lastSuccessAt, at(0))
})

test('a refused client is a backend_rejected problem and an unreachable one a backend_unreachable problem', () => withWorld(async (world, local) => {
  world.service.failNext(403, { code: 'LAN_ONLY', message: 'Access denied' })
  const { result, recorded } = await refresh(world, local, { codex: good, claude: good })
  assert.deepEqual(result.sources.map(({ reason }) => reason), ['backend_rejected', 'backend_rejected'])
  assert.equal(recorded.statuses.codex.problem.reason, 'backend_rejected')
  assert.equal(world.service.statusRecord('codex'), null)

  world.service.setOffline(true)
  const second = await refresh(world, local, { codex: good, claude: good }, NOW + 5 * MIN)
  assert.deepEqual(second.result.sources.map(({ reason }) => reason), ['backend_unreachable', 'backend_unreachable'])
  assert.equal(second.recorded.statuses.codex.problem.reason, 'backend_unreachable')
}))

test('with an unreachable service the status is kept locally, the run does not fail, and it is published on recovery', () => withWorld(async (world, local) => {
  world.service.setOffline(true)
  const down = await refresh(world, local, { codex: good, claude: good })
  assert.deepEqual(down.recorded.published, [])
  const saved = await loadLocalStatuses(local)
  assert.equal(saved.codex.problem.reason, 'backend_unreachable')
  assert.equal(saved.codex.problem.since, at(0))
  assert.equal((await stat(local)).mode & 0o777, 0o600)

  world.service.setOffline(false)
  const up = await refresh(world, local, { codex: good, claude: good }, NOW + 5 * MIN)
  assert.deepEqual(up.recorded.published.sort(), ['claude', 'codex'])
  const healed = remote(world, 'codex').payload
  assert.equal(healed.problem, null)
  assert.equal(healed.lastSuccessAt, at(5 * MIN))
}))

test('a status that cannot be written does not fail the run', () => withWorld(async (world, local) => {
  const failing = {
    ...world.client,
    create: async (type, key, payload) => {
      if (key.startsWith('quota-sync-status:')) throw new ApiClientError('network', 'Request failed')
      return world.client.create(type, key, payload)
    },
  }
  const { result, recorded } = await refresh(world, local, { codex: good, claude: good }, NOW, { client: failing })
  assert.deepEqual(result.sources.map(({ outcome }) => outcome), ['ok', 'ok'])
  assert.deepEqual(recorded.published, [])
  assert.deepEqual(recorded.failed.map(({ kind, reason }) => [kind, reason]), [['codex', 'network'], ['claude', 'network']])
  assert.equal(world.service.statusRecord('codex'), null)
  // Still kept locally, and published by the next run that can.
  assert.equal((await loadLocalStatuses(local)).codex.problem, null)
  const next = await refresh(world, local, { codex: good, claude: good }, NOW + 5 * MIN)
  assert.deepEqual(next.recorded.published.sort(), ['claude', 'codex'])
}))

test('the publish rule: new record, changed content, or a heartbeat that has passed', () => {
  const next = buildStatus({
    kind: 'codex', entries: [{ sourceId: 's', kind: 'codex', scope: 'complete', outcome: 'ok', lastObservedAt: at(-MIN), windows: [] }],
    previous: null, now: NOW, intervalSeconds: 300,
  })
  assert.equal(needsPublish(null, next, NOW), true)
  assert.equal(needsPublish(next, next, NOW + 14 * MIN), false)
  assert.equal(needsPublish(next, next, NOW + 15 * MIN), true)
  assert.equal(needsPublish(next, { ...next, scope: 'limited' }, NOW + MIN), true)
  assert.equal(needsPublish(next, { ...next, problem: { reason: 'missing', since: at(0) } }, NOW + MIN), true)
  // Times that only move with the clock are not a change.
  assert.equal(needsPublish(next, { ...next, lastSuccessAt: at(MIN), lastObservedAt: at(0), checkedAt: at(MIN) }, NOW + MIN), false)
  // An invalid remote payload is replaced.
  assert.equal(needsPublish({ nonsense: true }, next, NOW), true)
})

test('the local copy ignores anything that is not a valid status', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kairos-sync-status-local-'))
  try {
    const file = join(dir, 'sync-status.json')
    assert.deepEqual(await loadLocalStatuses(file), {})
    const status = buildStatus({ kind: 'claude', entries: [], previous: null, now: NOW, intervalSeconds: 300 })
    await saveLocalStatuses(file, { claude: status, codex: { nope: true }, other: status })
    assert.deepEqual(Object.keys(await loadLocalStatuses(file)), ['claude'])
    assert.match(await readFile(file, 'utf8'), /"schemaVersion": 1/)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})

test('Orca statuses retain successful times across independent failures and retire by kind', () => withWorld(async (world, localFile) => {
  const kinds = ['orca-claude', 'orca-codex']
  const update = async (now, outcomes) => recordStatuses({
    client: world.client, localFile, now, intervalSeconds: 300,
    result: {
      sources: kinds.map((kind, index) => ({ kind, scope: 'complete', ...outcomes[index] })),
      statusRecords: Object.fromEntries(kinds.map(kind => [kind, remote(world, kind)])),
    },
  })
  const good = { outcome: 'ok', lastObservedAt: at(-MIN) }
  assert.deepEqual((await update(NOW, [good, good])).published.sort(), [...kinds].sort())
  assert.deepEqual((await update(NOW + MIN, [good, good])).published, [])
  const absent = { outcome: 'problem', reason: 'no_snapshot' }
  const changed = await update(NOW + 2 * MIN, [absent, good])
  assert.deepEqual(changed.published, ['orca-claude'])
  assert.equal(changed.statuses['orca-claude'].lastSuccessAt, at(MIN))
  assert.equal(changed.statuses['orca-claude'].lastObservedAt, at(-MIN))
  assert.equal(remote(world, 'orca-claude').payload.problem.reason, 'no_snapshot')
  assert.equal(remote(world, 'orca-codex').payload.problem, null)
  await update(NOW + 15 * MIN, [good, { outcome: 'problem', reason: 'incompatible' }])
  assert.equal(remote(world, 'orca-claude').payload.problem, null)
  assert.equal(remote(world, 'orca-codex').payload.problem.reason, 'incompatible')
  await retireStatuses({ client: world.client, kinds: ['orca-claude'], localFile })
  assert.equal(remote(world, 'orca-claude').payload.retired, true)
  assert.equal(remote(world, 'orca-codex').payload.problem.reason, 'incompatible')
  assert.deepEqual(Object.keys(await loadLocalStatuses(localFile)), ['orca-codex'])
}))
