import { tsxLanguage } from "@codemirror/lang-javascript"
import { Language, syntaxTree } from "@codemirror/language"
import { EditorState, Text } from "@codemirror/state"
import { Parser, type PartialParse } from "@lezer/common"
import { describe, expect, it } from "vitest"

import { documentPosition, StackSafeParser, stackSafeTsx } from "./editor"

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

/** A parser that fails like Lezer's tree builder does on very deep input. */
class ThrowingParser extends Parser {
  constructor(
    private readonly error: Error,
    private readonly stoppedAt: number | null = null,
  ) {
    super()
  }

  createParse(): PartialParse {
    const error = this.error
    return {
      advance() {
        throw error
      },
      parsedPos: 0,
      stopAt() {},
      stoppedAt: this.stoppedAt,
    }
  }
}

function stateWith(parser: Parser, doc: string): EditorState {
  const language = new Language(tsxLanguage.data, parser, [], tsxLanguage.name)
  return EditorState.create({ doc, extensions: language.extension })
}

describe("stack-safe TSX parsing", () => {
  const topNode = tsxLanguage.parser.topNode

  it("ends the parse with an empty tree when the parser runs out of stack", () => {
    for (const error of [
      new RangeError("Maximum call stack size exceeded"),
      Object.assign(new Error("too much recursion"), { name: "InternalError" }),
    ]) {
      let overflows = 0
      const parser = new StackSafeParser(new ThrowingParser(error), topNode, () => overflows++)
      const tree = parser.parse("<a><b></b></a>")
      expect(overflows).toBe(1)
      expect(tree.type).toBe(topNode)
      expect(tree.children).toEqual([])
      expect(tree.length).toBe(14)
    }
  })

  it("stops the fallback tree where the parse was told to stop", () => {
    const parser = new StackSafeParser(
      new ThrowingParser(new RangeError("call stack"), 10),
      topNode,
    )
    const parse = parser.startParse("x".repeat(40))
    expect(parse.advance()?.length).toBe(10)
    expect(parse.parsedPos).toBe(10)

    const ranged = parser.startParse("x".repeat(40), [], [{ from: 5, to: 30 }])
    expect(ranged.advance()?.length).toBe(5)
    expect(ranged.parsedPos).toBe(10)
    const whole = new StackSafeParser(new ThrowingParser(new RangeError("call stack")), topNode)
    expect(whole.parse("x".repeat(40), [], [{ from: 5, to: 30 }]).length).toBe(25)
  })

  it("lets other errors through", () => {
    const parser = new StackSafeParser(new ThrowingParser(new TypeError("bug")), topNode)
    expect(() => parser.parse("<a/>")).toThrow(TypeError)
    const offset = new StackSafeParser(
      new ThrowingParser(new RangeError("Invalid array length")),
      topNode,
    )
    expect(() => offset.parse("<a/>")).toThrow(RangeError)
  })

  it("keeps edits and language data when the parse overflows inside a transaction", () => {
    const overflow = new RangeError("Maximum call stack size exceeded")
    const state = stateWith(new StackSafeParser(new ThrowingParser(overflow), topNode), "<a></a>")
    // Without the guard, the language state field throws out of the update.
    expect(() => stateWith(new ThrowingParser(overflow), "<a></a>")).toThrow(RangeError)

    const next = state.update({ changes: { from: 3, insert: "deep" } }).state
    expect(next.doc.toString()).toBe("<a>deep</a>")
    expect(syntaxTree(next).type).toBe(topNode)
    expect(next.languageDataAt("commentTokens", 0)).toEqual([
      { line: "//", block: { open: "/*", close: "*/" } },
    ])
  })

  it("parses ordinary TSX exactly like the plain TSX language", () => {
    const doc =
      "export function A(props: { n: number }) {\n  return <p class={clx('a')}>{props.n}</p>\n}\n"
    const guarded = EditorState.create({ doc, extensions: stackSafeTsx() })
    const plain = EditorState.create({ doc, extensions: tsxLanguage })
    expect(syntaxTree(guarded).toString()).toBe(syntaxTree(plain).toString())
    expect(syntaxTree(guarded).toString()).toContain("JSXElement")
  })
})
