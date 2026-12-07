import { useId, useMemo } from 'react'
import { chartPace } from '../history/pace'
import { CYCLE_DAYS } from '../providers/schema'
import { dateTimeFormatter, shortDayFormatter } from '../dateFormat'
import styles from './WeeklyQuotaPace.module.css'

const percentage = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const pct = (value) => `${percentage.format(value)}%`
const x = (position) => 54 + position * 258
const y = (usedPct) => 130 - usedPct * 1.18
const DAYS = CYCLE_DAYS.weekly
const DAY_INDEXES = Array.from({ length: DAYS }, (_, day) => day)

function PaceTable({ points, series, caption, dateTime }) {
  const showsReadings = series === 'Reading'
  return (
    <table className={styles.table}>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Cycle elapsed</th>
          <th scope="col">{series}</th>
          {showsReadings && <th scope="col">Usual</th>}
          <th scope="col">Even pace</th>
        </tr>
      </thead>
      <tbody>
        {points.map(({ position, usedPct, readAt, usualPct }, index) => (
          <tr key={index}>
            <td>{pct(position * 100)}{readAt && <time dateTime={readAt}>{dateTime.format(new Date(readAt))}</time>}</td>
            <td>{pct(usedPct)}</td>
            {showsReadings && <td>{usualPct === null ? <span aria-label="Unavailable">—</span> : pct(usualPct)}</td>}
            <td>{pct(position * 100)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function WeeklyQuotaPace({ label, pace, resetInputId, onEditResetTime }) {
  const titleId = useId()
  const { currentPoints, usualSegments, drop, latestComparison, timeZone, cycle } = useMemo(() => chartPace(pace), [pace])
  // Reading times use the provider's reset time zone, like quota history, and the zone is named.
  const dateTime = useMemo(() => dateTimeFormatter(timeZone), [timeZone])
  const dayLabel = useMemo(() => shortDayFormatter(timeZone), [timeZone])
  const zoneLabel = timeZone ?? dateTime.resolvedOptions().timeZone
  const count = latestComparison?.usableWeeks
  const latest = currentPoints.at(-1)
  const latestDay = latest && Math.min(DAYS, Math.floor(latest.position * DAYS) + 1)
  const usualEnd = usualSegments.at(-1)?.at(-1).position
  const usualEndsEarly = usualEnd !== undefined && usualEnd < 1
  return (
    <section className={styles.pace} aria-labelledby={titleId}>
      <h3 id={titleId}>Weekly pace · {label}</h3>
      {drop && (
        <p className={styles.drop}>
          Usage fell from {pct(drop.from)} to {pct(drop.to)} within this cycle. Either a reading is wrong, or the quota
          reset later than recorded and the earlier readings belong to the previous cycle.{' '}
          {resetInputId && <a href={`#${resetInputId}`}>Check the last reset date</a>}
          {resetInputId && onEditResetTime && ' · '}
          {onEditResetTime && <button type="button" className={styles.linkButton} onClick={onEditResetTime}>Set the reset time</button>}
        </p>
      )}
      <div className={styles.overview}>
        <div className={styles.evidence}>
          {!latest ? <p>No reading in this cycle.</p> : (
            <>
              <p className={styles.comparison}>
                {pct(latest.usedPct)} used{latest.usualPct !== null && ` vs ${pct(latest.usualPct)} usual`}
              </p>
              <p>Latest reading on day {latestDay} of {DAYS} · {count} usable {count === 1 ? 'week' : 'weeks'}.{
                latest.usualPct === null && ' At least 3 are needed for a verdict.'
              }{usualEndsEarly && ' The usual line ends where fewer than 3 past weeks have enough data to compare.'}</p>
            </>
          )}
          {!latest && usualEndsEarly && <p>The usual line ends where fewer than 3 past weeks have enough data to compare.</p>}
          <p>Even pace spreads usage evenly from 0% at reset to 100% at the next reset.</p>
        </div>
        <div className={styles.visual}>
          <p className={styles.axisLabel} aria-hidden="true">Quota used</p>
          <svg className={styles.plot} viewBox="0 0 324 178" aria-hidden="true">
            {[0, 50, 100].map((value) => (
              <g key={value}>
                <line className={styles.grid} x1={x(0)} x2={x(1)} y1={y(value)} y2={y(value)} />
                <text x={x(0) - 6} y={y(value)} textAnchor="end" dominantBaseline="middle">{value}%</text>
              </g>
            ))}
            <line className={styles.even} x1={x(0)} y1={y(0)} x2={x(1)} y2={y(100)} />
            {usualSegments.map((segment, index) => (
              <polyline className={styles.usual} key={index}
                points={segment.map(({ position, usedPct }) => `${x(position)},${y(usedPct)}`).join(' ')} />
            ))}
            {currentPoints.map(({ position, usedPct }, index) => (
              index === currentPoints.length - 1 ? null : (
                <circle className={styles.reading} key={index} cx={x(position)} cy={y(usedPct)} r="3.8" />
              )
            ))}
            {latest && (
              <g>
                <circle className={styles.latestRing} cx={x(latest.position)} cy={y(latest.usedPct)} r="9" />
                <circle className={styles.latest} cx={x(latest.position)} cy={y(latest.usedPct)} r="5" />
                <text className={styles.latestValue} y={Math.max(12, y(latest.usedPct) - 14)}
                  x={x(latest.position) + (latest.position > 0.8 ? 6 : -6)}
                  textAnchor={latest.position > 0.8 ? 'end' : 'start'}>{pct(latest.usedPct)}</text>
              </g>
            )}
            {DAY_INDEXES.map((day) => (
              <g key={day}>
                <line className={styles.tick} x1={x(day / DAYS)} x2={x(day / DAYS)} y1={y(0)} y2={y(0) + 4} />
                <text x={x((day + 0.5) / DAYS)} y="150" textAnchor="middle">{day + 1}</text>
              </g>
            ))}
            <line className={styles.tick} x1={x(1)} x2={x(1)} y1={y(0)} y2={y(0) + 4} />
            <text x={x(0)} y="170">{cycle ? `Reset ${dayLabel.format(new Date(cycle.start))}` : 'Reset'}</text>
            <text x={x(1)} y="170" textAnchor="end">{cycle ? `Next reset ${dayLabel.format(new Date(cycle.end))}` : 'Next reset'}</text>
          </svg>
          <ul className={styles.legend} aria-label="Chart legend">
            {currentPoints.length > 1 && <li className={styles.readingKey}>Earlier readings</li>}
            {currentPoints.length > 0 && <li className={styles.latestKey}>Latest reading</li>}
            {usualSegments.length > 0 && <li className={styles.usualKey}>Usual</li>}
            <li className={styles.evenKey}>Even pace</li>
          </ul>
        </div>
      </div>
      <details className={styles.data}>
        <summary>Chart data</summary>
        <p>All usage values are percent used.</p>
        {currentPoints.length > 0 && <p>{`Reading times are shown in ${zoneLabel}.`}</p>}
        {currentPoints.length > 0 && <PaceTable points={currentPoints} caption="Current cycle readings" series="Reading" dateTime={dateTime} />}
        {usualSegments.map((segment, index) => (
          <PaceTable key={index} points={segment} caption={usualSegments.length > 1 ? `Usual · segment ${index + 1}` : 'Usual'} series="Usual" />
        ))}
      </details>
    </section>
  )
}
