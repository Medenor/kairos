import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { claudeInput } from '../../local-import/adapters/fixtures.js'
import { quotaResetKey, quotaTimeKey } from '../../src/utils.js'
import { makeLocalImport, quotaWorkspace } from './local-import.testkit.js'

test('Claude CLI capture flows through the authorized host and saves a single eligible window', async (t) => {
  const host = await makeLocalImport(t, {
    id: 'source', label: 'Synthetic Claude', kind: 'claude', capturePath: 'claude/quota.json',
  })
  // The host and fixtures use a fixed clock; set only the test child's clock for this real CLI invocation.
  const input = JSON.stringify(claudeInput(8.125, null))
  const child = spawn(process.execPath, [
    '--import', 'data:text/javascript,Date.now=()=>Date.parse("2026-12-23T11:59:59Z")',
    'local-import/capture-claude.js', '--config', host.configPath, '--source', host.source.id,
  ], { stdio: ['pipe', 'pipe', 'pipe'] })
  const stdout = []
  const stderr = []
  child.stdout.on('data', chunk => stdout.push(chunk))
  child.stderr.on('data', chunk => stderr.push(chunk))
  child.stdin.end(input)
  const [code] = await once(child, 'close')
  assert.equal(code, 0, Buffer.concat(stderr).toString())
  assert.equal(stdout.length, 0)

  const { workspace, draft, save } = quotaWorkspace(host.source)
  const snapshot = await host.read()
  assert.equal(snapshot.windows['7d'].status, 'missing')
  const { next, accepted } = save(workspace, draft(snapshot))
  assert.equal(accepted.length, 1)
  assert.equal(next.state.p_primary.q_short, 8.125)
  assert.equal(next.state.p_primary[quotaResetKey('q_short')], snapshot.windows['5h'].resetAt)
  assert.equal(next.state.p_primary[quotaTimeKey('q_short')], snapshot.windows['5h'].observedAt)
  assert.equal(next.state.p_primary.q_week, workspace.state.p_primary.q_week)
  assert.equal(next.state.p_primary[quotaResetKey('q_week')], workspace.state.p_primary[quotaResetKey('q_week')])
  assert.equal(next.state.p_primary[quotaTimeKey('q_week')], workspace.state.p_primary[quotaTimeKey('q_week')])
  assert.equal(next.readings.length, 1)
})
