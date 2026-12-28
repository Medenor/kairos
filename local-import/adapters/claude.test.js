import assert from 'node:assert/strict'
import { lstat, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { Readable } from 'node:stream'
import { readClaude } from './claude.js'
import { captureClaude, captureMain } from '../capture-claude.js'
import { NOW, at, claudeInput, makeFixture, resetSeconds } from './fixtures.js'

const preset = (root) => ({ id: 'test-claude', kind: 'claude', capturePath: join(root, 'quota.json') })
const read = (source, now = NOW) => readClaude(source, { now })

test('writes only subscription windows with timestamps, private mode and preserved fractional readings', async (t) => {
  const source = preset(await makeFixture(t))
  await captureClaude(source, claudeInput(0, 77.25), NOW - 1000)
  assert.deepEqual((await read(source)).windows, {
    '5h': { window: '5h', status: 'usable', usedPct: 0, observedAt: at(-1000), resetAt: at(3600000) },
    '7d': { window: '7d', status: 'usable', usedPct: 77.25, observedAt: at(-1000), resetAt: at(86400000) },
  })
  const raw = await readFile(source.capturePath, 'utf8')
  assert.doesNotMatch(raw, /private fixture|session_id|transcript_path/)
  if (process.platform !== 'win32') {
    assert.equal((await lstat(source.capturePath)).mode & 0o777, 0o600)
  }
})

test('retains unchanged timestamps, replaces missing windows in newer partial captures, ignores gateway-only input', async (t) => {
  const source = preset(await makeFixture(t))
  await captureClaude(source, claudeInput(), NOW - 5000)
  await captureClaude(source, claudeInput(10.25, 78), NOW - 4000)
  let { windows } = await read(source)
  assert.equal(windows['5h'].observedAt, at(-5000))
  assert.equal(windows['7d'].observedAt, at(-4000))

  await captureClaude(source, claudeInput(null, 78), NOW - 3000)
  const expected = await read(source)
  assert.equal(expected.windows['5h'].status, 'missing')
  assert.equal(expected.windows['7d'].observedAt, at(-4000))
  await captureClaude(source, { rate_limits: null, spend_limit: { used_percentage: 99 } }, NOW - 2000)
  assert.deepEqual(await read(source), expected)

  await captureClaude(source, claudeInput(11, null), NOW - 1000)
  windows = (await read(source)).windows
  assert.equal(windows['5h'].usedPct, 11)
  assert.equal(windows['7d'].status, 'missing')
})

test('flags a changed status-line format, keeps the last windows and recovers on the next recognized input', async (t) => {
  const source = preset(await makeFixture(t))
  const captured = async () => JSON.parse(await readFile(source.capturePath, 'utf8'))
  await captureClaude(source, claudeInput(), NOW - 5000)

  // Renamed windows and renamed fields are both drift.
  await captureClaude(source, { rate_limits: { primary: { used_percentage: 10 }, secondary: { used_percentage: 20 } } }, NOW - 4000)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'incompatible' })
  assert.equal((await captured()).windows['5h'].usedPct, 10.25)

  await captureClaude(source, claudeInput(), NOW - 3000)
  assert.equal((await read(source)).windows['5h'].status, 'usable')
  assert.equal((await captured()).unrecognizedAt, undefined)

  await captureClaude(source, { rate_limits: { five_hour: { percent: 10 }, seven_day: { percent: 20 } } }, NOW - 2000)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'incompatible' })
})

test('flags drift on a first capture and ignores input that carries no rate-limit values', async (t) => {
  const source = preset(await makeFixture(t))
  await captureClaude(source, { rate_limits: { five_hour: null, seven_day: null } }, NOW - 3000)
  await captureClaude(source, { rate_limits: {} }, NOW - 3000)
  await captureClaude(source, { rate_limits: null, spend_limit: { used_percentage: 99 } }, NOW - 3000)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'missing' })

  // A known window with an unavailable value is not drift.
  await captureClaude(source, { rate_limits: { five_hour: { used_percentage: null, resets_at: null } } }, NOW - 2500)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'missing' })

  await captureClaude(source, { rate_limits: { short: { used: 10 } } }, NOW - 2000)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'incompatible' })
})

test('does not refresh an expired unchanged window or allow a delayed callback to overwrite newer data', async (t) => {
  const source = preset(await makeFixture(t))
  await Promise.all([
    captureClaude(source, claudeInput(16, 17), NOW - 1000),
    captureClaude(source, claudeInput(46, 47), NOW - 5000),
  ])
  const { windows } = await read(source, NOW + 3600000)
  assert.equal(windows['5h'].status, 'expired')
  assert.equal(windows['5h'].observedAt, at(-1000))
  assert.equal(windows['7d'].usedPct, 17)
  await captureClaude(source, claudeInput(16, 17), NOW + 1000)
  assert.deepEqual((await read(source, NOW + 3600000)).windows, windows)
})

test('reports missing and incompatible capture data and ignores interrupted temporary files', async (t) => {
  const root = await makeFixture(t)
  const source = preset(root)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'missing' })
  await captureClaude(source, claudeInput(), NOW - 1000)
  const before = await read(source)
  await writeFile(join(root, 'quota.json.tmp-interrupted'), '{"schemaVersion":1,')
  assert.deepEqual(await read(source), before)
  await writeFile(source.capturePath, '{"schemaVersion":7}')
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'incompatible' })
  await writeFile(source.capturePath, '{"schemaVersion":1,')
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'incompatible' })
})

test('refuses symlinked snapshot files and preserves their targets', async (t) => {
  const root = await makeFixture(t)
  const outside = await makeFixture(t)
  const source = preset(root)
  const outsideFile = join(outside, 'other.json')
  await writeFile(outsideFile, 'private outside file')
  await symlink(outsideFile, source.capturePath)
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'unreadable' })
  await assert.rejects(() => captureClaude(source, claudeInput(), NOW))
  assert.equal(await readFile(outsideFile, 'utf8'), 'private outside file')
})

test('status-line entry point requires a Claude source and rejects malformed or oversized input without publishing', async (t) => {
  const root = await makeFixture(t)
  const source = preset(root)
  const file = join(root, 'presets.json')
  await writeFile(file, JSON.stringify({
    schemaVersion: 1,
    sources: [
      { id: source.id, kind: source.kind, label: 'Claude', capturePath: 'quota.json' },
      { id: 'other', kind: 'codex', label: 'Codex', codexHome: 'codex' },
    ],
  }))
  const options = ['--config', file, '--source']
  const stdin = (value) => Readable.from([Buffer.from(value)])
  await assert.rejects(() => captureMain([...options, 'other'], stdin('{}'), NOW))
  await assert.rejects(() => captureMain([...options, source.id], stdin('{broken'), NOW))
  await assert.rejects(() => captureMain([...options, source.id], stdin(' '.repeat(256 * 1024 + 1)), NOW))
  assert.deepEqual(await read(source), { scope: 'complete', reason: 'missing' })
  await captureMain([...options, source.id], stdin(JSON.stringify(claudeInput(0, 97))), NOW)
  assert.equal((await read(source)).windows['7d'].usedPct, 97)
})

test('keeps diagnostics for a window without a reset alongside a usable capture', async (t) => {
  const source = preset(await makeFixture(t))
  const input = claudeInput()
  delete input.rate_limits.seven_day.resets_at
  await captureClaude(source, input, NOW - 2000)
  assert.equal((await read(source)).windows['7d'].status, 'unknown_reset')
})

test('an idle session repeating a lower or expired state never replaces the newer one', async (t) => {
  const source = preset(await makeFixture(t))
  await captureClaude(source, claudeInput(30, 40), NOW - 5000)
  await captureClaude(source, claudeInput(5, 16), NOW - 4000)
  let { windows } = await read(source)
  assert.deepEqual([windows['5h'].usedPct, windows['5h'].observedAt], [30, at(-5000)])
  assert.deepEqual([windows['7d'].usedPct, windows['7d'].observedAt], [40, at(-5000)])

  const passed = claudeInput(90, 95)
  passed.rate_limits.five_hour.resets_at = resetSeconds(-3600000)
  await captureClaude(source, passed, NOW - 3000)
  windows = (await read(source)).windows
  assert.deepEqual([windows['5h'].status, windows['5h'].usedPct], ['usable', 30])
  assert.equal(windows['7d'].usedPct, 95)
})

test('a lower usage after a reset replaces the previous cycle', async (t) => {
  const source = preset(await makeFixture(t))
  await captureClaude(source, claudeInput(80, 90), NOW - 5000)
  const next = claudeInput(1, 2)
  next.rate_limits.five_hour.resets_at = resetSeconds(2 * 3600000)
  next.rate_limits.seven_day.resets_at = resetSeconds(8 * 86400000)
  await captureClaude(source, next, NOW - 1000)
  const { windows } = await read(source)
  assert.deepEqual([windows['5h'].usedPct, windows['7d'].usedPct], [1, 2])
})
