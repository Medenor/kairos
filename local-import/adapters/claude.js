import { Buffer } from 'node:buffer'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { WINDOWS, normalizeObservation, utcInstant } from '../../src/localImport/model.js'
import { assertDirectory, openRegular, sourceFailure } from './files.js'

export const MAX_INPUT_BYTES = 256 * 1024

export async function claudeLocation(capturePath) {
  const parent = dirname(capturePath)
  if (!(await lstat(parent)).isDirectory()) throw new Error('Invalid capture directory')
  const root = await realpath(parent)
  await assertDirectory(root, { privateDirectory: true })
  return { root, path: join(root, basename(capturePath)) }
}

async function parseCapture(root, path, signal) {
  const { file, stat } = await openRegular(root, path)
  try {
    signal?.throwIfAborted()
    if (stat.size > MAX_INPUT_BYTES) return null
    const data = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
      signal?.throwIfAborted()
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset !== stat.size) return null
    try {
      return JSON.parse(data.subarray(0, offset).toString('utf8'))
    } catch {
      return null
    }
  } finally {
    await file.close()
  }
}

export async function loadClaudeCapture(root, path, signal) {
  let capture
  try {
    signal?.throwIfAborted()
    capture = await parseCapture(root, path, signal)
  } catch (error) {
    signal?.throwIfAborted()
    return { reason: sourceFailure(error) }
  }
  const capturedAt = utcInstant(capture?.capturedAt)
  const { windows } = capture ?? {}
  if (capture?.schemaVersion !== 1 || !capturedAt || !windows ||
      typeof windows !== 'object' || Array.isArray(windows)) {
    return { reason: 'incompatible' }
  }
  return {
    capturedAt,
    unrecognizedAt: utcInstant(capture.unrecognizedAt) ?? undefined,
    windows: Object.fromEntries(WINDOWS.flatMap((id) => {
      if (!Object.hasOwn(windows, id) || windows[id] == null) return []
      const { observedAt, resetAt, usedPct } = windows[id]
      return [[id, { observedAt, resetAt, usedPct }]]
    })),
  }
}

export async function readClaude(source, { now = Date.now(), signal } = {}) {
  const scope = 'complete'
  let capture
  try {
    signal?.throwIfAborted()
    const { root, path } = await claudeLocation(source.capturePath)
    capture = await loadClaudeCapture(root, path, signal)
  } catch (error) {
    signal?.throwIfAborted()
    return { scope, reason: sourceFailure(error) }
  }
  if (capture.reason) return { scope, reason: capture.reason }
  // The latest status-line input carried rate limits in a shape the capture command does not know.
  if (capture.unrecognizedAt) return { scope, reason: 'incompatible' }
  return {
    scope,
    windows: Object.fromEntries(WINDOWS.map((id) => [id, normalizeObservation(id, capture.windows[id], now)])),
  }
}
