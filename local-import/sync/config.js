// `sync.json`: the machine-local mapping of local CLI sources to shared providers and quotas (feature 010).
// It names local sources, so it stays on this machine (mode 0600) and is never written to shared state.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isProviderId, isQuotaId } from '../../src/providers/ids.js'
import { WINDOWS, validateBinding } from '../../src/localImport/model.js'
import { SYNC_SOURCES } from '../../src/localImport/syncRules.js'
import { SOURCE_ID } from '../config.js'
import { writePrivateFile } from './privateFile.js'

export const SYNC_SCHEMA_VERSION = 1
export const DEFAULT_INTERVAL_SECONDS = 300
export const MIN_INTERVAL_SECONDS = 60
export const MAX_INTERVAL_SECONDS = 3600
const FIELDS = new Set(['schemaVersion', 'apiBase', 'intervalSeconds', 'workspaceId', 'mappings'])

export class ConfigError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ConfigError'
    this.code = code
  }
}

const invalid = (message) => new ConfigError('config_invalid', message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export const syncConfigPath = (presetsFile) => join(dirname(presetsFile), 'sync.json')

/** Validate the shape of a sync config and return it with defaults applied. Throws a ConfigError. */
export function validateSyncConfig(input) {
  if (!isObject(input)) throw invalid('The sync configuration must be a JSON object.')
  if (input.schemaVersion !== SYNC_SCHEMA_VERSION) throw invalid('The sync configuration needs schemaVersion 1.')
  const unknown = Object.keys(input).find((key) => !FIELDS.has(key))
  if (unknown) throw invalid(`Unknown field in the sync configuration: ${unknown}.`)

  let url
  try {
    url = new URL(String(input.apiBase))
  } catch {
    throw invalid('apiBase must be an http(s) URL.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw invalid('apiBase must be an http(s) URL.')

  const intervalSeconds = input.intervalSeconds ?? DEFAULT_INTERVAL_SECONDS
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < MIN_INTERVAL_SECONDS || intervalSeconds > MAX_INTERVAL_SECONDS) {
    throw invalid(`intervalSeconds must be a whole number from ${MIN_INTERVAL_SECONDS} to ${MAX_INTERVAL_SECONDS}.`)
  }
  if (input.workspaceId !== undefined && (typeof input.workspaceId !== 'string' || !input.workspaceId.trim())) {
    throw invalid('workspaceId must be a non-empty string when present.')
  }

  if (!isObject(input.mappings) || Object.keys(input.mappings).length === 0) throw invalid('mappings needs at least one source.')
  const used = new Set()
  const mappings = {}
  for (const [sourceId, mapping] of Object.entries(input.mappings)) {
    if (!SOURCE_ID.test(sourceId)) throw invalid(`Source id "${sourceId}" is not allowed.`)
    if (!isObject(mapping) || !isProviderId(mapping.providerId) || !isObject(mapping.windows)
      || Object.keys(mapping).some((key) => !['kind', 'providerId', 'windows'].includes(key))
      || (mapping.kind !== undefined && !SYNC_SOURCES.includes(mapping.kind))) {
      throw invalid(`The mapping for source "${sourceId}" needs a provider id and windows.`)
    }
    const windows = {}
    for (const [window, quotaId] of Object.entries(mapping.windows)) {
      if (!WINDOWS.includes(window)) throw invalid(`Source "${sourceId}" maps an unknown window: ${window}.`)
      if (quotaId === null) continue
      if (!isQuotaId(quotaId)) throw invalid(`Source "${sourceId}" maps window ${window} to something that is not a quota id.`)
      const target = `${mapping.providerId}:${quotaId}`
      if (used.has(target)) throw invalid(`The quota ${quotaId} is mapped more than once.`)
      used.add(target)
      windows[window] = quotaId
    }
    if (Object.keys(windows).length === 0) throw invalid(`Source "${sourceId}" maps no window.`)
    mappings[sourceId] = { ...(mapping.kind && { kind: mapping.kind }), providerId: mapping.providerId, windows }
  }

  return {
    schemaVersion: SYNC_SCHEMA_VERSION,
    apiBase: input.apiBase,
    intervalSeconds,
    ...(input.workspaceId !== undefined && { workspaceId: input.workspaceId }),
    mappings,
  }
}

export async function loadSyncConfig(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    throw new ConfigError('config_missing', 'Could not read the sync configuration. Run setup first.')
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw invalid('The sync configuration is not valid JSON.')
  }
  return validateSyncConfig(parsed)
}

export async function writeSyncConfig(file, config) {
  const checked = validateSyncConfig(config)
  await writePrivateFile(file, `${JSON.stringify(checked, null, 2)}\n`)
  return checked
}

/**
 * Check each mapping against the live catalogue with the 009 binding rules. `providers` are catalogue
 * definitions, `sources` the entries of the presets file. One result per mapped source.
 */
export function bindingsStatus(config, providers, sources) {
  return Object.entries(config.mappings).map(([sourceId, mapping]) => {
    const provider = providers.find(({ id }) => id === mapping.providerId)
    return {
      sourceId,
      providerId: mapping.providerId,
      ...validateBinding(provider, { sourceId, windows: mapping.windows }, sources),
    }
  })
}
