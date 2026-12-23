import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadConfig } from '../../local-import/config.js'
import { startHost } from '../../local-import/host.js'
import { at, makeFixture, NOW } from '../../local-import/adapters/fixtures.js'
import { commitImport, createImportDraft } from '../../src/localImport/commit.js'
import { quotaResetKey, quotaTimeKey, RESET_DATE_KEY } from '../../src/utils.js'

const provider = {
  id: 'p_primary', status: 'active', schedule: { type: 'weekly', cycleDays: 7 }, quotas: [
    { id: 'q_short', label: 'Short window', type: 'consumed_pct' },
    { id: 'q_week', label: 'Weekly window', type: 'remaining_pct' },
    { id: 'q_other', label: 'Balance', type: 'currency' },
  ],
}
const secondary = { ...provider, id: 'p_secondary' }

export async function makeLocalImport(t, preset) {
  const root = await makeFixture(t)
  const distDir = join(root, 'dist')
  const configPath = join(root, 'presets.json')
  await mkdir(distDir)
  await writeFile(join(distDir, 'index.html'), '<html><body></body></html>')
  await writeFile(configPath, JSON.stringify({ schemaVersion: 1, sources: [preset] }))
  const sources = await loadConfig(configPath)
  const { server, origin, launchUrl } = await startHost({ sources, distDir, port: 0, now: () => NOW })
  t.after(() => new Promise(resolve => server.close(resolve)))
  const page = await fetch(origin)
  const html = await page.text()
  assert.match(html, /"schemaVersion":1,"sources":/)
  assert.ok(html.includes(preset.label))
  assert.doesNotMatch(html, /codexHome|capturePath|127\.0\.0\.1/)
  const capability = new URLSearchParams(new URL(launchUrl).hash.slice(1)).get('kairos-local-import')

  return {
    root,
    configPath,
    source: sources[0],
    async read() {
      const response = await fetch(origin + '/api/local-quota/v1/read', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'X-Kairos-Local-Import': capability,
        },
        body: JSON.stringify({ sourceId: preset.id }),
      })
      assert.equal(response.status, 200)
      const result = await response.json()
      assert.equal(result.sourceId, preset.id)
      assert.doesNotMatch(JSON.stringify(result), /private fixture|codexHome|capturePath/)
      return result
    },
  }
}

export function quotaWorkspace(source) {
  const binding = { sourceId: source.id, windows: { '5h': 'q_short', '7d': 'q_week' } }
  const sources = [{ id: source.id, kind: source.kind, label: source.label }]
  const initial = {
    q_short: 7, q_week: 21, q_other: 42, [RESET_DATE_KEY]: '2026-12-22T10:00',
    [quotaTimeKey('q_short')]: at(-120000),
    [quotaTimeKey('q_week')]: at(-120000),
    [quotaResetKey('q_short')]: at(1800000),
    [quotaResetKey('q_week')]: at(172800000),
  }
  const workspace = {
    catalogue: { providers: { [provider.id]: provider, [secondary.id]: secondary } },
    bindings: { [provider.id]: binding },
    state: { [provider.id]: initial, [secondary.id]: { ...initial } },
    readings: [],
    weeklyHistory: [],
    revision: 0,
  }
  let index = 0
  return {
    workspace,
    draft(snapshot, base = workspace) {
      return createImportDraft({
        provider, sources, binding, snapshot, state: base.state, readings: base.readings, now: NOW,
      })
    },
    save(base, draft) {
      return commitImport(base, draft, { runtime: true, sources, now: NOW, makeId: () => 'row-' + ++index })
    },
  }
}
