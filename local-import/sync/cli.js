// `quota-sync`: automatic local quota sync to the shared-state service (feature 010).
// Commands: run (this file), then status, setup, stop and uninstall as they are added.
import { parseArgs } from 'node:util'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig } from '../config.js'
import { createReader } from '../read.js'
import { ConfigError, loadSyncConfig, syncConfigPath } from './config.js'
import { classifyError, createSyncClient, resolveWorkspace } from './apiClient.js'
import { acquireLock } from './lock.js'
import { runSync } from './run.js'

const USAGE = 'Usage: quota-sync run --config <presets.json> [--dry-run]'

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
    const result = await runSync({ config, sources, reader: readerFor(sources), client, now, dryRun: values['dry-run'] })
    if (result.dryRun) out('dry run: nothing was written')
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

export async function main(argv, overrides = {}) {
  const deps = {
    out: console.log,
    err: console.error,
    cwd: process.cwd(),
    now: Date.now,
    fetchImpl: undefined,
    readerFor: (sources) => createReader(sources),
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
  deps.err(command ? `Unknown command: ${command}\n${USAGE}` : USAGE)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
