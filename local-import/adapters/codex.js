import { Buffer } from 'node:buffer'
import { lstat, opendir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { normalizeObservation, utcInstant } from '../../src/localImport/model.js'
import { assertDirectory, openRegular, sourceFailure } from './files.js'
import { epochSecondsIso } from './timestamps.js'

const MAX_ENTRIES = 10000
const MAX_FILES = 64
const MAX_BYTES = 16 * 1024 * 1024
const MAX_LINE = 256 * 1024
const MAX_MS = 2000
const DATE_PARTS = [/^\d{4}$/, /^\d{2}$/, /^\d{2}$/]
const WINDOW_BY_MINUTES = new Map([[300, '5h'], [10080, '7d']])

function lexicallyCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// A quota window written under a shape this reader does not know: a renamed container or
// field, or a duration other than 5 hours and 7 days.
function hasWindowLikeValue(limits) {
  return Object.values(limits).some((value) => isObject(value) &&
    ['window_minutes', 'used_percent', 'resets_at'].some((key) => Object.hasOwn(value, key)))
}

function parseEvent(line, now) {
  let record
  try {
    record = JSON.parse(line)
  } catch {
    return null
  }
  const limits = record?.payload?.rate_limits
  if (!isObject(limits) || (limits.limit_id != null && limits.limit_id !== 'codex')) return null
  const unrecognized = () => (hasWindowLikeValue(limits)
    ? { unrecognized: true, timestamp: Date.parse(utcInstant(record.timestamp)) }
    : null)
  if (record.type !== 'event_msg' || record.payload.type !== 'token_count') return unrecognized()

  const values = {}
  for (const raw of [limits.primary, limits.secondary]) {
    const id = WINDOW_BY_MINUTES.get(raw?.window_minutes)
    if (id && !values[id]) {
      values[id] = {
        usedPct: raw.used_percent,
        observedAt: record.timestamp,
        resetAt: epochSecondsIso(raw.resets_at),
      }
    }
  }
  if (!values['5h'] && !values['7d']) return unrecognized()

  const windows = {
    '5h': normalizeObservation('5h', values['5h'], now),
    '7d': normalizeObservation('7d', values['7d'], now),
  }
  const timestamp = Date.parse(windows['5h'].observedAt ?? windows['7d'].observedAt)
  return {
    timestamp,
    usable: Object.values(windows).some(({ status }) => status === 'usable'),
    windows,
  }
}

function preferred(candidate, prior) {
  if (!prior) return true
  const valid = Number.isFinite(candidate.timestamp)
  const priorValid = Number.isFinite(prior.timestamp)
  if (valid !== priorValid) return valid
  if (valid && candidate.timestamp !== prior.timestamp) return candidate.timestamp > prior.timestamp
  const fileOrder = lexicallyCompare(candidate.path, prior.path)
  if (fileOrder !== 0) return fileOrder < 0
  return valid ? candidate.offset > prior.offset : candidate.offset < prior.offset
}

async function collect(directory, depth, scan, files) {
  await assertDirectory(directory)
  if (scan.stopped()) return
  const dir = await opendir(directory)
  for await (const entry of dir) {
    if (scan.stopped()) return
    // Capping the directory walk keeps the rollouts found so far readable.
    if (scan.entries >= MAX_ENTRIES) {
      scan.limited = true
      return
    }
    scan.entries += 1
    const path = join(directory, entry.name)
    try {
      if (depth < DATE_PARTS.length) {
        if (entry.isDirectory() && DATE_PARTS[depth].test(entry.name)) {
          await collect(path, depth + 1, scan, files)
        }
      } else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) {
        const stat = await lstat(path)
        if (stat.isFile()) files.push({ path, mtime: stat.mtimeMs })
      }
    } catch (error) {
      scan.signal?.throwIfAborted()
      if (error.code !== 'ENOENT' && error.code !== 'UNSAFE_SOURCE') scan.unreadable = true
    }
  }
}

async function scanFile(root, path, scan, receive) {
  const { file, stat } = await openRegular(root, path)
  // Rollouts are append-only: when a file exceeds the remaining budget, read its end.
  let offset = Math.max(0, stat.size - (MAX_BYTES - scan.bytes))
  let lineOffset = offset
  let length = 0
  // A tail read can start inside a record, so skip through the next newline.
  let discarding = offset > 0
  if (discarding) scan.limited = true
  try {
    scan.opened += 1
    const chunk = Buffer.alloc(64 * 1024)
    const line = Buffer.alloc(MAX_LINE)
    while (!scan.stopped() && offset < stat.size) {
      if (scan.bytes >= MAX_BYTES) {
        scan.limited = true
        break
      }
      const { bytesRead } = await file.read(
        chunk, 0, Math.min(chunk.length, stat.size - offset, MAX_BYTES - scan.bytes), offset,
      )
      scan.bytes += bytesRead
      if (scan.stopped() || bytesRead === 0) break

      const data = chunk.subarray(0, bytesRead)
      let start = 0
      while (start < bytesRead && !scan.stopped()) {
        const newline = data.indexOf(10, start)
        const end = newline === -1 ? bytesRead : newline
        if (!discarding && length + end - start > line.length) {
          scan.limited = true
          discarding = true
        }
        if (!discarding) {
          data.copy(line, length, start, end)
          length += end - start
        }
        if (newline === -1) break

        if (!discarding) receive(line.subarray(0, length).toString('utf8'), lineOffset)
        start = newline + 1
        lineOffset = offset + start
        length = 0
        discarding = false
      }
      offset += bytesRead
    }
  } finally {
    await file.close()
  }
}

export async function readCodex(
  source,
  { now = Date.now(), signal, monotonic = () => performance.now() } = {},
) {
  const deadline = monotonic() + MAX_MS
  const scan = {
    signal,
    entries: 0,
    opened: 0,
    bytes: 0,
    limited: false,
    unreadable: false,
    unrecognized: 0,
    unrecognizedAt: -Infinity,
    stopped() {
      signal?.throwIfAborted()
      const timedOut = monotonic() >= deadline
      if (timedOut) this.limited = true
      return timedOut
    },
  }
  const files = []
  let usable
  let diagnostic
  let root
  if (scan.stopped()) return { scope: 'limited', reason: 'scan_limited' }
  try {
    root = await realpath(source.codexHome)
    if (scan.stopped()) return { scope: 'limited', reason: 'scan_limited' }
    await collect(join(root, 'sessions'), 0, scan, files)
  } catch (error) {
    signal?.throwIfAborted()
    return { scope: 'complete', reason: sourceFailure(error) }
  }
  files.sort((a, b) => b.mtime - a.mtime || lexicallyCompare(a.path, b.path))
  for (const { path } of files) {
    if (scan.stopped()) break
    if (scan.opened >= MAX_FILES || scan.bytes >= MAX_BYTES) {
      scan.limited = true
      break
    }
    try {
      await scanFile(root, path, scan, (line, offset) => {
        const event = parseEvent(line, now)
        if (!event) return
        if (event.unrecognized) {
          scan.unrecognized += 1
          if (event.timestamp > scan.unrecognizedAt) scan.unrecognizedAt = event.timestamp
          return
        }
        const candidate = { ...event, path, offset }
        if (event.usable && preferred(candidate, usable)) usable = candidate
        if (preferred(candidate, diagnostic)) diagnostic = candidate
      })
    } catch (error) {
      signal?.throwIfAborted()
      if (error.code !== 'ENOENT' && error.code !== 'UNSAFE_SOURCE') scan.unreadable = true
    }
  }

  scan.stopped()
  const selected = usable ?? diagnostic
  // A record in an unknown shape that is newer than every known one means the CLI format has changed:
  // older sessions still on disk must not hide it.
  if (selected && !(scan.unrecognizedAt > diagnostic.timestamp)) {
    return { scope: scan.limited || scan.unreadable ? 'limited' : 'complete', windows: selected.windows }
  }
  // Rate-limit records exist in a shape this reader does not know: the CLI format has likely changed.
  if (scan.unrecognized) return { scope: scan.limited ? 'limited' : 'complete', reason: 'incompatible' }
  if (scan.limited) return { scope: 'limited', reason: 'scan_limited' }
  return { scope: 'complete', reason: scan.unreadable ? 'unreadable' : 'no_snapshot' }
}
