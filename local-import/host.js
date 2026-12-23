import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadConfig, SOURCE_ID } from './config.js'
import { createReader } from './read.js'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 4891
const BUNDLE_DIR = fileURLToPath(new URL('../dist/', import.meta.url))
const READ_ROUTE = '/api/local-quota/v1/read'
const BODY_LIMIT = 1024
const ASSET_TYPES = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.webp', 'image/webp'],
])
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

async function builtAssets(distDir, sources) {
  const staticFiles = new Map()
  try {
    const files = await readdir(distDir, { withFileTypes: true })
    if (!files.some(file => file.name === 'index.html' && file.isFile())) throw new Error()
    const html = await readFile(join(distDir, 'index.html'), 'utf8')
    if (!html.includes('</body>')) throw new Error()
    const metadata = JSON.stringify({
      schemaVersion: 1,
      sources: sources.map(({ id, label, kind }) => ({ id, label, kind })),
    }).replaceAll('<', '\\u003c')

    staticFiles.set('/', {
      type: 'text/html; charset=utf-8',
      data: html.replace('</body>', () =>
        `<script type="application/json" id="kairos-local-import">${metadata}</script>\n</body>`),
    })

    for (const file of files) {
      if (file.isFile() && ['logo.webp', 'logo_squared.webp'].includes(file.name)) {
        staticFiles.set('/' + file.name, { type: 'image/webp', data: await readFile(join(distDir, file.name)) })
      }
    }
    const bundled = new Set(Array.from(
      html.matchAll(/\b(?:src|href)=(["'])(?:\.\/|\/)assets\/([\w-]+\.(?:js|css|webp))\1/g),
      match => match[2],
    ))
    const hasAssets = files.some(file => file.name === 'assets' && file.isDirectory())
    if (bundled.size && !hasAssets) throw new Error()
    if (hasAssets) {
      // Serve every built asset, so chunks loaded later and files referenced from CSS resolve too.
      const assets = await readdir(join(distDir, 'assets'), { withFileTypes: true })
      for (const asset of assets) {
        const type = /^[\w.-]+$/.test(asset.name) ? ASSET_TYPES.get(extname(asset.name)) : undefined
        if (!asset.isFile() || !type) continue
        staticFiles.set('/assets/' + asset.name, { type, data: await readFile(join(distDir, 'assets', asset.name)) })
      }
      for (const name of bundled) if (!staticFiles.has('/assets/' + name)) throw new Error()
    }
  } catch {
    throw new Error('Could not load the dashboard bundle. Run npm run build first.')
  }
  return staticFiles
}

function singleHeader(req, name) {
  const values = req.headersDistinct[name]
  return values?.length === 1 ? values[0] : undefined
}

function authorized(req, origin, capability) {
  const token = singleHeader(req, 'x-kairos-local-import')
  return singleHeader(req, 'origin') === origin && /^[A-Za-z0-9_-]{43}$/.test(token ?? '')
    && timingSafeEqual(Buffer.from(token), Buffer.from(capability))
}

function json(res, status, data, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers })
  res.end(JSON.stringify(data))
}

function error(res, status, headers) {
  json(res, status, { error: 'Local quota request rejected.' }, headers)
}

async function readBody(req, res) {
  if (Number(req.headers['content-length']) > BODY_LIMIT) {
    error(res, 413, { Connection: 'close' })
    return null
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > BODY_LIMIT) {
      error(res, 413, { Connection: 'close' })
      return null
    }
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    if (body && Object.keys(body).length === 1 && typeof body.sourceId === 'string' && SOURCE_ID.test(body.sourceId)) {
      return body.sourceId
    }
  } catch {
    // All invalid body shapes receive the same response.
  }
  error(res, 400)
  return null
}

async function handleRead(req, res, origin, capability, reader) {
  if (req.method !== 'POST') return error(res, 405, { Allow: 'POST' })
  if (!authorized(req, origin, capability)) return error(res, 403)
  const type = singleHeader(req, 'content-type')
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type ?? '')
    || req.headersDistinct['content-encoding']) {
    return error(res, 415)
  }
  const request = new AbortController()
  res.once('close', () => request.abort())
  const sourceId = await readBody(req, res)
  if (sourceId === null || request.signal.aborted) return
  if (!reader.hasSource(sourceId)) return error(res, 400)
  const data = await reader.read(sourceId, request.signal)
  if (request.signal.aborted) return
  if (!data) return error(res, 503)
  json(res, 200, data)
}

export async function startHost({ sources, port = DEFAULT_PORT, distDir = BUNDLE_DIR, adapters, now }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid loopback port.')
  const assets = await builtAssets(distDir, sources)
  const reader = createReader(sources, { adapters, now })
  const capability = randomBytes(32).toString('base64url')
  let address
  const server = createServer({
    headersTimeout: 5000, requestTimeout: 10000, maxHeaderSize: 4096, requireHostHeader: false,
  }, (req, res) => {
    if (singleHeader(req, 'host') !== address.host) return error(res, 403)
    if (req.url === READ_ROUTE) {
      res.setTimeout(3000, () => res.destroy())
      return void handleRead(req, res, address.origin, capability, reader).catch(() => {
        if (!res.headersSent && !res.destroyed) error(res, 400)
      })
    }
    const asset = assets.get(req.url)
    if (!asset) return error(res, 404)
    if (req.method !== 'GET' && req.method !== 'HEAD') return error(res, 405, { Allow: 'GET, HEAD' })
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': asset.type })
    res.end(req.method === 'HEAD' ? undefined : asset.data)
  })
  // Expect-based requests cannot bypass the regular authorization and body limits.
  server.on('checkContinue', (_req, res) => error(res, 417, { Connection: 'close' }))
  server.listen(port, HOST)
  await once(server, 'listening')
  address = new URL(`http://${HOST}:${server.address().port}`)
  return { server, origin: address.origin, launchUrl: `${address.origin}/#kairos-local-import=${capability}` }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { config: { type: 'string' }, port: { type: 'string' } } })
    const port = values.port === undefined ? DEFAULT_PORT : Number(values.port)
    if ((values.port !== undefined && !/^\d+$/.test(values.port))
      || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Select a port from 1 to 65535 with --port.')
    }
    const cwd = process.env.npm_lifecycle_event === 'quota-import:local' ? process.env.INIT_CWD : undefined
    const sources = await loadConfig(values.config, { cwd })
    const { launchUrl } = await startHost({ sources, port })
    console.log(`Open this local dashboard URL: ${launchUrl}`)
  } catch (failure) {
    console.error(failure.code === 'EADDRINUSE'
      ? 'The local quota dashboard port is busy. Close the other listener or explicitly select a different port with --port.'
      : (failure.code ? 'Could not start the local quota dashboard.' : failure.message))
    process.exitCode = 1
  }
}
