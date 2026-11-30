import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quotaEntry } from './quotaEntry.js'

test('a completed edit produces one reading only when the value changes', () => {
  assert.deepEqual(quotaEntry('42.5', 20, false), { value: 42.5 })
  assert.deepEqual(quotaEntry('0', undefined, false), { value: 0 })
  assert.deepEqual(quotaEntry(' 20.0 ', 20, false), {})
  assert.deepEqual(quotaEntry('', 20, false), {})
  assert.deepEqual(quotaEntry('  ', 20, true), {})
})

test('percentage and balance bounds are validated without saving', () => {
  for (const text of ['-1', '120', 'abc', 'Infinity']) {
    assert.deepEqual(quotaEntry(text, 20, false), { error: 'Enter a percentage from 0 to 100.' })
  }
  assert.deepEqual(quotaEntry('-0.01', 20, true), { error: 'Enter a balance of 0 or more.' })
  assert.deepEqual(quotaEntry('120', 20, true), { value: 120 })
  assert.deepEqual(quotaEntry('100', 20, false), { value: 100 })
})
