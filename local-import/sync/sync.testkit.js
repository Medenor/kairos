// Shared fixtures for the sync tests (feature 010): two sources, two mapped providers and a fake service.
import { createReader } from '../read.js'
import { startFakeService } from './fakeService.js'
import { createSyncClient } from './apiClient.js'
import {
  MONTHLY_ID, MONTHLY_Q, WEEKLY_ID, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK, sampleMonthly, sampleWeekly,
} from '../../src/providers/fixtures/sampleProviders.js'

export const NOW = Date.parse('2026-12-23T12:00:00.000Z')
export const MIN = 60 * 1000
export const HOUR = 60 * MIN
export const at = (offsetMs = 0) => new Date(NOW + offsetMs).toISOString()

export const CLAUDE_ID = 'p_claudedddddd'
export const CLAUDE_Q_WEEK = 'q_cweek222'
export const CLAUDE_Q_SESSION = 'q_csess222'

export const codexProvider = (overrides = {}) => sampleWeekly({ surplus: null, ...overrides })
export const claudeProvider = (overrides = {}) => sampleWeekly({
  id: CLAUDE_ID,
  name: 'Gamma Claude',
  surplus: null,
  quotas: [
    { id: CLAUDE_Q_WEEK, label: 'Claude weekly', type: 'consumed_pct', currency: null, lowBalance: null, gates: null, subnote: null },
    { id: CLAUDE_Q_SESSION, label: 'Claude 5h', type: 'consumed_pct', currency: null, lowBalance: null, gates: null, subnote: null },
  ],
  ...overrides,
})

export const SOURCES = [
  { id: 'my-codex', label: 'My Codex', kind: 'codex', codexHome: '/unused/codex-home' },
  { id: 'my-claude', label: 'My Claude', kind: 'claude', capturePath: '/unused/claude/quota.json' },
]

export const baseConfig = (apiBase, mappings) => ({
  schemaVersion: 1,
  apiBase,
  intervalSeconds: 300,
  mappings: mappings ?? {
    'my-codex': { providerId: WEEKLY_ID, windows: { '5h': WEEKLY_Q_SESSION, '7d': WEEKLY_Q_WEEK } },
    'my-claude': { providerId: CLAUDE_ID, windows: { '5h': CLAUDE_Q_SESSION, '7d': CLAUDE_Q_WEEK } },
  },
})

// A usable observation unless `extra` says otherwise.
export const observation = (usedPct, extra = {}) => ({
  usedPct, observedAt: at(-2 * MIN), resetAt: at(2 * HOUR), ...extra,
})

/** A reader built on the 009 reader whose adapters return the given raw windows per source kind. */
export function fakeReader(rawByKind, { now = NOW } = {}) {
  const adapter = (kind) => async () => {
    const raw = rawByKind[kind]
    return typeof raw === 'function' ? raw() : raw
  }
  return createReader(SOURCES, { adapters: { codex: adapter('codex'), claude: adapter('claude') }, now: () => now })
}

export async function startWorld({ providers = [codexProvider(), claudeProvider(), sampleMonthly()], mappings } = {}) {
  const service = await startFakeService()
  for (const provider of providers) service.seedProvider(provider)
  const client = createSyncClient({ apiBase: service.url, workspaceId: service.workspaceId, timeoutMs: 1000 })
  return {
    service,
    client,
    config: baseConfig(service.url, mappings),
    providers,
    close: () => service.close(),
  }
}

export { MONTHLY_ID, MONTHLY_Q, WEEKLY_ID, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK }

export function orcaScenario(readingsPath) {
  const sources = [
    { id: 'app-codex', label: 'Orca Codex', kind: 'orca-codex', readingsPath, account: 'default' },
    { id: 'app-claude', label: 'Orca Claude', kind: 'orca-claude', readingsPath, account: 'example' },
  ]
  const classic = baseConfig().mappings
  return { sources, mappings: { 'app-codex': classic['my-codex'], 'app-claude': classic['my-claude'] } }
}
