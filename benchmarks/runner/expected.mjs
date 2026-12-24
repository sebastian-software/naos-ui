// The model the in-page driver verifies against.

import { buildChunks, buildConversations } from "../shared/chat-data.js"
import { TICKS, databasesAt } from "../shared/dbmon-data.js"
import { LARGE, fields, messages, requiredMessage, sampleValues } from "../shared/form-data.js"
import { articleMeta, buildArticles } from "../shared/news-data.js"

/** Ids the driver may ask for: 5 warmup runs of 1,000 plus one run of 10,000, with headroom. */
const EXPECTED_IDS = 20_000

/** Articles after the largest number of clicks on "load more" (2 for warmup, 3 measured). */
const NEWS_ARTICLES = 600

/**
 * What the modules in shared/ generate, keyed by benchmark. The rows and
 * cards of shared/data.js are indexed by `id - 1`.
 *
 * Every page starts with a fresh copy of that module, so the label (and card
 * value) of an id is the same in every page of every variant. The driver
 * compares each rendered row and component with this model instead of
 * spot-checking a few of them. A variant built from a different data.js
 * therefore fails verification, which is intended: variants are only
 * comparable when they render the same data.
 *
 * @returns {Promise<Record<string, Record<string, unknown>>>}
 */
export async function expectedData() {
  // A query string gives each call its own module instance (own seed and id counter).
  const fresh = (purpose) => import(`../shared/data.js?expected=${purpose}`)
  const rows = (await fresh("rows")).buildData(EXPECTED_IDS).map((row) => row.label)
  const cards = (await fresh("cards"))
    .buildCards(EXPECTED_IDS)
    .map(({ label, value }) => ({ label, value }))
  return {
    chat: {
      chunks: buildChunks(200),
      conversations: buildConversations().map((conversation) => conversation.messages),
    },
    components: { cards },
    dbmon: { ticks: Array.from({ length: TICKS }, (_, tick) => databasesAt(tick)) },
    form: {
      fields: fields.map((field) => ({
        ...field,
        invalidMessage: messages[field.key],
        requiredMessage: requiredMessage(field),
      })),
      samples: Array.from({ length: LARGE }, (_, index) => sampleValues(index + 1)),
    },
    news: {
      articles: buildArticles(1, NEWS_ARTICLES).map((article) => ({
        ...article,
        meta: articleMeta(article),
      })),
    },
    table: { rows },
    "table-components": { rows },
  }
}
