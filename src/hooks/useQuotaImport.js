import { useEffect, useRef, useState } from 'react'
import { readQuotaSource } from '../localImport/client.js'
import { createImportDraft } from '../localImport/commit.js'

export function useQuotaImport({ provider, binding, localImport }) {
  const [draft, setDraft] = useState(null)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState(null)
  const [saveError, setSaveError] = useState('')
  const request = useRef(null)
  const bindingKey = JSON.stringify(binding)

  useEffect(() => () => request.current?.abort(), [bindingKey])

  async function load() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setReading(true)
    setDraft(null)
    setResult(null)
    setSaveError('')
    const { runtime, getWorkspace } = localImport
    let snapshot
    try {
      snapshot = await readQuotaSource(runtime, binding.sourceId, { signal: controller.signal })
    } catch {
      snapshot = { reason: 'unavailable' }
    } finally {
      if (request.current === controller) {
        request.current = null
        setReading(false)
      }
    }
    if (controller.signal.aborted) return
    const workspace = getWorkspace()
    const savedProvider = workspace.catalogue.providers[provider.id]
    if (savedProvider?.status !== 'active' || JSON.stringify(workspace.bindings[provider.id]) !== bindingKey) return
    setDraft(createImportDraft({
      provider: savedProvider, binding, sources: runtime.sources, snapshot, state: workspace.state,
      readings: workspace.readings, now: new Date(),
    }))
  }

  function cancel() {
    request.current?.abort()
    setDraft(null)
    setSaveError('')
  }

  function edit(window, value) {
    setDraft((current) => ({ ...current, fields: current.fields.map((field) =>
      field.window === window ? { ...field, value } : field) }))
  }

  async function save() {
    setSaving(true)
    setSaveError('')
    try {
      setResult(await localImport.confirm(draft))
      setDraft(null)
    } catch {
      setSaveError('The readings could not be saved. Check local storage and try Save again.')
    } finally {
      setSaving(false)
    }
  }

  return { draft, reading, saving, result, saveError, load, cancel, edit, save }
}
