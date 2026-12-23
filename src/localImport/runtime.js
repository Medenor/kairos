export function bootstrapLocalImport({ document, location, history } = window) {
  const marker = document.getElementById('kairos-local-import')
  if (!marker || location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return null

  const match = /^#kairos-local-import=([A-Za-z0-9_-]{43})$/.exec(location.hash)
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)

  let sources = []
  try {
    const metadata = JSON.parse(marker.textContent)
    if (metadata.schemaVersion === 1 && Array.isArray(metadata.sources)) {
      sources = metadata.sources.filter((source) => source && /^[\w-]+$/.test(source.id) &&
        typeof source.label === 'string' && ['codex', 'claude'].includes(source.kind))
        .map(({ id, label, kind }) => ({ id, label, kind }))
    }
  } catch {
    // The local workspace remains usable if the launch metadata is unavailable.
  }
  return { capability: match?.[1] ?? '', sources }
}
