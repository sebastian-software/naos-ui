// Data and helpers of the `news` benchmark.

import { createRandom, sentence } from "./random.js"

export const PAGE = 100
export const categories = ["Business", "Culture", "Science", "Sports"]

const authors = ["A. Novak", "J. Okafor", "L. Meyer", "M. Rossi", "S. Tanaka"]

/**
 * The articles with the ids `first` to `first + count - 1`.
 *
 * @param {number} first
 * @param {number} count
 * @returns {import("./news-data.js").Article[]}
 */
export function buildArticles(first, count) {
  return Array.from({ length: count }, (_, index) => {
    const id = first + index
    const random = createRandom(0x2e35 + id * 31)
    return {
      author: authors[random(authors.length)],
      category: categories[random(categories.length)],
      excerpt: `${sentence(random, random(12) + 14)} ${sentence(random, random(12) + 10)}`,
      id,
      minutes: random(9) + 2,
      title: sentence(random, random(5) + 5).slice(0, -1),
    }
  })
}

/** @param {import("./news-data.js").Article} article */
export const articleMeta = (article) =>
  `${article.category} · ${article.author} · ${article.minutes} min`

/**
 * Hydrates when the benchmark driver asks for it, so that the driver can
 * measure it. The page counts as ready once this has been called.
 *
 * @param {() => void} hydrate
 */
export function whenHydrationStarts(hydrate) {
  window.addEventListener("bench-hydrate", hydrate, { once: true })
  document.documentElement.dataset.benchReady = "true"
}
