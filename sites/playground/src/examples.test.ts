import { transformWithOxc } from "vite"
import { describe, expect, it } from "vitest"

import { transformComponent } from "../../../packages/compiler/dist/index.mjs"
import primitives from "../../../packages/primitives/package.json"
import { componentExamples } from "../../shared/component-examples"
import { examples } from "./examples"

describe("playground catalogue", () => {
  it("includes every public primitive in an editable example", () => {
    const tags = new Set(componentExamples.flatMap((example) => example.tags))
    const entries = Object.keys(primitives.exports).filter(
      (entry) => entry !== "." && !entry.endsWith(".json"),
    )
    expect([...tags].sort()).toEqual(entries.map((entry) => "naos-" + entry.slice(2)).sort())
  })

  it("has a unique link for every example", () => {
    expect(new Set(examples.map((example) => example.id)).size).toBe(examples.length)
  })

  it("compiles every editable example into valid browser JavaScript", async () => {
    for (const example of examples) {
      const result = transformComponent({
        source: example.source,
        filename: "playground.wc.tsx",
      })
      expect(result.tagName, example.id).toContain("-")
      expect(result.code.length, example.id).toBeGreaterThan(0)
      await transformWithOxc(result.code, `${example.id}.js`, { lang: "js" })
    }
  })
})
