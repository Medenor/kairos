// Server rendering applies render-phase state updates, which is how the clock follows its refresh key.
import test from 'node:test'
import assert from 'node:assert/strict'
import React, { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useNow } from './useNow.js'

function render(keys) {
  let reads = 0
  const getNow = () => new Date(++reads * 1000)
  let seen
  function Harness() {
    const [step, setStep] = useState(0)
    seen = useNow({ refreshKey: keys[step], getNow })
    if (step < keys.length - 1) setStep(step + 1)
    return null
  }
  renderToStaticMarkup(React.createElement(Harness))
  return { reads, seen: seen.getTime() }
}

test('the clock is read again when the refresh key changes, and only then', () => {
  const readings = []
  assert.deepEqual(render([readings, readings, readings]), { reads: 1, seen: 1000 })
  assert.deepEqual(render([readings, [], readings]), { reads: 3, seen: 3000 })
  assert.deepEqual(render([undefined, undefined]), { reads: 1, seen: 1000 })
})
