import { useId, useMemo, useState } from 'react'
import { quotaEntry } from './quotaEntry'
import {
  DEFAULT_LOW_BALANCE,
  RESET_DATE_KEY,
  describeReading,
  getBarColor,
  getConsumedPct,
  getResetInfo,
  getServicePressure,
  getStatusBadge,
  quotaResetKey,
  quotaTimeKey,
} from '../utils'
import WeeklyQuotaPace from './WeeklyQuotaPace'
import { NUMERIC_DATE, exactResetFormatter, formatCalendarDay } from '../dateFormat'
import { USUAL_THRESHOLD_PTS, weeklyPaces } from '../history/pace'
import { readingsForPace } from '../history/currentReadings'
import { historyPeriods, parseResetAnchor } from '../history/periods'
import { formatQuotaAge } from '../surplus/quotaAge'
import { readingSourceLabel, isOldSync, syncedSources } from '../localImport/syncRules'
import styles from './ServiceCard.module.css'

const pad2 = (n) => String(n).padStart(2, '0')
const localNow = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`

const isReading = (value) => typeof value === 'number' && Number.isFinite(value)

const NO_READINGS = []

const oneDecimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const twoDecimals = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

// Only used outside the usual band: a difference that would round to the threshold gets a decimal,
// never below the first one past it, so the number cannot read as "usual pace".
function differenceText(differencePts) {
  const size = Math.abs(differencePts)
  const whole = Math.round(size)
  if (whole > USUAL_THRESHOLD_PTS) return String(whole)
  return oneDecimal.format(Math.max(USUAL_THRESHOLD_PTS + 0.1, size))
}

// The verdict and its age come from quota history, while the card shows the live value. A history
// correction, or a sync that delivers one before the other, can make them differ: `basis` then names
// the usage the verdict was computed from.
function paceLabel(pace, quota, value, now) {
  const comparison = pace?.latestComparison
  if (!comparison || comparison.usualPct === null) return null
  const latest = pace.currentPoints.at(-1)
  const verdict = comparison.status === 'usual-pace' ? 'Usual pace'
    : `${differenceText(comparison.differencePts)} pts ${comparison.status === 'above-usual' ? 'above' : 'below'} usual`
  const matches = isReading(value) && Math.abs(getConsumedPct(quota, value) - latest.usedPct) < 1e-9
  const basis = matches ? '' : ` for the ${twoDecimals.format(latest.usedPct)}% used reading`
  return { verdict, basis, age: formatQuotaAge(latest.readAt, now) }
}

// The newest reading of this quota came from the automatic local sync. The age next to it is the usual one,
// and a value that stopped being refreshed for longer than its window allows is marked as old.
function SyncedFrom({ sync, now }) {
  if (!sync) return null
  return (
    <>
      <span className={styles.syncSource}>From {readingSourceLabel(sync.source)}{' · '}</span>
      {isOldSync(sync, now) && <><span className={styles.syncOld}>Old reading</span>{' · '}</>}
    </>
  )
}

// A synced reading is only credited while it is still the newest: a manual entry newer than it, even one whose
// history row has not arrived yet, takes the credit away.
function syncFor(synced, providerId, quotaId, stamp) {
  const sync = synced.get(`${providerId}:${quotaId}`)
  return sync && !(Date.parse(stamp) > Date.parse(sync.readAt)) ? sync : null
}

function Verdict({ pace }) {
  return <><strong>{pace.verdict}</strong>{`${pace.basis} · `}</>
}

const BALANCE_NOTE = { exhausted: 'exhausted', low: 'low', ok: 'above the low-balance level' }

// A gauge that says what it shows: the bar is always drawn as the share already used, and the label
// states the direction of the number next to it. Only percentage quotas get one; a balance has no
// declared maximum, so it is shown as an amount and a state, never as an invented percentage.
function Gauge({ quota, reading }) {
  if (reading.consumedPct === null) return null
  return (
    <div className={styles.barRow}>
      <div
        className={styles.barWrap}
        role="progressbar"
        aria-label={`${quota.label}: ${reading.consumedPct}% used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={reading.consumedPct}
      >
        <div
          className={styles.bar}
          style={{ width: `${reading.consumedPct}%`, background: getBarColor(reading.consumedPct) }}
        />
      </div>
    </div>
  )
}

function QuotaReset({ resetAt, now, className }) {
  const time = Date.parse(resetAt)
  if (!Number.isFinite(time)) return null
  return (
    <span className={className}>
      {time > Number(now) ? 'Resets ' : 'Reset passed '}
      <time dateTime={resetAt} title={resetAt}>{exactResetFormatter.format(time)}</time>
    </span>
  )
}

// One read-only line per quota, shown while the card is collapsed.
function GlanceRow({ quota, value, stamp, resetAt, now, pace, needsReset, sync }) {
  const reading = describeReading(quota, value)
  const age = pace?.age ?? (isReading(value) ? formatQuotaAge(stamp, now) : '')
  return (
    <div className={styles.glanceRow}>
      <span className={styles.glanceLabel}>{quota.label}</span>
      <span className={styles.glanceValue}>
        {reading.text}
        {reading.balanceState && reading.balanceState !== 'ok' ? ` · ${BALANCE_NOTE[reading.balanceState]}` : ''}
      </span>
      <Gauge quota={quota} reading={reading} />
      {age && (
        <span className={styles.glanceAge}><SyncedFrom sync={sync} now={now} />{pace && <Verdict pace={pace} />}{age}</span>
      )}
      {isReading(value) && <QuotaReset resetAt={resetAt} now={now} className={styles.glanceAge} />}
      {needsReset && <span className={styles.glanceAge}>Set a last reset date to show weekly pace.</span>}
    </div>
  )
}

function QuotaRow({ quota, value, onChange, stamp, resetAt, now, pace, sync }) {
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const errorId = useId()
  const unread = !isReading(value)
  const reading = describeReading(quota, value)
  const ageLabel = pace?.age ?? (unread ? '' : formatQuotaAge(stamp, now))
  const ageClass = `${styles.quotaAge} ${pace || stamp ? '' : styles.quotaAgeNever}`
  const isCurrency = quota.type === 'currency'
  const unit = isCurrency ? quota.currency || 'balance' : quota.type === 'remaining_pct' ? '% left' : '% used'
  const lowBalance = typeof quota.lowBalance === 'number' && quota.lowBalance > 0 ? quota.lowBalance : DEFAULT_LOW_BALANCE

  function commit() {
    if (draft === null) return
    const result = quotaEntry(draft, value, isCurrency)
    if (result.error) {
      setError(result.error)
      return
    }
    setError('')
    setDraft(null)
    if (result.value !== undefined) onChange(result.value)
  }

  return (
    <div className={styles.quotaBlock}>
      <div className={styles.quotaRow}>
        <span className={styles.quotaLabel}>
          {quota.label}
          {quota.subnote && <span className={styles.subnote}> ({quota.subnote})</span>}
        </span>
        <div className={styles.inputWrap}>
          {unread && <span className={styles.subnote}>No reading yet</span>}
          <input
            className={styles.numInput}
            type="text"
            inputMode="decimal"
            aria-label={`${quota.label}, ${unit}`}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            value={draft ?? (unread ? '' : value)}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => { setDraft(event.target.value); setError('') }}
            onBlur={commit}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
          />
          <span className={styles.currencyUnit}>{unit}</span>
        </div>
      </div>
      <div id={errorId} className={styles.inputError} role="status">{error}</div>
      {!unread && (isCurrency ? (
        <div className={styles.balanceNote}>
          {reading.balanceState === 'exhausted' && 'Exhausted'}
          {reading.balanceState === 'low' && `Low: below ${lowBalance}${quota.currency ? ` ${quota.currency}` : ''}`}
          {reading.balanceState === 'ok' && `Above the low-balance level (${lowBalance}${quota.currency ? ` ${quota.currency}` : ''})`}
        </div>
      ) : <Gauge quota={quota} reading={{ ...reading, consumedPct: getConsumedPct(quota, value) }} />)}
      {ageLabel && <div className={ageClass}><SyncedFrom sync={sync} now={now} />{pace && <Verdict pace={pace} />}{ageLabel}</div>}
      {!unread && <QuotaReset resetAt={resetAt} now={now} className={styles.resetMeta} />}
    </div>
  )
}

export function resetLabel(svc) {
  switch (svc.resetType) {
    case 'weekly': return 'Weekly reset'
    case 'monthly': return 'Monthly reset'
    case 'custom': return `Resets every ${svc.resetCycleDays} days`
    default: return 'No scheduled reset'
  }
}

// No reset tracking when there is no schedule: such a provider is never "overdue".
const hasSchedule = (svc) => svc.resetType !== 'none' && svc.resetType !== 'payg' && Boolean(svc.resetCycleDays)

export function costLabel(svc) {
  return typeof svc.cost === 'number' && svc.cost > 0 ? `${svc.cost.toFixed(2)}${svc.costCurrency ?? ''}/mo` : null
}

function ResetTrackingRow({ svc, quotaState, onUpdate, now, inputId }) {
  const rawResetDate = quotaState[RESET_DATE_KEY]
  const lastResetDate = typeof rawResetDate === 'string' && rawResetDate ? rawResetDate : null
  const anchor = parseResetAnchor(lastResetDate)
  // The hour of the last reset, or the provider's reset time for a day-only value saved earlier.
  const inputTime = anchor?.time ?? svc.resetTime ?? '00:00'
  const hasTime = Boolean(anchor?.time || svc.resetTime)
  const timedCycle = hasTime && historyPeriods({
    resetDate: lastResetDate, cycleDays: svc.resetCycleDays,
    resetTime: svc.resetTime, resetTimeZone: svc.resetTimeZone,
    now, readings: [], limit: 1,
  })[0]
  const resetInfo = getResetInfo(lastResetDate, svc.resetCycleDays, now)
  const resetFormatter = timedCycle && new Intl.DateTimeFormat(undefined, {
    ...NUMERIC_DATE, hour: '2-digit', minute: '2-digit',
    timeZoneName: 'short', timeZone: timedCycle.timeZone,
  })

  return (
    <div className={styles.resetBlock}>
      <div className={styles.resetHeader}>
        <label className={styles.resetLabel} htmlFor={inputId}>Last reset</label>
        {!timedCycle && (
          <span className={`${styles.resetState} ${styles[`resetState_${resetInfo.state}`] || ''}`}>
            {resetInfo.label}
          </span>
        )}
      </div>
      <div className={styles.resetControls}>
        <input
          id={inputId}
          className={styles.resetInput}
          type="datetime-local"
          value={anchor ? `${anchor.date}T${inputTime}` : ''}
          max={svc.resetTimeZone ? undefined : localNow(now)}
          aria-label={`Last reset date and time for ${svc.name}`}
          title={svc.resetTimeZone ? `Time in ${svc.resetTimeZone}` : undefined}
          onChange={(e) => onUpdate(svc.id, RESET_DATE_KEY, e.target.value || null)}
        />
        <button
          className={styles.clearBtn}
          onClick={() => onUpdate(svc.id, RESET_DATE_KEY, null)}
          disabled={!lastResetDate}
          title="Clear last reset"
        >
          Clear
        </button>
      </div>
      {timedCycle ? (
        <div className={styles.resetMeta}>Next reset <time dateTime={timedCycle.end}>{resetFormatter.format(new Date(timedCycle.end))}</time></div>
      ) : resetInfo.nextResetDate && <div className={styles.resetMeta}>Next reset: {formatCalendarDay(resetInfo.nextResetDate)}</div>}
    </div>
  )
}

// A provider is one collapsible card. Collapsed, it is a glance: name, status and one read-only line per
// quota, so a few providers fit in a screen. Opened, it holds the controls: quota inputs, "still current",
// reset tracking and the card actions. A provider with a quota that has no reading yet starts opened so
// the first reading can be entered; after that the card keeps whatever state the user left it in.
// `actions`: optional [{ label, onClick, disabled, title }] rendered as buttons (edit, delete, ...).
export default function ServiceCard({ svc, quotaState = {}, onUpdate, onConfirm, readings = NO_READINGS, now = new Date(), actions = [] }) {
  const pressure = getServicePressure(svc, { [svc.id]: quotaState })
  const badge = getStatusBadge(pressure)
  const cost = costLabel(svc)
  const anyReading = svc.quotas.some((q) => isReading(quotaState[q.id]))
  const [open, setOpen] = useState(() => svc.quotas.some((q) => !isReading(quotaState[q.id])))

  const resetInputId = useId()
  const editAction = actions.find(({ label }) => label === 'Edit')
  const resetDate = quotaState[RESET_DATE_KEY]
  const { resetType, resetTime, resetTimeZone, quotas } = svc
  const nowMs = Number(now)
  const trendQuotas = useMemo(() => new Set(resetType === 'weekly'
    ? quotas.filter((q) => q.showWeeklyTrend === true && q.type !== 'currency').map((q) => q.id)
    : []), [resetType, quotas])
  const pace = useMemo(() => weeklyPaces({
    resetDate, resetTime, resetTimeZone, now: nowMs, readings: readingsForPace(svc, quotaState, readings, nowMs), quotaIds: trendQuotas,
  }), [resetDate, resetTime, resetTimeZone, nowMs, readings, trendQuotas, svc, quotaState])
  const needsReset = trendQuotas.size > 0 && !pace.size
  const synced = useMemo(() => syncedSources(readings, svc, nowMs), [readings, svc, nowMs])

  return (
    <details className={styles.card} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={styles.summary}>
        <div className={styles.header}>
          <div className={styles.identity}>
            <span className={styles.dot} style={{ background: svc.color || 'var(--color-border-md)' }} aria-hidden="true" />
            <span className={styles.name}>{svc.name}</span>
            {cost && <span className={styles.meta}>{cost}</span>}
          </div>
          <div className={styles.headerEnd}>
            {anyReading && (
              <span className={`${styles.badge} ${styles[`badge_${badge.level}`]}`}>
                {badge.label}
              </span>
            )}
            <span className={styles.toggle}>
              <span className={styles.toggleClosed}>Update readings</span>
              <span className={styles.toggleOpen}>Done</span>
            </span>
          </div>
        </div>
        <div className={styles.glance}>
          {svc.quotas.map((q) => (
            <GlanceRow key={q.id} quota={q} value={quotaState[q.id]} stamp={quotaState[quotaTimeKey(q.id)]}
              resetAt={quotaState[quotaResetKey(q.id)]} now={now} pace={paceLabel(pace.get(q.id), q, quotaState[q.id], now)}
              needsReset={needsReset && trendQuotas.has(q.id)}
              sync={syncFor(synced, svc.id, q.id, quotaState[quotaTimeKey(q.id)])} />
          ))}
        </div>
      </summary>

      <div className={styles.body}>
        {svc.quotas.map((q) => (
          <div key={q.id}>
            <QuotaRow
              quota={q}
              value={quotaState[q.id]}
              onChange={(val) => onUpdate(svc.id, q.id, val)}
              stamp={quotaState[quotaTimeKey(q.id)]}
              resetAt={quotaState[quotaResetKey(q.id)]}
              now={now}
              pace={paceLabel(pace.get(q.id), q, quotaState[q.id], now)}
              sync={syncFor(synced, svc.id, q.id, quotaState[quotaTimeKey(q.id)])}
            />
            {open && pace.has(q.id) && <WeeklyQuotaPace label={q.label} pace={pace.get(q.id)} resetInputId={resetInputId} onEditResetTime={editAction && !editAction.disabled ? editAction.onClick : undefined} />}
          </div>
        ))}

        {needsReset && (
          <p className={styles.resetHint}><a href={`#${resetInputId}`}>Set a last reset date</a> to show weekly pace.</p>
        )}

        {onConfirm && svc.quotas.length > 0 && (
          <div className={styles.confirmRow}>
            <button
              type="button"
              className={styles.confirmBtn}
              onClick={() => onConfirm(svc.id)}
              title="Mark the displayed values as still current, without changing them"
            >
              Still current
            </button>
          </div>
        )}

        {hasSchedule(svc) && (
          <ResetTrackingRow svc={svc} quotaState={quotaState} onUpdate={onUpdate} now={now} inputId={resetInputId} />
        )}

        <div className={styles.footer}>
          {resetLabel(svc)}{svc.note ? ` · ${svc.note}` : ''}
        </div>
        {actions.length > 0 && (
          <div className={styles.actionRow}>
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                className={styles.confirmBtn}
                onClick={action.onClick}
                disabled={action.disabled}
                title={action.title}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
        {svc.flags && svc.flags.length > 0 && (
          <div className={styles.flags}>
            {svc.flags.map((f) => (
              <span key={f} className={styles.flag}>{f}</span>
            ))}
          </div>
        )}
      </div>
    </details>
  )
}
