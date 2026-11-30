import { useId, useMemo } from 'react'
import { chartPace } from '../history/pace'
import styles from './WeeklyQuotaPace.module.css'

const percentage = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const pct = (value) => `${percentage.format(value)}%`
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' })
const x = (position) => 42 + position * 270
const y = (usedPct) => 130 - usedPct * 1.18

function PaceTable({ points, series, caption }) {
  return (
    <table className={styles.table}>
      <caption>{caption}</caption>
      <thead><tr><th scope="col">Cycle elapsed</th><th scope="col">{series}</th><th scope="col">Even pace</th></tr></thead>
      <tbody>
        {points.map(({ position, usedPct, readAt }, index) => (
          <tr key={index}>
            <td>{pct(position * 100)}{readAt && <time dateTime={readAt}>{dateTime.format(new Date(readAt))}</time>}</td>
            <td>{pct(usedPct)}</td>
            <td>{pct(position * 100)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function WeeklyQuotaPace({ label, pace }) {
  const titleId = useId()
  const { currentPoints, usualSegments, latestComparison } = useMemo(() => chartPace(pace), [pace])
  const count = latestComparison?.usableWeeks
  return (
    <section className={styles.pace} aria-labelledby={titleId}>
      <h3 id={titleId}>Weekly pace · {label}</h3>
      {!latestComparison ? <p>No reading in this cycle.</p> : (
        <p>
          {count} usable {count === 1 ? 'week' : 'weeks'} at the latest reading.
          {latestComparison.usualPct === null
            ? ' At least 3 are needed for a verdict.'
            : ` Usual at that point: ${pct(latestComparison.usualPct)} used.`}
        </p>
      )}
      <svg className={styles.plot} viewBox="0 0 324 158" aria-hidden="true">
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
          <circle className={styles.reading} key={index} cx={x(position)} cy={y(usedPct)} r={3.8} />
        ))}
        <text x={x(0)} y="151">Reset</text>
        <text x={x(1)} y="151" textAnchor="end">Next reset</text>
      </svg>
      <ul className={styles.legend} aria-label="Chart legend">
        <li className={styles.readingKey}>Readings</li>
        {usualSegments.length > 0 && <li className={styles.usualKey}>Usual</li>}
        <li className={styles.evenKey}>Even pace</li>
      </ul>
      <details className={styles.data}>
        <summary>Chart data</summary>
        <p>Values are percent used. Even pace rises from 0% at reset to 100% at the next reset.</p>
        {currentPoints.length > 0 && <PaceTable points={currentPoints} caption="Current cycle readings" series="Reading" />}
        {usualSegments.map((segment, index) => (
          <PaceTable key={index} points={segment} caption={usualSegments.length > 1 ? `Usual · segment ${index + 1}` : 'Usual'} series="Usual" />
        ))}
      </details>
    </section>
  )
}
