// The model the in-page driver verifies against.

/** Ids the driver may ask for: 5 warmup runs of 1,000 plus one run of 10,000, with headroom. */
const EXPECTED_IDS = 20_000

/**
 * What shared/data.js generates, indexed by `id - 1`, keyed by benchmark.
 *
 * Every page starts with a fresh copy of that module, so the label (and card
 * value) of an id is the same in every page of every variant. The driver
 * compares each rendered row and component with this model instead of
 * spot-checking a few of them. A variant built from a different data.js
 * therefore fails verification, which is intended: variants are only
 * comparable when they render the same data.
 *
 * @returns {Promise<Record<string, { rows?: string[], cards?: { label: string, value: number }[] }>>}
 */
export async function expectedData() {
  // A query string gives each call its own module instance (own seed and id counter).
  const fresh = (purpose) => import(`../shared/data.js?expected=${purpose}`)
  const rows = (await fresh("rows")).buildData(EXPECTED_IDS).map((row) => row.label)
  const cards = (await fresh("cards"))
    .buildCards(EXPECTED_IDS)
    .map(({ label, value }) => ({ label, value }))
  return { components: { cards }, table: { rows }, "table-components": { rows } }
}
