import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from './cli.js'
import { writeSyncConfig } from './config.js'
import { startFakeService } from './fakeService.js'
import { acquireLock } from './lock.js'
import { loadConfig } from '../config.js'
import { createReader } from '../read.js'
import { captureClaude } from '../capture-claude.js'
import { NOW, claudeInput, orcaReadings, rollout, writeRollout } from '../adapters/fixtures.js'
import { WEEKLY_ID, WEEKLY_Q_WEEK, baseConfig, claudeProvider, codexProvider } from './sync.testkit.js'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'kairos-sync-cli-'))
  const service = await startFakeService()
  t.after(async () => {
    await service.close()
    await rm(root, { force: true, recursive: true })
  })
  service.seedProvider(codexProvider())
  service.seedProvider(claudeProvider())
  const codexHome = join(root, 'codex')
  await writeRollout(codexHome, 'a', `${rollout()}\n`)
  await mkdir(join(root, 'claude'), { mode: 0o700 })
  const presets = join(root, 'presets.json')
  await writeFile(presets, JSON.stringify({
    schemaVersion: 1,
    sources: [
      { id: 'my-codex', label: 'Codex', kind: 'codex', codexHome: 'codex' },
      { id: 'my-claude', label: 'Claude', kind: 'claude', capturePath: 'claude/quota.json' },
    ],
  }))
  await captureClaude({ capturePath: join(root, 'claude', 'quota.json') }, claudeInput(12, 34), NOW - 1000)
  await writeSyncConfig(join(root, 'sync.json'), baseConfig(service.url))
  const lines = []
  const errors = []
  const call = (args, extra = {}) => main(args, {
    out: (line) => lines.push(line), err: (line) => errors.push(line), now: () => NOW,
    readerFor: (sources) => createReader(sources, { now: () => NOW }),
    // Never reach the real launchctl: an answer of 113 reads as "not loaded".
    job: { platform: 'darwin', uid: 501, run: async () => ({ code: 113, stdout: '', stderr: '' }) },
    ...extra,
  })
  return { root, presets, service, lines, errors, call }
}

test('run writes the mapped sources and prints one line per source', async (t) => {
  const world = await setup(t)
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.deepEqual(world.lines, ['my-codex: ok (5h written, 7d written)', 'my-claude: ok (5h written, 7d written)'])
  assert.deepEqual(world.errors, [])
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 43)
  // A second run changes nothing and says why.
  world.lines.length = 0
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.deepEqual(world.lines, ['my-codex: ok (5h skipped:duplicate, 7d skipped:duplicate)', 'my-claude: ok (5h skipped:duplicate, 7d skipped:duplicate)'])
})

test('--dry-run decides and prints without writing', async (t) => {
  const world = await setup(t)
  assert.equal(await world.call(['run', '--config', world.presets, '--dry-run']), 0)
  assert.equal(world.lines[0], 'dry run: nothing was written')
  assert.equal(world.lines[1], 'my-codex: ok (5h would_write, 7d would_write)')
  assert.equal(world.service.writes().length, 0)
})

test('an invalid configuration exits 1 with a specific cause', async (t) => {
  const world = await setup(t)
  assert.equal(await world.call(['run']), 1)
  assert.match(world.errors.at(-1), /--config/)
  assert.equal(await world.call(['run', '--config', join(world.root, 'nope.json')]), 1)
  assert.match(world.errors.at(-1), /config_invalid/)
  await writeFile(join(world.root, 'sync.json'), '{"schemaVersion":2}')
  assert.equal(await world.call(['run', '--config', world.presets]), 1)
  assert.match(world.errors.at(-1), /config_invalid: .*schemaVersion 1/)
  await rm(join(world.root, 'sync.json'))
  assert.equal(await world.call(['run', '--config', world.presets]), 1)
  assert.match(world.errors.at(-1), /config_missing/)
  assert.equal(await world.call(['frobnicate']), 1)
  assert.equal(await world.call([]), 1)
  assert.equal(await world.call(['run', '--nope']), 1)
})

test('a source problem is a result, not a failure of the command', async (t) => {
  const world = await setup(t)
  await rm(join(world.root, 'claude', 'quota.json'))
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.equal(world.lines[1], 'my-claude: problem:missing')
})

test('an unreachable service is reported per source and the command still exits 0', async (t) => {
  const world = await setup(t)
  world.service.setOffline(true)
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.deepEqual(world.lines, ['my-codex: problem:backend_unreachable', 'my-claude: problem:backend_unreachable'])
})

test('a service that refuses the machine is reported as rejected', async (t) => {
  const world = await setup(t)
  world.service.failNext(403, { code: 'LAN_ONLY', message: 'Access denied', times: 1 })
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.deepEqual(world.lines, ['my-codex: problem:backend_rejected', 'my-claude: problem:backend_rejected'])
})

test('a second run while one is in progress is skipped, never overlapped', async (t) => {
  const world = await setup(t)
  const release = await acquireLock(world.root)
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.match(world.lines[0], /^skipped:busy/)
  assert.equal(world.service.writes().length, 0)
  await release()
  assert.equal(await world.call(['run', '--config', world.presets]), 0)
  assert.equal(world.service.writes().length > 0, true)
})

test('status shows each source, its mapping, last success and problem, and exits 0 when healthy', async (t) => {
  const world = await setup(t)
  await world.call(['run', '--config', world.presets])
  world.lines.length = 0
  assert.equal(await world.call(['status', '--config', world.presets], { jobState: async () => 'loaded' }), 0)
  assert.deepEqual(world.lines, [
    'my-codex (codex)',
    '  maps to: Alpha Weekly (5h: 5h slot, 7d: Weekly quota)',
    `  last success: ${new Date(NOW).toISOString()}`,
    `  last observation: ${new Date(NOW - 1000).toISOString()}`,
    '  problem: none',
    'my-claude (claude)',
    '  maps to: Gamma Claude (5h: Claude 5h, 7d: Claude weekly)',
    `  last success: ${new Date(NOW).toISOString()}`,
    `  last observation: ${new Date(NOW - 1000).toISOString()}`,
    '  problem: none',
    'login job: loaded',
  ])
})

test('status exits 2 and names the problem when a source is broken', async (t) => {
  const world = await setup(t)
  await world.call(['run', '--config', world.presets])
  await rm(join(world.root, 'claude', 'quota.json'))
  await world.call(['run', '--config', world.presets])
  world.lines.length = 0
  assert.equal(await world.call(['status', '--config', world.presets]), 2)
  assert.ok(world.lines.includes(`  problem: missing since ${new Date(NOW).toISOString()}`), world.lines.join('\n'))
  assert.ok(world.lines.includes('  problem: none'))
  assert.ok(world.lines.includes('login job: not loaded'))
  // Nothing in the output names a path or a token.
  assert.equal(world.lines.join('\n').includes(world.root), false)
})

test('status before any run says so, and still works with the service down', async (t) => {
  const world = await setup(t)
  world.service.setOffline(true)
  assert.equal(await world.call(['status', '--config', world.presets]), 0)
  assert.ok(world.lines.includes('  problem: no run yet'))
  assert.ok(world.lines.includes('  last success: never'))
  assert.match(world.lines[1], /service not reachable/)
})

test('status reports an invalid configuration like run does', async (t) => {
  const world = await setup(t)
  assert.equal(await world.call(['status']), 1)
  await rm(join(world.root, 'sync.json'))
  assert.equal(await world.call(['status', '--config', world.presets]), 1)
  assert.match(world.errors.at(-1), /config_missing/)
})

test('stop and uninstall go through launchctl and keep the configuration unless asked', async (t) => {
  const world = await setup(t)
  const calls = []
  const job = { platform: 'darwin', uid: 501, agentsDir: join(world.root, 'agents'), run: async (...call) => { calls.push(call); return { code: 0 } } }
  assert.equal(await world.call(['stop'], { job }), 0)
  assert.deepEqual(calls.map(([, [verb]]) => verb), ['disable', 'bootout'])
  calls.length = 0
  assert.equal(await world.call(['uninstall', '--config', world.presets], { job }), 0)
  assert.deepEqual(calls.map(([, [verb]]) => verb), ['bootout'])
  await stat(join(world.root, 'sync.json'))
  assert.equal(await world.call(['uninstall', '--config', world.presets, '--purge-config'], { job }), 0)
  await assert.rejects(() => stat(join(world.root, 'sync.json')))
  assert.equal(await world.call(['uninstall', '--purge-config'], { job }), 1)
  // The shared records stay: stopping the sync never deletes a reading.
  assert.equal(world.service.writes().filter(({ method }) => method === 'DELETE').length, 0)
})

const stubbornJob = (world) => ({
  platform: 'darwin', uid: 501, agentsDir: join(world.root, 'agents'),
  run: async (_command, [verb]) => ({ code: verb === 'bootout' ? 5 : 0, stdout: '', stderr: '' }),
})

test('stop and uninstall fail when the job stays loaded', async (t) => {
  const world = await setup(t)
  for (const command of ['stop', 'uninstall']) {
    assert.equal(await world.call([command, '--config', world.presets], { job: stubbornJob(world) }), 1)
    assert.match(world.errors.at(-1), /^job_failed: /)
    assert.equal(world.errors.at(-1).includes(world.root), false)
  }
  assert.deepEqual(world.lines, [])
})

test('uninstall retires the published status so the dashboard stops reporting it', async (t) => {
  const world = await setup(t)
  await world.call(['run', '--config', world.presets])
  const job = { platform: 'darwin', uid: 501, agentsDir: join(world.root, 'agents'), run: async () => ({ code: 0 }) }
  world.service.setOffline(true)
  assert.equal(await world.call(['uninstall', '--config', world.presets, '--purge-config'], { job }), 1)
  assert.match(world.errors.at(-1), /^unreachable: /)
  await stat(join(world.root, 'sync.json'))
  world.service.setOffline(false)
  assert.equal(await world.call(['uninstall', '--config', world.presets], { job }), 0)
  for (const kind of ['codex', 'claude']) assert.equal(world.service.statusRecord(kind).payload.retired, true)
})

test('status says a source is not reporting when its status is older than three heartbeats', async (t) => {
  const world = await setup(t)
  await world.call(['run', '--config', world.presets])
  world.lines.length = 0
  assert.equal(await world.call(['status', '--config', world.presets], { now: () => NOW + 46 * 60 * 1000 }), 2)
  assert.equal(world.lines.filter((line) => line === `  problem: not reporting since ${new Date(NOW).toISOString()}`).length, 2)
})

test('status reads the published record when there is no local copy', async (t) => {
  const world = await setup(t)
  await world.call(['run', '--config', world.presets])
  await rm(join(world.root, 'sync-status.json'))
  world.lines.length = 0
  assert.equal(await world.call(['status', '--config', world.presets]), 0)
  assert.equal(world.lines.filter((line) => line === `  last success: ${new Date(NOW).toISOString()}`).length, 2)
})

test('the sync CLI accepts strict local Orca presets and the manual launcher rejects them', async (t) => {
  const world = await setup(t)
  const path = join(world.root, 'readings.json')
  const preset = { id: 'my-codex', label: 'Orca Codex', kind: 'orca-codex', readingsPath: 'readings.json', account: 'default' }
  const declare = (sources) => writeFile(world.presets, JSON.stringify({ schemaVersion: 1, sources }))
  await writeFile(path, JSON.stringify(orcaReadings()))
  await declare([preset])
  assert.deepEqual(await loadConfig(world.presets, { allowOrca: true }), [{ ...preset, readingsPath: path }])
  await assert.rejects(() => loadConfig(world.presets), /Invalid or duplicate quota source/)
  const command = ['run', '--config', world.presets]
  assert.equal(await world.call(command), 0)
  assert.equal(world.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 48)
  assert.match(world.lines[0], /my-codex: ok/)

  for (const invalid of [[{ ...preset, account: undefined }], [{ ...preset, account: '  ' }],
    [{ ...preset, extra: true }], [preset, { ...preset, id: 'duplicate' }]]) {
    await declare(invalid)
    assert.equal(await world.call(command), 1)
    assert.match(world.errors.at(-1), /config_invalid/)
  }
})
