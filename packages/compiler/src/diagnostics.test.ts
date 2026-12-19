import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

import {
  type NaosDiagnostic,
  NaosCompilerError,
  naosDiagnosticDocsUrl,
  renderDeclarativeShadowDom,
  transformComponent,
} from "./index.js"

// Runs the real native binding: these failures used to crash the process or
// lose their location before they reached JavaScript.
const packageJsonPath = resolve(dirname(fileURLToPath(import.meta.url)), "../package.json")

function diagnosticsOf(run: () => unknown): NaosDiagnostic[] {
  try {
    run()
  } catch (error) {
    if (error instanceof NaosCompilerError) {
      return error.diagnostics
    }
    throw error
  }
  throw new Error("expected a compiler error")
}

function compile(source: string) {
  return () => transformComponent({ filename: "probe.wc.tsx", packageJsonPath, source })
}

describe("native compiler diagnostics", () => {
  it("rejects deep nesting with a diagnostic instead of crashing the process", () => {
    // #330: 5000 levels overflowed the stack and killed Node with SIGSEGV.
    const depth = 5000
    const markup = `export function C() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`
    const parens = `export function C() { const v = ${"(".repeat(depth)}1${")".repeat(depth)}; return <p>{v}</p> }`
    for (const source of [markup, parens]) {
      const [diagnostic] = diagnosticsOf(compile(source))
      expect(diagnostic?.code).toBe("NAOS_NESTING_TOO_DEEP")
      expect(diagnostic?.loc).not.toBeNull()
    }
    const [dsd] = diagnosticsOf(() =>
      renderDeclarativeShadowDom({ filename: "probe.wc.tsx", packageJsonPath, source: markup }),
    )
    expect(dsd?.code).toBe("NAOS_NESTING_TOO_DEEP")
  })

  it("reports parse errors with a location and a docs link", () => {
    // #368: parse errors used to arrive with `loc: null`.
    const source = "export function C() {\n  const x = ;\n  return <p>hi</p>\n}\n"
    const [diagnostic] = diagnosticsOf(compile(source))
    expect(diagnostic).toMatchObject({
      code: "NAOS_PARSE_MODULE_SOURCE",
      docsUrl: naosDiagnosticDocsUrl("NAOS_PARSE_MODULE_SOURCE"),
      loc: { startLine: 2, startColumn: 13 },
      message: "Unexpected token",
    })
  })

  it("points conditional JSX diagnostics at the expression", () => {
    // #446: the location used to be the enclosing <main> on line 2.
    const source = [
      'import { state } from "@naos-ui/core"',
      "export function C() {",
      "  const open = state(false)",
      "  return (",
      "    <main>",
      "      <p>",
      "        {open() ? <b>Y</b> : <i>N</i>}",
      "      </p>",
      "    </main>",
      "  )",
      "}",
    ].join("\n")
    const [diagnostic] = diagnosticsOf(compile(source))
    expect(diagnostic?.code).toBe("NAOS_UNSUPPORTED_CONDITIONAL_JSX")
    expect(diagnostic?.loc).toMatchObject({ startLine: 7, startColumn: 10 })
    expect(diagnostic?.hint).not.toBe(diagnostic?.message)
  })

  it("links every diagnostic to its catalog row", () => {
    expect(naosDiagnosticDocsUrl("NAOS_UNSUPPORTED_SYNTAX")).toBe(
      "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md#naos_unsupported_syntax",
    )
    const [diagnostic] = diagnosticsOf(compile("export function C() {\n  return <>x</>\n}\n"))
    expect(diagnostic?.docsUrl).toBe(naosDiagnosticDocsUrl("NAOS_UNSUPPORTED_SYNTAX"))
    expect(diagnostic?.hint).toContain("single root element")
    expect(diagnostic?.loc).toMatchObject({ startLine: 2 })
  })
})
