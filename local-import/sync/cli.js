// `quota-sync`: automatic local quota sync to the shared-state service (feature 010).
// Commands: run, status, and (added with the setup work) setup, stop and uninstall.
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig } from '../config.js'
import { createReader } from '../read.js'
import { ConfigError, loadSyncConfig, syncConfigPath } from './config.js'
import { clientFor, performRun } from './execute.js'
import { loadLocalStatuses, localStatusPath, mappedKinds, retireStatuses } from './status.js'
import { loadWorld, recordKey } from './plan.js'
import { ApiClientError } from '../../runner/api-client.js'
import { sourceState, statusKey, validStatus } from '../../src/localImport/syncRules.js'
import { setupCommand } from './setup.js'
import { isJobLoaded, removeJob, stopJob } from './schedule.js'
import { rm } from 'node:fs/promises'

const USAGE = 'Usage: quota-sync <setup|run|status|stop|uninstall> --config <presets.json> [--dry-run] [--interval <seconds>] [--api-base <url>] [--purge-config]'

const OPTIONS = {
  config: { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  interval: { type: 'string' },
  'api-base': { type: 'string' },
  'purge-config': { type: 'boolean', default: false },
}

async function loadSetup(values, deps) {
  if (!values.config) {
    deps.err('Select the quota source configuration with --config <presets.json>.')
    return null
  }
  const presets = resolve(deps.cwd, values.config)
  try {
    return { presets, sources: await loadConfig(presets, { allowOrca: true }), config: await loadSyncConfig(syncConfigPath(presets)) }
  } catch (error) {
    deps.err(error instanceof ConfigError ? `${error.code}: ${error.message}` : `config_invalid: ${error.message}`)
    return null
  }
}

async function runCommand(values, deps) {
  const loaded = await loadSetup(values, deps)
  if (!loaded) return 1
  return performRun({ ...loaded, deps, dryRun: values['dry-run'] })
}

// What the dashboard holds: providers and records, or null when the service cannot be read.
async function dashboardWorld(client, now) {
  try {
    return await loadWorld(client, now)
  } catch {
    return null
  }
}

// The status that reported last: the published record, or the local copy, which also covers an outage.
function latestStatus(kind, local, world) {
  const published = world?.index.get(recordKey('routing_config', statusKey(kind)))?.payload
  if (!validStatus(published) || published.kind !== kind) return local ?? null
  return local && Date.parse(local.checkedAt) >= Date.parse(published.checkedAt) ? local : published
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
  const { out, now, fetchImpl } = deps
  const loaded = await loadSetup(values, deps)
  if (!loaded) return 1
  const { presets, sources, config } = loaded
  const statuses = await loadLocalStatuses(localStatusPath(presets))
  const client = await clientFor(config, fetchImpl)
  const world = await dashboardWorld(client, now())
  const providers = world?.providers ?? null
  const job = await deps.jobState()
  let problems = 0
  for (const [sourceId, mapping] of Object.entries(config.mappings)) {
    const source = sources.find(({ id }) => id === sourceId)
    const status = source ? latestStatus(source.kind, statuses[source.kind], world) : null
    const silent = sourceState(status, now()).state === 'silent'
    out(`${sourceId} (${source?.kind ?? 'not in the presets file'})`)
    out(`  maps to: ${describeMapping(mapping, providers)}`)
    out(`  last success: ${status?.lastSuccessAt ?? 'never'}`)
    out(`  last observation: ${status?.lastObservedAt ?? 'none'}`)
    if (!source) out('  problem: source not in the presets file')
    else if (!status) out('  problem: no run yet')
    else if (silent) out(`  problem: not reporting since ${status.checkedAt}`)
    else if (status.problem) out(`  problem: ${status.problem.reason} since ${status.problem.since}`)
    else out('  problem: none')
    if (!source || silent || status?.problem) problems += 1
  }
  out(`login job: ${job}`)
  return problems > 0 ? 2 : 0
}

const jobFailure = (deps, action) => {
  deps.err(`job_failed: The login job could not be ${action}. Check it with launchctl and try again.`)
  return 1
}

async function stopCommand(deps) {
  let result
  try {
    result = await stopJob(deps.job)
  } catch {
    return jobFailure(deps, 'stopped')
  }
  deps.out(result.stopped ? 'Login job stopped. Configuration and shared records are kept.' : 'There is no login job on this system.')
  return 0
}

// Tell the dashboard the sync is gone. False when it could not be told: the configuration is then kept so
// that uninstall can be run again.
async function retireSync(presets, deps) {
  let config
  try {
    config = await loadSyncConfig(syncConfigPath(presets))
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    deps.out('There is no usable sync configuration, so the dashboard status was left as it is.')
    return true
  }
  const localFile = localStatusPath(presets)
  const sources = await loadConfig(presets, { allowOrca: true }).catch(() => [])
  const kinds = [...new Set([...mappedKinds(config, sources), ...Object.keys(await loadLocalStatuses(localFile))])]
  try {
    await retireStatuses({ client: await clientFor(config, deps.fetchImpl), kinds, localFile })
    return true
  } catch (error) {
    if (!(error instanceof ApiClientError)) throw error
    deps.err('unreachable: The dashboard still shows the sync because the shared service did not accept the change. Run uninstall again once it answers.')
    return false
  }
}

async function uninstallCommand(values, deps) {
  let result
  try {
    result = await removeJob(deps.job)
  } catch {
    return jobFailure(deps, 'removed')
  }
  deps.out(result.removed ? 'Login job removed. Configuration and shared records are kept.' : 'There is no login job on this system.')
  if (!values.config) {
    if (values['purge-config']) {
      deps.err('--purge-config needs --config <presets.json> to find the files to remove.')
      return 1
    }
    deps.out('The dashboard keeps reporting the sync until you run uninstall with --config <presets.json>.')
    return 0
  }
  const presets = resolve(deps.cwd, values.config)
  if (!(await retireSync(presets, deps))) return 1
  if (values['purge-config']) {
    await rm(syncConfigPath(presets), { force: true })
    await rm(localStatusPath(presets), { force: true })
    deps.out('Sync configuration and local status removed.')
  }
  return 0
}

export async function main(argv, overrides = {}) {
  const deps = {
    out: console.log,
    err: console.error,
    cwd: process.cwd(),
    now: Date.now,
    fetchImpl: undefined,
    readerFor: (sources) => createReader(sources),
    job: {},
    ...overrides,
  }
  deps.jobState ??= () => isJobLoaded(deps.job)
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
  if (command === 'setup') return setupCommand(parsed.values, deps)
  if (command === 'stop') return stopCommand(deps)
  if (command === 'uninstall') return uninstallCommand(parsed.values, deps)
  deps.err(command ? `Unknown command: ${command}\n${USAGE}` : USAGE)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
