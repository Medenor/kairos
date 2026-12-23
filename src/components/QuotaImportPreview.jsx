import { WINDOWS } from '../localImport/model.js'
import styles from './QuotaImport.module.css'

export const WINDOW_LABELS = { '5h': '5-hour window', '7d': '7-day window' }

const messages = {
  missing: 'The source has no reading here. Refresh the CLI or enter this quota manually.',
  invalid: 'The source reported an invalid percentage or observation time. Refresh the CLI.',
  stale: 'This reading is too old. Refresh the CLI and import again.',
  expired: 'This window has reset. Refresh the CLI and import again.',
  unknown_reset: 'The source has no valid reset time. Refresh the CLI or enter this quota manually.',
  unmapped: 'Choose a percentage quota in the import settings.',
}
const sourceMessages = {
  missing: 'The configured source is missing. Check the preset path and generate a new CLI reading.',
  unreadable: 'The source could not be read. Check the preset path and file permissions.',
  incompatible: 'The source format is not recognized. The CLI may have changed its output: check the preset kind, update Kairos, or report the issue. Manual entry still works.',
  no_snapshot: 'No quota snapshot was found. Use the CLI to generate a new reading.',
  scan_limited: 'The scan reached its limit before finding a reading. Generate a new CLI reading.',
  unauthorized: 'Reopen the launch URL from the terminal to authorize this tab.',
  busy: 'The local reader is busy. Try importing again in a moment.',
  unavailable: 'The local reader is unavailable. Check that the launcher is still running.',
}

const resultMessages = {
  mapping_changed: 'The source or quota mapping changed. Import again.',
  reading_changed: 'The saved reading changed after preview. Import again to review it.',
  not_newer: 'The source observation is no newer than the saved reading.',
  invalid_value: 'Enter a percentage from 0 to 100.',
  ...messages,
}

export function ImportResult({ result }) {
  if (!result) return null
  return (
    <div role="status">
      <p>{result.accepted.length
        ? `Saved: ${result.accepted.map(({ window }) => WINDOW_LABELS[window]).join(', ')}.`
        : 'No readings saved.'}</p>
      {result.skipped.length > 0 && <ul>
        {result.skipped.map(({ window, status }) => (
          <li key={window}>{WINDOW_LABELS[window]}. {resultMessages[status] ?? 'Review the source and mapping, then import again.'}</li>
        ))}
      </ul>}
    </div>
  )
}

const exactDateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'long' })

function ObservationTimes({ observation, now }) {
  const { observedAt, resetAt, status } = observation ?? {}
  return (
    <>
      {observedAt && <p>
        Observed <time dateTime={observedAt}>{exactDateTime.format(new Date(observedAt))}</time>
        {(status === 'usable' || Number(now) >= Date.parse(observedAt)) &&
          <> · {Math.max(0, Math.floor((Number(now) - Date.parse(observedAt)) / 60000))} min ago</>}
      </p>}
      {resetAt && <p>Resets <time dateTime={resetAt} title={resetAt}>{exactDateTime.format(new Date(resetAt))}</time></p>}
    </>
  )
}

export default function QuotaImportPreview({ flow, now }) {
  const { draft, reading, saving, saveError, edit, cancel, save } = flow
  if (reading) return <p role="status">Reading local quota source… <button type="button" onClick={cancel}>Cancel</button></p>
  if (!draft) return null

  return (
    <section className={styles.review} aria-label="Review imported quotas">
      <h3>Review imported quotas</h3>
      {draft.reason && <p role="status">{sourceMessages[draft.reason] ?? sourceMessages.unavailable} Manual entry is available below.</p>}
      {draft.scope === 'limited' && <p role="status">The source scan was incomplete. A scan limit or an unreadable file may have affected the results.</p>}
      {!draft.reason && WINDOWS.map((window) => {
        const field = draft.fields.find((item) => item.window === window)
        const status = field?.status ?? 'missing'
        return (
          <div className={styles.window} key={window}>
            <strong>{WINDOW_LABELS[window]}</strong>
            <ObservationTimes observation={field?.observation} now={now} />
            {field?.initialValue != null ? (
              <label>
                {field.label} {field.type === 'remaining_pct' ? '(% remaining)' : '(% used)'}
                <input type="number" step="any" min="0" max="100" value={field.value} disabled={saving}
                  onChange={(event) => edit(window, event.target.value)} />
              </label>
            ) : <p>{field?.observation.status === 'usable' && <>{field.observation.usedPct}% used. </>}
              {messages[status] ?? 'Review the quota mapping before importing.'}</p>}
          </div>
        )
      })}
      <div className={styles.actions}>
        {draft.fields.some((field) => field.initialValue != null) && <button type="button" onClick={save} disabled={saving}>Save imported readings</button>}
        <button type="button" onClick={cancel} disabled={saving}>Cancel</button>
      </div>
      {saveError && <p role="alert">{saveError}</p>}
    </section>
  )
}
