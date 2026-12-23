// UI evidence for feature 007 without a browser: the real components are rendered to static markup through Vite's SSR
// transform (like weekly-history.integration.test.js). Interactions are covered by the reducers and the draft helper
// tests; this checks what the user sees in each state of the walkthrough (quickstart section 2).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { toRuntimeServices } from './providers/runtime.js'
import { sampleCatalogue, sampleServices, sampleState, WEEKLY_ID } from './providers/fixtures/sampleProviders.js'
import { draftFromProvider } from './components/providerDraft.js'
import { dateTimeFormatter } from './dateFormat.js'

let vite
let ProviderManager
let ProviderForm
let RecoBox
let DeleteProviderDialog
let EmptyState

before(async () => {
  vite = await createServer({
    configFile: new URL('../vite.config.js', import.meta.url).pathname,
    root: new URL('..', import.meta.url).pathname,
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  ProviderManager = (await vite.ssrLoadModule('/src/components/ProviderManager.jsx')).default
  ProviderForm = (await vite.ssrLoadModule('/src/components/ProviderForm.jsx')).default
  RecoBox = (await vite.ssrLoadModule('/src/components/RecoBox.jsx')).default
  DeleteProviderDialog = (await vite.ssrLoadModule('/src/components/DeleteProviderDialog.jsx')).default
  EmptyState = (await vite.ssrLoadModule('/src/components/EmptyState.jsx')).default
})

after(async () => {
  await vite?.close()
})

const NOW = new Date(2026, 2, 4, 12)
const h = (Component, props) => renderToStaticMarkup(React.createElement(Component, props))
const plain = (markup) => markup.replaceAll('<!-- -->', '')
const manager = (over = {}) => {
  const catalogue = sampleCatalogue()
  return h(ProviderManager, {
    providers: toRuntimeServices(catalogue), stored: catalogue.providers, state: sampleState(), runs: [], now: NOW,
    onUpdateQuota() {}, onConfirmQuotas() {}, onAdd() {}, onUpdate() {}, onDelete() {}, onDuplicate() {}, onReorder() {}, ...over,
  })
}

test('no provider: an explanatory empty state invites a first provider and no card is shown (US1-1)', () => {
  const markup = manager({ providers: [], stored: {}, state: {} })
  assert.match(markup, /Start tracking your quotas/)
  assert.match(markup, /Add your first provider/)
  assert.doesNotMatch(markup, /Alpha Weekly|Beta Monthly|Claude|ChatGPT|Copilot|OpenRouter|Kilocode/)
  assert.match(h(EmptyState, { onAdd() {} }), /enter its latest reading/)
})

test('declared providers are shown as cards with Edit, Duplicate, Move and Delete actions and no former provider appears', () => {
  const markup = manager()
  for (const name of ['Alpha Weekly', 'Beta Monthly', 'Gamma Credits']) assert.match(markup, new RegExp(name))
  for (const label of ['Edit', 'Duplicate', 'Move up', 'Move down', 'Delete']) assert.match(markup, new RegExp(`>${label}<`))
  assert.ok(markup.indexOf('>Add provider<') < markup.indexOf('Alpha Weekly'))
  assert.match(markup, /20\.00€\/mo/)
  assert.match(markup, /Weekly reset/)
  assert.match(markup, /Monthly reset/)
  assert.match(markup, /No scheduled reset/)
  assert.doesNotMatch(markup, /Claude|ChatGPT|Copilot|OpenRouter|Kilocode/)
})

test('quota cards show named decimal inputs with units and no step buttons', () => {
  const markup = manager()
  assert.match(markup, /inputMode="decimal"/)
  assert.match(markup, /aria-label="[^"]*, % used"/)
  assert.match(markup, /aria-label="[^"]*, [^"%]+"/)
  assert.match(markup, /Still current/)
  assert.doesNotMatch(markup, /aria-label="(?:Increase|Decrease) /)
})

test('a quota with no stored value shows "No reading yet", never undefined or NaN', () => {
  const markup = manager({ state: { [WEEKLY_ID]: {} } })
  assert.match(markup, /No reading yet/)
  assert.doesNotMatch(markup, /undefined|NaN/)
})

test('the add form lists every field of the declaration, the fit grid default and the surplus section', () => {
  const markup = h(ProviderForm, { mode: 'create', onSubmit() {}, onCancel() {} })
  for (const text of ['Name', 'Monthly cost', 'Colour', 'Flags', 'Note', 'Reset schedule', 'Quotas (1/8)', 'Fit per task', 'Not set: treated as not suitable', 'Surplus use (optional)', 'Add provider', 'Cancel', 'Heavy coding', 'API one-shot']) {
    assert.match(markup, new RegExp(text.replace(/[()/]/g, '\\$&')), text)
  }
  assert.match(markup, /Weekly/)
  assert.match(markup, /Custom number of days/)
})

test('the edit form is pre-filled and the last quota cannot be removed', () => {
  const stored = sampleCatalogue().providers[WEEKLY_ID]
  const markup = h(ProviderForm, { mode: 'edit', initial: draftFromProvider(stored, sampleState()), onSubmit() {}, onCancel() {} })
  assert.match(markup, /Edit provider/)
  assert.match(markup, /value="Alpha Weekly"/)
  assert.match(markup, /value="40"/)
  assert.match(markup, /Save changes/)
  const one = { ...stored, quotas: [stored.quotas[0]], surplus: null }
  const single = h(ProviderForm, { mode: 'edit', initial: draftFromProvider(one, sampleState()), onSubmit() {}, onCancel() {} })
  assert.match(single, /<button[^>]*disabled=""[^>]*>Remove quota</)
})

test('the surplus section states what is missing for a provider that is not eligible (US5-5, SC-013)', () => {
  const stored = { ...sampleCatalogue().providers[WEEKLY_ID], schedule: { type: 'monthly', cycleDays: 30 } }
  const markup = h(ProviderForm, { mode: 'edit', initial: draftFromProvider(stored, sampleState()), onSubmit() {}, onCancel() {} })
  assert.match(markup, /Surplus use needs a weekly reset schedule/)
  const ok = h(ProviderForm, { mode: 'edit', initial: draftFromProvider(sampleCatalogue().providers[WEEKLY_ID], sampleState()), onSubmit() {}, onCancel() {} })
  assert.match(ok, /Surplus use is available for this provider once saved/)
})

test('the delete dialog names the provider, says what is removed and kept, and warns about a run in progress', () => {
  const stored = sampleCatalogue().providers[WEEKLY_ID]
  const markup = h(DeleteProviderDialog, { provider: stored, runs: [{ serviceId: WEEKLY_ID, status: 'running' }], onConfirm() {}, onCancel() {} })
  assert.match(markup, /Delete Alpha Weekly\?/)
  assert.match(markup, /Will be removed/)
  assert.match(markup, /Will be kept/)
  assert.match(markup, /weekly history/)
  assert.match(markup, /A run is in progress for Alpha Weekly/)
  assert.match(markup, />Delete</)
  assert.match(markup, />Cancel</)
})

test('the delete dialog shows why a refused delete kept it open', () => {
  const stored = sampleCatalogue().providers[WEEKLY_ID]
  const base = { provider: stored, runs: [], onConfirm() {}, onCancel() {} }
  assert.doesNotMatch(h(DeleteProviderDialog, base), /could not be deleted/)
  assert.match(h(DeleteProviderDialog, { ...base, error: 'The provider could not be deleted.' }), /role="alert"[^>]*>The provider could not be deleted\./)
})

test('the recommendation box shows the three distinct empty messages and a reasoned pick (US2)', () => {
  const services = sampleServices()
  const state = sampleState()
  assert.match(h(RecoBox, { task: null, providers: services, state, now: NOW }), /Select a task to get a recommendation/)
  assert.match(h(RecoBox, { task: 'coding_hard', providers: [], state: {}, now: NOW }), /No provider declared: add one/)
  assert.match(h(RecoBox, { task: 'daily_chat', providers: services.map((s) => ({ ...s, fits: {} })), state, now: NOW }), /No provider is suited to/)
  const pick = h(RecoBox, { task: 'coding_hard', providers: services, state, now: NOW })
  assert.match(pick, /Alpha Weekly/)
  assert.match(pick, /strong fit for &quot;Heavy coding&quot;|strong fit for "Heavy coding"/)
  assert.match(pick, /Alternatives/)
  const withExcluded = h(RecoBox, { task: 'oneshot', providers: services, state, now: NOW })
  assert.match(withExcluded, /Left out \(\d\)/)
})

test('notices of shared mode: a conflict offers keep theirs / reapply mine, a duplicate name offers a rename', () => {
  const markup = manager({
    notices: {
      conflicts: [{ key: `provider:${WEEKLY_ID}`, id: WEEKLY_ID, name: 'Alpha Weekly', local: { ...sampleCatalogue().providers[WEEKLY_ID], name: 'Mine', note: 'my note' }, server: { ...sampleCatalogue().providers[WEEKLY_ID], name: 'Theirs' } }],
      removedElsewhere: [{ id: 'p_gone', name: 'Old one' }],
      nameConflicts: [WEEKLY_ID],
      invalid: [{ key: 'provider:p_bad', errors: [{ path: 'name', message: 'bad' }] }],
    },
  })
  assert.match(markup, /was changed on another device/)
  assert.match(plain(markup), /Name: yours <em>Mine<\/em>, theirs <em>Theirs<\/em>/)
  assert.match(plain(markup), /Note: yours <em>my note<\/em>, theirs <em>Weekly plan<\/em>/)
  assert.match(markup, />Keep theirs</)
  assert.match(markup, />Reapply mine</)
  assert.match(markup, /was removed on another device/)
  assert.match(markup, /is used by two providers/)
  assert.match(markup, />Rename</)
  assert.match(markup, /shared provider records are invalid/)
})

const paceStart = Date.parse('2026-03-02T00:00:00Z')
const hourMs = 3600000
function paceFixture(value, { optedIn = true, resetDate = '2026-03-02', open = false, shortHistory = false, noHistory = false, ageHours = 1, liveValue = value, type, zone = 'UTC', earlier } = {}) {
  const [svc] = sampleServices().filter(({ id }) => id === WEEKLY_ID)
  const quota = svc.quotas[0]
  if (type) quota.type = type
  quota.showWeeklyTrend = optedIn
  svc.resetTime = '00:00'
  svc.resetTimeZone = zone
  const hour = shortHistory ? 65 : 24
  const reading = (week, elapsed, amount, quotaId = quota.id, providerId = svc.id) => ({
    id: `test-${week}-${elapsed}-${quotaId}-${providerId}`, providerId, quotaId, type: quota.type, value: amount,
    readAt: new Date(paceStart + (168 * week + elapsed) * hourMs).toISOString(),
  })
  const readings = (noHistory ? [] : [-3, -2, -1]).map((week) => reading(week, shortHistory && week === -3 ? 12 : hour, 30))
  readings.push(reading(0, hour, 99, quota.id, 'other-provider'), reading(0, hour, 99, 'other-quota'))
  if (earlier != null) readings.push(reading(0, hour - 16, earlier))
  if (value != null) readings.push(reading(0, hour, value))
  const quotaState = { ...sampleState()[WEEKLY_ID], [quota.id]: liveValue, __last_reset_date: resetDate }
  // A quota without a reading opens the card, without touching the quota under test.
  if (open) quotaState[svc.quotas[1].id] = undefined
  return manager({ providers: [svc], state: { [WEEKLY_ID]: quotaState }, readings, now: new Date(paceStart + (hour + ageHours) * hourMs) })
}

test('collapsed weekly pace uses the reading time and its own provider and quota', () => {
  assert.match(paceFixture(47), /17 pts above usual<\/strong> · updated 1 h ago/)
  assert.match(paceFixture(47, { ageHours: 5 }), /17 pts above usual<\/strong> · updated 5 h ago/)
  for (const value of [20, 40]) assert.match(paceFixture(value), /Usual pace<\/strong> · updated 1 h ago/)
  assert.doesNotMatch(paceFixture(47, { optedIn: false }), /above usual|Weekly pace/)
  assert.doesNotMatch(paceFixture(47, { resetDate: null }), /above usual|Weekly pace ·/)
  assert.match(paceFixture(47, { resetDate: null }), /Set a last reset date to show weekly pace/)
  assert.match(paceFixture(47, { resetDate: null, open: true }), /<a href="#[^"]+">Set a last reset date<\/a>/)
  assert.doesNotMatch(paceFixture(47), /<svg/)
})

test('expanded weekly pace renders the points, references, equivalent and both empty states', () => {
  const supported = paceFixture(47, { open: true })
  assert.match(supported, /17 pts above usual<\/strong> · updated 1 h ago/)
  assert.match(supported, /<circle/)
  assert.match(supported, /<polyline/)
  assert.match(supported, /<table/)
  assert.match(supported, /47% used vs 30% usual/)
  assert.match(supported, /<td>47%<\/td><td>30%<\/td>/)
  assert.match(supported, /Quota used/)
  assert.match(supported, /<text class="[^"]*latestValue[^"]*"[^>]*>47%<\/text>/)
  assert.equal((supported.match(/<circle/g) ?? []).length, 2)
  assert.match(supported, /Latest reading on day 2 of 7 · 3 usable weeks\./)
  assert.match(supported, /Reset \d{1,2}[/.-]\d{1,2}</)
  assert.match(supported, /Next reset \d{1,2}[/.-]\d{1,2}</)
  assert.equal((supported.match(/<line class="[^"]*tick/g) ?? []).length, 8)
  assert.match(supported, /Latest reading/)
  const earlyOnly = paceFixture(47, { open: true, shortHistory: true })
  assert.match(earlyOnly, /Latest reading on day 3 of 7 · 2 usable weeks. At least 3 are needed/)
  assert.match(earlyOnly, /<polyline/)
  assert.match(earlyOnly, /Even pace spreads usage evenly/)
  assert.match(earlyOnly, /The usual line ends where fewer than 3 past weeks/)
  assert.doesNotMatch(earlyOnly, /pts above usual/)
  const empty = paceFixture(null, { open: true })
  assert.match(empty, /No reading in this cycle/)
  assert.match(empty, /Even pace/)
  assert.doesNotMatch(empty, /<circle/)
})

test('a fall inside the current cycle explains itself and links to the reset date', () => {
  const dropped = paceFixture(2, { open: true, earlier: 53 })
  assert.match(dropped, /Usage fell from 53% to 2% within this cycle\./)
  assert.match(dropped, /<a href="#[^"]+">Check the last reset date<\/a>/)
  assert.match(dropped, /earlier readings belong to the previous cycle/)
  assert.match(dropped, /<button type="button" class="[^"]*">Set the reset time<\/button>/)
  assert.doesNotMatch(paceFixture(47, { open: true, earlier: 40 }), /Usage fell/)
})

test('an empty chart describes both even-pace endpoints as visible text', () => {
  const markup = paceFixture(null, { open: true, noHistory: true })
  assert.match(markup, /No reading in this cycle/)
  assert.match(markup, /<p>Even pace[^<]*0% at reset to 100% at the next reset[^<]*<\/p>/)
  assert.doesNotMatch(markup, /<circle|<polyline|<table/)
})

test('weekly trend controls appear only for weekly percentages and respect stored preferences', () => {
  const catalogue = sampleCatalogue()
  const stored = catalogue.providers[WEEKLY_ID]
  const balance = catalogue.providers[Object.keys(catalogue.providers).find((id) => catalogue.providers[id].schedule.type === 'none')].quotas[0]
  stored.quotas = [{ ...stored.quotas[0], showWeeklyTrend: true }, stored.quotas[1], balance]
  const initial = draftFromProvider(stored)
  const form = (draft) => h(ProviderForm, { mode: 'edit', initial: draft, onSubmit() {}, onCancel() {} })
  const markup = form(initial)
  assert.equal((markup.match(/Show weekly trend/g) ?? []).length, 2)
  assert.match(markup, /For quotas that reset weekly. The chart uses the provider’s last reset date./)
  assert.equal((markup.match(/<input[^>]*type="checkbox"[^>]*checked=""[^>]*\/>Show weekly trend/g) ?? []).length, 1)
  for (const scheduleType of ['monthly', 'custom', 'none']) {
    assert.doesNotMatch(form({ ...initial, scheduleType }), /Show weekly trend/)
  }
})

test('a verdict computed from another usage than the card shows names the reading it used', () => {
  assert.doesNotMatch(paceFixture(47, { open: true }), /used reading/)
  // A history correction (or a record not synced yet) leaves the live value at 47.
  const corrected = paceFixture(21, { liveValue: 47, open: true })
  assert.equal((corrected.match(/Usual pace<\/strong> for the 21% used reading · updated 1 h ago/g) ?? []).length, 2)
  assert.match(paceFixture(47, { liveValue: null }), /No reading yet.*above usual<\/strong> for the 47% used reading/)
  // Remaining quotas are compared in percent used. The history here is 30% left, so 70% used.
  assert.match(paceFixture(30, { type: 'remaining_pct' }), /30% left.*Usual pace<\/strong> · updated/)
  assert.match(paceFixture(30, { type: 'remaining_pct', liveValue: 70 }), /Usual pace<\/strong> for the 70% used reading/)
})

test('a difference outside the usual band never reads as 10 points', () => {
  assert.match(paceFixture(40.3), /<strong>10[.,]3 pts above usual<\/strong>/)
  assert.match(paceFixture(40.04), /<strong>10[.,]1 pts above usual<\/strong>/)
  assert.match(paceFixture(19.7), /<strong>10[.,]3 pts below usual<\/strong>/)
  assert.match(paceFixture(40.6), /<strong>11 pts above usual<\/strong>/)
  assert.match(paceFixture(40), /<strong>Usual pace<\/strong>/)
})

test('chart reading times use and name the provider reset time zone', () => {
  const timeZone = 'America/Los_Angeles'
  const markup = paceFixture(47, { open: true, zone: timeZone })
  const readAt = new Date(paceStart + 24 * hourMs)
  const expected = dateTimeFormatter(timeZone).format(readAt)
  assert.ok(markup.includes(`>${expected}</time>`), expected)
  assert.match(markup, /Reading times are shown in America\/Los_Angeles\./)
})

test('a card with a weekly trend keeps every provider action visible', () => {
  const markup = paceFixture(47, { open: true })
  for (const label of ['Edit', 'Duplicate', 'Move up', 'Move down', 'Delete']) assert.match(markup, new RegExp(`>${label}<`))
  assert.doesNotMatch(markup, /More actions/)
})
