import test from 'node:test'
import assert from 'node:assert/strict'
import { readingId } from './readingId.js'
import { validReading } from '../../src/history/readings.js'

test('is stable, hex, and changes with every input', () => {
  const id = readingId('p_aaaaaaaaaaaa', 'q_aaaaaaaa', 'codex', '2026-12-23T12:00:00.000Z')
  assert.match(id, /^quota-reading:sync-[0-9a-f]{16}$/)
  assert.equal(id, readingId('p_aaaaaaaaaaaa', 'q_aaaaaaaa', 'codex', '2026-12-23T12:00:00.000Z'))
  for (const changed of [
    readingId('p_bbbbbbbbbbbb', 'q_aaaaaaaa', 'codex', '2026-12-23T12:00:00.000Z'),
    readingId('p_aaaaaaaaaaaa', 'q_bbbbbbbb', 'codex', '2026-12-23T12:00:00.000Z'),
    readingId('p_aaaaaaaaaaaa', 'q_aaaaaaaa', 'claude', '2026-12-23T12:00:00.000Z'),
    readingId('p_aaaaaaaaaaaa', 'q_aaaaaaaa', 'codex', '2026-12-23T12:00:01.000Z'),
  ]) assert.notEqual(changed, id)
  assert.equal(validReading({
    id, providerId: 'p_aaaaaaaaaaaa', quotaId: 'q_aaaaaaaa', label: 'x', type: 'consumed_pct', value: 1, readAt: '2026-12-23T12:00:00.000Z',
  }), true)
})
