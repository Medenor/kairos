const DAY = 86400000
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

export const isResetTime = (value) => typeof value === 'string' && CLOCK.test(value)

const ANCHOR = /^(\d{4}-\d{2}-\d{2})(?:T(([01]\d|2[0-3]):[0-5]\d))?$/

// A last-reset anchor is a calendar day with an optional wall-clock time: "2026-12-10" or "2026-12-10T17:30".
// The time is read in the provider's reset time zone (the device's when none is set). A day-only anchor
// takes the provider's reset time, then midnight. Returns null when the value is not an anchor.
export function parseResetAnchor(value) {
  const match = typeof value === 'string' ? ANCHOR.exec(value) : null
  return match ? { date: match[1], time: match[2] ?? null } : null
}

export function isTimeZone(value) {
  if (typeof value !== 'string' || !value.trim() || /^[+-]/.test(value)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

function dateKey(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}

function createClock(time, zone) {
  const clock = isResetTime(time) ? time : '00:00'
  const timeMs = Number(clock.slice(0, 2)) * 3600000 + Number(clock.slice(3)) * 60000
  const timeZone = isResetTime(time) && isTimeZone(zone) ? zone : undefined
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })

  function wallTime(ms) {
    const parts = Object.fromEntries(formatter.formatToParts(ms).map(({ type, value }) => [type, value]))
    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`)
  }

  function boundary(day) {
    const wall = day * DAY + timeMs
    // Use the earlier occurrence when the clock repeats. If it skips this time,
    // advance by the size of the gap, as with a local JavaScript Date.
    const candidates = [-DAY, DAY].map((delta) => {
      const probe = wall + delta
      return wall - (wallTime(probe) - probe)
    })
    const exact = candidates.filter((instant) => wallTime(instant) === wall)
    return exact.length ? Math.min(...exact) : Math.max(...candidates)
  }

  return { dayOf: (ms) => Math.floor(wallTime(ms) / DAY), boundary, timeZone }
}

export function historyPeriods({ resetDate, cycleDays, resetTime, resetTimeZone, now, readings, limit = 53, offset = 0, skipEmpty = false }) {
  const calendar = !cycleDays
  const anchorParts = calendar ? null : parseResetAnchor(resetDate)
  const anchorDate = calendar ? '1970-01-05' : (anchorParts?.date ?? resetDate)
  const anchor = Date.parse(`${anchorDate}T00:00:00Z`)
  if (!Number.isFinite(anchor) || dateKey(anchor) !== anchorDate) return []
  const firstDay = anchor / DAY
  const length = calendar ? 7 : cycleDays
  const clock = createClock(calendar ? null : (anchorParts?.time ?? resetTime), resetTimeZone)
  const cache = new Map()
  const startDay = (index) => firstDay + index * length
  function boundary(index) {
    if (!cache.has(index)) cache.set(index, clock.boundary(startDay(index)))
    return cache.get(index)
  }
  function indexOf(ms) {
    const index = Math.floor((clock.dayOf(ms) - firstDay) / length)
    return ms < boundary(index) ? index - 1 : index
  }

  const current = indexOf(Number(now))
  let earliest = calendar ? current : Math.min(0, current)
  const byPeriod = new Map()
  for (const reading of readings) {
    const ms = Date.parse(reading.readAt)
    if (!Number.isFinite(ms) || ms > Number(now)) continue
    const index = indexOf(ms)
    earliest = Math.min(earliest, index)
    if (!byPeriod.has(index)) byPeriod.set(index, [])
    byPeriod.get(index).push(reading)
  }

  const count = Math.min(limit, current - earliest + 1 - offset)
  const indices = skipEmpty
    ? [current, ...[...byPeriod.keys()].filter((index) => index < current).sort((a, b) => b - a)]
    : Array.from({ length: count }, (_, position) => current - offset - position)
  return indices.map((index) => {
    const observed = (byPeriod.get(index) ?? []).sort((a, b) => a.readAt.localeCompare(b.readAt) || a.id.localeCompare(b.id))
    const peaks = new Map()
    for (const reading of observed) {
      // Balance history compares only readings in the same currency.
      const unit = reading.type === 'currency' ? reading.currency : '%'
      const key = JSON.stringify([reading.quotaId, reading.type === 'currency', unit])
      const amount = reading.type === 'remaining_pct' ? 100 - reading.value : reading.value
      const score = reading.type === 'currency' ? -amount : amount
      if (!peaks.has(key) || score > peaks.get(key).score) peaks.set(key, { ...reading, amount, score })
    }
    return {
      date: dateKey(startDay(index) * DAY),
      start: new Date(boundary(index)).toISOString(),
      end: new Date(boundary(index + 1)).toISOString(),
      timeZone: clock.timeZone,
      current: index === current,
      readings: observed,
      peaks: [...peaks.values()],
    }
  })
}
