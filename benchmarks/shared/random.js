// Seeded PRNG for the generated benchmark data: every page of every variant
// renders exactly the same text, which removes one source of noise.

/**
 * mulberry32: small, fast, deterministic.
 *
 * @param {number} seed
 * @returns {(max: number) => number} Integers from 0 to `max - 1`.
 */
export function createRandom(seed) {
  let state = seed | 0
  return (max) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return (((t ^ (t >>> 14)) >>> 0) % max) | 0
  }
}

const words = (
  "the release ships next week and every team gets a short summary before it goes out " +
  "please check the numbers again because the last report was missing two regions " +
  "we moved the meeting to monday so that everyone can join from home " +
  "a smaller change is easier to review and much easier to undo later"
).split(" ")

/**
 * A sentence of `length` words.
 *
 * @param {(max: number) => number} random
 * @param {number} length
 */
export function sentence(random, length) {
  let text = ""
  for (let index = 0; index < length; index += 1) {
    text += (index === 0 ? "" : " ") + words[random(words.length)]
  }
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}
