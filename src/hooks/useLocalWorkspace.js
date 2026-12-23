import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { addProvider, duplicateProvider, removeProvider, reorderProviders, updateProvider } from '../providers/catalogue.js'
import { removedProviders, toRuntimeServices } from '../providers/runtime.js'
import { deriveProviderHistorySeries } from '../utils.js'
import { applyReadingCorrection, commitImport } from '../localImport/commit.js'
import { validateBinding } from '../localImport/model.js'
import {
  changeCatalogue, confirmManualQuotas, resetWorkspaceQuotas, updateManualQuota,
} from '../localImport/workspaceStore.js'

export function useLocalWorkspace(store, runtime) {
  const workspace = useSyncExternalStore(store.subscribe, store.getSnapshot)
  useEffect(() => { store.checkpoint() }, [store])
  const providers = useMemo(() => toRuntimeServices(workspace.catalogue), [workspace.catalogue])
  const removed = useMemo(() => removedProviders(workspace.catalogue), [workspace.catalogue])

  function catalogueAction(action, args) {
    return store.write((current, now) => changeCatalogue(current, now, action, args))
      .catch(() => ({ ok: false }))
  }

  return {
    loading: workspace.loading,
    catalogue: {
      catalogue: workspace.catalogue,
      runtimeProviders: providers,
      providers: providers.map(({ id }) => workspace.catalogue.providers[id]),
      removedTombstones: removed,
      addProvider: (input) => catalogueAction(addProvider, { input }),
      updateProvider: (id, patch) => catalogueAction(updateProvider, { id, patch }),
      removeProvider: (id) => catalogueAction(removeProvider, { id }),
      duplicateProvider: (id) => catalogueAction(duplicateProvider, { id }),
      reorderProviders: (ids) => catalogueAction(reorderProviders, { ids }),
    },
    quota: {
      state: workspace.state,
      workspaceId: '',
      syncStatus: 'local',
      syncMessage: 'Stored on this device',
      weeklyHistory: workspace.weeklyHistory,
      resetAll: () => store.write(resetWorkspaceQuotas).catch(() => {}),
      refreshWeeklyHistory: store.checkpoint,
      getProviderHistory: (providerId, range = {}) => deriveProviderHistorySeries({
        ...range, history: workspace.weeklyHistory, catalogue: workspace.catalogue, providers, providerId,
      }),
    },
    history: {
      workspace: '',
      readings: workspace.readings,
      storageOk: workspace.storageOk,
      refresh: store.refresh,
      correct: (id, value, readAt) => store.write((current) => {
        const next = applyReadingCorrection(current, id, value, readAt)
        return { next, result: next !== current }
      }),
    },
    localWrites: {
      updateQuota: (...args) => store.write((current, now) => updateManualQuota(current, now, ...args)).catch(() => {}),
      confirmQuotas: (id) => store.write((current, now) => confirmManualQuotas(current, now, id)).catch(() => {}),
    },
    localImport: {
      runtime, workspace, getWorkspace: store.getSnapshot,
      saveBinding: (id, binding) => store.write((current) => {
        const provider = current.catalogue.providers[id]
        const { status } = validateBinding(provider, binding, runtime.sources)
        if (!['valid', 'no_targets', 'unbound'].includes(status)) return { next: current, result: status }
        const bindings = { ...current.bindings }
        if (binding.sourceId) bindings[id] = binding
        else delete bindings[id]
        return { next: { ...current, bindings }, result: 'saved' }
      }),
      confirm: (draft) => store.write((current, now) => {
        const { next, accepted, skipped } = commitImport(current, draft, {
          runtime: Boolean(runtime.capability), sources: runtime.sources, now,
        })
        return { next, result: { accepted, skipped } }
      }),
    },
  }
}
