import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { isOrcaSource } from '../src/localImport/syncRules.js'

const PATH_KEYS = new Map([
  ['codex', 'codexHome'],
  ['claude', 'capturePath'],
])

export const SOURCE_ID = /^[a-zA-Z0-9_-]+$/

export async function loadConfig(file, { cwd = process.cwd(), allowOrca = false } = {}) {
  if (typeof file !== 'string' || !file.trim()) {
    throw new Error('Select a quota source configuration with --config <file>.')
  }
  const absolute = resolve(cwd, file)
  let config
  try {
    config = JSON.parse(await readFile(absolute, 'utf8'))
  } catch {
    throw new Error('Could not read the quota source configuration as JSON.')
  }
  if (config?.schemaVersion !== 1 || !Array.isArray(config.sources)
    || Object.keys(config).length !== 2) {
    throw new Error('The quota source configuration needs schemaVersion 1 and a sources array.')
  }

  const ids = new Set()
  const orcaKinds = new Set()
  return config.sources.map((source, i) => {
    const orca = allowOrca && isOrcaSource(source?.kind)
    const pathKey = orca ? 'readingsPath' : PATH_KEYS.get(source?.kind)
    const sourcePath = source?.[pathKey]
    if (!pathKey || typeof source.id !== 'string' || !SOURCE_ID.test(source.id)
      || ids.has(source.id) || typeof source.label !== 'string' || !source.label.trim()
      || typeof sourcePath !== 'string' || !sourcePath.trim() || sourcePath.includes('\0')
      || Object.keys(source).length !== (orca ? 5 : 4)
      || (orca && (orcaKinds.has(source.kind) || typeof source.account !== 'string'
        || !source.account.trim() || source.account.includes('\0')))) {
      throw new Error(`Invalid or duplicate quota source at position ${i + 1}.`)
    }
    ids.add(source.id)
    if (orca) orcaKinds.add(source.kind)
    return {
      id: source.id,
      label: source.label,
      kind: source.kind,
      [pathKey]: resolve(dirname(absolute), sourcePath),
      ...(orca && { account: source.account }),
    }
  })
}
