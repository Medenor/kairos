import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOCK_NAME, acquireLock } from './lock.js'

async function dir(t) {
  const root = await mkdtemp(join(tmpdir(), 'kairos-sync-lock-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  return root
}

test('only one holder at a time, and the release frees it', async (t) => {
  const root = await dir(t)
  const release = await acquireLock(root)
  assert.equal(typeof release, 'function')
  assert.equal(await acquireLock(root), null)
  await release()
  assert.deepEqual(await readdir(root), [])
  const again = await acquireLock(root)
  assert.equal(typeof again, 'function')
  await again()
})

test('takes over a lock left by a process that is gone', async (t) => {
  const root = await dir(t)
  await writeFile(join(root, LOCK_NAME), '999999')
  const release = await acquireLock(root, { isAlive: () => false })
  assert.equal(typeof release, 'function')
  await release()
})

test('keeps a lock held by a live process and takes over one that is too old', async (t) => {
  const root = await dir(t)
  await writeFile(join(root, LOCK_NAME), String(process.pid))
  assert.equal(await acquireLock(root, { isAlive: () => true }), null)
  const old = new Date(Date.now() - 60 * 60 * 1000)
  await utimes(join(root, LOCK_NAME), old, old)
  const release = await acquireLock(root, { isAlive: () => true })
  assert.equal(typeof release, 'function')
  await release()
})
