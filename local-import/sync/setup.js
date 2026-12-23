// `quota-sync setup` (feature 010): map each local source window to a real provider quota of the
// dashboard, say what will leave the machine, store the mapping privately, install the login job and
// run one refresh. Questions go through an injected `ask`, so the whole flow is testable with scripted input.
import { createInterface } from 'node:readline/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../config.js'
import { WINDOWS, isPercentageQuota } from '../../src/localImport/model.js'
import {
  ConfigError, DEFAULT_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS,
  bindingsStatus, canShareTarget, loadSyncConfig, syncConfigPath, writeSyncConfig,
} from './config.js'
import { health, resolveWorkspace, createSyncClient } from './apiClient.js'
import { clientFor, performRun } from './execute.js'
import { loadLocalStatuses, localStatusPath, mappedKinds, retireStatuses } from './status.js'
import { ApiClientError } from '../../runner/api-client.js'
import { loadWorld } from './plan.js'
import { cronRecipe, installJob, systemdRecipe } from './schedule.js'

export const CLI_PATH = join(dirname(fileURLToPath(import.meta.url)), 'cli.js')
const DEFAULT_API_BASE = 'http://localhost:8888/api/v1'

class Stop extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function interactiveAsk() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  let ended = false
  rl.on('close', () => { ended = true })
  return {
    ask: async (question) => {
      if (ended) return null
      try {
        return await rl.question(question)
      } catch {
        return null
      }
    },
    close: () => rl.close(),
  }
}

const percentageQuotas = (provider) => provider.quotas.filter(isPercentageQuota)

// One numbered question. `current` is the label of what is kept when the answer is empty.
async function choose({ ask, out }, { title, prompt, items, current }) {
  out(title)
  items.forEach((item, index) => out(`  ${index + 1}. ${item.label}`))
  if (current) out(`  current: ${current}`)
  for (;;) {
    const answer = await ask(`${prompt} [number, - for none${current ? ', Enter to keep' : ''}]: `)
    if (answer === null || answer === undefined) throw new Stop('input_ended', 'No answer was given.')
    const text = answer.trim()
    if (text === '') return current ? { keep: true } : { none: true }
    if (text === '-') return { none: true }
    if (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= items.length) return { item: items[Number(text) - 1] }
    out('Choose a number from the list, or - for none.')
  }
}

async function chooseMapping({ ask, out }, source, providers, existing, blocked) {
  const options = providers.map((provider) => ({ label: provider.name, provider }))
  const kept = existing && providers.find(({ id }) => id === existing.providerId)
  for (;;) {
    const picked = await choose({ ask, out }, {
      title: `Source ${source.id} (${source.kind}): which provider should it feed?`,
      prompt: `Provider for ${source.id}`,
      items: options,
      current: kept?.name,
    })
    if (picked.none) return null
    const provider = picked.keep ? kept : picked.item.provider
    const sameProvider = Boolean(kept) && provider.id === kept.id
    const windows = {}
    const taken = new Set()
    for (const window of WINDOWS) {
      const quotas = percentageQuotas(provider).filter(({ id }) => {
        const key = `${provider.id}:${id}`
        const previous = blocked.get(key) ?? []
        return !taken.has(id) && (previous.length === 0
          || (previous.length === 1 && canShareTarget(previous[0], { kind: source.kind, window })))
      })
      const heldId = sameProvider ? existing.windows[window] : null
      const heldQuota = quotas.find(({ id }) => id === heldId)
      const answer = await choose({ ask, out }, {
        title: `  Which quota should ${source.id}'s ${window} window update?`,
        prompt: `  ${window} quota for ${source.id}`,
        items: quotas.map((quota) => ({ label: quota.label, quota })),
        current: heldQuota?.label,
      })
      const quota = answer.keep ? heldQuota : answer.item?.quota
      if (!quota) continue
      windows[window] = quota.id
      taken.add(quota.id)
    }
    if (Object.keys(windows).length > 0) return { providerId: provider.id, windows }
    out(`Map at least one window for ${source.id}, or choose - to skip this source.`)
  }
}

const minutes = (seconds) => (seconds % 60 === 0 ? `${seconds / 60} minute${seconds === 60 ? '' : 's'}` : `${seconds} seconds`)

export function disclosure(apiBase, intervalSeconds) {
  return [
    `Kairos will send quota percentages, observation and reset times and sync status from this machine to ${apiBase} every ${minutes(intervalSeconds)}.`,
    'It will not send file paths, source names or session data.',
    'Readings are written without asking for review each time. A reading you entered by hand that is newer is never overwritten.',
  ]
}

function checkInterval(value, fallback) {
  if (value === undefined) return fallback
  const seconds = Number(value)
  if (!Number.isInteger(seconds) || seconds < MIN_INTERVAL_SECONDS || seconds > MAX_INTERVAL_SECONDS) {
    throw new ConfigError('config_invalid', `The interval must be a whole number of seconds from ${MIN_INTERVAL_SECONDS} to ${MAX_INTERVAL_SECONDS}.`)
  }
  return seconds
}

async function previousConfig(path, out) {
  try {
    return await loadSyncConfig(path)
  } catch (error) {
    if (error instanceof ConfigError && error.code === 'config_invalid') out('The existing sync configuration is not valid and will be replaced.')
    return null
  }
}

export async function setupCommand(values, deps) {
  const { out, err, fetchImpl, now } = deps
  if (!values.config) {
    err('Select the quota source configuration with --config <presets.json>.')
    return 1
  }
  const presets = resolve(deps.cwd, values.config)
  const interactive = deps.ask ? { ask: deps.ask, close() {} } : interactiveAsk()
  const io = { ask: interactive.ask, out }
  try {
    const sources = await loadConfig(presets, { allowOrca: true }).catch((error) => {
      throw new ConfigError('config_invalid', error.message)
    })
    const configPath = syncConfigPath(presets)
    const previous = await previousConfig(configPath, out)
    const intervalSeconds = checkInterval(values.interval, previous?.intervalSeconds ?? DEFAULT_INTERVAL_SECONDS)

    let apiBase = values['api-base'] ?? previous?.apiBase
    if (!apiBase) {
      const answer = await interactive.ask(`Shared-state API base [${DEFAULT_API_BASE}]: `)
      if (answer === null || answer === undefined) throw new Stop('input_ended', 'No answer was given.')
      apiBase = answer.trim() || DEFAULT_API_BASE
    }
    try {
      new URL(apiBase)
    } catch {
      throw new ConfigError('config_invalid', 'apiBase must be an http(s) URL.')
    }
    if (!(await health(apiBase, { fetchImpl }))) {
      throw new Stop('unreachable', `The shared-state service did not answer at ${apiBase}.`)
    }

    let world
    try {
      const workspaceId = previous?.workspaceId ?? await resolveWorkspace(apiBase, { fetchImpl })
      world = await loadWorld(createSyncClient({ apiBase, workspaceId, fetchImpl }), now())
    } catch {
      throw new Stop('unreachable', `The shared-state service at ${apiBase} could not be read.`)
    }
    const providers = world.providers.filter((provider) => percentageQuotas(provider).length > 0)
    if (providers.length === 0) {
      throw new Stop('no_percentage_quota', 'The dashboard has no provider with a percentage quota. Add one first.')
    }

    const entries = []
    const blocked = new Map()
    for (const source of sources) {
      const mapping = await chooseMapping(io, source, providers, previous?.mappings[source.id], blocked)
      if (!mapping) continue
      entries.push([source.id, { kind: source.kind, ...mapping }])
      for (const [window, quotaId] of Object.entries(mapping.windows)) {
        const key = `${mapping.providerId}:${quotaId}`
        blocked.set(key, [...(blocked.get(key) ?? []), { kind: source.kind, window }])
      }
    }
    if (entries.length === 0) throw new Stop('nothing_mapped', 'No source was mapped. Nothing was changed.')

    const config = {
      schemaVersion: 1, apiBase, intervalSeconds, ...(previous?.workspaceId && { workspaceId: previous.workspaceId }), mappings: Object.fromEntries(entries),
    }
    const invalid = bindingsStatus(config, providers, sources).find(({ status }) => status !== 'valid')
    if (invalid) throw new Stop('config_invalid', `The mapping for ${invalid.sourceId} is not valid (${invalid.status}).`)

    for (const line of disclosure(apiBase, intervalSeconds)) out(line)
    const confirmation = await interactive.ask('Continue? [y/N]: ')
    if (!/^y(es)?$/i.test((confirmation ?? '').trim())) throw new Stop('cancelled', 'Setup was cancelled. Nothing was written.')

    await writeSyncConfig(configPath, config)
    out('Sync configuration saved (private to this machine).')

    const job = { nodePath: process.execPath, scriptPath: CLI_PATH, presetsPath: presets, logPath: join(dirname(presets), 'quota-sync.log'), intervalSeconds }
    let installed
    try {
      installed = await installJob({ ...job, ...deps.job })
    } catch {
      throw new Stop('job_failed', 'The login job could not be installed. The mapping is saved: check launchctl and run setup again.')
    }
    if (installed.installed) {
      out(`Login job installed: it runs at login and every ${minutes(intervalSeconds)}.`)
    } else {
      out('This system has no launchd. Use one of these instead:')
      out(cronRecipe(job).trimEnd())
      out(systemdRecipe(job).trimEnd())
    }
    const localFile = localStatusPath(presets)
    const kept = mappedKinds(config, sources)
    const known = [...mappedKinds(previous, sources), ...Object.keys(await loadLocalStatuses(localFile))]
    const dropped = [...new Set(known)].filter((kind) => !kept.includes(kind))
    try {
      await retireStatuses({ client: await clientFor(config, fetchImpl), kinds: dropped, localFile })
    } catch (error) {
      if (!(error instanceof ApiClientError)) throw error
      out(`The dashboard may still report ${dropped.join(' and ')}: its status could not be removed. Run setup again.`)
    }
    return await performRun({ presets, sources, config, deps })
  } catch (error) {
    if (error instanceof Stop || error instanceof ConfigError) {
      err(`${error.code}: ${error.message}`)
      return 1
    }
    throw error
  } finally {
    interactive.close()
  }
}
