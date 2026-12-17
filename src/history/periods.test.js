import test from 'node:test'
import assert from 'node:assert/strict'
import { historyPeriods } from './periods.js'

const reading = (id, value, readAt, type = 'consumed_pct') => ({ id, value, readAt, quotaId: 'q_demo', type })
const schedule = { resetDate: '2026-11-20', cycleDays: 7, resetTime: '16:00', resetTimeZone: 'Europe/Brussels' }
const thursday = reading('a', 88, '2026-11-26T13:00:00Z')
const saturday = reading('b', 5, '2026-11-28T13:00:00Z')
const now = new Date('2026-11-28T18:00:00Z')
const peaks = (periods) => periods.map((period) => period.peaks.map(({ amount, readAt }) => [amount, readAt]))

test('Thursday peak survives Saturday’s lower reading after an unattended Friday reset', () => {
  const periods = historyPeriods({ ...schedule, now, readings: [thursday, saturday] })
  assert.deepEqual(peaks(periods), [[[5, saturday.readAt]], [[88, thursday.readAt]]])
  assert.equal(periods[0].start, '2026-11-27T15:00:00.000Z')
})

test('Friday readings split at 4 p.m. Brussels time, with the boundary included in the new cycle', () => {
  const morning = reading('c', 91, '2026-11-27T09:00:00Z')
  const boundary = reading('d', 95, '2026-11-27T15:00:00Z')
  const readings = [thursday, morning, boundary, saturday]
  assert.deepEqual(peaks(historyPeriods({ ...schedule, now, readings })), [[[95, boundary.readAt]], [[91, morning.readAt]]])
})

test('missing cycles and an explicit zero stay distinct, with remaining percentages converted', () => {
  const zero = reading('z', 100, '2026-12-05T13:00:00Z', 'remaining_pct')
  const periods = historyPeriods({ ...schedule, now: new Date('2026-12-06'), readings: [zero, thursday] })
  assert.deepEqual(peaks(periods), [[[0, zero.readAt]], [], [[88, thursday.readAt]]])
})

test('value, instant, and reset anchor corrections recalculate peaks from retained readings', () => {
  const lower = reading('low', 63, '2026-11-25T09:00:00Z')
  const corrected = { ...thursday, value: 20 }
  assert.deepEqual(peaks(historyPeriods({ ...schedule, now, readings: [lower, corrected, saturday] })), [
    [[5, saturday.readAt]], [[63, lower.readAt]],
  ])
  const moved = { ...thursday, readAt: '2026-11-27T16:00:00Z' }
  assert.deepEqual(peaks(historyPeriods({ ...schedule, now, readings: [lower, moved] })), [
    [[88, moved.readAt]], [[63, lower.readAt]],
  ])
  assert.deepEqual(peaks(historyPeriods({ ...schedule, resetDate: '2026-11-18', now, readings: [thursday, saturday] })), [
    [[88, thursday.readAt]], [],
  ])
})

test('named time zones preserve the wall clock across daylight saving changes', () => {
  const periods = historyPeriods({
    ...schedule, resetDate: '2026-03-27', now: new Date('2026-04-04'),
    readings: [reading('a', 60, '2026-03-27T17:00:00Z')],
  })
  assert.deepEqual(periods.map(({ start }) => start), ['2026-04-03T14:00:00.000Z', '2026-03-27T15:00:00.000Z'])
})

test('date-only reset cycles and unscheduled calendar weeks start at local midnight', () => {
  const readAt = new Date(2026, 10, 27, 0, 1).toISOString()
  const input = { now, readings: [reading('z', 0, readAt)] }
  const cycle = historyPeriods({ ...input, resetDate: '2026-11-20', cycleDays: 7 })[0]
  const week = historyPeriods(input)[0]
  assert.equal(cycle.start, new Date(2026, 10, 27).toISOString())
  assert.equal(week.start, new Date(2026, 10, 23).toISOString())
  assert.equal(cycle.peaks[0].amount, 0)
})

test('a lower reading within the same cycle leaves the previous peak intact', () => {
  const lower = reading('low', 20, '2026-11-27T10:00:00Z')
  assert.deepEqual(peaks(historyPeriods({ ...schedule, now, readings: [thursday, lower, saturday] })), [
    [[5, saturday.readAt]], [[88, thursday.readAt]],
  ])
})

test('older pages retain daily readings for correction beyond the latest 53 periods', () => {
  const old = reading('old', 82, '2026-09-29T10:00:00Z')
  const options = { readings: [old], now, resetDate: '2026-11-28', cycleDays: 1, resetTime: '12:00', resetTimeZone: 'UTC' }
  const latest = historyPeriods(options)
  const older = historyPeriods({ ...options, offset: 53 })
  assert.equal(latest.length, 53)
  assert.equal(older[0].end, latest.at(-1).start)
  assert.equal(older[0].current, false)
  assert.deepEqual(older.flatMap((period) => period.readings), [old])
  assert.equal(older.find((period) => period.readings.length).peaks[0].amount, 82)
})

test('a last reset with an hour keeps a reading taken before that hour on reset day in the closing cycle', () => {
  const beforeReset = reading('pre', 70, '2026-12-17T09:00:00Z')
  const afterReset = reading('post', 2, '2026-12-17T14:00:00Z')
  const input = { cycleDays: 7, resetTimeZone: 'UTC', readings: [beforeReset, afterReset] }
  // Last reset on 2026-12-10 at 13:00: today's reset falls at 13:00, so 09:00 is still the closing cycle.
  const midday = historyPeriods({ ...input, resetDate: '2026-12-10T13:00', now: new Date('2026-12-17T10:00:00Z') })
  assert.equal(midday[0].start, '2026-12-10T13:00:00.000Z')
  assert.equal(midday[0].end, '2026-12-17T13:00:00.000Z')
  assert.deepEqual(midday[0].readings.map(({ id }) => id), ['pre'])
  // The hour on the anchor wins over the provider's reset time; a day-only anchor falls back to it.
  const timed = historyPeriods({ ...input, resetDate: '2026-12-10T13:00', resetTime: '00:00', now: new Date('2026-12-17T14:30:00Z') })
  assert.equal(timed[0].start, '2026-12-17T13:00:00.000Z')
  assert.deepEqual(timed[0].readings.map(({ id }) => id), ['post'])
  const dayOnly = historyPeriods({ ...input, resetDate: '2026-12-10', resetTime: '13:00', now: new Date('2026-12-17T14:30:00Z') })
  assert.equal(dayOnly[0].start, timed[0].start)
})
