// Data of the `dbmon` benchmark: 50 database clusters with one follower each.
// Every tick has completely new objects, like the responses of a monitoring
// endpoint that is polled: the app has to find out what changed. They are
// generated up front, so that the operations do not measure the generator.

import { createRandom } from "./random.js"

const statements = [
  "SELECT blah FROM something",
  "<IDLE> in transaction",
  "vacuum",
  "UPDATE accounts SET balance = balance",
]

/** @param {number} elapsed Hundredths of a second. */
function elapsedClass(elapsed) {
  if (elapsed >= 1000) return "query elapsed warn-long"
  if (elapsed >= 100) return "query elapsed warn"
  return "query elapsed short"
}

/** @param {number} count */
function countClass(count) {
  if (count >= 20) return "label label-important"
  if (count >= 10) return "label label-warning"
  return "label label-success"
}

/** The driver shows tick 0, runs 3 ticks for warmup and measures up to 20. */
export const TICKS = 24

/** @param {number} tick */
function buildDatabases(tick) {
  const random = createRandom(0x5d0e + tick * 7919)
  const databases = []
  for (let index = 0; index < 100; index += 1) {
    const cluster = `cluster${(index >> 1) + 1}`
    const count = random(30) + 1
    const queries = []
    for (let query = 0; query < 5; query += 1) {
      // Mostly short queries, some above a second, few above ten.
      const kind = random(10)
      const elapsed = random(kind === 0 ? 1500 : kind < 4 ? 300 : 100)
      queries.push({
        className: elapsedClass(elapsed),
        elapsed: (elapsed / 100).toFixed(2),
        id: query,
        statement: statements[random(statements.length)],
      })
    }
    databases.push({
      count,
      countClass: countClass(count),
      name: index % 2 === 0 ? cluster : `${cluster} follower`,
      queries,
    })
  }
  return databases
}

const ticks = Array.from({ length: TICKS }, (_, tick) => buildDatabases(tick))

/**
 * The 100 rows shown after `tick` updates.
 *
 * @param {number} tick
 * @returns {import("./dbmon-data.js").Database[]}
 */
export function databasesAt(tick) {
  return ticks[tick]
}
