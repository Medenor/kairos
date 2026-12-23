import { useEffect, useMemo, useRef, useState } from 'react'
import { useSharedQuotaState } from './hooks/useSharedQuotaState'
import { useCatalogue } from './hooks/useCatalogue'
import { useReadingHistory } from './hooks/useReadingHistory'
import { useLocalWorkspace } from './hooks/useLocalWorkspace'
import { currentReadings } from './history/currentReadings'
import { readingWrites } from './providers/stateEffects'
import { useNow } from './hooks/useNow'
import TaskPicker from './components/TaskPicker'
import RecoBox from './components/RecoBox'
import SummaryBar from './components/SummaryBar'
import ProviderManager from './components/ProviderManager'
import MigrationPanel from './components/MigrationPanel'
import BackupPanel from './components/BackupPanel'
import WeeklyHistoryPanel from './components/WeeklyHistoryPanel.jsx'
import IdeaCapture from './components/IdeaCapture'
import IdeaQueue from './components/IdeaQueue'
import SurplusNotice from './components/SurplusNotice'
import QuotaSyncNotice from './components/QuotaSyncNotice'
import { automaticSourcesLabel } from './localImport/syncRules'
import SurplusSettings from './components/SurplusSettings'
import RunReview from './components/RunReview'
import CycleSummary from './components/CycleSummary'
import { useSurplusStore } from './hooks/useSurplusStore'
import { globalSwitchState, pruneProvider } from './surplus/policy'
import { surplusProblems } from './providers/surplusProfile'
import styles from './App.module.css'

const pages = [
  { id: 'quotas', title: 'Quotas', description: 'Check remaining capacity and record your latest readings.' },
  { id: 'history', title: 'History', description: 'Review how quota usage changes over time.' },
  { id: 'surplus', title: 'Surplus', description: 'Plan work for capacity that may expire unused.' },
  { id: 'settings', title: 'Settings', description: 'Manage automation, sync and workspace data.' },
]

export default function App({ runtime, store }) {
  return store ? <DedicatedDashboard runtime={runtime} store={store} /> : <SharedDashboard />
}

function SharedDashboard() {
  const catalogue = useCatalogue()
  const quota = useSharedQuotaState(catalogue.runtimeProviders, {
    catalogue: catalogue.catalogue, removed: catalogue.removedTombstones,
  })
  const history = useReadingHistory(quota.workspaceId)
  return <Dashboard catalogue={catalogue} quota={quota} history={history} />
}

function DedicatedDashboard({ runtime, store }) {
  const workspace = useLocalWorkspace(store, runtime)
  if (workspace.loading) return <p role="status">Opening local workspace…</p>
  return <Dashboard {...workspace} />
}

function Dashboard({ catalogue, quota, history, localImport, localWrites }) {
  const [page, setPage] = useState(pages[0])
  const heading = useRef(null)

  const focusPage = useRef(false)
  useEffect(() => {
    if (!focusPage.current) return
    focusPage.current = false
    heading.current.focus()
    window.scrollTo(0, 0)
  }, [page])

  function navigate(nextPage) {
    if (nextPage.id === page.id) return
    focusPage.current = true
    setPage(nextPage)
  }

  const providers = catalogue.runtimeProviders
  const removed = catalogue.removedTombstones
  const {
    state: liveState,
    updateQuota: updateLiveQuota,
    applyStateEffects,
    resetAll,
    refreshSync,
    syncStatus,
    syncMessage,
    syncStatuses,
    workspaceId,
    weeklyHistory,
    refreshWeeklyHistory,
    getProviderHistory,
  } = quota
  // Refreshed when readings change too: one captured or synced since the last tick is not in the future.
  const now = useNow({ refreshKey: history.readings })

  const workspaceReadings = history.workspace === (workspaceId || '') ? history.readings : undefined
  const state = useMemo(() => currentReadings(liveState, providers, workspaceReadings ?? [], now),
    [liveState, providers, workspaceReadings, now])

  function updateQuota(providerId, key, value) {
    if (localWrites) return localWrites.updateQuota(providerId, key, value)
    const stamp = new Date()
    history.capture(providers.find((provider) => provider.id === providerId), readingWrites(providerId, key, value, stamp))
    updateLiveQuota(providerId, key, value, stamp)
  }

  function confirmQuotas(providerId) {
    if (localWrites) return localWrites.confirmQuotas(providerId)
    const provider = providers.find((item) => item.id === providerId)
    const stamp = new Date()
    if (provider) {
      const writes = provider.quotas.flatMap(({ id }) => {
        const value = state[providerId]?.[id]
        if (!Number.isFinite(value)) return []
        updateLiveQuota(providerId, id, value, stamp)
        return readingWrites(providerId, id, value, stamp)
      })
      history.capture(provider, writes)
    }
  }

  const [selectedTask, setSelectedTask] = useState(null)
  const surplus = useSurplusStore({ workspaceId, quotaState: state, services: providers, now, localOnly: Boolean(localWrites) })
  // Providers that keep surplus settings but whose profile no longer holds are shown as inactive, not erased.
  const inactiveProviders = catalogue.providers
    .filter((p) => surplus.policy.providers?.[p.id] && surplusProblems(p).length > 0)
    .map((p) => ({ id: p.id, name: p.name, problems: surplusProblems(p) }))

  // The catalogue persists state then definition; readings entered in a form are applied to the live
  // state right after, in the same event.
  function afterChange(result) {
    if (!localWrites && result.ok && result.effects?.stateWrites?.length) {
      history.capture(result.catalogue.providers[result.effects.providerId], result.effects.stateWrites)
      applyStateEffects(result.effects)
    }
    return result
  }
  const handleAddProvider = async (input) => afterChange(await catalogue.addProvider(input, { state, now: new Date() }))
  const handleUpdateProvider = async (id, input) => afterChange(await catalogue.updateProvider(id, input, { state, now: new Date() }))
  const handleDuplicateProvider = async (id) => afterChange(await catalogue.duplicateProvider(id, { state, now: new Date() }))
  const handleDeleteProvider = async (id) => {
    const result = afterChange(await catalogue.removeProvider(id, { state, now: new Date() }))
    // The deleted provider's surplus settings go with it (a run in progress is stopped by the runner).
    if (result.ok && surplus.policy.providers?.[id]) surplus.updatePolicy((cur) => pruneProvider(cur, id))
    return result
  }

  return (
    <div className={styles.app}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <img src="/logo_squared.webp" className={styles.logo} alt="" />
          Kairos
        </div>
        <nav className={styles.nav} aria-label="Workspace">
          {pages.map((item) => (
            <button key={item.id} type="button" aria-current={page.id === item.id ? 'page' : undefined}
              onClick={() => navigate(item)}>
              {item.title}
            </button>
          ))}
        </nav>
        <span className={styles.workspace}>{workspaceId ? 'Shared workspace' : 'On this device'}</span>
      </header>

      <main className={styles.main}>
        <div className={styles.pageHeading}>
          <h1 ref={heading} tabIndex={-1}>{page.title}</h1>
          <p className={styles.subtitle}>
            {localWrites && page.id === 'settings' ? 'Manage local readings and surplus settings.' : page.description}
          </p>
        </div>

        {localWrites && !history.storageOk && <p role="alert">Local storage is unavailable. Check your browser settings and retry the save.</p>}

        <div hidden={page.id !== 'quotas'}>
          <QuotaSyncNotice statuses={syncStatuses} now={now} />
          <div className={styles.dashboard}>
            <section aria-label="Providers">
              <ProviderManager
                providers={providers}
                stored={catalogue.catalogue.providers}
                state={state}
                runs={surplus.runs}
                readings={workspaceReadings}
                now={now}
                localImport={localImport}
                autoSources={automaticSourcesLabel(syncStatuses, now)}
                onUpdateQuota={updateQuota}
                onConfirmQuotas={confirmQuotas}
                onAdd={handleAddProvider}
                onUpdate={handleUpdateProvider}
                onDelete={handleDeleteProvider}
                onDuplicate={handleDuplicateProvider}
                onReorder={catalogue.reorderProviders}
                notices={{
                  conflicts: catalogue.conflicts,
                  invalid: catalogue.invalid,
                  nameConflicts: catalogue.nameConflicts,
                  removedElsewhere: catalogue.removedElsewhere,
                }}
                onResolveConflict={catalogue.resolveConflict}
                onDismissRemoved={catalogue.dismissRemovedNotice}
              />
            </section>
            <aside className={styles.routing} aria-labelledby="routing-title">
              <h2 id="routing-title">Choose a provider for a task</h2>
              <TaskPicker selected={selectedTask} onSelect={setSelectedTask} />
              <div aria-live="polite">
                <RecoBox task={selectedTask} providers={providers} state={state} now={now} />
              </div>
            </aside>
          </div>
        </div>

        <section hidden={page.id !== 'history'} aria-label="Quota history">
          <WeeklyHistoryPanel
            providers={providers}
            removedProviders={removed}
            catalogue={catalogue.catalogue}
            weeklyHistory={weeklyHistory}
            readingHistory={history}
            state={state}
            now={new Date()}
            onRefresh={() => {
              refreshWeeklyHistory()
              history.refresh()
            }}
            getProviderHistory={getProviderHistory}
          />
        </section>

        <div hidden={page.id !== 'surplus'} className={styles.stack}>
          <section>
            <h2 className={styles.sectionLabel}>Expiring surplus</h2>
            <SurplusNotice
              evaluation={surplus.evaluation}
              ideas={surplus.ideas}
              services={providers}
              now={now}
              onMarkLaunched={surplus.markLaunchedManually}
              onConfirmQuotas={confirmQuotas}
              lease={surplus.lease}
            />
          </section>

          <section>
            <h2 className={styles.sectionLabel}>Idea queue</h2>
            {!surplus.sharedMode && (
              <p className={styles.subtitle}>
                The queue works on this device. Automatic runs need shared mode and are unavailable until a workspace is set.
              </p>
            )}
            <IdeaCapture onAdd={surplus.addIdea} sharedMode={surplus.sharedMode} />
            <IdeaQueue
              ideas={surplus.ideas}
              invalid={surplus.invalid}
              lease={surplus.lease}
              actions={{
                updateIdea: surplus.updateIdea,
                reorder: surplus.reorder,
                archiveIdea: surplus.archiveIdea,
                deleteIdea: surplus.deleteIdea,
                requestApproval: surplus.requestApproval,
              }}
            />
          </section>

          {/* Run results only exist once a run or a reset cycle was recorded: no empty panel before then. */}
          {(surplus.runs?.length > 0 || surplus.cycles?.length > 0) && (
            <section>
              <h2 className={styles.sectionLabel}>Run results</h2>
              <RunReview runs={surplus.runs} ideas={surplus.ideas} onDecision={surplus.decideRun} services={providers} catalogue={catalogue.catalogue} />
              <CycleSummary cycles={surplus.cycles} runs={surplus.runs} services={providers} catalogue={catalogue.catalogue} now={now} />
            </section>
          )}

        </div>

        <div hidden={page.id !== 'settings'} className={styles.stack}>
          <section>
            <h2 className={styles.sectionLabel}>{localWrites ? 'Local readings' : 'Readings and sync'}</h2>
            <SummaryBar
              providers={providers}
              state={state}
              onReset={resetAll}
              onSync={refreshSync}
              syncStatus={syncStatus}
              syncMessage={syncMessage}
            />
          </section>
          <section>
            <h2 className={styles.sectionLabel}>Surplus automation</h2>
            <SurplusSettings
              policy={surplus.policy}
              onUpdatePolicy={surplus.updatePolicy}
              services={providers}
              inactiveProviders={inactiveProviders}
              runs={surplus.runs}
              sharedMode={surplus.sharedMode}
              autoRunEnabled={surplus.autoRunEnabled}
              stopIssued={globalSwitchState(surplus.control) === 'stopped'}
              onStopAutoRuns={surplus.stopAutoRuns}
              onSetAutoRunEnabled={surplus.setAutoRunEnabled}
            />
          </section>
          {!localWrites && <section>
            <h2 className={styles.sectionLabel}>Workspace data</h2>
            {workspaceId ? (
              <>
                <MigrationPanel workspaceId={workspaceId} />
                <BackupPanel workspaceId={workspaceId} />
              </>
            ) : (
              <p className={styles.subtitle}>Migration and backups appear once a shared workspace is set.</p>
            )}
          </section>}
        </div>
      </main>
    </div>
  )
}
