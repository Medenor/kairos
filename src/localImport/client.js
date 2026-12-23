export async function readQuotaSource(runtime, sourceId, { signal, fetcher = fetch } = {}) {
  if (!runtime?.capability || !runtime.sources.some(({ id }) => id === sourceId)) {
    return { reason: 'unauthorized' }
  }
  const response = await fetcher('/api/local-quota/v1/read', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Kairos-Local-Import': runtime.capability,
    },
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    body: JSON.stringify({ sourceId }),
    signal,
  })
  if ([401, 403].includes(response.status)) return { reason: 'unauthorized' }
  if ([409, 429, 503].includes(response.status)) return { reason: 'busy' }
  if (response.status === 404) return { reason: 'missing' }
  if (!response.ok) return { reason: 'unavailable' }
  const snapshot = await response.json()
  if (snapshot?.schemaVersion !== 1 || snapshot.sourceId !== sourceId) return { reason: 'incompatible' }
  return snapshot
}
