// The login job that runs `quota-sync run` on an interval (feature 010): a macOS LaunchAgent, plus cron and
// systemd-timer recipes printed as text for other systems. Every call to launchctl goes through an injected
// runner, so nothing here touches the real system under test. The definition holds no environment variables
// and no credential: only absolute paths and the interval.
import { execFile } from 'node:child_process'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS } from './config.js'

export const JOB_LABEL = 'local.kairos.quota-sync'

const escapeXml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function checkJob({ nodePath, scriptPath, presetsPath, intervalSeconds }) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < MIN_INTERVAL_SECONDS || intervalSeconds > MAX_INTERVAL_SECONDS) {
    throw new RangeError(`The interval must be a whole number of seconds from ${MIN_INTERVAL_SECONDS} to ${MAX_INTERVAL_SECONDS}.`)
  }
  for (const [name, path] of [['node', nodePath], ['script', scriptPath], ['presets', presetsPath]]) {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new TypeError(`The ${name} path must be absolute.`)
  }
}

export function renderPlist(job) {
  checkJob(job)
  const { nodePath, scriptPath, presetsPath, logPath, intervalSeconds } = job
  const args = [nodePath, scriptPath, 'run', '--config', presetsPath]
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${JOB_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${escapeXml(arg)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>${intervalSeconds}</integer>
  <key>ProcessType</key>
  <string>Background</string>
${logPath ? `  <key>StandardOutPath</key>
  <string>${escapeXml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logPath)}</string>
` : ''}</dict>
</plist>
`
}

const defaultRun = (command, args) => new Promise((resolve) => {
  execFile(command, args, (error, stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr })
  })
})

const defaults = () => ({
  agentsDir: join(homedir(), 'Library', 'LaunchAgents'),
  uid: process.getuid?.() ?? 0,
  platform: process.platform,
  run: defaultRun,
})

const plistFile = (agentsDir) => join(agentsDir, `${JOB_LABEL}.plist`)

/** Write the definition and load it. Returns { installed: false } on a system without launchd. */
export async function installJob(options) {
  const { agentsDir, uid, platform, run, ...job } = { ...defaults(), ...options }
  if (platform !== 'darwin') return { installed: false }
  const text = renderPlist(job)
  await mkdir(agentsDir, { recursive: true })
  const file = plistFile(agentsDir)
  await writeFile(file, text, { mode: 0o644 })
  await chmod(file, 0o644)
  // Re-enable a job a previous `stop` disabled, and replace one that is already loaded.
  await run('launchctl', ['enable', `gui/${uid}/${JOB_LABEL}`])
  await run('launchctl', ['bootout', `gui/${uid}/${JOB_LABEL}`])
  const loaded = await run('launchctl', ['bootstrap', `gui/${uid}`, file])
  if (loaded.code !== 0) throw new Error('launchctl could not load the login job.')
  return { installed: true, file }
}

// `bootout` also fails for a job that was not loaded, so only a job that is still there is a failure.
async function unload(run, uid) {
  const result = await run('launchctl', ['bootout', `gui/${uid}/${JOB_LABEL}`])
  if (result.code !== 0 && (await run('launchctl', ['print', `gui/${uid}/${JOB_LABEL}`])).code === 0) {
    throw new Error('launchctl could not unload the login job.')
  }
}

/** Unload the job and keep it from loading at the next login. Configuration and records are untouched. */
export async function stopJob(options) {
  const { uid, platform, run } = { ...defaults(), ...options }
  if (platform !== 'darwin') return { stopped: false }
  const disabled = await run('launchctl', ['disable', `gui/${uid}/${JOB_LABEL}`])
  await unload(run, uid)
  if (disabled.code !== 0) throw new Error('launchctl could not disable the login job.')
  return { stopped: true }
}

/** Unload the job and delete its definition. Safe to repeat. */
export async function removeJob(options) {
  const { agentsDir, uid, platform, run } = { ...defaults(), ...options }
  if (platform !== 'darwin') return { removed: false }
  await unload(run, uid)
  await rm(plistFile(agentsDir), { force: true })
  return { removed: true }
}

export async function isJobLoaded(options) {
  const { uid, platform, run } = { ...defaults(), ...options }
  if (platform !== 'darwin') return 'not supported on this system'
  return (await run('launchctl', ['print', `gui/${uid}/${JOB_LABEL}`])).code === 0 ? 'loaded' : 'not loaded'
}

const command = ({ nodePath, scriptPath, presetsPath }) => `${nodePath} ${scriptPath} run --config ${presetsPath}`

export function cronRecipe(job) {
  checkJob(job)
  const minutes = Math.max(1, Math.round(job.intervalSeconds / 60))
  const when = minutes >= 60 ? '0 * * * *' : `*/${minutes} * * * *`
  const note = minutes < 60 && 60 % minutes !== 0
    ? `# cron cannot run every ${minutes} minutes exactly: this restarts the count each hour.\n`
    : ''
  return `${note}${when} ${command(job)}\n`
}

export function systemdRecipe(job) {
  checkJob(job)
  return `# ~/.config/systemd/user/kairos-quota-sync.service
[Unit]
Description=Kairos automatic quota sync

[Service]
Type=oneshot
ExecStart=${command(job)}

# ~/.config/systemd/user/kairos-quota-sync.timer
[Unit]
Description=Run the Kairos quota sync on an interval

[Timer]
OnBootSec=1min
OnUnitActiveSec=${job.intervalSeconds}s

[Install]
WantedBy=timers.target
`
}
