import { commitImport, createImportDraft } from './commit.js'
import { quotaResetKey, quotaTimeKey, RESET_DATE_KEY } from '../utils.js'

export const now = new Date('2026-12-23T12:00:00.000Z')
export const older = '2026-12-23T10:00:00.000Z'
export const observedAt = '2026-12-23T11:00:00.000Z'
export const reset5h = '2026-12-23T13:00:00.000Z'
export const reset7d = '2026-12-29T11:00:00.000Z'
export const sources = [{ id: 'preset', kind: 'codex', label: 'Preset' }]
const quotas = [
  { id: 'q_session', label: 'Session', type: 'consumed_pct' },
  { id: 'q_week', label: 'Weekly', type: 'remaining_pct' },
  { id: 'q_balance', label: 'Balance', type: 'currency', currency: '$' },
]
export const provider = { id: 'p_provider', status: 'active', name: 'Test provider', schedule: { type: 'weekly', cycleDays: 7 }, quotas }
export const other = { ...provider, id: 'p_other' }
export const binding = { sourceId: 'preset', windows: { '5h': 'q_session', '7d': 'q_week' } }
export const snapshot = {
  sourceId: 'preset', schemaVersion: 1, scope: 'complete',
  windows: {
    '5h': { status: 'usable', usedPct: 0, observedAt, resetAt: reset5h },
    '7d': { status: 'usable', usedPct: 17.125, observedAt, resetAt: reset7d },
  },
}

export function setup() {
  const initial = {
    q_session: 15, [quotaTimeKey('q_session')]: older, [quotaResetKey('q_session')]: reset5h,
    q_week: 20, [quotaTimeKey('q_week')]: older, [quotaResetKey('q_week')]: reset7d,
    q_balance: 42, [quotaTimeKey('q_balance')]: older, [RESET_DATE_KEY]: '2026-12-22T10:00',
  }
  return {
    catalogue: { providers: { [provider.id]: provider, [other.id]: other } },
    bindings: { [provider.id]: binding },
    state: { [provider.id]: initial, [other.id]: { ...initial } },
    readings: [],
    weeklyHistory: [],
    revision: 0,
  }
}

export function draftFrom(workspace, input = snapshot) {
  return createImportDraft({
    provider, sources, binding, snapshot: input, state: workspace.state, readings: workspace.readings, now,
  })
}

export function save(workspace, draft, options) {
  let index = 0
  return commitImport(workspace, draft, { runtime: true, sources, now, makeId: () => `row-${++index}`, ...options })
}
