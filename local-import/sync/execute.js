// Pieces shared by the `run`, `status` and `setup` commands (feature 010): one-line source summaries, the
// client for the configured service, and one locked refresh with its status bookkeeping.
import { dirname } from 'node:path'
import { classifyError, createSyncClient, resolveWorkspace } from './apiClient.js'
import { acquireLock } from './lock.js'
import { runSync } from './run.js'
import { localStatusPath, recordStatuses } from './status.js'

function describeWindow({ window, outcome, reason }) {
  return `${window} ${outcome === 'skipped' ? `skipped:${reason}` : reason ? `${outcome}:${reason}` : outcome}`
}

/** One line per source: ok, skipped:<reason> or problem:<reason>. Never a path, token or raw record. */
export function formatSource(entry) {
  const detail = entry.windows.length && entry.outcome !== 'skipped' ? ` (${entry.windows.map(describeWindow).join(', ')})` : ''
  const status = entry.reason ? `${entry.outcome}:${entry.reason}` : entry.outcome
  return `${entry.sourceId}: ${status}${detail}`
}

// A client that fails every call the same way: the run then reports the service problem for each source.
const failingClient = (error) => {
  const fail = async () => { throw error }
  return { list: fail, getByKey: fail }
}

export async function clientFor(config, fetchImpl) {
  let workspaceId = config.workspaceId
  try {
    workspaceId ??= await resolveWorkspace(config.apiBase, { fetchImpl })
  } catch (error) {
    return failingClient(error)
  }
  return createSyncClient({ apiBase: config.apiBase, workspaceId, fetchImpl })
}

/**
 * One refresh under the advisory lock: read, decide, write, publish the status and print one line per
 * source. Returns the exit code: 0 (also for a source problem or a skipped run), 1 for an unexpected failure.
 */
export async function performRun({ presets, sources, config, deps, dryRun = false }) {
  const { out, err, now, fetchImpl, readerFor } = deps
  const release = await acquireLock(dirname(presets))
  if (!release) {
    out('skipped:busy (another run is in progress)')
    return 0
  }
  try {
    const client = await clientFor(config, fetchImpl)
    const started = now()
    const result = await runSync({ config, sources, reader: readerFor(sources), client, now: started, dryRun })
    if (result.dryRun) out('dry run: nothing was written')
    else await recordStatuses({ client, result, localFile: localStatusPath(presets), now: started, intervalSeconds: config.intervalSeconds })
    for (const entry of result.sources) out(formatSource(entry))
    return 0
  } catch (error) {
    // Anything unexpected is a bug, not a source problem. Say so without leaking data.
    err(`run_failed: ${classifyError(error) === 'unknown' ? error.message : classifyError(error)}`)
    return 1
  } finally {
    await release()
  }
}
