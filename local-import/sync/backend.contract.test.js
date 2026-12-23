// Contract test against the real shared-state backend (backend/, SQLite through the `sqlite3` CLI): a
// non-browser client must be able to write every record the sync writes, and the dashboard's own folds
// must read them back as ordinary quota data. This runs before any write path exists (feature 010, T006).
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { classifyError, createSyncClient, health, resolveWorkspace } from './apiClient.js'
import { applyServerRecords } from '../../src/stateTransitions.js'
import { applyCatalogueRecords, emptyCatalogue, providerKey } from '../../src/providers/records.js'
import { validReading } from '../../src/history/readings.js'
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'

import { main } from './cli.js'
import { writeSyncConfig } from './config.js'
import { createReader } from '../read.js'
import { makeFixture, orcaPoint, orcaReadings, orcaSeries } from '../adapters/fixtures.js'
import {
  CLAUDE_Q_SESSION, CLAUDE_Q_WEEK, HOUR, NOW, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK, at,
  baseConfig, claudeProvider, codexProvider, orcaScenario,
} from './sync.testkit.js'

const root = resolve(fileURLToPath(import.meta.url), '../../..')
const hasSqlite = spawnSync('sqlite3', ['-version']).status === 0
const lanAddress = Object.values(networkInterfaces()).flat()
  .find((entry) => entry && entry.family === 'IPv4' && !entry.internal)?.address

const freePort = () => new Promise((done, fail) => {
  const probe = createServer()
  probe.once('error', fail)
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})

async function startBackend(t, { allowedSubnets, host = '0.0.0.0' }) {
  const dir = await mkdtemp(join(tmpdir(), 'kairos-sync-backend-'))
  const port = await freePort()
  const child = spawn(process.execPath, ['backend/src/server.js'], {
    cwd: root,
    env: {
      ...process.env, HOST: host, PORT: String(port), DB_PATH: join(dir, 'contract.db'),
      LAN_ONLY: 'true', ALLOWED_SUBNETS: allowedSubnets,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(async () => {
    child.kill()
    await new Promise((done) => (child.exitCode === null ? child.once('exit', done) : done()))
    await rm(dir, { force: true, recursive: true })
  })
  const base = `http://127.0.0.1:${port}/api/v1`
  for (let i = 0; i < 100; i += 1) {
    if (await health(base, { timeoutMs: 300 })) return { base, port }
    if (child.exitCode !== null) break
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error('The backend did not start')
}

const READ_AT = '2026-12-23T12:00:00.000Z'
const RESET_AT = '2026-12-23T16:00:00.000Z'
const reading = {
  id: 'quota-reading:sync-0123456789abcdef', providerId: 'p_weeklyaaaaaa', quotaId: 'q_weekly22', label: 'Weekly quota',
  type: 'consumed_pct', currency: null, value: 42.5, readAt: READ_AT, resetAt: RESET_AT, source: 'codex',
}

test('a non-browser client writes quota, reading and status records the dashboard reads back', { skip: !hasSqlite && 'sqlite3 CLI not found' }, async (t) => {
  const { base } = await startBackend(t, { allowedSubnets: '127.0.0.1/32' })
  const workspaceId = await resolveWorkspace(base)
  const client = createSyncClient({ apiBase: base, workspaceId, timeoutMs: 3000 })
  const provider = 'p_weeklyaaaaaa'

  const live = await client.create('quota_state', `${provider}:q_weekly22`, { value: 42.5 })
  await client.create('quota_state', `${provider}:${quotaTimeKey('q_weekly22')}`, { value: READ_AT })
  await client.create('quota_state', `${provider}:${quotaResetKey('q_weekly22')}`, { value: RESET_AT })
  assert.equal(live.version, 1)
  const updated = await client.update(live, { value: 50 })
  assert.equal(updated.version, 2)
  assert.equal(updated.payload.value, 50)

  await assert.rejects(() => client.create('quota_state', `${provider}:q_weekly22`, { value: 1 }), (e) => classifyError(e) === 'duplicate')
  await assert.rejects(() => client.update(live, { value: 60 }), (e) => classifyError(e) === 'conflict' && e.serverRecord.payload.value === 50)

  await client.create('snapshot', reading.id, reading)
  await assert.rejects(() => client.create('snapshot', reading.id, reading), (e) => classifyError(e) === 'duplicate')
  const status = await client.create('routing_config', 'quota-sync-status:codex', { schemaVersion: 1, kind: 'codex' })
  assert.equal((await client.update(status, { schemaVersion: 1, kind: 'codex', checkedAt: READ_AT })).version, 2)

  const items = await client.list()
  assert.equal(items.length, 5)
  const stored = items.find((record) => record.logical_key === reading.id)
  assert.deepEqual(stored.payload, reading)
  assert.equal(validReading(stored.payload), true)

  // The dashboard's own folds treat them as ordinary data: live state moves, the reading row and the
  // status record never reach the weekly history or the catalogue.
  const folded = applyServerRecords({ state: {}, recordIndex: {}, weeklyHistory: [], historyIndex: {} }, items, { now: new Date(READ_AT) })
  assert.equal(folded.state[provider].q_weekly22, 50)
  assert.equal(folded.state[provider][quotaTimeKey('q_weekly22')], READ_AT)
  assert.equal(folded.state[provider][quotaResetKey('q_weekly22')], RESET_AT)
  assert.deepEqual(folded.weeklyHistory, [])
  assert.deepEqual(Object.keys(folded.historyIndex), [])
  const catalogue = applyCatalogueRecords(emptyCatalogue(), items)
  assert.deepEqual(Object.keys(catalogue.providers), [])
  assert.deepEqual(catalogue.invalid, [])
})

test('a client outside the allowed subnets is refused with LAN_ONLY', { skip: (!hasSqlite && 'sqlite3 CLI not found') || (!lanAddress && 'no non-loopback address') }, async (t) => {
  const { port } = await startBackend(t, { allowedSubnets: '203.0.113.0/24' })
  // Reaching the service through this machine's own LAN address makes the source a non-loopback one.
  const outside = `http://${lanAddress}:${port}/api/v1`
  const client = createSyncClient({ apiBase: outside, workspaceId: 'any-workspace', timeoutMs: 3000 })
  await assert.rejects(() => client.list(), (e) => classifyError(e) === 'rejected' && e.code === 'LAN_ONLY' && e.status === 403)
  await assert.rejects(() => client.create('quota_state', 'p_a:q_a', { value: 1 }), (e) => classifyError(e) === 'rejected')
  assert.equal(await health(outside, { timeoutMs: 1000 }), true)
})

test('both Orca presets run, replay and report independent health on an isolated SQLite backend', { skip: !hasSqlite }, async (t) => {
  const { base } = await startBackend(t, { allowedSubnets: '127.0.0.1/32', host: '127.0.0.1' })
  const client = createSyncClient({ apiBase: base, workspaceId: await resolveWorkspace(base) })
  const codex = codexProvider()
  codex.quotas.find(quota => quota.id === WEEKLY_Q_WEEK).type = 'remaining_pct'
  for (const provider of [codex, claudeProvider()]) await client.create('routing_config', providerKey(provider.id), provider)

  const scratch = await makeFixture(t)
  const presets = join(scratch, 'presets.json')
  const readings = join(scratch, 'orca.json')
  const { sources, mappings } = orcaScenario('orca.json')
  await writeFile(presets, JSON.stringify({ schemaVersion: 1, sources }))
  await writeSyncConfig(join(scratch, 'sync.json'), baseConfig(base, mappings))
  await writeFile(readings, JSON.stringify(orcaReadings()))

  const output = []
  const bodies = []
  const call = (action, ...args) => main([action, '--config', presets, ...args], {
    now: () => NOW, readerFor: entries => createReader(entries, { now: () => NOW }), jobState: async () => 'not loaded',
    out: line => output.push(line), err: line => assert.fail(line),
    fetchImpl: (url, init) => {
      if (init?.body) bodies.push(JSON.parse(init.body))
      return fetch(url, init)
    },
  })
  assert.equal(await call('run', '--dry-run'), 0)
  assert.deepEqual(bodies, [])
  assert.equal(output.filter(line => line.includes('5h would_write, 7d would_write')).length, 2)
  assert.equal(await call('run'), 0)
  assert.equal(await call('status'), 0)
  const rows = async () => (await client.list('snapshot')).map(({ payload }) => payload).filter(validReading)
  assert.deepEqual((await rows()).map(({ quotaId, source, value, readAt, resetAt }) => [quotaId, source, value, readAt, resetAt]).sort(), [
    [WEEKLY_Q_SESSION, 'orca-codex', 21.5, at(-2000), at(HOUR)],
    [WEEKLY_Q_WEEK, 'orca-codex', 52, at(-4000), at(24 * HOUR)],
    [CLAUDE_Q_SESSION, 'orca-claude', 12, at(-3000), at(HOUR)],
    [CLAUDE_Q_WEEK, 'orca-claude', 33, at(-6000), at(HOUR)],
  ].sort())
  const sent = JSON.stringify(bodies)
  for (const text of [scratch, 'orca.json', 'example', 'default', 'app-codex', 'app-claude', 'windowMinutes', 'points', 'series']) {
    assert.equal(sent.includes(text), false, text)
  }

  const before = bodies.length
  assert.equal(await call('run'), 0)
  assert.equal(bodies.length, before)

  // A format error in one selected series leaves its prior values intact.
  await writeFile(readings, JSON.stringify(orcaReadings({
    'local|claude|example|session': { invalid: true },
    'local|codex|default|weekly': orcaSeries(10080, orcaPoint(60, -1000)),
  })))
  assert.equal(await call('run'), 0)
  assert.equal(await call('status'), 2)
  assert.equal((await client.getByKey('routing_config', 'quota-sync-status:orca-claude')).payload.problem.reason, 'incompatible')
  assert.equal((await client.getByKey('routing_config', 'quota-sync-status:orca-codex')).payload.problem, null)
  assert.equal((await client.getByKey('quota_state', `${codex.id}:${WEEKLY_Q_WEEK}`)).payload.value, 40)
  assert.equal((await rows()).filter(({ source }) => source === 'orca-claude').length, 2)

  await writeFile(readings, JSON.stringify(orcaReadings({
    'local|claude|example|session': orcaSeries(300, orcaPoint(24, -1000)),
    'local|claude|example|weekly': orcaSeries(10080, orcaPoint(80, -1000, null)),
  })))
  assert.equal(await call('run'), 0)
  assert.match(output.findLast(line => line.startsWith('app-claude:')), /5h written, 7d skipped:unknown_reset/)
  assert.equal((await client.getByKey('routing_config', 'quota-sync-status:orca-claude')).payload.problem, null)
  assert.equal((await rows()).filter(({ quotaId }) => quotaId === CLAUDE_Q_WEEK).length, 1)
})
