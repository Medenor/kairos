// Advisory lock so two local runs never overlap (feature 010). A lock file is created exclusively; one
// left by a dead process, or older than `staleMs`, is taken over once.
import { open, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const LOCK_NAME = 'quota-sync.lock'
export const STALE_MS = 10 * 60 * 1000

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

async function isStale(path, { now, staleMs, isAlive }) {
  try {
    const { mtimeMs } = await stat(path)
    if (now() - mtimeMs > staleMs) return true
    const pid = Number.parseInt(await readFile(path, 'utf8'), 10)
    return !isAlive(pid)
  } catch {
    // Gone between the check and the read: the next attempt will tell.
    return true
  }
}

/** Returns a release function, or null when another live run holds the lock. */
export async function acquireLock(directory, { now = Date.now, staleMs = STALE_MS, isAlive = alive, pid = process.pid } = {}) {
  const path = join(directory, LOCK_NAME)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, 'wx', 0o600)
      await handle.writeFile(String(pid))
      await handle.close()
      return () => rm(path, { force: true })
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      if (!(await isStale(path, { now, staleMs, isAlive }))) return null
      await rm(path, { force: true })
    }
  }
  return null
}
