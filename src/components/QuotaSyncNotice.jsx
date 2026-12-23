// QuotaSyncNotice (feature 010): says when the automatic local quota sync has a problem or has gone quiet,
// so a broken source or a changed CLI format is never mistaken for a quiet one. Pure rendering of the
// source statuses the shared-state hook folds from `quota-sync-status:*` records. It renders nothing while
// every source is healthy, when no sync is installed, and for a status it cannot read.
import { dateTimeFormatter } from '../dateFormat'
import { WINDOWS } from '../localImport/model'
import { SOURCE_NAMES, SYNC_SOURCES, isOrcaSource, sourceState } from '../localImport/syncRules'
import styles from './QuotaSyncNotice.module.css'

const CAUSES = {
  missing: 'the source was not found (no Codex sessions folder or no Claude Code capture file yet).',
  unreadable: 'the source could not be read.',
  incompatible: 'the source format is not recognized. The CLI may have changed its output: update Kairos or report the issue. Manual entry still works.',
  no_snapshot: 'no quota reading has been recorded yet. Use the CLI once.',
  scan_limited: 'the scan limit was reached before a reading was found.',
  backend_unreachable: 'this computer could not reach the shared service.',
  backend_rejected: 'the shared service refused this computer (it is outside the allowed network).',
  mapping_broken: 'a mapped quota was deleted or changed type, or its source left the presets file. Run setup again to map it.',
}

const ORCA_CAUSES = {
  missing: 'the configured Orca readings file was not found. Check the preset path and make sure Orca has recorded quota usage.',
  unreadable: 'the configured Orca readings file could not be read. Check the path and its permissions.',
  incompatible: 'the format of the Orca readings file is not recognized. Check that the preset points to the quota readings file and update Kairos or report the issue if Orca changed its format.',
  no_snapshot: 'the selected Orca account has no quota readings. Check the account in the local preset and refresh quota usage in Orca.',
  scan_limited: 'the Orca readings file exceeds the 2 MiB limit.',
}

const WINDOW_NAMES = { '5h': '5-hour', '7d': '7-day' }

function affected(windows) {
  const names = WINDOWS.filter((window) => Array.isArray(windows) && windows.includes(window)).map((window) => WINDOW_NAMES[window])
  return names.length ? ` Affected: ${names.join(' and ')} window${names.length > 1 ? 's' : ''}.` : ''
}

function describe(state, format) {
  if (state.state === 'silent') {
    return `not reporting since ${format(state.checkedAt)}. The values shown may be out of date.`
  }
  const worked = state.lastSuccessAt ? `It last worked ${format(state.lastSuccessAt)}.` : 'It has not worked yet.'
  const reason = state.problem.reason
  const cause = (isOrcaSource(state.kind) && ORCA_CAUSES[reason]) || CAUSES[reason]
  return `has a problem: ${cause}${affected(state.problem.windows)} ${worked}`
}

export default function QuotaSyncNotice({ statuses, now = new Date() }) {
  const format = (instant) => dateTimeFormatter().format(new Date(instant))
  const items = SYNC_SOURCES
    .map((kind) => sourceState(statuses?.[kind], now))
    .filter(({ state }) => state === 'problem' || state === 'silent')
  if (items.length === 0) return null
  return (
    <section className={styles.notice} aria-label="Automatic quota sync" role="status">
      <h2 className={styles.title}>Automatic quota sync needs attention</h2>
      <ul className={styles.list}>
        {items.map((item) => (
          <li key={item.kind}>
            <strong>{SOURCE_NAMES[item.kind]} sync</strong>{' '}{describe(item, format)}
          </li>
        ))}
      </ul>
    </section>
  )
}
