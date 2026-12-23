import test from 'node:test'
import assert from 'node:assert/strict'
import { realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createReader } from '../read.js'
import { NOW, at, makeFixture, orcaPoint, orcaReadings, orcaSeries } from './fixtures.js'

async function fixture(t) {
  const root = await realpath(await makeFixture(t))
  const readingsPath = join(root, 'readings.json')
  const read = (kind = 'orca-claude', account = 'example', path = readingsPath) =>
    createReader([{ id: 'orca', kind, account, readingsPath: path }], { now: () => NOW })
      .read('orca', AbortSignal.timeout(5000))
  const write = (value) => writeFile(readingsPath, JSON.stringify(value))
  await write(orcaReadings())
  return { root, readingsPath, read, write }
}

test('reads exact Orca namespaces and selects the newest observation per window', async (t) => {
  const { read, write } = await fixture(t)
  const claude = await read()
  assert.deepEqual(claude.windows['5h'], { window: '5h', status: 'usable', usedPct: 12, observedAt: at(-3000), resetAt: at(3600000) })
  assert.equal(claude.windows['7d'].observedAt, at(-6000))
  assert.equal((await read('orca-claude', 'default')).windows['5h'].usedPct, 99)
  assert.equal((await read('orca-claude', 'default')).windows['7d'].status, 'missing')
  const codex = await read('orca-codex', 'default')
  assert.equal(codex.windows['5h'].usedPct, 21.5)
  assert.equal(codex.windows['7d'].resetAt, at(86400000))
  assert.equal((await read('orca-codex', 'example')).reason, 'no_snapshot')

  await write(orcaReadings({ 'local|claude|example|session': orcaSeries(300, orcaPoint(45, -1000, null)) }))
  assert.equal((await read()).windows['5h'].status, 'unknown_reset')
  await write(orcaReadings({ 'local|claude|example|session': orcaSeries(300, orcaPoint(101)) }))
  assert.equal((await read()).windows['5h'].status, 'invalid')
})

test('diagnoses incompatible formats, missing paths, unsafe files and bounded reads', async (t) => {
  const { read, write, root, readingsPath } = await fixture(t)
  for (const payload of [
    { ...orcaReadings(), version: 2 },
    { version: 1, series: [] },
    orcaReadings({ 'local|claude|example|session': orcaSeries(10080, orcaPoint(17)) }),
    orcaReadings({ 'local|claude|example|weekly': orcaSeries(10080, ['bad', 20, null]) }),
  ]) {
    await write(payload)
    assert.equal((await read()).reason, 'incompatible')
  }
  await writeFile(readingsPath, '{invalid')
  assert.equal((await read()).reason, 'incompatible')
  await writeFile(readingsPath, ' '.repeat(2 * 1024 * 1024 + 1))
  const limited = await read()
  assert.deepEqual([limited.scope, limited.reason], ['limited', 'scan_limited'])
  assert.equal((await read('orca-claude', 'example', join(root, 'gone'))).reason, 'missing')
  const link = join(root, 'link')
  await symlink(readingsPath, link)
  assert.equal((await read('orca-claude', 'example', link)).reason, 'unreadable')
  assert.equal((await read('orca-claude', 'example', root)).reason, 'unreadable')
})
