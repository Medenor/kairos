// `quota-sync`: automatic local quota sync to the shared-state service (feature 010).
// Commands: run, status, and (added with the setup work) setup, stop and uninstall.
import { parseArgs } from 'node:util'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig } from '../config.js'
import { createReader } from '../read.js'
import { ConfigError, loadSyncConfig, syncConfigPath } from './config.js'
import { classifyError, createSyncClient, resolveWorkspace } from './apiClient.js'
import { acquireLock } from './lock.js'
import { runSync } from './run.js'
import { loadLocalStatuses, localStatusPath, recordStatuses } from './status.js'
import { loadWorld } from './plan.js'

const USAGE = 'Usage: quota-sync <run|status> --config <presets.json> [--dry-run]'

const OPTIONS = {
  config: { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
}

function describeWindow({ window, outcome, reason }) {
  return `${window} ${outcome === 'skipped' ? `skipped:${reason}` : reason ? `${outcome}:${reason}` : outcome}`
}

/** One line per source: ok, skipped:<reason> or problem:<reason>. Never a path, token or raw record. */
export function formatSource(entry) {
  const detail = entry.outcome === 'ok' && entry.windows.length ? ` (${entry.windows.map(describeWindow).join(', ')})` : ''
  const status = entry.reason ? `${entry.outcome}:${entry.reason}` : entry.outcome
  return `${entry.sourceId}: ${status}${detail}`
}

// A client that fails every call the same way: the run then reports the service problem for each source.
const failingClient = (error) => ({ list: async () => { throw error } })

async function clientFor(config, fetchImpl) {
  let workspaceId = config.workspaceId
  try {
    workspaceId ??= await resolveWorkspace(config.apiBase, { fetchImpl })
  } catch (error) {
    return failingClient(error)
  }
  return createSyncClient({ apiBase: config.apiBase, workspaceId, fetchImpl })
}

async function runCommand(values, deps) {
  const { out, err, now, fetchImpl, readerFor } = deps
  if (!values.config) {
    err('Select the quota source configuration with --config <presets.json>.')
    return 1
  }
  const presets = resolve(deps.cwd, values.config)
  let sources
  let config
  try {
    sources = await loadConfig(presets)
    config = await loadSyncConfig(syncConfigPath(presets))
  } catch (error) {
    err(error instanceof ConfigError ? `${error.code}: ${error.message}` : `config_invalid: ${error.message}`)
    return 1
  }

  const release = await acquireLock(dirname(presets))
  if (!release) {
    out('skipped:busy (another run is in progress)')
    return 0
  }
  try {
    const client = await clientFor(config, fetchImpl)
    const started = now()
    const result = await runSync({ config, sources, reader: readerFor(sources), client, now: started, dryRun: values['dry-run'] })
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

// What the dashboard can read for the mapped provider and quotas, or null when the service cannot be read.
async function catalogueNames(config, client, now) {
  try {
    const world = await loadWorld(client, now)
    return world.providers
  } catch {
    return null
  }
}

function describeMapping(mapping, providers) {
  const provider = providers?.find(({ id }) => id === mapping.providerId)
  if (!providers) return `${mapping.providerId} (service not reachable)`
  if (!provider) return `${mapping.providerId} (no longer in the dashboard)`
  const labels = Object.entries(mapping.windows).map(([window, quotaId]) => {
    const quota = provider.quotas.find(({ id }) => id === quotaId)
    return `${window}: ${quota ? quota.label : `${quotaId} (missing)`}`
  })
  return `${provider.name} (${labels.join(', ')})`
}

async function statusCommand(values, deps) {
  const { out, err, now, fetchImpl } = deps
  if (!values.config) {
    err('Select the quota source configuration with --config <presets.json>.')
    return 1
  }
  const presets = resolve(deps.cwd, values.config)
  let sources
  let config
  try {
    sources = await loadConfig(presets)
    config = await loadSyncConfig(syncConfigPath(presets))
  } catch (error) {
    err(error instanceof ConfigError ? `${error.code}: ${error.message}` : `config_invalid: ${error.message}`)
    return 1
  }
  const statuses = await loadLocalStatuses(localStatusPath(presets))
  const client = await clientFor(config, fetchImpl)
  const providers = await catalogueNames(config, client, now())
  const job = await deps.jobState()
  let problems = 0
  for (const [sourceId, mapping] of Object.entries(config.mappings)) {
    const source = sources.find(({ id }) => id === sourceId)
    const status = source ? statuses[source.kind] : null
    out(`${sourceId} (${source?.kind ?? 'not in the presets file'})`)
    out(`  maps to: ${describeMapping(mapping, providers)}`)
    out(`  last success: ${status?.lastSuccessAt ?? 'never'}`)
    out(`  last observation: ${status?.lastObservedAt ?? 'none'}`)
    if (!status) out('  problem: no run yet')
    else if (status.problem) out(`  problem: ${status.problem.reason} since ${status.problem.since}`)
    else out('  problem: none')
    if (!source || status?.problem) problems += 1
  }
  out(`login job: ${job}`)
  return problems > 0 ? 2 : 0
}

export async function main(argv, overrides = {}) {
  const deps = {
    out: console.log,
    err: console.error,
    cwd: process.cwd(),
    now: Date.now,
    fetchImpl: undefined,
    readerFor: (sources) => createReader(sources),
    jobState: async () => 'unknown',
    ...overrides,
  }
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  } catch (error) {
    deps.err(`${error.message}\n${USAGE}`)
    return 1
  }
  const [command] = parsed.positionals
  if (command === 'run') return runCommand(parsed.values, deps)
  if (command === 'status') return statusCommand(parsed.values, deps)
  deps.err(command ? `Unknown command: ${command}\n${USAGE}` : USAGE)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
