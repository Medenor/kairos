import { useEffect, useState } from 'react'

const MINUTE_MS = 60000

// One shared "now" for everything that counts days (recommendation, reset countdowns, surplus
// evaluation, FR-038). It is refreshed every minute and when the window gets focus again, so a page left
// open across local midnight shows the right day counts. It is also read again when `refreshKey` changes,
// for data stamped between two ticks; the key must keep its identity while that data is unchanged.
// Timers are injectable for tests.
// Defaults are module-level so their identity is stable: the effect below depends on them, and a fresh
// arrow per render would rebuild the interval on every re-render (the shared-mode poll re-renders every 3s,
// so a 60s interval would never fire).
const defaultGetNow = () => new Date()

export function useNow({ refreshKey, intervalMs = MINUTE_MS, getNow = defaultGetNow, setTimer = setInterval, clearTimer = clearInterval } = {}) {
  const [clock, setClock] = useState(() => ({ now: getNow(), key: refreshKey }))
  // Adjusted during render, so no frame pairs the new data with the previous clock.
  if (clock.key !== refreshKey) setClock({ now: getNow(), key: refreshKey })

  useEffect(() => {
    const refresh = () => setClock((current) => ({ ...current, now: getNow() }))
    const timer = setTimer(refresh, intervalMs)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimer(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [intervalMs, getNow, setTimer, clearTimer])

  return clock.now
}
