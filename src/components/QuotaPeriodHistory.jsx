import { useState } from 'react'
import { historyPeriods } from '../history/periods.js'
import { RESET_DATE_KEY } from '../utils.js'
import { dateTimeFormatter } from '../dateFormat.js'
import styles from './WeeklyHistoryPanel.module.css'

const PAGE_SIZE = 53

function formatValue(reading) {
  const amount = reading.type === 'remaining_pct' ? 100 - reading.value : reading.value
  const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount)
  return reading.type === 'currency' ? `${reading.currency}${formatted}` : `${formatted}% used`
}

function localInputValue(iso) {
  const date = new Date(iso)
  return new Date(Number(date) - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function ReadingEditor({ reading, onCorrect, onClose }) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const originalTime = localInputValue(reading.readAt)

  async function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const timestamp = data.get('recorded')
    const time = timestamp === originalTime ? new Date(reading.readAt) : new Date(timestamp)
    if (!Number.isFinite(Number(time)) || time > new Date() || (timestamp !== originalTime && localInputValue(time) !== timestamp)) {
      setError('Enter a valid reading time in the past.')
      return
    }
    const value = data.get('value')
    if (value === '') {
      setError('Enter a valid value for this reading.')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (await onCorrect(reading.id, Number(value), time.toISOString())) onClose()
      else setError('The correction could not be applied. Check the reading and try again.')
    } catch {
      setError('The correction could not be saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className={styles.controls} onSubmit={submit}>
      <label className={styles.control}>
        {reading.type === 'currency' ? `Balance (${reading.currency})` : reading.type === 'remaining_pct' ? '% remaining' : '% consumed'}
        <input className={styles.input} type="number" required min="0" max={reading.type === 'currency' ? undefined : 100}
          step="any" name="value" defaultValue={reading.value} />
      </label>
      <label className={styles.control}>
        Observed at (device time)
        <input className={styles.input} type="datetime-local" required name="recorded" defaultValue={originalTime} />
      </label>
      <button type="submit" className={styles.button} disabled={saving}>Save correction</button>
      <button type="button" className={styles.button} disabled={saving} onClick={onClose}>Cancel</button>
      {error && <p className={styles.message} role="alert">{error}</p>}
    </form>
  )
}

function PeriodReadings({ period, formatter, onCorrect }) {
  const [editing, setEditing] = useState(null)
  return (
    <details className={styles.readings}>
      <summary>{period.readings.length} {period.readings.length === 1 ? 'reading' : 'readings'}</summary>
      <ul className={styles.quotaList}>
        {period.readings.map((reading) => (
          <li key={reading.id}>
            <div className={styles.readingLine}>
              <span>{reading.label} · {formatValue(reading)}</span>
              <time dateTime={reading.readAt}>{formatter.format(new Date(reading.readAt))}</time>
              {editing !== reading.id && (
                <button type="button" className={styles.button} onClick={() => setEditing(reading.id)}
                  aria-label={`Correct ${reading.label} reading from ${formatter.format(new Date(reading.readAt))}`}>
                  Correct
                </button>
              )}
            </div>
            {editing === reading.id && <ReadingEditor reading={reading} onCorrect={onCorrect} onClose={() => setEditing(null)} />}
          </li>
        ))}
      </ul>
    </details>
  )
}

export default function QuotaPeriodHistory({ provider, readings, state, now, onCorrect }) {
  const [page, setPage] = useState(0)
  const schedule = {
    cycleDays: provider?.resetCycleDays,
    resetDate: state?.[RESET_DATE_KEY],
    resetTime: provider?.resetTime,
    resetTimeZone: provider?.resetTimeZone,
  }
  const options = { now, readings, offset: page * PAGE_SIZE, limit: PAGE_SIZE + 1 }
  const currentCycle = historyPeriods({ ...schedule, now, readings: [], limit: 1 })[0]
  const cycleDays = currentCycle && schedule.cycleDays
  const results = historyPeriods(cycleDays ? { ...options, ...schedule } : options)
  const periods = results.slice(0, PAGE_SIZE)

  const formatter = dateTimeFormatter(currentCycle?.timeZone)
  const zoneLabel = currentCycle?.timeZone ?? formatter.resolvedOptions().timeZone
  const quotas = new Map(readings.map((reading) => [reading.quotaId, reading.label]))
  for (const quota of provider?.quotas ?? []) quotas.set(quota.id, quota.label)

  return (
    <>
      {schedule.cycleDays && !currentCycle && (
        <p className={styles.summary}>Showing calendar weeks until you set the provider’s last reset date.</p>
      )}
      <p className={styles.summary}>{zoneLabel}</p>
      {(page > 0 || results.length > PAGE_SIZE) && (
        <nav aria-label="History pages" className={styles.historyPagination}>
          <button type="button" className={styles.button} disabled={page === 0}
            onClick={() => setPage(page - 1)}>Newer</button>
          <span className={styles.summary} aria-live="polite">Page {page + 1}</span>
          <button type="button" className={styles.button} disabled={results.length <= PAGE_SIZE}
            onClick={() => setPage(page + 1)}>Older</button>
        </nav>
      )}
      {periods.length === 0 && <p className={styles.emptyState}>No periods on this page.</p>}
      {periods.length > 0 && <div className={styles.tableWrap}>
        <table className={`${styles.table} ${styles.periodTable}`}>
          <thead>
            <tr>
              <th scope="col">{cycleDays ? 'Reset cycle' : 'Week of'}</th>
              <th scope="col">Peak usage · observed at</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((period) => (
              <tr key={period.start}>
                <th scope="row">
                  <time className={styles.weekCell} dateTime={cycleDays ? period.start : period.date}>
                    {cycleDays ? formatter.format(new Date(period.start)) : period.date}
                  </time>
                  {cycleDays && <div className={styles.message}>Until <time dateTime={period.end}>{formatter.format(new Date(period.end))}</time></div>}
                  {period.current && <div className={styles.message}>In progress</div>}
                </th>
                <td>
                  <ul className={styles.quotaList}>
                    {[...quotas].map(([id, label]) => {
                      const peaks = period.peaks.filter((peak) => peak.quotaId === id)
                      return (
                        <li key={id}>
                          <span className={styles.quotaLabel}>{label}</span>
                          {peaks.length ? peaks.map((peak) => (
                            <div className={styles.readingLine} key={peak.id}>
                              <span className={styles.quotaValue}>{peak.type === 'currency' ? 'Lowest balance ' : ''}{formatValue(peak)}</span>
                              <time dateTime={peak.readAt}>{formatter.format(new Date(peak.readAt))}</time>
                            </div>
                          )) : <div className={styles.message}>No data</div>}
                        </li>
                      )
                    })}
                  </ul>
                  {period.readings.length > 0 && onCorrect && <PeriodReadings period={period} formatter={formatter} onCorrect={onCorrect} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </>
  )
}
