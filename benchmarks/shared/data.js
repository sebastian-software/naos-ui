// Shared, deterministic data generation for every framework implementation.
//
// js-framework-benchmark uses Math.random() for row labels. A seeded PRNG is
// used here instead so that every sample of every variant renders exactly the
// same text (identical layout work), which removes one source of noise.

const adjectives = [
  "pretty",
  "large",
  "big",
  "small",
  "tall",
  "short",
  "long",
  "handsome",
  "plain",
  "quaint",
  "clean",
  "elegant",
  "easy",
  "angry",
  "crazy",
  "helpful",
  "mushy",
  "odd",
  "unsightly",
  "adorable",
  "important",
  "inexpensive",
  "cheap",
  "expensive",
  "fancy",
]
const colours = [
  "red",
  "yellow",
  "blue",
  "green",
  "pink",
  "brown",
  "purple",
  "brown",
  "white",
  "black",
  "orange",
]
const nouns = [
  "table",
  "chair",
  "house",
  "bbq",
  "desk",
  "car",
  "pony",
  "cookie",
  "sandwich",
  "burger",
  "pizza",
  "mouse",
  "keyboard",
]

let seed = 0x2f6e2b1
let nextId = 1

/** mulberry32: small, fast, deterministic. */
function random(max) {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return (((t ^ (t >>> 14)) >>> 0) % max) | 0
}

/**
 * Creates `count` table rows with consecutive ids (starting at 1 per page
 * load) and pseudo-random three-word labels.
 *
 * @param {number} count
 * @returns {{ id: number, label: string }[]}
 */
export function buildData(count) {
  const data = []
  for (let index = 0; index < count; index += 1) {
    data.push({
      id: nextId++,
      label: `${adjectives[random(adjectives.length)]} ${colours[random(colours.length)]} ${nouns[random(nouns.length)]}`,
    })
  }
  return data
}

/**
 * Creates `count` records for the `components` benchmark.
 *
 * @param {number} count
 * @returns {{ id: number, label: string, value: number, active: boolean }[]}
 */
export function buildCards(count) {
  const cards = []
  for (let index = 0; index < count; index += 1) {
    cards.push({
      id: nextId++,
      label: `${adjectives[random(adjectives.length)]} ${nouns[random(nouns.length)]}`,
      value: random(1000),
      active: index % 3 === 0,
    })
  }
  return cards
}
