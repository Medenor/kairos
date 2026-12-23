import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  JOB_LABEL, cronRecipe, installJob, isJobLoaded, removeJob, renderPlist, stopJob, systemdRecipe,
} from './schedule.js'

const job = (extra = {}) => ({
  nodePath: '/opt/node/bin/node',
  scriptPath: '/opt/kairos/local-import/sync/cli.js',
  presetsPath: '/Users/example/kairos-presets/presets.json',
  logPath: '/Users/example/kairos-presets/quota-sync.log',
  intervalSeconds: 300,
  ...extra,
})

async function agents(t) {
  const dir = await mkdtemp(join(tmpdir(), 'kairos-sync-agents-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  return dir
}

// A runner that records each call and answers from a script of exit codes.
const recorder = (codes = {}) => {
  const calls = []
  const run = async (command, args) => {
    calls.push([command, ...args])
    return { code: codes[args[0]] ?? 0, stdout: '', stderr: '' }
  }
  return { calls, run }
}

test('the property list has the label, runs at load, repeats on the interval and names absolute paths', () => {
  const plist = renderPlist(job())
  assert.match(plist, /<key>Label<\/key>\s*<string>local\.kairos\.quota-sync<\/string>/)
  assert.equal(JOB_LABEL, 'local.kairos.quota-sync')
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/)
  assert.match(plist, /<key>StartInterval<\/key>\s*<integer>300<\/integer>/)
  assert.match(plist, /<string>\/opt\/node\/bin\/node<\/string>\s*<string>\/opt\/kairos\/local-import\/sync\/cli\.js<\/string>\s*<string>run<\/string>\s*<string>--config<\/string>\s*<string>\/Users\/example\/kairos-presets\/presets\.json<\/string>/)
  assert.doesNotMatch(plist, /EnvironmentVariables|TOKEN|SECRET|PASSWORD|KEY</i)
  assert.match(renderPlist(job({ intervalSeconds: 900 })), /<integer>900<\/integer>/)
})

test('values are escaped and an out-of-range interval or relative path is refused', () => {
  assert.match(renderPlist(job({ presetsPath: '/Users/a&b/<x>/presets.json' })), /\/Users\/a&amp;b\/&lt;x&gt;\/presets\.json/)
  for (const intervalSeconds of [59, 3601, 300.5, '300', undefined]) {
    assert.throws(() => renderPlist(job({ intervalSeconds })), /interval/i)
  }
  assert.throws(() => renderPlist(job({ nodePath: 'node' })), /absolute/i)
  assert.throws(() => renderPlist(job({ scriptPath: 'cli.js' })), /absolute/i)
  assert.throws(() => renderPlist(job({ presetsPath: 'presets.json' })), /absolute/i)
  assert.equal(renderPlist(job({ intervalSeconds: 60 })).includes('<integer>60</integer>'), true)
  assert.equal(renderPlist(job({ intervalSeconds: 3600 })).includes('<integer>3600</integer>'), true)
})

test('install writes the definition and loads it through launchctl only', async (t) => {
  const dir = await agents(t)
  const { calls, run } = recorder()
  const result = await installJob({ ...job(), agentsDir: dir, uid: 501, platform: 'darwin', run })
  assert.equal(result.installed, true)
  const file = join(dir, `${JOB_LABEL}.plist`)
  assert.equal(await readFile(file, 'utf8'), renderPlist(job()))
  assert.equal((await stat(file)).mode & 0o777, 0o644)
  assert.deepEqual(calls, [
    ['launchctl', 'enable', `gui/501/${JOB_LABEL}`],
    ['launchctl', 'bootout', `gui/501/${JOB_LABEL}`],
    ['launchctl', 'bootstrap', 'gui/501', file],
  ])
})

test('install replaces a job that is already loaded and reports a launchctl failure', async (t) => {
  const dir = await agents(t)
  const first = recorder({ bootout: 3 })
  assert.equal((await installJob({ ...job(), agentsDir: dir, uid: 501, platform: 'darwin', run: first.run })).installed, true)
  const failing = recorder({ bootstrap: 5 })
  await assert.rejects(
    () => installJob({ ...job(), agentsDir: dir, uid: 501, platform: 'darwin', run: failing.run }),
    /could not load the login job/i,
  )
})

test('stop unloads and disables it, remove also deletes the definition', async (t) => {
  const dir = await agents(t)
  const install = recorder()
  await installJob({ ...job(), agentsDir: dir, uid: 501, platform: 'darwin', run: install.run })
  const file = join(dir, `${JOB_LABEL}.plist`)

  const stop = recorder()
  await stopJob({ agentsDir: dir, uid: 501, platform: 'darwin', run: stop.run })
  assert.deepEqual(stop.calls, [
    ['launchctl', 'disable', `gui/501/${JOB_LABEL}`],
    ['launchctl', 'bootout', `gui/501/${JOB_LABEL}`],
  ])
  assert.equal((await stat(file)).isFile(), true)

  const remove = recorder()
  await removeJob({ agentsDir: dir, uid: 501, platform: 'darwin', run: remove.run })
  assert.deepEqual(remove.calls, [['launchctl', 'bootout', `gui/501/${JOB_LABEL}`]])
  await assert.rejects(() => stat(file))
  // Removing again is harmless.
  await removeJob({ agentsDir: dir, uid: 501, platform: 'darwin', run: recorder().run })
})

test('the job state comes from launchctl and other systems get no job', async () => {
  assert.equal(await isJobLoaded({ uid: 501, platform: 'darwin', run: recorder().run }), 'loaded')
  assert.equal(await isJobLoaded({ uid: 501, platform: 'darwin', run: recorder({ print: 113 }).run }), 'not loaded')
  const calls = recorder()
  assert.equal(await isJobLoaded({ uid: 501, platform: 'linux', run: calls.run }), 'not supported on this system')
  assert.deepEqual(calls.calls, [])
  const linux = await installJob({ ...job(), agentsDir: '/nowhere', uid: 501, platform: 'linux', run: calls.run })
  assert.equal(linux.installed, false)
  assert.deepEqual(calls.calls, [])
})

test('the cron and systemd recipes use the same command and interval', () => {
  const cron = cronRecipe(job())
  assert.match(cron, /^\*\/5 \* \* \* \* \/opt\/node\/bin\/node \/opt\/kairos\/local-import\/sync\/cli\.js run --config \/Users\/example\/kairos-presets\/presets\.json/m)
  assert.match(cronRecipe(job({ intervalSeconds: 3600 })), /^0 \* \* \* \* /m)
  assert.match(cronRecipe(job({ intervalSeconds: 420 })), /every 7 minutes/i)
  const unit = systemdRecipe(job())
  assert.match(unit, /\[Service\][\s\S]*ExecStart=\/opt\/node\/bin\/node \/opt\/kairos\/local-import\/sync\/cli\.js run --config \/Users\/example\/kairos-presets\/presets\.json/)
  assert.match(unit, /\[Timer\][\s\S]*OnBootSec=1min[\s\S]*OnUnitActiveSec=300s/)
  assert.match(unit, /WantedBy=timers\.target/)
  assert.doesNotMatch(cron + unit, /TOKEN|SECRET|PASSWORD/i)
})
