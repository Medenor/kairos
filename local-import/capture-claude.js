import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { normalizeObservation } from '../src/localImport/model.js'
import { claudeLocation, loadClaudeCapture, MAX_INPUT_BYTES } from './adapters/claude.js'
import { epochSecondsIso } from './adapters/timestamps.js'
import { loadConfig } from './config.js'

const WINDOWS = { '5h': 'five_hour', '7d': 'seven_day' }
const SQLITE_BUSY = 5

function statusLineWindows(input, observedAt, now) {
  const limits = input?.rate_limits
  const windows = {}
  let useful = false
  let recognized = false
  for (const [id, key] of Object.entries(WINDOWS)) {
    const raw = limits?.[key]
    if (raw == null) continue
    if (typeof raw === 'object' && ('used_percentage' in raw || 'resets_at' in raw)) recognized = true
    const observation = {
      observedAt,
      resetAt: epochSecondsIso(raw.resets_at),
      usedPct: Number.isFinite(raw.used_percentage) ? raw.used_percentage : null,
    }
    const { status } = normalizeObservation(id, observation, now)
    if (status === 'usable' || status === 'expired') useful = true
    windows[id] = observation
  }
  // Limits that carry values but no window this command knows: the status-line format has
  // likely changed. Empty or gateway-only input is not drift.
  const present = limits !== null && typeof limits === 'object' && Object.values(limits).some((value) => value != null)
  return { windows: useful ? windows : {}, drift: !useful && !recognized && present }
}

// Each open session repeats the limits of its own last response, so an idle one can report an older state
// than the file already holds: a lower usage for the same reset, or a reset that has passed.
function isOlderState(current, prior, now) {
  const currentReset = Date.parse(current.resetAt)
  const priorReset = Date.parse(prior?.resetAt)
  if (!Number.isFinite(prior?.usedPct) || !Number.isFinite(currentReset) || !Number.isFinite(priorReset)) return false
  if (currentReset === priorReset) return Number.isFinite(current.usedPct) && current.usedPct < prior.usedPct
  return currentReset < priorReset && currentReset <= now
}

async function acquireLock(database) {
  // A SQLite transaction holds an OS-managed lock. A killed status-line command
  // cannot leave a permanent lock that prevents the next callback from running.
  for (let attempt = 0; ; attempt += 1) {
    try {
      database.exec('BEGIN IMMEDIATE')
      return
    } catch (error) {
      if (error.errcode !== SQLITE_BUSY || attempt >= 60) throw error
      await delay(20)
    }
  }
}

async function publish(root, path, snapshot) {
  const temporary = join(root, '.kairos-quota-' + randomUUID())
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify(snapshot) + '\n')
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function captureClaude(source, input, now = Date.now()) {
  const capturedAt = new Date(now).toISOString()
  const { windows, drift } = statusLineWindows(input, capturedAt, now)
  if (Object.keys(windows).length === 0 && !drift) return

  await mkdir(dirname(source.capturePath), { recursive: true, mode: 0o700 })
  const { root, path } = await claudeLocation(source.capturePath)
  const lockPath = path + '.lock'
  const lockFlags = constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const lock = await open(lockPath, lockFlags, 0o600)
  try {
    if (!(await lock.stat()).isFile()) throw new Error('Invalid quota capture lock')
  } finally {
    await lock.close()
  }
  const database = new DatabaseSync(lockPath)
  try {
    await acquireLock(database)
    const previous = await loadClaudeCapture(root, path)
    if (previous.reason === 'unreadable') throw new Error('Cannot read previous quota capture')
    if (previous.capturedAt && Date.parse(previous.capturedAt) >= now) return

    if (drift) {
      // Keep the last useful windows and flag the format. The next recognized callback replaces this file.
      await publish(root, path, { schemaVersion: 1, capturedAt, windows: previous.windows ?? {}, unrecognizedAt: capturedAt })
      return
    }
    for (const [id, current] of Object.entries(windows)) {
      const prior = previous.windows?.[id]
      const priorAt = Date.parse(prior?.observedAt)
      if (priorAt <= now && isOlderState(current, prior, now)) {
        windows[id] = prior
        continue
      }
      if (prior?.usedPct === current.usedPct && prior?.resetAt === current.resetAt &&
          Number.isFinite(priorAt) && priorAt <= now) {
        current.observedAt = prior.observedAt
      }
    }
    await publish(root, path, { schemaVersion: 1, capturedAt, windows })
  } finally {
    database.close()
  }
}

export async function captureMain(args, stdin, now = Date.now()) {
  const { values } = parseArgs({
    args,
    options: { config: { type: 'string' }, source: { type: 'string' } },
  })
  const presets = await loadConfig(values.config)
  const source = presets.find((preset) => preset.id === values.source && preset.kind === 'claude')
  if (!source) throw new Error('Select a configured Claude source with --source <id>.')

  const chunks = []
  let length = 0
  for await (const chunk of stdin) {
    length += Buffer.byteLength(chunk)
    if (length > MAX_INPUT_BYTES) throw new Error('Status-line input exceeded the size limit.')
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  if (length === 0) return
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  await captureClaude(source, input, now)
}

if (import.meta.main) {
  captureMain(process.argv.slice(2), process.stdin).catch(() => {
    process.stderr.write('Kairos could not capture quota data. Check --config, --source and the private capture directory.\n')
    process.exitCode = 1
  })
}
