import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from './cli.js'
import { loadSyncConfig } from './config.js'
import { startFakeService } from './fakeService.js'
import { JOB_LABEL } from './schedule.js'
import { createReader } from '../read.js'
import { captureClaude } from '../capture-claude.js'
import { NOW, claudeInput, orcaReadings, rollout, writeRollout } from '../adapters/fixtures.js'
import { sampleMonthly, samplePayg, WEEKLY_ID, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK } from '../../src/providers/fixtures/sampleProviders.js'
import { toTombstone } from '../../src/providers/records.js'
import { CLAUDE_ID, CLAUDE_Q_SESSION, CLAUDE_Q_WEEK, claudeProvider, codexProvider } from './sync.testkit.js'

async function world(t, { extraProviders = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'kairos-sync-setup-'))
  const service = await startFakeService()
  t.after(async () => {
    await service.close()
    await rm(root, { force: true, recursive: true })
  })
  for (const provider of [codexProvider(), claudeProvider(), samplePayg(), ...extraProviders]) service.seedProvider(provider)
  service.seedProvider(toTombstone(sampleMonthly(), '2026-12-01T00:00:00.000Z'))
  await writeRollout(join(root, 'codex'), 'a', `${rollout()}\n`)
  await mkdir(join(root, 'claude'), { mode: 0o700 })
  await captureClaude({ capturePath: join(root, 'claude', 'quota.json') }, claudeInput(12, 34), NOW - 1000)
  const presets = join(root, 'presets.json')
  await writeFile(presets, JSON.stringify({
    schemaVersion: 1,
    sources: [
      { id: 'my-codex', label: 'Codex', kind: 'codex', codexHome: 'codex' },
      { id: 'my-claude', label: 'Claude', kind: 'claude', capturePath: 'claude/quota.json' },
    ],
  }))
  const out = []
  const errors = []
  const launchctl = []
  const call = (answers, args = [], extra = {}) => {
    const script = [...answers]
    return main(['setup', '--config', presets, '--api-base', service.url, ...args], {
      out: (line) => out.push(line),
      err: (line) => errors.push(line),
      now: () => NOW,
      readerFor: (sources) => createReader(sources, { now: () => NOW }),
      ask: async (question) => {
        out.push(`? ${question}`)
        return script.length ? script.shift() : null
      },
      job: {
        agentsDir: join(root, 'agents'), uid: 501, platform: 'darwin',
        run: async (command, argv) => { launchctl.push([command, ...argv]); return { code: 0, stdout: '', stderr: '' } },
      },
      ...extra,
    })
  }
  return { root, service, presets, out, errors, launchctl, call, sync: join(root, 'sync.json') }
}

// Providers are listed in catalogue order: Alpha Weekly (quotas: Weekly quota, 5h slot), then Gamma Claude
// (Claude weekly, Claude 5h). For each source: provider, then the 5h quota, then the 7d quota (the list of
// the 7d question no longer holds the quota already taken), then a final confirmation.
const FULL = ['1', '2', '1', '2', '2', '1', 'y']

test('lists providers and percentage quotas only, then writes a private mapping, loads the job and refreshes once', async (t) => {
  const w = await world(t)
  assert.equal(await w.call(FULL), 0, w.errors.join('\n'))
  const shown = w.out.join('\n')
  assert.match(shown, /Alpha Weekly/)
  assert.match(shown, /Gamma Claude/)
  // Not offered: the pay-as-you-go provider (currency quota only) and the removed one.
  assert.doesNotMatch(shown, /Gamma Pay|Pay-as-you-go|Beta Monthly/)
  const config = await loadSyncConfig(w.sync)
  assert.equal(config.apiBase, w.service.url)
  assert.equal(config.intervalSeconds, 300)
  assert.equal(config.workspaceId, undefined)
  assert.deepEqual(config.mappings['my-codex'], { kind: 'codex', providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } })
  assert.deepEqual(config.mappings['my-claude'], { kind: 'claude', providerId: CLAUDE_ID, windows: { '5h': CLAUDE_Q_SESSION, '7d': CLAUDE_Q_WEEK } })
  assert.equal((await stat(w.sync)).mode & 0o777, 0o600)
  assert.ok(w.launchctl.some(([, verb]) => verb === 'bootstrap'))
  assert.match(await readFile(join(w.root, 'agents', `${JOB_LABEL}.plist`), 'utf8'), /<integer>300<\/integer>/)
  // The first refresh ran and was reported.
  assert.ok(w.out.includes('my-codex: ok (5h written, 7d written)'), shown)
  assert.equal(w.service.quotaValue(WEEKLY_ID, WEEKLY_Q_SESSION), 21.5)
  assert.equal(w.service.quotaValue(WEEKLY_ID, WEEKLY_Q_WEEK), 43)
})

test('an invalid choice is rejected with a specific message and asked again', async (t) => {
  const w = await world(t)
  assert.equal(await w.call(['9', 'abc', '1', '9', '2', '1', '2', '2', '1', 'y']), 0, w.errors.join('\n'))
  assert.equal(w.out.filter((line) => line.includes('Choose a number from the list')).length, 3)
  assert.equal((await loadSyncConfig(w.sync)).mappings['my-codex'].windows['5h'], WEEKLY_Q_SESSION)
})

test('a source can be skipped and a window left unmapped, but something must be mapped', async (t) => {
  const w = await world(t)
  // Skip the first source; map only the 7d window of the second.
  assert.equal(await w.call(['-', '2', '-', '1', 'y']), 0, w.errors.join('\n'))
  const config = await loadSyncConfig(w.sync)
  assert.deepEqual(Object.keys(config.mappings), ['my-claude'])
  assert.deepEqual(config.mappings['my-claude'].windows, { '7d': CLAUDE_Q_WEEK })

  const none = await world(t)
  assert.equal(await none.call(['-', '-']), 1)
  assert.match(none.errors.join('\n'), /nothing_mapped/)
  await assert.rejects(() => stat(none.sync))

  const empty = await world(t)
  // A provider chosen with no window mapped is refused and asked again.
  assert.equal(await empty.call(['1', '-', '-', '-', '-', '-']), 1)
  assert.match(empty.out.join('\n'), /Map at least one window/)
})

test('the disclosure is shown and a refusal writes nothing', async (t) => {
  const w = await world(t)
  assert.equal(await w.call(['1', '2', '1', '2', '2', '1', 'n']), 1)
  const shown = w.out.join('\n')
  assert.match(shown, /quota percentages/)
  assert.match(shown, /every 5 minutes/)
  assert.match(shown, new RegExp(w.service.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(shown, /will not send file paths, source names or session data/i)
  await assert.rejects(() => stat(w.sync))
  await assert.rejects(() => stat(join(w.root, 'agents')))
  assert.deepEqual(w.launchctl, [])
  assert.equal(w.service.writes().length, 0)
  assert.match(w.errors.join('\n'), /cancelled/i)
})

test('the interval is stored, used for the job, and checked', async (t) => {
  const w = await world(t)
  assert.equal(await w.call(FULL, ['--interval', '600']), 0, w.errors.join('\n'))
  assert.equal((await loadSyncConfig(w.sync)).intervalSeconds, 600)
  assert.match(await readFile(join(w.root, 'agents', `${JOB_LABEL}.plist`), 'utf8'), /<integer>600<\/integer>/)
  assert.ok(w.out.some((line) => line.includes('every 10 minutes')))

  const bad = await world(t)
  assert.equal(await bad.call(FULL, ['--interval', '30']), 1)
  assert.match(bad.errors.join('\n'), /config_invalid/)
  await assert.rejects(() => stat(bad.sync))
})

test('running setup again edits the mapping, keeps what is kept and replaces the job', async (t) => {
  const w = await world(t)
  assert.equal(await w.call(FULL), 0)
  w.launchctl.length = 0
  w.out.length = 0
  // Keep the first source (Enter on every question), unmap the 5h window of the second.
  assert.equal(await w.call(['', '', '', '2', '-', '', 'y']), 0, w.errors.join('\n'))
  const config = await loadSyncConfig(w.sync)
  assert.deepEqual(config.mappings['my-codex'].windows, { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK })
  assert.deepEqual(config.mappings['my-claude'].windows, { '7d': CLAUDE_Q_WEEK })
  assert.ok(w.out.some((line) => line.includes('current:')))
  assert.ok(w.launchctl.some(([, verb]) => verb === 'bootstrap'))
})

test('an unreachable service stops setup before anything is written', async (t) => {
  const w = await world(t)
  w.service.setOffline(true)
  assert.equal(await w.call(FULL), 1)
  assert.match(w.errors.join('\n'), /unreachable/)
  await assert.rejects(() => stat(w.sync))
  assert.deepEqual(w.launchctl, [])
})

test('a dashboard with no percentage quota gives setup nothing to map', async (t) => {
  const w = await world(t)
  for (const record of [...w.service.records.values()]) {
    if (record.logical_key === `provider:${WEEKLY_ID}` || record.logical_key === `provider:${CLAUDE_ID}`) record.deleted_at = new Date(NOW).toISOString()
  }
  assert.equal(await w.call(FULL), 1)
  assert.match(w.errors.join('\n'), /no_percentage_quota/)
})

test('on a system without launchd the recipes are printed and nothing is loaded', async (t) => {
  const w = await world(t)
  const calls = []
  assert.equal(await w.call(FULL, [], { job: { platform: 'linux', agentsDir: join(w.root, 'agents'), run: async (...a) => { calls.push(a) } } }), 0, w.errors.join('\n'))
  assert.deepEqual(calls, [])
  const shown = w.out.join('\n')
  assert.match(shown, /\*\/5 \* \* \* \* /)
  assert.match(shown, /OnUnitActiveSec=300s/)
  await assert.rejects(() => stat(join(w.root, 'agents')))
})

test('a source that setup unmaps stops being reported', async (t) => {
  const w = await world(t)
  assert.equal(await w.call(FULL), 0, w.errors.join('\n'))
  assert.equal(w.service.statusRecord('claude').payload.problem, null)
  // Keep the first source, remove the second.
  assert.equal(await w.call(['', '', '', '-', 'y']), 0, w.errors.join('\n'))
  assert.equal(w.service.statusRecord('claude').payload.retired, true)
  assert.equal(w.service.statusRecord('codex').payload.retired, undefined)
  assert.doesNotMatch(await readFile(join(w.root, 'sync-status.json'), 'utf8'), /"claude"/)
  // Mapping it again publishes a fresh status.
  assert.equal(await w.call(['', '', '', '2', '2', '1', 'y']), 0, w.errors.join('\n'))
  assert.equal(w.service.statusRecord('claude').payload.problem, null)
})

test('a login job that cannot be loaded fails with a message and no stack or path', async (t) => {
  const w = await world(t)
  const job = {
    agentsDir: join(w.root, 'agents'), uid: 501, platform: 'darwin',
    run: async (_command, [verb]) => ({ code: verb === 'bootstrap' ? 5 : 0, stdout: '', stderr: '' }),
  }
  assert.equal(await w.call(FULL, [], { job }), 1)
  assert.match(w.errors.join('\n'), /^job_failed: /)
  assert.equal(w.errors.join('\n').includes(w.root), false)
})

test('setup offers an Orca preset the classic targets for the matching windows', async (t) => {
  const w = await world(t)
  const presets = JSON.parse(await readFile(w.presets, 'utf8'))
  presets.sources.push({ id: 'app', kind: 'orca-codex', label: 'Orca Codex', account: 'default', readingsPath: 'orca.json' })
  await writeFile(w.presets, JSON.stringify(presets))
  await writeFile(join(w.root, 'orca.json'), JSON.stringify(orcaReadings()))
  assert.equal(await w.call([...FULL.slice(0, -1), '1', '1', '1', 'y']), 0, w.errors.join('\n'))
  const { mappings } = await loadSyncConfig(w.sync)
  assert.deepEqual(mappings.app, { ...mappings['my-codex'], kind: 'orca-codex' })
})
