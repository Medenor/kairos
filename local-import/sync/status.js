// Per-source status of the sync (feature 010): built after every run, kept in a private local file, and
// published as `quota-sync-status:{codex|claude}` so the dashboard can say when a source is broken.
// To limit revision growth a status is only rewritten when its meaning changes or once per heartbeat.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  MIN_HEARTBEAT_SECONDS, STATUS_SCHEMA_VERSION, SYNC_SOURCES, statusKey, validStatus,
} from '../../src/localImport/syncRules.js'
import { ApiClientError } from '../../runner/api-client.js'
import { classifyError } from './apiClient.js'
import { writePrivateFile } from './privateFile.js'

export const localStatusPath = (presetsFile) => join(dirname(presetsFile), 'sync-status.json')
export const heartbeatSeconds = (intervalSeconds) => Math.max(MIN_HEARTBEAT_SECONDS, intervalSeconds)

/**
 * Status payload of one source kind after a run. `entries` are the run results of that kind. The success
 * times move only when a source was read and confirmed; a problem keeps its start while it lasts.
 */
export function buildStatus({ kind, entries, previous, now, intervalSeconds }) {
  const moment = new Date(now).toISOString()
  const before = validStatus(previous) && previous.kind === kind ? previous : null
  const failed = entries.find(({ outcome }) => outcome === 'problem')
  // A source with one broken target still succeeded for the window it could write or confirm.
  const confirmed = entries.filter(({ outcome, lastObservedAt }) => outcome === 'ok' || lastObservedAt)
  const observed = [before?.lastObservedAt, ...confirmed.map(({ lastObservedAt }) => lastObservedAt)].filter(Boolean).sort().at(-1) ?? null
  // Names the windows whose mapping is broken, so the dashboard can say which one to map again.
  const broken = [...new Set(entries.flatMap(({ windows }) => windows ?? [])
    .filter(({ reason }) => reason === 'mapping_broken').map(({ window }) => window))].sort()
  return {
    schemaVersion: STATUS_SCHEMA_VERSION,
    kind,
    checkedAt: moment,
    lastSuccessAt: confirmed.length > 0 ? moment : before?.lastSuccessAt ?? null,
    lastObservedAt: observed,
    heartbeatSeconds: heartbeatSeconds(intervalSeconds),
    scope: entries.some(({ scope }) => scope === 'limited') ? 'limited' : 'complete',
    problem: failed
      ? {
          reason: failed.reason,
          since: before?.problem?.reason === failed.reason ? before.problem.since : moment,
          ...(failed.reason === 'mapping_broken' && broken.length > 0 && { windows: broken }),
        }
      : null,
  }
}

// What a reader of the status needs to react to. Times that only move with the clock are left out.
const meaning = (status) => JSON.stringify([status.kind, status.scope, status.heartbeatSeconds, status.problem])

/** Whether `next` must replace the stored status: no valid one, a change of meaning, or a passed heartbeat. */
export function needsPublish(stored, next, now) {
  if (!validStatus(stored) || stored.kind !== next.kind) return true
  if (meaning(stored) !== meaning(next)) return true
  return Number(now) - Date.parse(stored.checkedAt) >= stored.heartbeatSeconds * 1000
}

export async function loadLocalStatuses(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    const statuses = parsed?.schemaVersion === 1 ? parsed.statuses : null
    return Object.fromEntries(Object.entries(statuses ?? {}).filter(([kind, status]) => SYNC_SOURCES.includes(kind) && validStatus(status) && status.kind === kind))
  } catch {
    return {}
  }
}

export async function saveLocalStatuses(file, statuses) {
  const valid = Object.fromEntries(Object.entries(statuses).filter(([kind, status]) => SYNC_SOURCES.includes(kind) && validStatus(status) && status.kind === kind))
  await writePrivateFile(file, `${JSON.stringify({ schemaVersion: 1, statuses: valid }, null, 2)}\n`)
}

async function publish(client, kind, payload, record) {
  try {
    return record ? await client.update(record, payload) : await client.create('routing_config', statusKey(kind), payload)
  } catch (error) {
    if (!['duplicate', 'conflict'].includes(classifyError(error))) throw error
    // Someone else wrote it first: take their version and replace it once.
    const fresh = await client.getByKey('routing_config', statusKey(kind))
    if (!fresh) throw error
    return client.update(fresh, payload)
  }
}

/**
 * Build, keep and publish the status of every kind that took part in a run. A failure to publish is reported
 * in `failed`, never thrown: the status stays in the local copy and the next run tries again.
 * Returns { statuses, published: [kind], failed: [{ kind, reason }] }.
 */
export async function recordStatuses({ client, result, localFile, now, intervalSeconds }) {
  const local = await loadLocalStatuses(localFile)
  const statuses = {}
  const published = []
  const failed = []
  for (const kind of SYNC_SOURCES) {
    const entries = result.sources.filter((entry) => entry.kind === kind)
    if (entries.length === 0) continue
    const record = result.statusRecords?.[kind] ?? null
    const previous = local[kind] ?? (validStatus(record?.payload) ? record.payload : null)
    const status = buildStatus({ kind, entries, previous, now, intervalSeconds })
    statuses[kind] = status
    // Without a read of the service there is nothing to compare with and nowhere to write.
    if (!result.statusRecords || !needsPublish(record?.payload, status, now)) continue
    try {
      await publish(client, kind, status, record)
      published.push(kind)
    } catch (error) {
      if (!(error instanceof ApiClientError)) throw error
      failed.push({ kind, reason: classifyError(error) })
    }
  }
  await saveLocalStatuses(localFile, { ...local, ...statuses })
  return { statuses, published, failed }
}

/**
 * Retire the status of kinds that are no longer synced, so the dashboard stops reporting them: the published
 * record is replaced by a marker that is not a valid status, and the local copy is dropped. Throws an
 * ApiClientError when the service cannot be read or written; the local copy is then left as it is.
 */
export async function retireStatuses({ client, kinds, localFile }) {
  if (kinds.length === 0) return
  for (const kind of kinds) {
    const record = await client.getByKey('routing_config', statusKey(kind))
    if (record && !record.payload?.retired) {
      await client.update(record, { schemaVersion: STATUS_SCHEMA_VERSION, kind, retired: true })
    }
  }
  const local = await loadLocalStatuses(localFile)
  await saveLocalStatuses(localFile, Object.fromEntries(Object.entries(local).filter(([kind]) => !kinds.includes(kind))))
}

/** The kinds a sync config maps: the stored kind of each mapping, or the one of its preset source. */
export function mappedKinds(config, sources) {
  const kinds = Object.entries(config?.mappings ?? {})
    .map(([sourceId, mapping]) => mapping.kind ?? sources.find(({ id }) => id === sourceId)?.kind)
  return SYNC_SOURCES.filter((kind) => kinds.includes(kind))
}
