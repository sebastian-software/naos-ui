import { Text } from "@codemirror/state"
import { describe, expect, it } from "vitest"

import { documentPosition } from "./editor"

describe("diagnostic positions", () => {
  it("maps compiler columns (Unicode scalar values) to UTF-16 offsets", () => {
    const doc = Text.of(["const a = 1", "<p>👋 <i>x</i></p>"])
    const line = doc.line(2)
    // Column 6 is the "<" of <i>: one emoji is one column but two code units.
    expect(doc.sliceString(documentPosition(doc, 2, 6), line.to)).toBe("<i>x</i></p>")
  })

  it("clamps locations outside the document", () => {
    const doc = Text.of(["abc"])
    expect(documentPosition(doc, 0, 1)).toBe(0)
    expect(documentPosition(doc, 1, 99)).toBe(3)
    expect(documentPosition(doc, 5, 1)).toBe(3)
  })
})
