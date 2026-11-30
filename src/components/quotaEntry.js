// A completed edit either produces one changed reading, an error, or no update.
export function quotaEntry(draft, current, isCurrency) {
  const text = draft.trim()
  if (!text) return {}
  const value = Number(text)
  if (!Number.isFinite(value) || value < 0 || (!isCurrency && value > 100)) {
    return { error: isCurrency ? 'Enter a balance of 0 or more.' : 'Enter a percentage from 0 to 100.' }
  }
  return value === current ? {} : { value }
}
