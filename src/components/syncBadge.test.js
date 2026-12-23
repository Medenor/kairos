// UI evidence for feature 010 without a browser: the real ServiceCard is rendered to static markup through
// Vite's SSR transform (like providers.ui.integration.test.js). It shows what the dashboard says about a
// quota whose newest reading came from the automatic local sync.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { toRuntimeServices } from '../providers/runtime.js'
import { sampleCatalogue, WEEKLY_ID, WEEKLY_Q_SESSION, WEEKLY_Q_WEEK } from '../providers/fixtures/sampleProviders.js'
import { quotaResetKey, quotaTimeKey } from '../utils.js'

let vite
let ServiceCard

before(async () => {
  vite = await createServer({
    configFile: new URL('../../vite.config.js', import.meta.url).pathname,
    root: new URL('../..', import.meta.url).pathname,
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  ServiceCard = (await vite.ssrLoadModule('/src/components/ServiceCard.jsx')).default
})

after(async () => {
  await vite?.close()
})

const NOW = new Date('2026-12-23T12:00:00.000Z')
const MIN = 60 * 1000
const at = (offsetMs) => new Date(NOW.getTime() + offsetMs).toISOString()
const [svc] = toRuntimeServices(sampleCatalogue()).filter(({ id }) => id === WEEKLY_ID)
const row = (quotaId, readAt, source, value = 40) => ({
  id: `quota-reading:r-${quotaId}-${Date.parse(readAt)}`, providerId: WEEKLY_ID, quotaId,
  label: 'Quota', type: 'consumed_pct', currency: null, value, readAt, resetAt: at(3600000), ...(source && { source }),
})
const live = (stamp, quotaId = WEEKLY_Q_WEEK) => ({
  [quotaId]: 40, [quotaTimeKey(quotaId)]: stamp, [quotaResetKey(quotaId)]: at(3600000),
})
const render = (quotaState, readings, now = NOW) => renderToStaticMarkup(
  React.createElement(ServiceCard, { svc, quotaState, readings, now, onUpdate() {} }),
).replaceAll('<!-- -->', '')

test('a quota whose newest reading came from Codex shows its source and age', () => {
  const html = render(live(at(-4 * MIN)), [row(WEEKLY_Q_WEEK, at(-4 * MIN), 'codex')])
  assert.match(html, /From Codex/)
  assert.match(html, /updated 4 min ago/)
  assert.doesNotMatch(html, /From Claude Code/)
  assert.match(render(live(at(-4 * MIN)), [row(WEEKLY_Q_WEEK, at(-4 * MIN), 'claude')]), /From Claude Code/)
})

test('a manual reading shows no source', () => {
  const html = render(live(at(-4 * MIN)), [row(WEEKLY_Q_WEEK, at(-4 * MIN))])
  assert.doesNotMatch(html, /From (Codex|Claude Code)/)
  assert.match(html, /updated 4 min ago/)
})

test('a manual entry newer than a synced one removes the source, even before its row arrives', () => {
  const synced = row(WEEKLY_Q_WEEK, at(-30 * MIN), 'codex')
  assert.doesNotMatch(render(live(at(-MIN)), [synced, row(WEEKLY_Q_WEEK, at(-MIN))]), /From Codex/)
  assert.doesNotMatch(render(live(at(-MIN)), [synced]), /From Codex/)
})

test('only the quota that was synced carries the source', () => {
  const html = render({ ...live(at(-4 * MIN)), ...live(at(-9 * MIN), WEEKLY_Q_SESSION) }, [row(WEEKLY_Q_WEEK, at(-4 * MIN), 'codex')])
  assert.equal(html.match(/From Codex/g).length, 2) // the card shows it once while collapsed and once opened
  assert.equal(html.match(/updated 9 min ago/g).length >= 1, true)
})

test('a synced value that passed the freshness limit reads as old', () => {
  const html = render(live(at(-13 * 60 * MIN)), [row(WEEKLY_Q_WEEK, at(-13 * 60 * MIN), 'codex')])
  assert.match(html, /From Codex/)
  assert.match(html, /updated 13 h ago/)
})

test('without any sync the card renders as before', () => {
  const html = render(live(at(-4 * MIN)), [])
  assert.doesNotMatch(html, /From (Codex|Claude Code)/)
  assert.equal(render(live(at(-4 * MIN)), undefined), html)
})
