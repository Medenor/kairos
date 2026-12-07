// Synthetic dashboard data for looking at the weekly pace chart: relative to "now", so it never goes stale.
// Two weekly providers: one whose current cycle holds a reset-date mix-up (53% then 2%) and one with enough
// history for a verdict. Provider and quota ids follow src/providers/ids.js.
import { sampleWeekly } from '../../src/providers/fixtures/sampleProviders.js'

const H = 3600000, DAY = 24 * H
const now = Date.now()
const resetStart = (() => { const d = new Date(now - 4 * DAY); d.setUTCHours(13, 0, 0, 0); return d.getTime() })()
const iso = (ms) => new Date(ms).toISOString()
const day = (ms) => iso(ms).slice(0, 10)

function provider(id, name, color) {
  const p = sampleWeekly({ id, name, color })
  p.schedule = { type: 'weekly', cycleDays: 7, resetTime: '13:00', resetTimeZone: 'UTC' }
  p.quotas = p.quotas.map((q, i) => ({ ...q, id: `q_${id.slice(2, 8)}a${i + 2}`, showWeeklyTrend: i === 0 }))
  p.surplus = null
  return p
}
const claude = provider('p_dropcaseaaaa', 'Claude (drop case)', '#d97757')
const alpha = provider('p_fullhistbbbb', 'Alpha (3+ weeks)', '#378add')

const rows = []
let n = 0
const add = (p, quota, ms, value) => rows.push({ workspace: '', pending: undefined, reading: {
  id: `quota-reading:seed${n++}`, providerId: p.id, quotaId: quota.id, label: quota.label, type: quota.type, currency: null, value, readAt: iso(ms),
} })

// Claude: one past week, then the 53 -> 2 reset-date mix-up from the morning of the current cycle.
const cq = claude.quotas[0]
add(claude, cq, resetStart - 5 * DAY, 30); add(claude, cq, resetStart - 2 * DAY, 80)
for (const [h, v] of [[1, 53], [4, 2], [20, 7], [34, 10], [50, 28], [75, 39], [now - resetStart > 0 ? (now - resetStart) / H - 2 : 90, 41]]) add(claude, cq, resetStart + h * H, v)

// Alpha: four past weeks, current week near usual pace.
const aq = alpha.quotas[0]
for (let w = 1; w <= 4; w++) for (const [h, v] of [[10, 12 + w], [50, 30 + 2 * w], [100, 55 + w], [150, 70 + w]]) add(alpha, aq, resetStart - w * 7 * DAY + h * H, v)
for (const [h, v] of [[6, 10], [30, 28], [60, 41]]) add(alpha, aq, resetStart + h * H, v)

const state = {}
for (const p of [claude, alpha]) {
  const last = rows.filter((r) => r.reading.providerId === p.id).sort((a, b) => a.reading.readAt.localeCompare(b.reading.readAt)).at(-1).reading
  state[p.id] = { [p.quotas[0].id]: last.value, [`__ts_${p.quotas[0].id}`]: last.readAt, [p.quotas[1].id]: null, __last_reset_date: day(resetStart) }
}
const now0 = iso(now)
const providers = Object.fromEntries([claude, alpha].map((p) => [p.id, { ...p, createdAt: now0, updatedAt: now0 }]))
export default {
  'kairos:providers': { schemaVersion: 1, providers, order: [claude.id, alpha.id] },
  'kairos-ai-quota-router:state': state,
  'kairos:quota-readings': rows.map((r) => JSON.parse(JSON.stringify(r))),
}
