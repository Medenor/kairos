import { historyPeriods } from './periods.js'
import { CYCLE_DAYS } from '../providers/schema.js'
import { isStaleRepeat } from './readings.js'

const MAX_WEEKS = 8
const MIN_WEEKS = 3
export const USUAL_THRESHOLD_PTS = 10
// Usage never falls within a cycle unless a reading is wrong or the reset happened later than recorded.
export const DROP_HINT_PTS = 20
const HOLD_MS = 48 * 60 * 60 * 1000

function percentageReading(reading) {
  return (reading.type === 'consumed_pct' || reading.type === 'remaining_pct') &&
    Number.isFinite(reading.value) && reading.value >= 0 && reading.value <= 100
}

function percentUsed(reading) {
  return reading.type === 'remaining_pct' ? 100 - reading.value : reading.value
}

function estimate(points, position) {
  let left = 0
  let right = points.length
  while (left < right) {
    const middle = Math.floor((left + right) / 2)
    if (points[middle].position <= position) left = middle + 1
    else right = middle
  }
  const previous = points[left - 1] ?? { position: 0, usedPct: 0 }
  const next = points[left]
  if (!next) return previous.usedPct
  const fraction = (position - previous.position) / (next.position - previous.position)
  return previous.usedPct + fraction * (next.usedPct - previous.usedPct)
}

function usableAt(weeks, position, afterCutoff = false) {
  const usable = []
  for (const week of weeks) {
    if (position > week.cutoff || (afterCutoff && position === week.cutoff)) continue
    usable.push(week)
    if (usable.length === MAX_WEEKS) break
  }
  return usable
}

function medianAt(weeks, position) {
  const values = weeks.map(({ points }) => estimate(points, position)).sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}

function latestComparison(currentPoints, weeks, now) {
  const latest = currentPoints.at(-1)
  if (!latest) return null
  const usable = usableAt(weeks, latest.position)
  const usableWeeks = usable.length
  const ageMs = Number(now) - Date.parse(latest.readAt)
  if (usableWeeks < MIN_WEEKS) {
    return { usableWeeks, usualPct: null, differencePts: null, status: 'insufficient-history', ageMs }
  }
  const usualPct = medianAt(usable, latest.position)
  const differencePts = latest.usedPct - usualPct
  // Interpolation and subtraction can put an exact threshold a few floating-point steps outside it.
  const roundingError = 4 * Number.EPSILON * Math.max(latest.usedPct, usualPct, USUAL_THRESHOLD_PTS)
  const threshold = USUAL_THRESHOLD_PTS + roundingError
  const status = differencePts > threshold ? 'above-usual'
    : differencePts < -threshold ? 'below-usual' : 'usual-pace'
  return { usableWeeks, usualPct, differencePts, status, ageMs }
}

// Rows saved before the sync refused stale repeats stay in the log, but are not evidence of pace.
// `readings` holds one quota in time order.
function withoutStaleRepeats(readings) {
  const highest = new Map()
  return readings.filter((reading) => {
    if (!reading.resetAt) return true
    const reset = Date.parse(reading.resetAt)
    const previous = highest.get(reset)
    if (isStaleRepeat(reading, previous)) return false
    if (!previous || percentUsed(reading) > percentUsed(previous)) highest.set(reset, reading)
    return true
  })
}

// The caller scopes readings to a single provider. Resolve reset boundaries once for all its quotas.
export function weeklyPaces({ resetDate, resetTime, resetTimeZone, now, readings, quotaIds }) {
  const result = new Map()
  if (!resetDate || !quotaIds.size || !Number.isFinite(Number(now))) return result
  const periods = historyPeriods({
    resetDate, resetTime, resetTimeZone, now, cycleDays: CYCLE_DAYS.weekly, skipEmpty: true,
    readings: readings.filter((reading) => quotaIds.has(reading.quotaId) && percentageReading(reading)),
  })
  if (!periods.length) return result
  const { timeZone, start, end } = periods[0]

  const groups = new Map([...quotaIds].map((id) => [id, { currentPoints: [], weeks: [] }]))
  for (const period of periods) {
    const start = Date.parse(period.start)
    const duration = Date.parse(period.end) - start
    const readingsByQuota = new Map()
    // Readings of one instant are ordered by usage, never by their random id: the highest one counts as
    // the latest, and is the one a past week keeps.
    for (const reading of period.readings.sort((a, b) => Date.parse(a.readAt) - Date.parse(b.readAt) || percentUsed(a) - percentUsed(b))) {
      if (!readingsByQuota.has(reading.quotaId)) readingsByQuota.set(reading.quotaId, [])
      readingsByQuota.get(reading.quotaId).push(reading)
    }
    for (const [id, observed] of readingsByQuota) {
      const points = []
      for (const reading of withoutStaleRepeats(observed)) {
        const elapsed = Date.parse(reading.readAt) - start
        const point = { position: elapsed / duration, usedPct: percentUsed(reading), readAt: reading.readAt }
        // Keep all observed points in the current cycle. A historical curve needs one value per instant.
        if (!period.current && points.at(-1)?.position === point.position) points[points.length - 1] = point
        else points.push(point)
      }
      const group = groups.get(id)
      if (period.current) group.currentPoints = points
      else {
        const lastElapsed = Date.parse(points.at(-1).readAt) - start
        group.weeks.push({ points, cutoff: Math.min(1, (lastElapsed + HOLD_MS) / duration) })
      }
    }
  }
  for (const [id, { currentPoints, weeks }] of groups) {
    result.set(id, { currentPoints, weeks, latestComparison: latestComparison(currentPoints, weeks, now), timeZone, cycle: { start, end } })
  }
  return result
}

function sortedPositions(positions) {
  return [...new Set(positions)].sort((a, b) => a - b)
}

// Between reading positions every estimate is linear. Include intersections so changes in the
// ordering of the estimates (and thus bends in the median) are represented in the chart.
function medianSegment(weeks, start, end) {
  const knots = sortedPositions([
    start, end,
    ...weeks.flatMap(({ points }) => points.map(({ position }) => position)),
  ].filter((position) => position >= start && position <= end))
  const positions = [...knots]
  for (let i = 1; i < knots.length; i++) {
    const left = knots[i - 1]
    const right = knots[i]
    const values = weeks.map(({ points }) => [estimate(points, left), estimate(points, right)])
    for (let a = 0; a < values.length; a++) {
      for (let b = a + 1; b < values.length; b++) {
        const from = values[a][0] - values[b][0]
        const to = values[a][1] - values[b][1]
        if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
          positions.push(left + (right - left) * from / (from - to))
        }
      }
    }
  }
  return sortedPositions(positions).map((position) => ({ position, usedPct: medianAt(weeks, position) }))
}

export function largestDrop(points) {
  let drop = null
  for (let i = 1; i < points.length; i++) {
    const fall = points[i - 1].usedPct - points[i].usedPct
    if (fall >= DROP_HINT_PTS && (!drop || fall > drop.fall)) drop = { from: points[i - 1].usedPct, to: points[i].usedPct, fall }
  }
  return drop && { from: drop.from, to: drop.to }
}

export function chartPace({ currentPoints, weeks, latestComparison, timeZone, cycle }) {
  const usualSegments = []
  let start = 0
  while (start < 1) {
    // The prior segment includes the cutoff. The following segment starts with the new median.
    const usable = usableAt(weeks, start, true)
    if (usable.length < MIN_WEEKS) break
    const end = Math.min(...usable.map(({ cutoff }) => cutoff))
    usualSegments.push(medianSegment(usable, start, end))
    start = end
  }
  return {
    currentPoints: currentPoints.map((point) => {
      const usable = usableAt(weeks, point.position)
      return { ...point, usualPct: usable.length >= MIN_WEEKS ? medianAt(usable, point.position) : null }
    }),
    usualSegments,
    drop: largestDrop(currentPoints),
    latestComparison,
    timeZone,
    cycle,
  }
}
