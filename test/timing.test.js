import test from 'node:test'
import assert from 'node:assert/strict'
import { activeLine } from '../public/timing.js'

test('highlight follows exact lyric boundaries and seeking backwards across untimed lines', () => {
  const lines = [null, 1.2, null, 5.5, 12].map(time => ({ time, text: 'line' }))
  for (const [position, index] of [[0, -1], [1.2, 1], [5.499, 1], [5.5, 3], [60, 4], [2, 1]]) {
    assert.equal(activeLine(lines, position), index)
  }
})

test('handles a zero start, duplicate or out-of-order timings and missing data', () => {
  const lines = [0, 8, 8, 3, null].map(time => ({ time, text: 'line' }))
  assert.equal(activeLine(lines, 0), 0)
  assert.equal(activeLine(lines, 7), 3)
  assert.equal(activeLine(lines, 8), 2)
  for (const time of [null, NaN, Infinity, -1]) assert.equal(activeLine(lines, time), -1)
  assert.equal(activeLine([], 4), -1)
  assert.equal(activeLine([{ time: null }], 4), -1)
})
