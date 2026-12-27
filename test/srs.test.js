import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  answer,
  pick,
  distractors,
  merge,
  INTERVALS,
  LEARNING_LIMIT,
  HIDDEN,
} from '../public/srs.js'

const cards = Array.from({ length: 100 }, (_, i) => [`w${i}`, [i]])

test('correct answers lengthen the interval, a wrong answer resets it', () => {
  const state = {}
  answer(state, 'a', false, 0)
  assert.deepEqual(state.a, { s: 0, d: INTERVALS[0], t: 0 })
  answer(state, 'a', true, 5)
  answer(state, 'a', true, 10)
  assert.deepEqual(state.a, { s: 2, d: 10 + INTERVALS[2], t: 10 })
  answer(state, 'a', false, 20)
  assert.deepEqual(state.a, { s: 0, d: 20 + INTERVALS[0], t: 20 })
  for (let i = 0; i < 20; i++) answer(state, 'a', true, 30)
  assert.equal(state.a.s, INTERVALS.length - 1)
})

test('pick starts with the most common word', () => {
  assert.equal(pick(cards, {}, 0), 'w0')
})

test('pick prefers a due word to a new word', () => {
  const state = { w0: { s: 3, d: 50, t: 0 }, w1: { s: 3, d: 10, t: 0 } }
  assert.equal(pick(cards, state, 100), 'w1')
  assert.equal(pick(cards, state, 100, 'w1'), 'w0')
  assert.equal(pick(cards, state, 5), 'w2')
})

test('pick shows no new word at the learning limit', () => {
  const state = {}
  for (let i = 0; i < LEARNING_LIMIT; i++) {
    state[`w${i}`] = { s: 0, d: 1000 + i, t: 0 }
  }
  assert.equal(pick(cards, state, 0), 'w0')
  state.w0.s = 2
  assert.equal(pick(cards, state, 0), `w${LEARNING_LIMIT}`)
})

test('pick does not show a hidden word', () => {
  const state = { w0: { s: HIDDEN, d: 0, t: 0 } }
  assert.equal(pick(cards, state, 100), 'w1')
})

test('distractors share no sign with the answer or each other', () => {
  const shared = [
    ['a', [1, 2]],
    ['b', [2]],
    ['c', [3]],
    ['d', [3, 4]],
    ['e', [5]],
  ]
  for (let n = 0; n < 50; n++) {
    const out = distractors(shared, 0, () => true)
    assert.equal(out.length, 2)
    assert.ok(!out.includes(1))
    assert.ok(!(out.includes(2) && out.includes(3)))
  }
  assert.deepEqual(distractors(shared, 0, j => j === 4), [4])
})

test('merge keeps the most recent record of each word', () => {
  const a = { x: { s: 1, d: 1, t: 5 }, y: { s: 1, d: 1, t: 1 } }
  const b = { x: { s: 2, d: 2, t: 3 }, y: { s: 4, d: 4, t: 9 }, z: { s: 0, d: 0, t: 0 } }
  assert.deepEqual(merge(a, b), { x: a.x, y: b.y, z: b.z })
})
