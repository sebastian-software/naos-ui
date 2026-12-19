import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import { isEngineTrap, PlaygroundCompiler } from "./compiler"

const wasmModulePath = fileURLToPath(
  new URL("../../../packages/compiler-wasm/native/naos-compiler.wasm", import.meta.url),
)

const counterSource = `export function Counter({ label = "Count" }) {
  return <p>{label}</p>
}
`

describe.skipIf(!existsSync(wasmModulePath))("playground compiler", () => {
  it("restarts the WebAssembly instance after a trap", async () => {
    const compiler = await PlaygroundCompiler.fromResponse(
      new Response(readFileSync(wasmModulePath), {
        headers: { "content-type": "application/wasm" },
      }),
    )
    expect(compiler.transform(counterSource, "play1").ok).toBe(true)

    // Sweep across naos-core's shadow-stack peak (around 1400-1600 levels)
    // up to input the parser cannot even build. naos-core rejects trees
    // deeper than 1000 levels with a diagnostic; deeper input still exhausts
    // the host stack while parsing and traps. No depth may overflow the
    // shadow stack ("out of bounds"): on x64 Chromium that crashes the
    // renderer instead of trapping.
    let trapped = 0
    for (const depth of [1000, 1200, 1400, 1500, 1600, 1800, 20_000]) {
      const deep = compiler.transform(
        `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`,
        "play2",
      )
      expect(deep.ok, `depth ${depth}`).toBe(false)
      if (!deep.ok) {
        const code = deep.diagnostics[0]?.code
        expect(["NAOS_NESTING_TOO_DEEP", "NAOS_WASM_TRAP"]).toContain(code)
        expect(deep.message, `depth ${depth}`).not.toContain("out of bounds")
        if (code === "NAOS_WASM_TRAP") trapped += 1
      }
    }
    expect(trapped).toBeGreaterThan(0)

    const after = compiler.transform(counterSource, "play3")
    expect(after).toMatchObject({ ok: true, tagName: "play3-counter" })
  })

  it("compiles nesting that overflowed the default 1 MiB wasm stack", async () => {
    const compiler = await PlaygroundCompiler.fromResponse(
      new Response(readFileSync(wasmModulePath), {
        headers: { "content-type": "application/wasm" },
      }),
    )
    // Just under naos-core's 1000-level nesting limit.
    const depth = 900
    const deep = compiler.transform(
      `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`,
      "play4",
    )
    expect(deep).toMatchObject({ ok: true, tagName: "play4-deep" })
  })

  it("treats native stack exhaustion in every engine as a trap", () => {
    // SpiderMonkey reports "too much recursion" as an InternalError.
    const firefoxOverflow = Object.assign(new Error("too much recursion"), {
      name: "InternalError",
    })
    expect(isEngineTrap(firefoxOverflow)).toBe(true)
    expect(isEngineTrap(new RangeError("Maximum call stack size exceeded"))).toBe(true)
    expect(isEngineTrap(new WebAssembly.RuntimeError("unreachable"))).toBe(true)
    expect(isEngineTrap(new TypeError("not a function"))).toBe(false)
    // JS glue failures are not traps and must surface unchanged.
    expect(isEngineTrap(new RangeError("Invalid string length"))).toBe(false)
    expect(isEngineTrap(new RangeError("Invalid typed array length: -4"))).toBe(false)
    const otherInternal = Object.assign(new Error("script stack space quota"), {
      name: "InternalError",
    })
    expect(isEngineTrap(otherInternal)).toBe(false)
  })
})
