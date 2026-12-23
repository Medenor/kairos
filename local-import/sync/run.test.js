import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createReader } from '../read.js'
import { captureClaude } from '../capture-claude.js'
import { claudeInput, makeFixture, orcaPoint, orcaReadings, orcaSeries, rollout, writeRollout } from '../adapters/fixtures.js'
import { readOrca } from '../adapters/orca.js'
import { runSync } from './run.js'
import { recordStatuses } from './status.js'
import {
  CLAUDE_ID, CLAUDE_Q_SESSION, CLAUDE_Q_WEEK, HOUR, MIN, NOW, SOURCES, WEEKLY_ID, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK,
  at, baseConfig, claudeProvider, codexProvider, fakeReader, observation, startWorld,
} from './sync.testkit.js'
import { createSyncClient } from './apiClient.js'
import { applyServerRecords } from '../../src/stateTransitions.js'
import { currentReadings } from '../../src/history/currentReadings.js'
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'

async function withWorld(fn, options) {
  const world = await startWorld(options)
  try {
    await fn(world)
  } finally {
    await world.close()
  }
}

const run = (world, raw, extra = {}) => runSync({
  config: world.config, sources: SOURCES, reader: fakeReader(raw, { now: NOW }), client: world.client, now: NOW, ...extra,
})
const summary = (result, sourceId) => result.sources.find((entry) => entry.sourceId === sourceId)
const windows = (usedPct5h, usedPct7d, extra = {}) => ({ windows: { '5h': observation(usedPct5h, extra), '7d': observation(usedPct7d, extra) } })

test('writes both windows of a Codex source and a second client sees them', () => withWorld(async (world) => {
  const result = await run(world, { codex: windows(21.5, 43) })
  assert.equal(summary(result, 'my-codex').outcome, 'ok')
  assert.deepEqual(summary(result, 'my-codex').windows.map(({ window, outcome }) => [window, outcome]), [['5h', 'written'], ['7d', 'written']])

  const second = createSyncClient({ apiBase: world.service.url, workspaceId: world.service.workspaceId })
  const items = await second.list()
  const { state } = applyServerRecords({ state: {}, recordIndex: {}, weeklyHistory: [], historyIndex: {} }, items, { now: new Date(NOW) })
  assert.equal(state[WEEKLY_ID][WEEKLY_Q_SESSION], 21.5)
  assert.equal(state[WEEKLY_ID][WEEKLY_Q_WEEK], 43)
  assert.equal(state[WEEKLY_ID][quotaTimeKey(WEEKLY_Q_WEEK)], at(-2 * MIN))
  assert.equal(state[WEEKLY_ID][quotaResetKey(WEEKLY_Q_WEEK)], at(2 * HOUR))
  const rows = world.service.readingRows()
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((row) => row.source), ['codex', 'codex'])
  assert.deepEqual(rows.map((row) => row.quotaId).sort(), [WEEKLY_Q_SESSION, WEEKLY_Q_WEEK].sort())
  // The Claude source had no data in this run: it reports it instead of writing.
  assert.equal(summary(result, 'my-claude').outcome, 'problem')
}))

test('writes both windows of a Claude source', () => withWorld(async (world) => {
  await run(world, { claude: windows(10, 20) })
  assert.equal(world.service.quotaValue(CLAUDE_ID, CLAUDE_Q_SESSION), 10)
  assert.equal(world.service.quotaValue(CLAUDE_ID, CLAUDE_Q_WEEK), 20)
  assert.deepEqual([...new Set(world.service.readingRows().map((row) => row.source))], ['claude'])
}))

test('skips stale, expired, invalid and unknown-reset windows and still writes the other one', async () => {
  const cases = {
    stale: observation(10, { observedAt: at(-6 * HOUR) }),
    expired: observation(10, { resetAt: at(-MIN) }),
    invalid: observation(140),
    unknown_reset: observation(10, { resetAt: null }),
  }
  for (const [reason, bad] of Object.entries(cases)) {
    await withWorld(async (world) => {
      const result = await run(world, { codex: { windows: { '5h': bad, '7d': observation(50) } } })
      const codex = summary(result, 'my-codex')
      const five = codex.windows.find(({ window }) => window === '5h')
      assert.deepEqual([five.outcome, five.reason], ['skipped', reason], reason)
      assert.equal(codex.windows.find(({ window }) => window === '7d').outcome, 'written')
      assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), undefined)
      assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_SESSION), undefined)
      assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 50)
    })
  }
})

test('a source with no usable window is skipped with the reason and writes nothing', () => withWorld(async (world) => {
  const result = await run(world, { codex: windows(10, 20, { observedAt: at(-13 * HOUR) }) })
  assert.deepEqual([summary(result, 'my-codex').outcome, summary(result, 'my-codex').reason], ['skipped', 'stale'])
  assert.equal(world.service.writes().length, 0)
}))

test('maps only the windows chosen at setup', () => withWorld(async (world) => {
  const config = baseConfig(world.service.url, { 'my-codex': { providerId: WEEKLY_ID, windows: { '7d': WEEKLY_Q_WEEK } } })
  const result = await run(world, { codex: windows(21.5, 43) }, { config })
  assert.deepEqual(summary(result, 'my-codex').windows.map(({ window }) => window), ['7d'])
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 43)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), undefined)
  assert.equal(summary(result, 'my-claude'), undefined)
}))

test('converts to the remaining percentage for a remaining_pct quota', () => {
  const provider = codexProvider({
    quotas: codexProvider().quotas.map((quota) => (quota.id === WEEKLY_Q_WEEK ? { ...quota, type: 'remaining_pct' } : quota)),
  })
  return withWorld(async (world) => {
    await run(world, { codex: windows(21.5, 43) })
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 57)
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 21.5)
    const row = world.service.readingRows().find(({ quotaId }) => quotaId === WEEKLY_Q_WEEK)
    assert.deepEqual([row.type, row.value], ['remaining_pct', 57])
  }, { providers: [provider, claudeProvider()] })
})

test('keeps a manual reading that is newer than the observation', () => withWorld(async (world) => {
  const [provider] = world.providers
  world.service.seedManual(provider, WEEKLY_Q_WEEK, 77, at(-MIN), at(HOUR))
  const result = await run(world, { codex: windows(21.5, 43) })
  const week = summary(result, 'my-codex').windows.find(({ window }) => window === '7d')
  assert.deepEqual([week.outcome, week.reason], ['skipped', 'newer_saved'])
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 77)
  assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), at(-MIN))
  // The other window had nothing saved and is written.
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 21.5)
  // The source still counts as confirmed: a skipped newer reading is not a failure.
  assert.equal(summary(result, 'my-codex').outcome, 'ok')
}))

test('completes a reading whose row was stored but whose live records were not', () => withWorld(async (world) => {
  await run(world, { codex: windows(21.5, 43) })
  // A crash after the row and the value but before the stamp and the reset: the overlay hides the gap
  // from the decision, yet the stored state is incomplete and must be completed.
  for (const record of [...world.service.records.values()]) {
    if (record.record_type === 'quota_state' && /:__(ts|reset)_/.test(record.logical_key)) record.deleted_at = at(0)
  }
  assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), undefined)
  const second = await run(world, { codex: windows(21.5, 43) })
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 43)
  assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), at(-2 * MIN))
  assert.equal(world.service.quotaReset(WEEKLY_ID, WEEKLY_Q_WEEK), at(2 * HOUR))
  assert.equal(world.service.readingRows().length, 2)
  assert.deepEqual(summary(second, 'my-codex').windows.map(({ reason }) => reason), ['repaired', 'repaired'])
}))

test('overwrites an older manual reading', () => withWorld(async (world) => {
  const [provider] = world.providers
  world.service.seedManual(provider, WEEKLY_Q_WEEK, 77, at(-30 * MIN), at(HOUR))
  await run(world, { codex: windows(21.5, 43) })
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 43)
  assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), at(-2 * MIN))
}))

test('the same observation twice leaves one reading row and an unchanged age', () => withWorld(async (world) => {
  await run(world, { codex: windows(21.5, 43) })
  const before = world.service.writes().length
  const second = await run(world, { codex: windows(21.5, 43) })
  assert.equal(world.service.writes().length, before)
  assert.equal(world.service.readingRows().length, 2)
  assert.deepEqual(summary(second, 'my-codex').windows.map(({ reason }) => reason), ['duplicate', 'duplicate'])
  assert.equal(summary(second, 'my-codex').outcome, 'ok')
  assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), at(-2 * MIN))
}))

test('a newer observation updates the same records in place', () => withWorld(async (world) => {
  await run(world, { codex: windows(21.5, 43) })
  await run(world, { codex: { windows: { '5h': observation(25, { observedAt: at(-MIN) }), '7d': observation(44, { observedAt: at(-MIN) }) } } })
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 44)
  assert.equal(world.service.find(`${WEEKLY_ID}:${WEEKLY_Q_WEEK}`, 'quota_state').version, 2)
  assert.equal(world.service.readingRows().length, 4)
}))

test('a version conflict from another device is resolved in favor of the newer value', () => withWorld(async (world) => {
  await run(world, { codex: windows(21.5, 43) })
  const weekKey = `${WEEKLY_ID}:${WEEKLY_Q_WEEK}`
  const get = (key) => world.client.getByKey('quota_state', key)
  let bumped = false
  // Another device saves a manual reading, newer than our next observation, between our read and our write.
  const racing = {
    ...world.client,
    async update(target, payload) {
      if (!bumped && target.logical_key === weekKey) {
        bumped = true
        await world.client.update(await get(weekKey), { value: 99 })
        await world.client.update(await get(`${WEEKLY_ID}:${quotaTimeKey(WEEKLY_Q_WEEK)}`), { value: at(-10 * 1000) })
      }
      return world.client.update(target, payload)
    },
  }
  const result = await run(world, { codex: { windows: { '5h': observation(30, { observedAt: at(-MIN) }), '7d': observation(44, { observedAt: at(-MIN) }) } } }, { client: racing })
  assert.equal(bumped, true)
  const week = summary(result, 'my-codex').windows.find(({ window }) => window === '7d')
  assert.deepEqual([week.outcome, week.reason], ['skipped', 'newer_saved'])
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 99)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 30)
}))

test('a version conflict that only touches the record is retried and the reading is written', () => withWorld(async (world) => {
  await run(world, { codex: windows(21.5, 43) })
  let bumped = false
  const racing = {
    ...world.client,
    async update(target, payload) {
      if (!bumped) {
        bumped = true
        // Another run rewrites the same value: the version moves, the reading does not.
        await world.client.update(target, { value: target.payload.value })
      }
      return world.client.update(target, payload)
    },
  }
  await run(world, { codex: { windows: { '5h': observation(30, { observedAt: at(-MIN) }), '7d': observation(44, { observedAt: at(-MIN) }) } } }, { client: racing })
  assert.equal(bumped, true)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 44)
}))

test('two overlapping runs produce one set of records', () => withWorld(async (world) => {
  const raw = { codex: windows(21.5, 43), claude: windows(10, 20) }
  await Promise.all([run(world, raw), run(world, raw), run(world, raw)])
  const keys = [...world.service.records.values()].filter((r) => !r.deleted_at).map((r) => `${r.record_type}|${r.logical_key}`)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(world.service.readingRows().length, 4)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 43)
  assert.equal(world.service.quotaValue(CLAUDE_ID, CLAUDE_Q_WEEK), 20)
}))

test('never writes an unmapped quota, a currency quota or another record', () => withWorld(async (world) => {
  const config = baseConfig(world.service.url, { 'my-codex': { providerId: WEEKLY_ID, windows: { '7d': WEEKLY_Q_WEEK } } })
  await run(world, { codex: windows(21.5, 43) }, { config })
  const written = world.service.writes().map(({ body }) => `${body.record_type}|${body.logical_key}`).sort()
  assert.deepEqual(written, [
    `quota_state|${WEEKLY_ID}:${WEEKLY_Q_WEEK}`,
    `quota_state|${WEEKLY_ID}:${quotaResetKey(WEEKLY_Q_WEEK)}`,
    `quota_state|${WEEKLY_ID}:${quotaTimeKey(WEEKLY_Q_WEEK)}`,
    `snapshot|${world.service.readingRows()[0].id}`,
  ].sort())
}))

test('a mapped quota that became a currency quota is a broken mapping and nothing is written for it', () => {
  const retyped = codexProvider({
    quotas: codexProvider().quotas.map((quota) => (quota.id === WEEKLY_Q_WEEK ? { ...quota, type: 'currency', currency: '€', lowBalance: 5 } : quota)),
  })
  return withWorld(async (world) => {
    const result = await run(world, { codex: windows(21.5, 43) })
    const week = summary(result, 'my-codex').windows.find(({ window }) => window === '7d')
    assert.deepEqual([week.outcome, week.reason], ['skipped', 'mapping_broken'])
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), undefined)
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 21.5)
  }, { providers: [retyped, claudeProvider()] })
})

test('never writes an observation that lies in the future', () => withWorld(async (world) => {
  const result = await run(world, { codex: windows(21.5, 43, { observedAt: at(5 * MIN) }) })
  assert.deepEqual(summary(result, 'my-codex').windows.map(({ reason }) => reason), ['invalid', 'invalid'])
  assert.equal(world.service.writes().length, 0)
}))

test('a dry run decides and reports but writes nothing', () => withWorld(async (world) => {
  const result = await run(world, { codex: windows(21.5, 43), claude: windows(10, 20) }, { dryRun: true })
  assert.equal(world.service.writes().length, 0)
  assert.deepEqual(summary(result, 'my-codex').windows.map(({ outcome }) => outcome), ['would_write', 'would_write'])
  assert.equal(result.dryRun, true)
}))

test('the effective reading the decision uses is the dashboard overlay of live state and history', () => withWorld(async (world) => {
  await run(world, { codex: windows(21.5, 43) })
  const items = await world.client.list()
  const { state } = applyServerRecords({ state: {}, recordIndex: {}, weeklyHistory: [], historyIndex: {} }, items, { now: new Date(NOW) })
  const history = world.service.readingRows()
  const merged = currentReadings(state, world.providers, history, NOW)
  assert.equal(merged[WEEKLY_ID][WEEKLY_Q_WEEK], 43)
}))

// Failure and drift cases (Story 2), on the real 009 readers over synthetic CLI data.
const drift = async (t) => {
  const root = await makeFixture(t)
  const claudeDir = join(root, 'claude')
  await mkdir(claudeDir, { mode: 0o700 })
  const sources = [
    { id: 'my-codex', label: 'Codex', kind: 'codex', codexHome: join(root, 'codex') },
    { id: 'my-claude', label: 'Claude', kind: 'claude', capturePath: join(claudeDir, 'quota.json') },
  ]
  return { root, sources }
}
const realRun = async (world, sources, now = NOW) => {
  const result = await runSync({
    config: world.config, sources, reader: createReader(sources, { now: () => now }), client: world.client, now,
  })
  const recorded = await recordStatuses({
    client: world.client, result, localFile: join(sources[0].codexHome, '..', 'sync-status.json'), now, intervalSeconds: 300,
  })
  return { result, recorded }
}

test('records of an unknown shape are reported as incompatible and the last good values stay', async (t) => {
  const { root, sources } = await drift(t)
  await writeRollout(sources[0].codexHome, 'a', `${rollout()}\n`)
  await captureClaude(sources[1], claudeInput(12, 34), NOW - 1000)
  await withWorld(async (world) => {
    const first = await realRun(world, sources)
    assert.deepEqual(first.result.sources.map(({ outcome }) => outcome), ['ok', 'ok'])
    const written = world.service.writes().length
    const kept = world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK)

    // The CLI renames the duration key: the record is no longer understood, and nothing is read as empty.
    await rm(sources[0].codexHome, { recursive: true, force: true })
    const renamed = rollout({ primary: { window_mins: 300, used_percent: 40, resets_at: (NOW + 3600000) / 1000 }, secondary: null })
    await writeRollout(sources[0].codexHome, 'b', `${renamed}\n`)
    const later = NOW + 10 * MIN
    const second = await realRun(world, sources, later)
    const codex = second.result.sources.find(({ sourceId }) => sourceId === 'my-codex')
    assert.deepEqual([codex.outcome, codex.reason], ['problem', 'incompatible'])
    assert.equal(world.service.writes().length - written, 1, 'only the status changed')
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), kept)
    const status = world.service.statusRecord('codex').payload
    assert.equal(status.problem.reason, 'incompatible')
    assert.equal(status.lastSuccessAt, at(0), 'the time the source last worked')
    assert.equal(world.service.statusRecord('claude').payload.problem, null)
  })
  assert.ok(root)
})

test('a Claude capture whose rate limits were not recognized is incompatible', async (t) => {
  const { sources } = await drift(t)
  await captureClaude(sources[1], claudeInput(12, 34), NOW - 3000)
  await captureClaude(sources[1], { rate_limits: { five_hour: { percent: 10 }, seven_day: { percent: 20 } } }, NOW - 2000)
  await withWorld(async (world) => {
    const { result, recorded } = await realRun(world, sources)
    const claude = result.sources.find(({ sourceId }) => sourceId === 'my-claude')
    assert.deepEqual([claude.outcome, claude.reason], ['problem', 'incompatible'])
    assert.equal(recorded.statuses.claude.problem.reason, 'incompatible')
    assert.equal(world.service.quotaValue(CLAUDE_ID, CLAUDE_Q_WEEK), undefined)
  })
})

test('a missing capture file is reported as missing, not as an empty source', async (t) => {
  const { sources } = await drift(t)
  await withWorld(async (world) => {
    const { result } = await realRun(world, sources)
    const claude = result.sources.find(({ sourceId }) => sourceId === 'my-claude')
    assert.deepEqual([claude.outcome, claude.reason], ['problem', 'missing'])
    assert.equal(world.service.writes().length > 0, true, 'the status is still published')
    assert.equal(world.service.readingRows().length, 0)
  })
})

test('a deleted or retyped mapped quota is a broken mapping: nothing is written and the status says so', async (t) => {
  const { sources } = await drift(t)
  await writeRollout(sources[0].codexHome, 'a', `${rollout()}\n`)
  const shrunk = codexProvider({
    quotas: [{ id: 'q_other222', label: 'Other', type: 'consumed_pct', currency: null, lowBalance: null, gates: null, subnote: null }],
  })
  await withWorld(async (world) => {
    const { result, recorded } = await realRun(world, sources)
    const codex = result.sources.find(({ sourceId }) => sourceId === 'my-codex')
    assert.deepEqual([codex.outcome, codex.reason], ['problem', 'mapping_broken'])
    assert.equal(recorded.statuses.codex.problem.reason, 'mapping_broken')
    assert.equal(world.service.readingRows().length, 0)
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), undefined)
  }, { providers: [shrunk, claudeProvider()] })
})

test('a provider removed from the dashboard is a broken mapping', async (t) => {
  const { sources } = await drift(t)
  await writeRollout(sources[0].codexHome, 'a', `${rollout()}\n`)
  await withWorld(async (world) => {
    const { result } = await realRun(world, sources)
    assert.deepEqual(result.sources.map(({ reason }) => reason).slice(0, 1), ['mapping_broken'])
    assert.equal(world.service.readingRows().length, 0)
  }, { providers: [claudeProvider()] })
})

test('a format change is incompatible while older readable sessions are still on disk', async (t) => {
  const { sources } = await drift(t)
  await writeRollout(sources[0].codexHome, 'a', `${rollout()}\n`)
  await withWorld(async (world) => {
    await realRun(world, sources)
    const kept = world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK)
    const renamed = rollout({ timestamp: at(5 * MIN), primary: { window_mins: 300, used_percent: 40 }, secondary: null })
    await writeRollout(sources[0].codexHome, 'b', `${renamed}\n`)
    const { result } = await realRun(world, sources, NOW + 10 * MIN)
    const codex = result.sources.find(({ sourceId }) => sourceId === 'my-codex')
    assert.deepEqual([codex.outcome, codex.reason], ['problem', 'incompatible'])
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), kept)
    assert.equal(world.service.statusRecord('codex').payload.problem.reason, 'incompatible')
  })
})

test('one broken quota of two is published as a broken mapping while the other window is still written', async (t) => {
  const { sources } = await drift(t)
  await writeRollout(sources[0].codexHome, 'a', `${rollout()}\n`)
  const retyped = codexProvider({
    quotas: codexProvider().quotas.map((quota) => (quota.id === WEEKLY_Q_WEEK ? { ...quota, type: 'currency', currency: '€', lowBalance: 5 } : quota)),
  })
  await withWorld(async (world) => {
    const { result } = await realRun(world, sources)
    const codex = result.sources.find(({ sourceId }) => sourceId === 'my-codex')
    assert.deepEqual([codex.outcome, codex.reason], ['problem', 'mapping_broken'])
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 21.5)
    const status = world.service.statusRecord('codex').payload
    assert.equal(status.problem.reason, 'mapping_broken')
    assert.deepEqual(status.problem.windows, ['7d'])
    assert.equal(status.lastSuccessAt, at(0), 'the healthy window still counts as a success')
  }, { providers: [retyped, claudeProvider()] })
})

test('a mapped source missing from the presets file is published under its kind', async (t) => {
  const { sources } = await drift(t)
  await withWorld(async (world) => {
    const mapping = { kind: 'claude', providerId: CLAUDE_ID, windows: { '7d': CLAUDE_Q_WEEK } }
    const config = baseConfig(world.service.url, { gone: mapping })
    const result = await runSync({ config, sources, reader: createReader(sources), client: world.client, now: NOW })
    assert.deepEqual([result.sources[0].kind, result.sources[0].reason], ['claude', 'mapping_broken'])
  })
})

test('a first reading saved by another writer between the read and the create is not overwritten', () => withWorld(async (world) => {
  const [provider] = world.providers
  const weekKey = `${WEEKLY_ID}:${WEEKLY_Q_WEEK}`
  let raced = false
  const racing = {
    ...world.client,
    async create(recordType, logicalKey, payload) {
      if (!raced && logicalKey === weekKey) {
        raced = true
        world.service.seedManual(provider, WEEKLY_Q_WEEK, 99, at(-MIN), at(HOUR))
      }
      return world.client.create(recordType, logicalKey, payload)
    },
  }
  const result = await run(world, { codex: windows(21.5, 43) }, { client: racing })
  assert.equal(raced, true)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 99)
  assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), at(-MIN))
  const week = summary(result, 'my-codex').windows.find(({ window }) => window === '7d')
  assert.deepEqual([week.outcome, week.reason], ['skipped', 'newer_saved'])
}))

test('mixed sources choose one freshest candidate per quota, with classic precedence for incoming ties', async () => {
  const sources = [...SOURCES, { id: 'app', kind: 'orca-codex' }]
  const target = { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } }
  for (const reverse of [false, true]) {
    const entries = [['my-codex', target], ['app', target]]
    if (reverse) entries.reverse()
    await withWorld(async (world) => {
      const reader = createReader(sources, { now: () => NOW, adapters: {
        codex: async () => windows(30, 40),
        'orca-codex': async () => ({ windows: {
          '5h': observation(50, { observedAt: at(-MIN) }), '7d': observation(60),
        } }),
      } })
      const refresh = (extra = {}) => run(world, {}, { sources, reader, ...extra })
      const dry = await refresh({ dryRun: true })
      assert.equal(dry.sources.flatMap(source => source.windows).filter(window => window.outcome === 'would_write').length, 2)
      assert.equal(world.service.writes().length, 0)
      await refresh()
      assert.deepEqual(world.service.readingRows().map(({ source, value }) => [source, value]).sort(), [['codex', 40], ['orca-codex', 50]])
      const replay = await refresh()
      assert.equal(replay.sources.flatMap(source => source.windows).some(window => window.outcome === 'written'), false)
      assert.equal(world.service.readingRows().length, 2)
    }, { mappings: Object.fromEntries(entries) })
  }
})

test('an incompatible Orca file preserves its reading while the matching classic source keeps updating', async (t) => {
  const root = await makeFixture(t)
  const readingsPath = join(root, 'orca.json')
  const sources = [...SOURCES, { id: 'app', kind: 'orca-codex', account: 'default', readingsPath }]
  const target = { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } }
  await withWorld(async (world) => {
    let terminalTime = at(-4 * MIN)
    const reader = createReader(sources, { now: () => NOW, adapters: {
      codex: async () => ({ windows: { '5h': observation(30, { observedAt: terminalTime }) } }),
      'orca-codex': readOrca,
    } })
    const refresh = async (offset) => {
      const result = await run(world, {}, { reader, sources, now: NOW + offset })
      await recordStatuses({ client: world.client, result, localFile: join(root, 'status.json'), now: NOW + offset, intervalSeconds: 300 })
      return result
    }
    await writeFile(readingsPath, JSON.stringify(orcaReadings({
      'local|codex|default|session': orcaSeries(300, orcaPoint(21.5, -3 * MIN)),
    })))
    await refresh(0)
    await writeFile(readingsPath, JSON.stringify({ version: 2, series: {} }))
    terminalTime = at(-MIN)
    const result = await refresh(MIN)
    assert.equal(summary(result, 'app').reason, 'incompatible')
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 30)
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 48)
    assert.equal(world.service.quotaStamp(WEEKLY_ID, WEEKLY_Q_WEEK), at(-4000))
    assert.equal(world.service.statusRecord('orca-codex').payload.lastSuccessAt, at(0))
    assert.equal(world.service.statusRecord('codex').payload.problem, null)

    await writeFile(readingsPath, JSON.stringify(orcaReadings()))
    await refresh(2 * MIN)
    assert.equal(world.service.statusRecord('orca-codex').payload.problem, null)
    assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 21.5)
  }, { mappings: { app: target, 'my-codex': target } })
})

test('legacy mapping kinds are checked before a conflicting target can be written', () => withWorld(async (world) => {
  const sources = [...SOURCES, { id: 'app', kind: 'orca-claude' }]
  const reader = createReader(sources, { now: () => NOW, adapters: {
    codex: async () => windows(30, 50),
    'orca-claude': async () => windows(40, 60),
  } })
  const result = await run(world, {}, { sources, reader })
  assert.equal(summary(result, 'app').reason, 'mapping_broken')
  assert.equal(summary(result, 'my-codex').reason, 'mapping_broken')
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), undefined)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 30)
}, { mappings: {
  'my-codex': { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } },
  app: { providerId: WEEKLY_ID, windows: { '7d': WEEKLY_Q_WEEK } },
} }))

test('mixed sync repairs only the saved winner and leaves an equal-time manual reading intact', () => withWorld(async (world) => {
  const sources = [...SOURCES, { id: 'app', kind: 'orca-codex' }]
  const reader = createReader(sources, { now: () => NOW, adapters: {
    codex: async () => ({ windows: {
      '5h': observation(30, { observedAt: at(-MIN) }), '7d': observation(40),
    } }),
    'orca-codex': async () => ({ windows: {
      '5h': observation(50), '7d': observation(60),
    } }),
  } })
  world.service.seedManual(world.providers[0], WEEKLY_Q_WEEK, 75, at(-2 * MIN), at(HOUR))
  const refresh = () => run(world, {}, { sources, reader })
  const result = await refresh()
  assert.equal(summary(result, 'app').windows[0].reason, 'superseded')
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 75)
  const reset = world.service.find(`${WEEKLY_ID}:${quotaResetKey(WEEKLY_Q_SESSION)}`, 'quota_state')
  world.service.records.get(reset.id).deleted_at = at(0)
  assert.equal(world.service.quotaReset(WEEKLY_ID, WEEKLY_Q_SESSION), undefined)
  const repaired = await refresh()
  assert.equal(summary(repaired, 'my-codex').windows[0].reason, 'repaired')
  assert.equal(world.service.quotaReset(WEEKLY_ID, WEEKLY_Q_SESSION), at(2 * HOUR))
  assert.equal(world.service.readingRows().filter(row => row.source).length, 1)
}, { mappings: {
  app: { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } },
  'my-codex': { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } },
} }))
