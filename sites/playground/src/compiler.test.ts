import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import { PlaygroundCompiler } from "./compiler"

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

    // Deep enough to exhaust the host's native stack.
    const depth = 20_000
    const deep = compiler.transform(
      `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`,
      "play2",
    )
    expect(deep.ok).toBe(false)
    // A shadow-stack overflow would show up as "memory access out of bounds";
    // on x64 Chromium that crashes the renderer instead of trapping.
    expect(deep.ok ? "" : deep.message).toContain("Maximum call stack size exceeded")

    const after = compiler.transform(counterSource, "play3")
    expect(after).toMatchObject({ ok: true, tagName: "play3-counter" })
  })

  it("compiles nesting that overflowed the default 1 MiB wasm stack", async () => {
    const compiler = await PlaygroundCompiler.fromResponse(
      new Response(readFileSync(wasmModulePath), {
        headers: { "content-type": "application/wasm" },
      }),
    )
    const depth = 1000
    const deep = compiler.transform(
      `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`,
      "play4",
    )
    expect(deep).toMatchObject({ ok: true, tagName: "play4-deep" })
  })
})
