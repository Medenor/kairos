import test from 'node:test'
import assert from 'node:assert/strict'
import { weeklyPaces, chartPace, largestDrop } from './pace.js'

const HOUR = 3600000
const WEEK = 168 * HOUR
const start = Date.parse('2026-03-23T00:00:00Z')
const at = (week, hour, value, type = 'consumed_pct') => ({
  id: `r${week}-${hour}-${value}`, readAt: new Date(start + week * WEEK + hour * HOUR).toISOString(),
  quotaId: 'q_week', type, value,
})
const compare = (readings, now = start + 100 * HOUR, overrides = {}) =>
  weeklyPaces({ resetDate: '2026-03-23', resetTime: '00:00', resetTimeZone: 'UTC', now, readings, quotaIds: new Set(['q_week']), ...overrides }).get('q_week') ?? null

test('interpolates actual values including decreases and remaining percentages', () => {
  const historical = [-1, -2, -3].flatMap((week) => [at(week, 24, 80), at(week, 72, 80, 'remaining_pct')])
  const early = compare([...historical, at(0, 12, 40)]).latestComparison
  assert.equal(early.usualPct, 40)
  const late = compare([...historical, at(0, 48, 72)]).latestComparison
  assert.equal(late.usualPct, 50)
  assert.equal(late.status, 'above-usual')
})

test('48 elapsed hours is inclusive, and chart ends where the third week expires', () => {
  const past = [at(-3, 12, 20), at(-2, 72, 40), at(-1, 72, 60)]
  const boundary = compare([...past, at(0, 60, 50)])
  assert.equal(boundary.latestComparison.usableWeeks, 3)
  const later = compare([...past, at(0, 61, 50)])
  assert.equal(later.latestComparison.usableWeeks, 2)
  assert.equal(later.latestComparison.status, 'insufficient-history')
  const chart = chartPace(later)
  assert.equal(chart.usualSegments.at(-1).at(-1).position, 60 / 168)
})

test('uses the latest eight usable weeks, skipping empty cycles even beyond 53 weeks', () => {
  const history = [1, 3, 9, 20, 31, 42, 53, 64, 75].map((week, i) => at(-week, 24, 10 * i))
  const result = compare([...history, at(0, 24, 50)]).latestComparison
  assert.equal(result.usableWeeks, 8)
  assert.equal(result.usualPct, 35)
})

test('thresholds are inclusive and age advances without moving the comparison', () => {
  const history = [-3, -2, -1].map((week, i) => at(week, 24, 20 + 10 * i))
  for (const [value, status] of [[19.99, 'below-usual'], [20, 'usual-pace'], [40, 'usual-pace'], [40.01, 'above-usual']]) {
    const readings = [...history, at(0, 24, value)]
    const early = compare(readings, start + 25 * HOUR).latestComparison
    assert.equal(early.status, status)
    assert.deepEqual(compare(readings, start + 26 * HOUR).latestComparison, { ...early, ageMs: 2 * HOUR })
  }
})

test('reset is inclusive, future and invalid values are ignored, and corrections recompute', () => {
  const past = [-3, -2, -1].map((week) => at(week, 0, 30))
  const current = at(0, 0, 47)
  const result = compare([...past, current, at(0, 101, 99), at(0, 1, 101), at(0, 2, 99, 'currency')])
  assert.deepEqual(result.currentPoints, [{ position: 0, usedPct: 47, readAt: current.readAt }])
  assert.equal(result.latestComparison.differencePts, 17)
  assert.equal(compare([...past, { ...current, value: 21 }]).latestComparison.status, 'usual-pace')
  assert.equal(compare([...past, current], undefined, { resetDate: '2026-03-22' }).latestComparison.usualPct, 30)
  assert.equal(compare([...past, current], undefined, { resetDate: '2026-03-24' }).latestComparison, null)
  assert.equal(compare(past).latestComparison, null)
  assert.equal(compare(past, undefined, { resetDate: '2026-02-30' }), null)
})

test('weekly positions use the actual DST span and sort timestamp offsets by instant', () => {
  const reads = [
    { ...at(0, 0, 40), readAt: '2026-03-26T12:30:00-02:00' },
    { ...at(0, 1, 30), readAt: '2026-03-26T14:45:00+01:00' },
    { ...at(0, 2, 20), readAt: '2026-03-23T09:00:00+01:00' },
  ]
  const result = compare(reads, Date.parse('2026-03-29T18:00:00Z'), {
    resetTime: '09:00', resetTimeZone: 'Europe/Brussels',
  })
  assert.deepEqual(result.currentPoints.map((p) => p.usedPct), [20, 30, 40])
  assert.equal(result.currentPoints.at(-1).position, 78.5 / 167)
})

test('a cutoff splits the chart even when older weeks still support the reference', () => {
  const past = [at(-4, 72, 90), at(-3, 72, 90), at(-2, 72, 30), at(-1, 0, 10)]
  const [before, after] = chartPace(compare(past)).usualSegments
  assert.equal(before.at(-1).position, after[0].position)
  assert.ok(before.at(-1).usedPct < after[0].usedPct)
})

test('a historical week holds for 48 elapsed hours across the autumn clock change', () => {
  const read = (id, readAt) => ({ id, readAt, quotaId: 'q_week', type: 'consumed_pct', value: 30 })
  const past = [
    read('older', '2026-10-12T08:00:00Z'),
    read('previous', '2026-10-19T08:00:00Z'),
    read('clock-change', '2026-10-24T08:00:00Z'),
  ]
  const options = { resetDate: '2026-10-29', resetTime: '09:00', resetTimeZone: 'Europe/Brussels' }
  const result = compare([...past, read('current', '2026-11-02T07:30:00Z')], Date.parse('2026-11-02T09:00Z'), options)
  // The historical final reading sits 49 hours into a 169-hour cycle.
  assert.equal(chartPace(result).usualSegments.at(-1).at(-1).position, 97 / 169)
})

test('interpolated medians preserve both inclusive 10-point boundaries', () => {
  const scenarios = [
    { pastHour: 15, currentHour: 3, boundary: 22, outside: 22.000000001, status: 'above-usual' },
    { pastHour: 12, currentHour: 11, boundary: 45, outside: 44.999999999, status: 'below-usual' },
  ]
  for (const { pastHour, currentHour, boundary, outside, status } of scenarios) {
    const past = [-3, -2, -1].map((week) => at(week, pastHour, 60))
    assert.equal(compare([...past, at(0, currentHour, boundary)]).latestComparison.status, 'usual-pace')
    assert.equal(compare([...past, at(0, currentHour, outside)]).latestComparison.status, status)
  }
})

test('readings sharing an instant are ordered by usage, whatever their ids', () => {
  const tied = (week, low, high) => [
    { ...at(week, 24, 20), id: low },
    { ...at(week, 24, 60), id: high },
  ]
  for (const [low, high] of [['a', 'b'], ['b', 'a']]) {
    const past = [-3, -2, -1].flatMap((week) => tied(week, `${week}${low}`, `${week}${high}`))
    const result = compare([...past, ...tied(0, `0${low}`, `0${high}`)])
    assert.equal(result.latestComparison.usualPct, 60)
    assert.deepEqual(result.currentPoints.map((p) => p.usedPct), [20, 60])
  }
  // Percent left is ordered by the usage it stands for.
  const remaining = [-3, -2, -1].flatMap((week) => [at(week, 24, 40, 'remaining_pct'), at(week, 24, 20)])
  assert.equal(compare([...remaining, at(0, 24, 50)]).latestComparison.usualPct, 60)
})

test('flags a fall of 20 points or more inside the current cycle, never a smaller one', () => {
  const drop = chartPace(compare([at(0, 8, 53), at(0, 30, 2), at(0, 60, 10)])).drop
  assert.deepEqual(drop, { from: 53, to: 2 })
  assert.equal(chartPace(compare([at(0, 8, 40), at(0, 30, 21)])).drop, null)
  assert.deepEqual(chartPace(compare([at(0, 8, 40), at(0, 30, 20)])).drop, { from: 40, to: 20 })
  assert.equal(chartPace(compare([at(0, 8, 10), at(0, 30, 60)])).drop, null)
  assert.equal(chartPace(compare([at(0, 8, 90, 'remaining_pct'), at(0, 30, 20, 'remaining_pct')])).drop, null)
})

test('reports the largest fall, and ignores falls in past weeks', () => {
  assert.deepEqual(largestDrop([{ usedPct: 50 }, { usedPct: 25 }, { usedPct: 60 }, { usedPct: 5 }]), { from: 60, to: 5 })
  const pastDrop = [at(-1, 8, 70), at(-1, 30, 5), at(0, 8, 10)]
  assert.equal(chartPace(compare(pastDrop)).drop, null)
})

test('carries the current cycle boundaries so the chart can name its reset dates', () => {
  const result = compare([at(0, 12, 10)])
  assert.equal(result.cycle.start, '2026-03-23T00:00:00.000Z')
  assert.equal(result.cycle.end, '2026-03-30T00:00:00.000Z')
  assert.deepEqual(chartPace(result).cycle, result.cycle)
})

test('stale repeats of an idle Claude Code session are not plotted, real falls still are', () => {
  const resetAt = new Date(start + WEEK).toISOString()
  const synced = (hour, value, source = 'claude') => ({ ...at(0, hour, value), source, resetAt })
  const usage = (readings) => compare(readings).currentPoints.map(({ usedPct }) => usedPct)
  const readings = [synced(10, 16), synced(20, 40), synced(21, 16), synced(22, 41, 'orca-claude'), synced(23, 40), synced(24, 42)]
  assert.deepEqual(usage(readings), [16, 40, 41, 42])
  assert.equal(chartPace(compare(readings)).drop, null)
  assert.deepEqual(usage([synced(20, 40), at(0, 21, 16)]), [40, 16])
  assert.deepEqual(usage([synced(20, 40), synced(21, 16, 'orca-claude')]), [40, 16])
})
