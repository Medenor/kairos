import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.js'
import { startHost } from './host.js'

const now = Date.parse('2026-12-01T10:00:00Z')
const source = { id: 'one', label: '</script><img src=x>', kind: 'codex', codexHome: '/home/test/private' }
const endpoint = '/api/local-quota/v1/read'

async function fixture(t) {
  await mkdir('.test-tmp', { recursive: true })
  const directory = await mkdtemp('.test-tmp/quota-host-')
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'assets'))
  await writeFile(join(directory, 'index.html'), '<html><body><script src="./assets/index-example.js"></script></body></html>')
  await writeFile(join(directory, 'assets', 'index-example.js'), 'export {}')
  await writeFile(join(directory, 'assets', 'lazy-chunk-example.js'), 'export {}')
  await writeFile(join(directory, 'assets', 'notes-example.txt'), 'private')
  await writeFile(join(directory, 'private.txt'), 'private')
  await symlink('../private.txt', join(directory, 'assets', 'secret-example.js'))
  return directory
}

async function start(t, distDir, adapters, port = 0) {
  const host = await startHost({ sources: [source], adapters, distDir, port, now: () => now })
  t.after(() => new Promise(resolve => host.server.close(resolve)))
  return host
}

function send(host, overrides = {}) {
  const {
    path = endpoint,
    method = 'POST',
    headers = {},
    body = method === 'POST' ? JSON.stringify({ sourceId: 'one' }) : '',
    signal,
  } = overrides
  const capability = new URLSearchParams(new URL(host.launchUrl).hash.slice(1)).get('kairos-local-import')
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, host.origin), {
      method,
      agent: false,
      signal,
      headers: Object.entries({
        Host: new URL(host.origin).host,
        Origin: host.origin,
        'Content-Type': 'application/json',
        'X-Kairos-Local-Import': capability,
        ...headers,
      }).flatMap(([name, value]) => [value].flat().flatMap(item => [name, item])),
    }, async res => {
      try {
        res.setEncoding('utf8')
        let text = ''
        for await (const chunk of res) text += chunk
        resolve({ status: res.statusCode, headers: res.headers, text })
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
    req.end(body)
  })
}

test('loopback launcher rejects unauthorized requests before source dispatch', async t => {
  const distDir = await fixture(t)
  let opens = 0
  const host = await start(t, distDir, { codex: () => { opens++; return { reason: 'missing' } } })
  const invalid = [
    [{ headers: { Host: 'localhost:4891' } }, 403],
    [{ headers: { Host: 'localhost:4891', 'X-Forwarded-Host': new URL(host.origin).host } }, 403],
    [{ headers: { Host: ['127.0.0.1:' + new URL(host.origin).port, 'other.invalid'] } }, 403],
    [{ headers: { Origin: 'http://localhost:4891' } }, 403],
    [{ headers: { Origin: '' } }, 403],
    [{ headers: { 'X-Kairos-Local-Import': '' } }, 403],
    [{ headers: { 'X-Kairos-Local-Import': 'obsolete' } }, 403],
    [{ method: 'OPTIONS' }, 405],
    [{ method: 'GET', body: undefined }, 405],
    [{ headers: { 'Content-Type': 'text/plain' } }, 415],
    [{ headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } }, 415],
    [{ body: '{ "sourceId": "one", "path": "/home/test/private" }' }, 400],
    [{ body: '{ "sourceId": "unknown" }' }, 400],
    [{ body: '{' }, 400],
    [{ body: ' '.repeat(1025) }, 413],
    [{ headers: { 'Transfer-Encoding': 'chunked' }, body: ' '.repeat(1025) }, 413],
  ]
  for (const [options, expected] of invalid) {
    const response = await send(host, options)
    assert.equal(response.status, expected, JSON.stringify(options))
    assert.equal(response.headers['access-control-allow-origin'], undefined)
    assert.equal(response.headers['cache-control'], 'no-store')
  }
  assert.equal(opens, 0)
})

test('only allowlisted static assets and sanitized reader responses are served', async t => {
  const distDir = await fixture(t)
  const host = await start(t, distDir, { codex: sourcePreset => ({
    scope: 'limited',
    windows: {
      '5h': { status: 'usable', usedPct: 0.125, observedAt: '2026-12-01T09:00:00.000Z', resetAt: '2026-12-01T11:00:00.000Z', account: 'secret' },
      '7d': { status: 'expired', usedPct: 75, observedAt: '2026-12-01T09:00:00.000Z', resetAt: '2026-12-01T09:30:00.000Z' },
    },
    path: sourcePreset.codexHome,
    raw: 'secret',
  }) })
  const home = await send(host, { method: 'GET', path: '/', body: '' })
  assert.equal(home.status, 200)
  assert.match(home.headers['content-security-policy'], /connect-src 'self'/)
  assert.match(home.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.equal(home.headers['referrer-policy'], 'no-referrer')
  assert.equal(home.headers['x-frame-options'], 'DENY')
  assert.equal(home.headers['cache-control'], 'no-store')
  assert.ok(home.text.includes('kairos-local-import'))
  assert.ok(home.text.includes('"kind":"codex"'))
  assert.ok(!home.text.includes(source.codexHome))
  assert.ok(!home.text.includes(source.label))
  assert.ok(!home.text.includes(new URL(host.launchUrl).hash.slice('#kairos-local-import='.length)))
  assert.equal((await send(host, { method: 'GET', path: '/assets/index-example.js' })).status, 200)
  // Chunks loaded later are built assets too, even though index.html does not name them.
  assert.equal((await send(host, { method: 'GET', path: '/assets/lazy-chunk-example.js' })).status, 200)
  for (const path of ['/assets/secret-example.js', '/assets/notes-example.txt', '/private.txt', '/api/records', '/index.html', endpoint + '?x=1']) {
    assert.equal((await send(host, { method: 'GET', path })).status, 404, path)
  }

  const response = await send(host)
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(response.text), {
    schemaVersion: 1, sourceId: 'one', scope: 'limited', windows: {
      '5h': { window: '5h', status: 'usable', usedPct: 0.125, observedAt: '2026-12-01T09:00:00.000Z', resetAt: '2026-12-01T11:00:00.000Z' },
      '7d': { window: '7d', status: 'expired', observedAt: '2026-12-01T09:00:00.000Z', resetAt: '2026-12-01T09:30:00.000Z' },
    },
  })
})

test('reader serializes source work and propagates request cancellation', { timeout: 5000 }, async t => {
  const distDir = await fixture(t)
  const entered = Promise.withResolvers()
  const stopped = Promise.withResolvers()
  let calls = 0
  const host = await start(t, distDir, { codex: async (_source, { signal }) => {
    if (++calls === 1) {
      await new Promise(resolve => {
        signal.addEventListener('abort', resolve, { once: true })
        entered.resolve()
      })
      stopped.resolve()
    }
    return { reason: 'missing' }
  } })
  const controller = new AbortController()
  const first = assert.rejects(send(host, { signal: controller.signal }), { name: 'AbortError' })
  await entered.promise
  assert.equal((await send(host)).status, 503)
  assert.equal(calls, 1)
  controller.abort()
  await first
  await stopped.promise
  assert.equal((await send(host)).status, 200)
  assert.equal(calls, 2)
})

test('busy port fails, restarted listener rejects its previous capability and source errors are opaque', async t => {
  const distDir = await fixture(t)
  let opens = 0
  const adapters = { codex: () => { opens++; throw new Error('confidential system details') } }
  const first = await start(t, distDir, adapters)
  const port = Number(new URL(first.origin).port)
  await assert.rejects(startHost({ sources: [source], adapters, distDir, port }), { code: 'EADDRINUSE' })
  await new Promise(resolve => first.server.close(resolve))
  const second = await start(t, distDir, adapters, port)
  const oldCapability = new URLSearchParams(new URL(first.launchUrl).hash.slice(1)).get('kairos-local-import')
  assert.equal((await send(second, { headers: { 'X-Kairos-Local-Import': oldCapability } })).status, 403)
  assert.equal(opens, 0)
  const response = await send(second)
  assert.deepEqual(JSON.parse(response.text), { schemaVersion: 1, sourceId: 'one', scope: 'complete', reason: 'unreadable' })
  assert.equal(opens, 1)
})

test('configuration versions, IDs and kind-specific paths are validated without opening sources', async t => {
  const directory = await fixture(t)
  const config = join(directory, 'sources.json')
  const valid = { id: 'claude-1', label: 'Synthetic 1', kind: 'claude', capturePath: './missing/quota.json' }
  await writeFile(config, JSON.stringify({ schemaVersion: 1, sources: [valid] }))
  const [loaded] = await loadConfig('sources.json', { cwd: directory })
  assert.equal(loaded.id, valid.id)
  assert.ok(loaded.capturePath.endsWith('/missing/quota.json'))
  for (const value of [
    { schemaVersion: 2, sources: [valid] },
    { schemaVersion: 1, sources: [valid, valid] },
    { schemaVersion: 1, sources: [{ ...valid, id: 'has/slash' }] },
    { schemaVersion: 1, sources: [{ ...valid, capturePath: undefined, codexHome: 'wrong' }] },
  ]) {
    await writeFile(config, JSON.stringify(value))
    await assert.rejects(loadConfig(config))
  }
})

test('the manual-import launcher refuses Orca presets before listening', async t => {
  const config = join(await fixture(t), 'presets.json')
  await writeFile(config, JSON.stringify({
    schemaVersion: 1,
    sources: [{ id: 'app', kind: 'orca-claude', label: 'Orca', readingsPath: 'orca.json', account: 'default' }],
  }))
  const launcher = fileURLToPath(new URL('./host.js', import.meta.url))
  const result = spawnSync(process.execPath, [launcher, '--config', config], { encoding: 'utf8', timeout: 5000 })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Invalid or duplicate quota source/)
  assert.equal(result.stdout, '')
})
