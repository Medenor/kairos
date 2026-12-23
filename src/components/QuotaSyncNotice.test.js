// What the dashboard says when the automatic local sync has a problem or goes quiet (feature 010), rendered
// to static markup through Vite's SSR transform like the other UI evidence tests.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { dateTimeFormatter } from '../dateFormat.js'

let vite
let QuotaSyncNotice

before(async () => {
  vite = await createServer({
    configFile: new URL('../../vite.config.js', import.meta.url).pathname,
    root: new URL('../..', import.meta.url).pathname,
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  QuotaSyncNotice = (await vite.ssrLoadModule('/src/components/QuotaSyncNotice.jsx')).default
})

after(async () => {
  await vite?.close()
})

const NOW = new Date('2026-12-23T12:00:00.000Z')
const MIN = 60 * 1000
const at = (offsetMs) => new Date(NOW.getTime() + offsetMs).toISOString()
const when = (offsetMs) => dateTimeFormatter().format(new Date(NOW.getTime() + offsetMs))
const status = (kind, extra = {}) => ({
  schemaVersion: 1, kind, checkedAt: at(-MIN), lastSuccessAt: at(-MIN), lastObservedAt: at(-2 * MIN),
  heartbeatSeconds: 900, scope: 'complete', problem: null, ...extra,
})
const render = (statuses) => renderToStaticMarkup(React.createElement(QuotaSyncNotice, { statuses, now: NOW })).replaceAll('<!-- -->', '')

test('a problem names the source, the cause and the last time it worked', () => {
  const html = render({
    codex: status('codex', { problem: { reason: 'incompatible', since: at(-10 * MIN) }, lastSuccessAt: at(-3 * 60 * MIN) }),
  })
  assert.match(html, /Codex sync/)
  assert.match(html, /format is not recognized/)
  assert.match(html, /update Kairos/)
  assert.ok(html.includes(`last worked ${when(-3 * 60 * MIN)}`), html)
  assert.doesNotMatch(html, /Claude Code sync/)
})

test('each cause has its own message', () => {
  const text = (reason) => render({ claude: status('claude', { problem: { reason, since: at(-MIN) } }) })
  assert.match(text('missing'), /not found/)
  assert.match(text('unreadable'), /could not be read/)
  assert.match(text('no_snapshot'), /no quota reading/i)
  assert.match(text('scan_limited'), /limit/)
  assert.match(text('backend_unreachable'), /could not reach/)
  assert.match(text('backend_rejected'), /refused/)
  assert.match(text('mapping_broken'), /setup/)
  assert.match(text('mapping_broken'), /Claude Code sync/)
})

test('a broken mapping names the affected window', () => {
  const html = render({ codex: status('codex', { problem: { reason: 'mapping_broken', since: at(-MIN), windows: ['7d'] } }) })
  assert.match(html, /Affected: 7-day window\./)
})

test('a problem on a source that never worked says so', () => {
  const html = render({ codex: status('codex', { lastSuccessAt: null, problem: { reason: 'missing', since: at(-MIN) } }) })
  assert.match(html, /has not worked yet/)
})

test('a status older than three heartbeat periods reads as not reporting since', () => {
  const html = render({ codex: status('codex', { checkedAt: at(-46 * MIN) }) })
  assert.ok(html.includes(`not reporting since ${when(-46 * MIN)}`), html)
  assert.match(html, /out of date/)
})

test('silent wins over a problem that may be out of date', () => {
  const html = render({
    codex: status('codex', { checkedAt: at(-3 * 60 * MIN), problem: { reason: 'incompatible', since: at(-4 * 60 * MIN) } }),
  })
  assert.match(html, /not reporting since/)
  assert.doesNotMatch(html, /format is not recognized/)
})

test('a healthy source, an invalid status and no status at all show nothing', () => {
  assert.equal(render({ codex: status('codex'), claude: status('claude') }), '')
  assert.equal(render({ codex: { nonsense: true }, claude: status('codex') }), '')
  assert.equal(render({}), '')
  assert.equal(render(undefined), '')
})

test('two sources with trouble get one notice with both', () => {
  const html = render({
    codex: status('codex', { problem: { reason: 'missing', since: at(-MIN) } }),
    claude: status('claude', { checkedAt: at(-50 * MIN) }),
  })
  assert.match(html, /Codex sync/)
  assert.match(html, /Claude Code sync/)
  assert.equal(html.match(/<section/g).length, 1)
})

test('names each Orca source and explains its file or account problem', () => {
  const html = render({
    'orca-claude': status('orca-claude', { problem: { reason: 'incompatible', since: at(-MIN) }, lastSuccessAt: at(-25 * MIN) }),
    'orca-codex': status('orca-codex', { problem: { reason: 'no_snapshot', since: at(-MIN) }, lastSuccessAt: null }),
  })
  assert.match(html, /Orca Claude sync.*format.*readings file/)
  assert.match(html, /Orca Codex sync.*selected Orca account/)
  assert.ok(html.includes(when(-25 * MIN)))
})
