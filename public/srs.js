// Spaced repetition logic. No DOM access, so node can test it.
//
// state: { [dutchWord]: { s: step, d: due time (ms), t: last seen (ms) } }
// cards: [[dutchWord, signIds], ...] in order of word frequency

const MIN = 60_000
const DAY = 86_400_000

// Time until the next review, by step. A correct answer moves the
// word up one step. A wrong answer moves it back to step 0.
export const INTERVALS = [
  MIN,
  10 * MIN,
  DAY,
  3 * DAY,
  7 * DAY,
  16 * DAY,
  35 * DAY,
  80 * DAY,
  180 * DAY,
]

// Step value of a word that the user removed.
export const HIDDEN = -1

// Do not show a new word while this many words are below the 1 day
// step. Wrong answers thus slow the growth of the vocabulary.
export const LEARNING_LIMIT = 10

export const answer = (state, word, correct, now) => {
  const prev = state[word]
  const s =
    prev && correct ? Math.min(prev.s + 1, INTERVALS.length - 1) : 0
  state[word] = { s, d: now + INTERVALS[s], t: now }
}

// Return the word to show next. `last` is the word shown before, which
// is not shown two times in a row if there is a different word.
export const pick = (cards, state, now, last) => {
  let soonest
  let fresh
  let learning = 0
  for (const [w] of cards) {
    const c = state[w]
    if (!c) {
      fresh ??= w
      continue
    }
    if (c.s === HIDDEN) continue
    if (c.s < 2) learning++
    if (w === last) continue
    if (!soonest || c.d < state[soonest].d) soonest = w
  }
  if (soonest && state[soonest].d <= now) return soonest
  if (fresh && learning < LEARNING_LIMIT) return fresh
  return soonest ?? fresh ?? last
}

// Return the indexes of 2 cards to use as wrong answers for card i.
// They come from words of almost the same frequency. They share no
// sign with card i or with each other.
export const distractors = (cards, i, usable, rand = Math.random) => {
  const taken = new Set(cards[i][1])
  const pool = []
  const end = Math.min(cards.length, i + 41)
  for (let j = Math.max(0, i - 40); j < end; j++) {
    if (j !== i && usable(j)) pool.push(j)
  }
  const out = []
  while (out.length < 2 && pool.length) {
    const [j] = pool.splice(Math.floor(rand() * pool.length), 1)
    if (cards[j][1].some(s => taken.has(s))) continue
    for (const s of cards[j][1]) taken.add(s)
    out.push(j)
  }
  return out
}

// Join the states of two devices. The most recent record of each word
// stays.
export const merge = (a, b) => {
  const out = { ...a }
  for (const [w, c] of Object.entries(b)) {
    if (!out[w] || c.t > out[w].t) out[w] = c
  }
  return out
}
