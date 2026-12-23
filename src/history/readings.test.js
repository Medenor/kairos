import test from 'node:test'
import assert from 'node:assert/strict'
import { readingSource, validReading } from './readings.js'

const row = (extra = {}) => ({
  id: 'quota-reading:sync-0123456789abcdef', providerId: 'p_a', quotaId: 'q_a', label: 'Weekly',
  type: 'consumed_pct', currency: null, value: 12, readAt: '2026-12-23T12:00:00.000Z', ...extra,
})

test('a reading row is valid with or without a source', () => {
  assert.equal(validReading(row()), true)
  assert.equal(validReading(row({ source: 'codex' })), true)
  assert.equal(validReading(row({ source: 'claude' })), true)
})

test('an unknown source leaves the row valid and unattributed', () => {
  for (const source of ['other', '', 7, null, {}, ['codex']]) {
    assert.equal(validReading(row({ source })), true)
    assert.equal(readingSource(row({ source })), null)
  }
  assert.equal(readingSource(row()), null)
  assert.equal(readingSource(row({ source: 'claude' })), 'claude')
  assert.equal(readingSource(null), null)
})
