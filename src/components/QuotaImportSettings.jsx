import { useId, useState } from 'react'
import { useQuotaImport } from '../hooks/useQuotaImport.js'
import { WINDOWS, isPercentageQuota, validateBinding } from '../localImport/model.js'
import QuotaImportPreview, { ImportResult, WINDOW_LABELS } from './QuotaImportPreview.jsx'
import styles from './QuotaImport.module.css'

const noBinding = { sourceId: '', windows: {} }
const bindingMessages = {
  invalid_mapping: 'A mapped quota was removed, is no longer a percentage, or is selected twice. Update the mapping.',
  source_missing: 'The saved source is no longer configured. Choose an available source.',
  no_targets: 'Map at least one window to a percentage quota.',
  provider_missing: 'The provider was removed. Reopen Quotas to continue.',
}

function BindingForm({ provider, binding, localImport }) {
  const id = useId()
  const [draft, setDraft] = useState(binding)
  const [status, setStatus] = useState('')
  const bindingKey = JSON.stringify(binding)
  // Follow the stored binding without remounting, so the save confirmation survives it.
  const [seenKey, setSeenKey] = useState(bindingKey)
  if (seenKey !== bindingKey) {
    setSeenKey(bindingKey)
    setDraft(binding)
  }
  const [saving, setSaving] = useState(false)
  const { sources } = localImport.runtime
  const targets = provider.quotas.filter(isPercentageQuota)
  const missingSource = draft.sourceId && !sources.some(({ id }) => id === draft.sourceId)
  const validation = validateBinding(provider, draft, sources)
  const draftKey = JSON.stringify(draft)

  async function submit(event) {
    event.preventDefault()
    setSaving(true)
    try {
      setStatus(await localImport.saveBinding(provider.id, draft))
    } catch {
      setStatus('storage')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className={styles.settings} onSubmit={submit}>
      <div className={styles.field}>
        <label htmlFor={id}>Source</label>
        <select id={id} value={draft.sourceId} onChange={(e) => {
          setStatus('')
          setDraft({ ...draft, sourceId: e.target.value })
        }}>
          <option value="">No source</option>
          {missingSource && <option value={draft.sourceId} disabled>Unavailable source</option>}
          {sources.map((source) => <option key={source.id} value={source.id}>{source.label}</option>)}
        </select>
      </div>
      {draft.sourceId && WINDOWS.map((window) => {
        const selected = draft.windows?.[window] || ''
        return (
          <div className={styles.field} key={window}>
            <label htmlFor={id + window}>{WINDOW_LABELS[window]} quota</label>
            <select id={id + window} value={selected} onChange={(e) => {
              setStatus('')
              setDraft({ ...draft, windows: { ...draft.windows, [window]: e.target.value } })
            }}>
              <option value="">Unmapped</option>
              {selected && !targets.some(({ id }) => id === selected) && <option value={selected} disabled>Unavailable quota</option>}
              {targets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        )
      })}
      <button type="submit" disabled={saving || draftKey === bindingKey ||
        ['invalid_mapping', 'source_missing'].includes(validation.status)}>Save source mapping</button>
      {bindingMessages[validation.status] && <p role="status">{bindingMessages[validation.status]}</p>}
      {status && <p role="status">{status === 'saved' ? 'Source mapping saved.' :
        bindingMessages[status] ?? 'The mapping could not be saved. Check local storage and retry.'}</p>}
    </form>
  )
}

export default function QuotaImportSettings({ provider, localImport, now }) {
  const binding = localImport.workspace.bindings[provider.id] ?? noBinding
  const { runtime } = localImport
  const flow = useQuotaImport({ provider, binding, localImport })
  const { status } = validateBinding(provider, binding, runtime.sources)
  return (
    <div className={styles.region} aria-label={`Local quota import for ${provider.name}`}>
      <details>
        <summary>Quota import settings</summary>
        {runtime.sources.length === 0 && <p>Add a source preset to the launcher configuration and restart it.</p>}
        <BindingForm key={provider.id} provider={provider} binding={binding} localImport={localImport} />
      </details>
      {!runtime.capability && <p role="status">Reopen the launch URL from the terminal to authorize quota import.</p>}
      {binding.sourceId && bindingMessages[status] && <p role="status">{bindingMessages[status]}</p>}
      {status === 'valid' && runtime.capability && (
        <button type="button" onClick={flow.load} disabled={flow.reading || flow.saving}>Import quotas</button>
      )}
      <QuotaImportPreview flow={flow} now={now} />
      <ImportResult result={flow.result} />
    </div>
  )
}
