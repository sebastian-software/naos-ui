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

    // Deep enough to overflow the wasm stack (around 700 levels is enough).
    const depth = 1000
    const deep = compiler.transform(
      `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`,
      "play2",
    )
    expect(deep.ok).toBe(false)

    const after = compiler.transform(counterSource, "play3")
    expect(after).toMatchObject({ ok: true, tagName: "play3-counter" })
  })
})
