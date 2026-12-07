import test from 'node:test'
import assert from 'node:assert/strict'
import { dayFormatter, dateTimeFormatter, shortDayFormatter, formatCalendarDay } from './dateFormat.js'

test('a calendar day reads like the native date input, wherever the browser runs', () => {
  const input = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' })
  assert.equal(formatCalendarDay('2026-12-10'), input.format(new Date('2026-12-10T12:00:00Z')))
  assert.doesNotMatch(formatCalendarDay('2026-12-10'), /2026-12-10/)
})

test('an invalid day is shown as given instead of throwing', () => {
  assert.equal(formatCalendarDay('soon'), 'soon')
})

test('an instant is formatted in the provider time zone', () => {
  const instant = new Date('2026-12-10T00:00:00Z')
  assert.match(dateTimeFormatter('Pacific/Auckland').format(instant), /1:00/)
  assert.notEqual(dateTimeFormatter('Pacific/Auckland').format(instant), dateTimeFormatter('UTC').format(instant))
})

test('the same day can fall on different dates in different zones, and the short form drops the year', () => {
  const instant = new Date('2026-12-10T23:00:00Z')
  assert.notEqual(dayFormatter('Pacific/Auckland').format(instant), dayFormatter('UTC').format(instant))
  assert.doesNotMatch(shortDayFormatter('UTC').format(instant), /2026/)
})
