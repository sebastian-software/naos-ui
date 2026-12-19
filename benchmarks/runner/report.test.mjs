import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { compareReport, computeStatistics, detailReport, frameworkReport } from "./report.mjs"
import { createRandom } from "./stats.mjs"

const sample = (total) => ({ frame: total / 2, frames: 1, script: total / 2, total })
const steady = [10, 10.2, 9.9, 10.1, 10, 10.3, 9.8, 10].map(sample)

function task(framework) {
  return { bench: "table", framework, op: "swap", throttle: 1 }
}

describe("benchmark reports with failed variants", () => {
  it("does not compare a candidate that failed after a few fast samples", () => {
    const results = new Map([
      [
        "naos/table/swap",
        {
          task: task("naos"),
          variants: {
            base: { samples: steady },
            exp: { failed: "verification failed: row 2", samples: [5, 5.1, 4.9].map(sample) },
          },
        },
      ],
    ])
    computeStatistics(results, createRandom(1))
    assert.deepEqual(results.get("naos/table/swap").variants.exp.stats, {})

    const report = compareReport(results, ["base", "exp"], "total", createRandom(2))
    assert.deepEqual(report.comparisons, [])
    assert.deepEqual(report.summaries, [])
    assert.match(report.text, /naos\s+table\s+swap\s+10\.0\s+FAILED/)
    assert.doesNotMatch(report.text, /-50/)

    assert.match(
      detailReport(results, ["base", "exp"], "total"),
      /exp\s+naos\s+table\s+swap\s+FAILED/,
    )
  })

  it("leaves a failed framework out of ratios and the geometric mean", () => {
    const results = new Map([
      ["vanilla/table/swap", { task: task("vanilla"), variants: { main: { samples: steady } } }],
      [
        "react/table/swap",
        {
          task: task("react"),
          variants: { main: { failed: "verification failed", samples: [sample(2)] } },
        },
      ],
    ])
    computeStatistics(results, createRandom(1))

    const text = frameworkReport(results, "main")
    assert.match(text, /FAILED/)
    assert.doesNotMatch(text, /0\.20x/)
    assert.doesNotMatch(text, /geometric mean/)
  })

  it("counts geometric-mean ops per candidate", () => {
    const entry = (op, variants) => [
      `naos/table/${op}`,
      { task: { ...task("naos"), op }, variants },
    ]
    const results = new Map([
      entry("swap", {
        base: { samples: steady },
        a: { failed: "verification failed", samples: [] },
        b: { samples: steady },
      }),
      entry("clear", { base: { samples: steady }, a: { samples: steady }, b: { samples: steady } }),
    ])
    computeStatistics(results, createRandom(1))

    const { summaries } = compareReport(results, ["base", "a", "b"], "total", createRandom(2))
    const naos = Object.fromEntries(
      summaries.filter((s) => s.group === "naos").map((s) => [s.candidate, s.ops]),
    )
    assert.deepEqual(naos, { a: 1, b: 2 })
    const text = compareReport(results, ["base", "a", "b"], "total", createRandom(2)).text
    assert.match(text.split("\n").findLast((line) => line.startsWith("naos ")) ?? "", /\s1\s.*\s2$/)
  })
})
