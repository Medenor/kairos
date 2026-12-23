import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const NOW = Date.parse('2026-12-23T12:00:00.000Z')
export const at = (offset = 0) => new Date(NOW + offset).toISOString()
export const resetSeconds = (offset = 3600000) => (NOW + offset) / 1000

export async function makeFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'kairos-quota-fixture-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  return root
}

export function quota(minutes, pct, resetsAt = resetSeconds()) {
  return { window_minutes: minutes, used_percent: pct, resets_at: resetsAt }
}

export function rollout({
  timestamp = at(-1000), primary = quota(300, 21.5), secondary = quota(10080, 43),
  bucket = 'codex',
} = {}) {
  return JSON.stringify({
    timestamp,
    type: 'event_msg',
    payload: {
      type: 'token_count',
      session_id: 'private fixture identifier',
      rate_limits: { primary, secondary, limit_id: bucket },
    },
  })
}

export async function writeRollout(root, name, content, day = '23') {
  const file = join(root, 'sessions', '2026', '12', day, 'rollout-' + name + '.jsonl')
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
  return file
}

export function claudeInput(fiveHour = 10.25, sevenDay = 77) {
  return {
    session_id: 'private fixture identifier',
    transcript_path: 'private fixture path',
    rate_limits: {
      five_hour: fiveHour === null ? null : { used_percentage: fiveHour, resets_at: resetSeconds() },
      seven_day: sevenDay === null ? undefined : { used_percentage: sevenDay, resets_at: resetSeconds(86400000) },
    },
  }
}

export function orcaSeries(windowMinutes, ...points) {
  return { windowMinutes, points }
}

export function orcaPoint(usedPct, offset = -1000, reset = resetSeconds()) {
  return [resetSeconds(offset), usedPct, reset]
}

export function orcaReadings(overrides = {}) {
  return {
    version: 1,
    series: {
      'local|claude|default|session': orcaSeries(300, orcaPoint(99)),
      'local|claude|example|session': orcaSeries(300, orcaPoint(12, -3000), orcaPoint(1, -9000)),
      'local|claude|example|weekly': orcaSeries(10080, orcaPoint(33, -6000)),
      'local|codex|default|session': orcaSeries(300, orcaPoint(21.5, -2000)),
      'local|codex|default|weekly': orcaSeries(10080, orcaPoint(48, -4000, resetSeconds(86400000))),
      'remote|codex|default|session': 'unrelated',
      ...overrides,
    },
  }
}
