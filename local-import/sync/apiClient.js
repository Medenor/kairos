// Thin client of the shared-state records API for the sync agent (feature 010). It builds on the
// runner's client (Node built-ins, no credentials, no retries) and adds record types, the two
// calls that are not workspace scoped (health, default workspace) and one error classification.
import { ApiClientError, createApiClient, isDuplicateKey, isVersionConflict } from '../../runner/api-client.js'

export const TIMEOUT_MS = 10_000

/**
 * conflict (stale version), duplicate (key already exists), rejected (HTTP 403, the machine is outside
 * the allowed subnets), not_found, http (any other answer), timeout, network, or unknown.
 */
export function classifyError(error) {
  if (!(error instanceof ApiClientError)) return 'unknown'
  if (isVersionConflict(error)) return 'conflict'
  if (isDuplicateKey(error)) return 'duplicate'
  if (error.status === 403) return 'rejected'
  return error.kind === 'conflict' ? 'http' : error.kind
}

export function createSyncClient({ apiBase, workspaceId, timeoutMs = TIMEOUT_MS, fetchImpl } = {}) {
  const client = createApiClient({ apiBase, workspaceId, timeoutMs, ...(fetchImpl && { fetchImpl }) })
  return {
    workspaceId,
    async list(recordType = null) {
      return (await client.listRecords({ recordType })).items
    },
    getByKey: (recordType, logicalKey) => client.getByKey(logicalKey, recordType),
    create: (recordType, logicalKey, payload) => client.createRecord({ logicalKey, payload, recordType }),
    update: (record, payload) => client.updateRecord(record.id, { expectedVersion: record.version, payload }),
  }
}

async function plainGet(url, { timeoutMs = TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  try {
    return await fetchImpl(url, { headers: { accept: 'application/json' }, credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    throw new ApiClientError(timedOut ? 'timeout' : 'network', timedOut ? 'Request timed out' : 'Request failed', { cause: error })
  }
}

function origin(apiBase) {
  const url = new URL(String(apiBase))
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError('apiBase must be an http(s) URL')
  return url.origin
}

/** GET /health on the service the API base points to. True when it answers ok, false on any failure. */
export async function health(apiBase, options) {
  try {
    const response = await plainGet(`${origin(apiBase)}/health`, options)
    return response.ok
  } catch {
    return false
  }
}

/** The id of the default workspace (GET /workspaces/default). Throws an ApiClientError when it cannot be read. */
export async function resolveWorkspace(apiBase, options) {
  const response = await plainGet(`${String(apiBase).replace(/\/+$/, '')}/workspaces/default`, options)
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok || typeof body?.id !== 'string') {
    throw new ApiClientError(response.status === 404 ? 'not_found' : 'http', 'Default workspace unavailable', {
      status: response.status, code: body?.error?.code ?? null,
    })
  }
  return body.id
}
