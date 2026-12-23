import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ConfigError, DEFAULT_INTERVAL_SECONDS, bindingsStatus, loadSyncConfig, syncConfigPath, writeSyncConfig,
} from './config.js'
import {
  WEEKLY_ID, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK, MONTHLY_ID, MONTHLY_Q, PAYG_ID, PAYG_Q, sampleMonthly, samplePayg, sampleWeekly,
} from '../../src/providers/fixtures/sampleProviders.js'

const valid = (extra = {}) => ({
  schemaVersion: 1,
  apiBase: 'http://192.168.1.10:8888/api/v1',
  mappings: { 'my-codex': { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } } },
  ...extra,
})

async function dir(t) {
  const root = await mkdtemp(join(tmpdir(), 'kairos-sync-config-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  return root
}

test('the config sits beside the presets file', () => {
  assert.equal(syncConfigPath('/tmp/x/presets.json'), '/tmp/x/sync.json')
})

test('writes a valid config privately and reads it back with defaults', async (t) => {
  const root = await dir(t)
  const file = join(root, 'nested', 'sync.json')
  await writeSyncConfig(file, valid())
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.equal((await stat(join(root, 'nested'))).mode & 0o777, 0o700)
  const config = await loadSyncConfig(file)
  assert.equal(config.intervalSeconds, DEFAULT_INTERVAL_SECONDS)
  assert.equal(config.workspaceId, undefined)
  assert.deepEqual(config.mappings['my-codex'].windows, { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK })
  await writeSyncConfig(file, valid({ intervalSeconds: 600, workspaceId: 'ws-1' }))
  assert.equal((await loadSyncConfig(file)).intervalSeconds, 600)
  // A rewrite keeps the private mode.
  assert.equal((await stat(file)).mode & 0o777, 0o600)
})

test('rejects anything that is not a valid version 1 config, naming the cause', async (t) => {
  const root = await dir(t)
  const file = join(root, 'sync.json')
  const bad = {
    'a different schema version': valid({ schemaVersion: 2 }),
    'an unknown field': valid({ extra: true }),
    'an api base that is not http(s)': valid({ apiBase: 'ftp://host/api' }),
    'an api base that is not a URL': valid({ apiBase: 'nonsense' }),
    'an interval below the range': valid({ intervalSeconds: 59 }),
    'an interval above the range': valid({ intervalSeconds: 3601 }),
    'a fractional interval': valid({ intervalSeconds: 300.5 }),
    'a blank workspace id': valid({ workspaceId: '' }),
    'no mappings': valid({ mappings: {} }),
    'a source id that is not allowed': valid({ mappings: { 'bad id': { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION } } } }),
    'a provider id that is not valid': valid({ mappings: { s: { providerId: 'claude', windows: { '5h': WEEKLY_Q_SESSION } } } }),
    'a mapping with no window': valid({ mappings: { s: { providerId: WEEKLY_ID, windows: {} } } }),
    'an unknown window': valid({ mappings: { s: { providerId: WEEKLY_ID, windows: { '1d': WEEKLY_Q_SESSION } } } }),
    'a quota id that is not valid': valid({ mappings: { s: { providerId: WEEKLY_ID, windows: { '5h': 'weekly' } } } }),
    'the same quota mapped twice': valid({ mappings: {
      a: { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_WEEK } },
      b: { providerId: WEEKLY_ID, windows: { '7d': WEEKLY_Q_WEEK } },
    } }),
    'two windows on one quota': valid({ mappings: { s: { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_WEEK, '7d': WEEKLY_Q_WEEK } } } }),
  }
  for (const [name, config] of Object.entries(bad)) {
    await writeFile(file, JSON.stringify(config))
    await assert.rejects(() => loadSyncConfig(file), (e) => e instanceof ConfigError && e.code === 'config_invalid', name)
    await assert.rejects(() => writeSyncConfig(join(root, 'out.json'), config), (e) => e instanceof ConfigError, name)
  }
  await writeFile(file, '{ not json')
  await assert.rejects(() => loadSyncConfig(file), (e) => e.code === 'config_invalid')
  await assert.rejects(() => loadSyncConfig(join(root, 'missing.json')), (e) => e.code === 'config_missing')
  const raw = await readFile(file, 'utf8')
  assert.equal(raw, '{ not json')
})

test('checks the mappings against the live catalogue with the 009 binding rules', () => {
  const providers = [sampleWeekly(), sampleMonthly(), samplePayg()]
  const sources = [{ id: 'my-codex' }, { id: 'my-claude' }]
  const config = valid({ mappings: {
    'my-codex': { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } },
    'my-claude': { providerId: MONTHLY_ID, windows: { '7d': MONTHLY_Q } },
  } })
  const ok = bindingsStatus(config, providers, sources)
  assert.deepEqual(ok.map(({ sourceId, status }) => [sourceId, status]), [['my-codex', 'valid'], ['my-claude', 'valid']])
  assert.deepEqual(Object.keys(ok[0].targets), ['5h', '7d'])

  const removed = providers.map((p) => (p.id === MONTHLY_ID ? { ...p, status: 'removed' } : p))
  assert.equal(bindingsStatus(config, removed, sources)[1].status, 'provider_missing')
  assert.equal(bindingsStatus(config, [], sources)[0].status, 'provider_missing')

  const retyped = providers.map((p) => (p.id === WEEKLY_ID ? { ...p, quotas: p.quotas.map((q) => (q.id === WEEKLY_Q_WEEK ? { ...q, type: 'currency', currency: 'USD' } : q)) } : p))
  const broken = bindingsStatus(config, retyped, sources)[0]
  assert.equal(broken.status, 'invalid_mapping')
  assert.equal(broken.issues['7d'], 'incompatible_quota')
  assert.equal(Object.keys(broken.targets).join(), '5h')

  const gone = providers.map((p) => (p.id === WEEKLY_ID ? { ...p, quotas: p.quotas.filter((q) => q.id !== WEEKLY_Q_SESSION) } : p))
  assert.equal(bindingsStatus(config, gone, sources)[0].issues['5h'], 'quota_missing')

  // A mapping whose source left the presets file is reported, never written.
  assert.equal(bindingsStatus(config, providers, [{ id: 'my-claude' }])[0].status, 'source_missing')
  // A percentage-only rule: the pay-as-you-go quota is a currency one.
  const cash = valid({ mappings: { 'my-codex': { providerId: PAYG_ID, windows: { '5h': PAYG_Q } } } })
  assert.equal(bindingsStatus(cash, providers, sources)[0].status, 'invalid_mapping')
})

test('allows only corresponding classic and Orca mappings to share one target and window', async (t) => {
  const file = join(await dir(t), 'sync.json')
  const target = { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION } }
  const sources = [{ id: 'terminal', kind: 'codex' }, { id: 'app', kind: 'orca-codex' }]
  const providers = [sampleWeekly()]
  const config = valid({ mappings: { terminal: target, app: { ...target, kind: 'orca-codex' } } })
  await writeSyncConfig(file, config)
  assert.deepEqual(bindingsStatus(await loadSyncConfig(file), providers, sources).map(result => result.status), ['valid', 'valid'])
  assert.equal(bindingsStatus(config, providers, [sources[0], { id: 'app', kind: 'codex' }])[1].status, 'invalid_mapping')
  for (const [terminal, app] of [['codex', 'codex'], ['claude', 'orca-codex'], ['orca-claude', 'orca-codex']]) {
    await assert.rejects(() => writeSyncConfig(file, valid({ mappings: {
      terminal: { ...target, kind: terminal }, app: { ...target, kind: app },
    } })), { code: 'config_invalid' })
  }
  assert.equal(bindingsStatus(config, providers, [{ id: 'terminal', kind: 'claude' }, sources[1]])[0].status, 'invalid_mapping')
})
