import { Buffer } from 'node:buffer'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { openRegular, sourceFailure } from './files.js'

const MAX_BYTES = 2 * 1024 * 1024
const WINDOWS = [['5h', 'session', 300], ['7d', 'weekly', 10080]]
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function instant(seconds) {
  if (!Number.isFinite(seconds)) return null
  const date = new Date(seconds * 1000)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

async function readFile(path, signal) {
  signal?.throwIfAborted()
  const directory = dirname(path)
  if (!(await lstat(directory)).isDirectory()) return { reason: 'unreadable' }
  const root = await realpath(directory)
  const { file, stat } = await openRegular(root, join(root, basename(path)))
  try {
    signal?.throwIfAborted()
    if (stat.size > MAX_BYTES) return { scope: 'limited', reason: 'scan_limited' }
    const data = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
      signal?.throwIfAborted()
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset > MAX_BYTES) return { scope: 'limited', reason: 'scan_limited' }
    if (offset !== stat.size) return { reason: 'unreadable' }
    return { text: data.subarray(0, offset).toString('utf8') }
  } finally {
    await file.close()
  }
}

export async function readOrca({ kind, readingsPath, account }, { signal } = {}) {
  let input
  try {
    input = await readFile(readingsPath, signal)
  } catch (error) {
    signal?.throwIfAborted()
    return { reason: sourceFailure(error) }
  }
  if (input.reason) return input
  let document
  try {
    document = JSON.parse(input.text)
  } catch {
    return { reason: 'incompatible' }
  }
  if (document?.version !== 1 || !isObject(document.series)) return { reason: 'incompatible' }

  const windows = {}
  for (const [window, name, minutes] of WINDOWS) {
    const key = `local|${kind.slice('orca-'.length)}|${account}|${name}`
    if (!Object.hasOwn(document.series, key)) continue
    const series = document.series[key]
    if (series?.windowMinutes !== minutes || !Array.isArray(series.points)) return { reason: 'incompatible' }

    let latest = -Infinity
    for (const point of series.points) {
      if (!Array.isArray(point) || point.length !== 3) return { reason: 'incompatible' }
      const [observed, usedPct, reset] = point
      const observedAt = instant(observed)
      const resetAt = instant(reset)
      if (!observedAt || typeof usedPct !== 'number' || (reset !== null && !resetAt)) return { reason: 'incompatible' }
      if (observed <= latest) continue
      latest = observed
      windows[window] = { observedAt, resetAt, usedPct }
    }
  }
  return Object.keys(windows).length ? { windows } : { reason: 'no_snapshot' }
}
