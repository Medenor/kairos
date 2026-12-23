import assert from 'node:assert/strict'
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { readCodex } from './codex.js'
import { NOW, at, makeFixture, quota, resetSeconds, rollout, writeRollout } from './fixtures.js'

const read = (root, options) => readCodex({ codexHome: root }, { now: NOW, ...options })
const line = (value) => value + '\n'

test('selects by observation time across resumed rollouts and never backfills another window', async (t) => {
  const root = await makeFixture(t)
  const olderFile = await writeRollout(root, 'older-dir', [
    rollout({ timestamp: at(-1000), primary: quota(300, 0), secondary: null }),
    rollout({ timestamp: at(-4000), primary: quota(300, 44), secondary: quota(10080, 55) }),
  ].join('\n') + '\n', '01')
  const newerFile = await writeRollout(root, 'newer-dir', line(rollout({ timestamp: at(-2000) })))
  await utimes(olderFile, new Date(NOW - 10000), new Date(NOW - 10000))
  await utimes(newerFile, new Date(NOW), new Date(NOW))

  const result = await read(root)
  assert.deepEqual(result, {
    scope: 'complete',
    windows: {
      '5h': { window: '5h', status: 'usable', usedPct: 0, observedAt: at(-1000), resetAt: at(3600000) },
      '7d': { window: '7d', status: 'missing' },
    },
  })
})

test('filters alternate buckets, unknown durations, malformed lines and incomplete trailing writes', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'legacy', [
    '{"partial":',
    rollout({ bucket: 'other', timestamp: at(), primary: quota(300, 81) }),
    rollout({ timestamp: at(-20000), primary: quota(30, 70), secondary: quota(null, 40) }),
    '{"type":"event_msg","payload":{"type":"token_count","rate_limits":null}}',
    rollout({ bucket: null, timestamp: at(-10000), primary: null, secondary: quota(10080, 30.75) }),
    rollout({ timestamp: at(), primary: quota(300, 65) }),
  ].join('\n'))
  const { windows } = await read(root)
  assert.equal(windows['5h'].status, 'missing')
  assert.equal(windows['7d'].usedPct, 30.75)
})

test('shows newest matching diagnostics with known times when no reading is usable', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'diagnostics', [
    rollout({ timestamp: at(-6 * 3600000), primary: quota(300, 12), secondary: quota(10080, 50, resetSeconds(-1_000)) }),
    rollout({ timestamp: at(-7 * 3600000), primary: quota(300, 17), secondary: null }),
  ].join('\n') + '\n')
  const { windows } = await read(root)
  assert.deepEqual(windows, {
    '5h': { window: '5h', status: 'stale', observedAt: at(-6 * 3600000), resetAt: at(3600000) },
    '7d': { window: '7d', status: 'expired', observedAt: at(-6 * 3600000), resetAt: at(-1000) },
  })
})

test('retains the other window diagnostics from a mixed eligible event', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'mixed', [
    rollout({ timestamp: at(-2000) }),
    rollout({ primary: quota(300, 25.1), secondary: quota(10080, 50, resetSeconds(0)) }),
    rollout({ timestamp: at(), primary: quota(300, 101), secondary: quota(10080, -1) }),
  ].join('\n') + '\n')
  const { windows } = await read(root)
  assert.equal(windows['5h'].usedPct, 25.1)
  assert.equal(windows['7d'].status, 'expired')
  assert.equal(windows['7d'].resetAt, at())
})

test('reports invalid observation times and percentages without returning invalid values', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'bad', line(rollout({ timestamp: 'broken', primary: quota(300, 101), secondary: quota(10080, 20, null) })))
  const { windows } = await read(root)
  assert.deepEqual(windows, {
    '5h': { window: '5h', status: 'invalid', resetAt: at(3600000) },
    '7d': { window: '7d', status: 'invalid' },
  })
})

test('rejects symlinked descendants and scans later usable lines after discarding an oversized line', async (t) => {
  const root = await makeFixture(t)
  const outside = await makeFixture(t)
  const linked = await writeRollout(outside, 'outside', line(rollout({ timestamp: at(), primary: quota(300, 99) })))
  const file = await writeRollout(root, 'visible', ' '.repeat(256 * 1024 + 5) + '\n' + line(rollout()))
  await symlink(linked, join(file, '..', 'rollout-link.jsonl'))
  await symlink(join(outside, 'sessions/2026/12/23'), join(file, '../..', '22'))
  const result = await read(root)
  assert.equal(result.scope, 'limited')
  assert.equal(result.windows['5h'].usedPct, 21.5)
})

test('marks file and byte ceilings as limited and respects deterministic scan ordering', async (t) => {
  const root = await makeFixture(t)
  const first = await writeRollout(root, '00-recent', line(rollout()))
  await utimes(first, new Date(NOW + 1000), new Date(NOW + 1000))
  await Promise.all(Array.from({ length: 64 }, async (_, index) => {
    const path = await writeRollout(root, 'other-' + index, '')
    await utimes(path, new Date(NOW), new Date(NOW))
  }))
  const fileCapped = await read(root, { monotonic: () => 0 })
  assert.equal(fileCapped.scope, 'limited')
  assert.equal(fileCapped.windows['5h'].usedPct, 21.5)

  await writeFile(first, line(rollout()) + 'X'.repeat(16 * 1024 * 1024) + '\n' + line(rollout({ timestamp: at(), primary: quota(300, 98) })))
  await utimes(first, new Date(NOW + 1000), new Date(NOW + 1000))
  const byteCapped = await read(root, { monotonic: () => 0 })
  assert.equal(byteCapped.scope, 'limited')
  assert.equal(byteCapped.windows['5h'].usedPct, 98)
})

test('reads the end of a rollout that exceeds the remaining byte budget', async (t) => {
  const root = await makeFixture(t)
  const filler = ('x'.repeat(1023) + '\n').repeat(16 * 1024)
  const newest = line(rollout({ timestamp: at(), primary: quota(300, 90) }))
  const file = await writeRollout(root, 'long', line(rollout({ timestamp: at(-3600000), primary: quota(300, 10) })) + filler + newest)
  await utimes(file, new Date(NOW), new Date(NOW))
  const smaller = await writeRollout(root, 'earlier', line(rollout({ timestamp: at(1), primary: quota(300, 5) })) + filler.slice(0, 1024 * 1024))
  await utimes(smaller, new Date(NOW + 1000), new Date(NOW + 1000))

  // The file read first leaves less than the long file's size in the budget.
  const result = await readCodex({ codexHome: root }, { now: NOW + 2, monotonic: () => 0 })
  assert.equal(result.scope, 'limited')
  assert.equal(result.windows['5h'].usedPct, 5)
  await writeFile(smaller, filler.slice(0, 1024 * 1024))
  await utimes(smaller, new Date(NOW + 1000), new Date(NOW + 1000))
  assert.equal((await read(root, { monotonic: () => 0 })).windows['5h'].usedPct, 90)
})

test('marks entry and time ceilings as limited, and honors cancellation', async (t) => {
  const root = await makeFixture(t)
  const sessions = join(root, 'sessions')
  await mkdir(sessions)
  for (let start = 0; start < 10001; start += 128) {
    await Promise.all(Array.from({ length: Math.min(128, 10001 - start) },
      (_, i) => writeFile(join(sessions, 'ignored-' + (start + i)), '')))
  }
  assert.deepEqual(await read(root, { monotonic: () => 0 }), { scope: 'limited', reason: 'scan_limited' })
  let call = 0
  assert.deepEqual(await read(root, { monotonic: () => call++ === 0 ? 0 : 2000 }), { scope: 'limited', reason: 'scan_limited' })
  await assert.rejects(() => read(root, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('still reads the rollouts found when the entry ceiling stops the directory walk', async (t) => {
  const root = await makeFixture(t)
  const content = line(rollout({ timestamp: at(), primary: quota(300, 42) }))
  // Every file is a valid rollout, so whichever ones the capped walk reaches are readable.
  for (let start = 0; start < 10001; start += 128) {
    await Promise.all(Array.from({ length: Math.min(128, 10001 - start) },
      (_, i) => writeRollout(root, 'many-' + (start + i), content)))
  }
  const result = await read(root, { monotonic: () => 0 })
  assert.equal(result.scope, 'limited')
  assert.equal(result.windows['5h'].usedPct, 42)
})

test('reports an incompatible format when rate-limit records exist but none has a known shape', async (t) => {
  const root = await makeFixture(t)
  const renamed = (payload) => JSON.stringify({ timestamp: at(), type: 'event_msg', payload })
  await writeRollout(root, 'drift', [
    // Duration key renamed inside the known container.
    rollout({ primary: { window_mins: 300, used_percent: 40, resets_at: resetSeconds() }, secondary: null }),
    // Container renamed.
    renamed({ type: 'token_count', rate_limits: { limit_id: 'codex', short: quota(300, 40), long: quota(10080, 60) } }),
    // Event type renamed.
    renamed({ type: 'usage_update', rate_limits: { limit_id: 'codex', primary: quota(300, 40) } }),
  ].join('\n') + '\n')
  assert.deepEqual(await read(root), { scope: 'complete', reason: 'incompatible' })
})

test('does not report drift for records that legitimately carry no quota window', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'quiet', [
    rollout({ bucket: 'other', primary: quota(300, 81) }),
    rollout({ primary: null, secondary: null }),
    JSON.stringify({ timestamp: at(), type: 'event_msg', payload: { type: 'token_count', rate_limits: null } }),
    JSON.stringify({ timestamp: at(), type: 'event_msg', payload: { type: 'agent_message', message: 'hello' } }),
  ].join('\n') + '\n')
  assert.deepEqual(await read(root), { scope: 'complete', reason: 'no_snapshot' })
})

test('prefers a recognized reading over unrecognized records', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'mixed', [
    rollout({ timestamp: at(-1000), primary: quota(300, 33), secondary: null }),
    rollout({ primary: { window_mins: 300, used_percent: 40 }, secondary: null }),
  ].join('\n') + '\n')
  assert.equal((await read(root)).windows['5h'].usedPct, 33)
})

test('distinguishes missing sessions from an empty completed scan', async (t) => {
  const root = await makeFixture(t)
  assert.deepEqual(await read(root), { scope: 'complete', reason: 'missing' })
  await mkdir(join(root, 'sessions'))
  assert.deepEqual(await read(root), { scope: 'complete', reason: 'no_snapshot' })
})

test('breaks equal valid timestamps by path and later line offset, and invalid ones by earliest path and offset', async (t) => {
  const valid = await makeFixture(t)
  const first = await writeRollout(valid, 'a', line(rollout({ primary: quota(300, 11) })) + line(rollout({ primary: quota(300, 22) })))
  const second = await writeRollout(valid, 'z', line(rollout({ primary: quota(300, 33) })))
  await utimes(first, new Date(NOW - 1000), new Date(NOW - 1000))
  await utimes(second, new Date(NOW), new Date(NOW))
  assert.equal((await read(valid)).windows['5h'].usedPct, 22)

  await writeFile(first, line(rollout({ timestamp: 'bad', primary: quota(300, 11), secondary: null })) +
    line(rollout({ timestamp: 'bad', primary: null, secondary: quota(10080, 22) })))
  await writeFile(second, line(rollout({ timestamp: 'bad', primary: null, secondary: quota(10080, 33) })))
  const { windows } = await read(valid)
  assert.equal(windows['5h'].status, 'invalid')
  assert.equal(windows['7d'].status, 'missing')
})

test('an unrecognized record newer than every recognized reading is a format change, even with older sessions on disk', async (t) => {
  const root = await makeFixture(t)
  const older = await writeRollout(root, 'older', line(rollout({ timestamp: at(-86400000) })), '22')
  await utimes(older, new Date(NOW - 86400000), new Date(NOW - 86400000))
  const changed = rollout({ timestamp: at(-1000), primary: { window_mins: 300, used_percent: 40 }, secondary: null })
  await writeRollout(root, 'changed', line(changed))
  assert.deepEqual(await read(root), { scope: 'complete', reason: 'incompatible' })
})

test('a recognized reading newer than an unrecognized record clears the format change', async (t) => {
  const root = await makeFixture(t)
  await writeRollout(root, 'recovered', [
    rollout({ timestamp: at(-5000), primary: { window_mins: 300, used_percent: 40 }, secondary: null }),
    rollout({ timestamp: at(-1000), primary: quota(300, 33), secondary: null }),
  ].join('\n') + '\n')
  assert.equal((await read(root)).windows['5h'].usedPct, 33)
})
