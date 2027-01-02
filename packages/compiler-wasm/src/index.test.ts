import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import { getNativeInfo, renderDeclarativeShadowDom, transformComponent } from "./index.js"

const wasmModulePath = fileURLToPath(new URL("../native/naos-compiler.wasm", import.meta.url))
const wasmModuleAvailable = existsSync(wasmModulePath)
if (!wasmModuleAvailable) {
  console.warn(
    `[compiler-wasm] skipping binding tests - missing ${wasmModulePath}. Run \`pnpm --filter @naos-ui/compiler-wasm build\` with a Rust toolchain.`,
  )
}

const nativeBindingPath = fileURLToPath(
  new URL("../../compiler/native/naos-node.node", import.meta.url),
)
const nativeBindingAvailable = existsSync(nativeBindingPath)

const counterSource = `import { state } from "@naos-ui/core"

export function Counter({ label = "Count" }) {
  const count = state(0)

  return <button onClick={() => count.set(count() + 1)}>{label}: {count()}</button>
}
`

const baseRequest = {
  filename: "counter.wc.tsx",
  packageName: "@naos-ui/wasm-test",
  packageVersion: "1.2.3",
  tagPrefix: "wasm",
}

describe.skipIf(!wasmModuleAvailable)("@naos-ui/compiler-wasm", () => {
  it("reports the compiler core version", () => {
    expect(getNativeInfo().coreVersion).toMatch(/^\d+\.\d+\.\d+/)
  })

  it("transforms components with the N-API result shape", () => {
    const result = transformComponent({ ...baseRequest, source: counterSource })

    expect(result.code).toContain('__naosDefineComponent("wasm-counter"')
    expect(result.tagName).toBe("wasm-counter")
    expect(result.className).toBe("CounterElement")
    expect(result.exportName).toBe("Counter")
    expect(result.hasChanged).toBe(true)
    expect(result.define).toBe(true)
    expect(result.formAssociated).toBe(false)
    expect(result.props).toEqual([
      expect.objectContaining({ attributeName: "label", kind: "string", propName: "label" }),
    ])
    expect(result.packageName).toBe("@naos-ui/wasm-test")
    expect(result.packageVersion).toBe("1.2.3")
    expect(result.tagPrefix).toBe("wasm")
    expect(result.map?.mappings.length).toBeGreaterThan(0)
    expect(result.map?.sourcesContent).toEqual([counterSource])
  })

  it("reports that a component with `define: false` doesn't register itself", () => {
    const source = `export const options = { define: false };\n${counterSource}`
    const result = transformComponent({ ...baseRequest, source })

    expect(result.define).toBe(false)
    expect(result.code).not.toContain("__naosDefineComponent(")
  })

  it("reports form association for a control without an authored validator", () => {
    const result = transformComponent({
      ...baseRequest,
      source: `import { formControl } from "@naos-ui/core";
        export function Field() {
          const form = formControl({ value: () => "ready" });
          return <span />;
        }`,
    })
    expect(result.formAssociated).toBe(true)
    expect(result.code).toContain("__naosDefineForm(this, {")
  })

  it.skipIf(!nativeBindingAvailable)("matches the native binding output", () => {
    const nativeRequire = createRequire(import.meta.url)
    const native = nativeRequire(nativeBindingPath) as {
      transformComponent: (request: object) => { code: string; map?: unknown }
    }
    const request = { ...baseRequest, source: counterSource }
    expect(transformComponent(request).code).toBe(native.transformComponent(request).code)

    const noMapRequest = { ...request, sourcemap: false }
    const wasmNoMap = transformComponent(noMapRequest)
    const nativeNoMap = native.transformComponent(noMapRequest)
    expect(wasmNoMap.code).toBe(nativeNoMap.code)
    expect(wasmNoMap.map).toBeUndefined()
    expect(nativeNoMap.map).toBeUndefined()
  })

  it("skips source map generation when sourcemap is false", () => {
    const disabled = transformComponent({
      ...baseRequest,
      source: counterSource,
      sourcemap: false,
    })
    const enabled = transformComponent({
      ...baseRequest,
      source: counterSource,
      sourcemap: true,
    })

    expect(disabled.map).toBeUndefined()
    expect("map" in disabled).toBe(false)
    expect(enabled.map?.mappings.length).toBeGreaterThan(0)
    expect(disabled.code).toBe(enabled.code)
  })

  it("forwards compile mode and matches native production/development output", () => {
    const source = `import { For, inspect, state } from "@naos-ui/core"
export function List() {
  const items = state([{ id: 1, name: "a" }])
  inspect(items())
  return <ul><For each={items()}>{(item) => <li key={item.id}>{item.name}</li>}</For></ul>
}
`
    const prod = transformComponent({ ...baseRequest, mode: "production", source })
    const dev = transformComponent({ ...baseRequest, mode: "development", source })

    expect(prod.code).not.toContain("#isDevelopment")
    expect(prod.code).not.toContain("warnDuplicateKey")
    expect(prod.code).not.toContain("console.debug")
    expect(dev.code).toContain("warnDuplicateKey")
    expect(dev.code).toContain("console.debug")
    expect(dev.code).not.toContain("import.meta.env")

    if (nativeBindingAvailable) {
      const nativeRequire = createRequire(import.meta.url)
      const native = nativeRequire(nativeBindingPath) as {
        transformComponent: (request: object) => { code: string }
      }
      expect(prod.code).toBe(
        native.transformComponent({ ...baseRequest, mode: "production", source }).code,
      )
      expect(dev.code).toBe(
        native.transformComponent({ ...baseRequest, mode: "development", source }).code,
      )
    }
  })

  it("reads `<For virtual>` numbers from module constants like the native binding", () => {
    const source = `import { For } from "@naos-ui/core"
import { GAP } from "./sizes.ts"
const ROW: number = 36
export function List({ rows = [] }: { rows?: number[] }) {
  return <ul><For each={rows} virtual={{ size: (ROW as number) + GAP }}>{(row) => <li key={row}>{row}</li>}</For></ul>
}
`
    const { code } = transformComponent({ ...baseRequest, source })
    expect(code).toMatch(
      /const __naosVirtualNode1Numbers = \(\) => \(\{ size: \(ROW *\) \+ GAP \}\);/u,
    )
    if (nativeBindingAvailable) {
      const native = createRequire(import.meta.url)(nativeBindingPath) as {
        transformComponent: (request: object) => { code: string }
      }
      expect(code).toBe(native.transformComponent({ ...baseRequest, source }).code)
    }
  })

  it("throws the shared diagnostics reason payload on compile errors", () => {
    let thrown: Error | null = null
    try {
      transformComponent({
        ...baseRequest,
        source: "export function Broken() {\n  return <p>{flag ? <b>yes</b> : <i>no</i>}</p>\n}\n",
        filename: "broken.wc.tsx",
      })
    } catch (error) {
      thrown = error as Error
    }

    expect(thrown?.message.startsWith("NAOS_COMPILER_DIAGNOSTICS:")).toBe(true)
    const payload = JSON.parse(
      thrown?.message.slice("NAOS_COMPILER_DIAGNOSTICS:".length) ?? "{}",
    ) as { diagnostics: Array<{ code: string }> }
    expect(payload.diagnostics[0]?.code).toBe("NAOS_UNSUPPORTED_CONDITIONAL_JSX")
  })

  it("compiles nesting that overflowed the default 1 MiB wasm stack", () => {
    // Just under naos-core's 1000-level nesting limit.
    const depth = 900
    const deepSource = `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`
    expect(
      transformComponent({ ...baseRequest, source: deepSource, filename: "deep.wc.tsx" }).tagName,
    ).toBe("wasm-deep")
  })

  it("keeps compiling after input that traps the WebAssembly instance", () => {
    // Sweep across the depths where naos-core peaks on the shadow stack
    // (around 1400-1600 levels) up to input the parser cannot even build.
    // naos-core rejects trees deeper than 1000 levels with
    // NAOS_NESTING_TOO_DEEP; deeper input still exhausts the host stack while
    // parsing and traps. Both arrive through the diagnostics contract. It must never overflow the shadow stack in
    // linear memory ("out of bounds"): on x64 Chromium that crashes the
    // renderer. The next call still works after every trap.
    let trapped = 0
    for (const depth of [1000, 1200, 1400, 1500, 1600, 1800, 20_000]) {
      const deepSource = `export function Deep() { return ${"<div>".repeat(depth)}x${"</div>".repeat(depth)} }`
      let compiled = false
      try {
        transformComponent({ ...baseRequest, source: deepSource, filename: "deep.wc.tsx" })
        compiled = true
      } catch (error) {
        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message.startsWith("NAOS_COMPILER_DIAGNOSTICS:")).toBe(true)
        expect(message, `depth ${depth}`).not.toContain("out of bounds")
        const payload = JSON.parse(message.slice("NAOS_COMPILER_DIAGNOSTICS:".length)) as {
          diagnostics: Array<{ code: string; docsUrl?: string }>
        }
        const [diagnostic] = payload.diagnostics
        expect(["NAOS_NESTING_TOO_DEEP", "NAOS_WASM_TRAP"]).toContain(diagnostic?.code)
        expect(diagnostic?.docsUrl).toMatch(/compiler-diagnostics\.md#naos_/)
        if (diagnostic?.code === "NAOS_WASM_TRAP") trapped += 1
      }
      expect(compiled, `depth ${depth} should be rejected`).toBe(false)
      expect(transformComponent({ ...baseRequest, source: counterSource }).tagName).toBe(
        "wasm-counter",
      )
    }
    expect(trapped).toBeGreaterThan(0)
    expect(getNativeInfo().coreVersion).toMatch(/^\d+\.\d+\.\d+/)
  })

  it("prerenders Declarative Shadow DOM host HTML", () => {
    const result = renderDeclarativeShadowDom({
      ...baseRequest,
      source: counterSource,
      propsJson: '{"label":"Served"}',
    })

    expect(result.tagName).toBe("wasm-counter")
    expect(result.usesDeclarativeShadowDom).toBe(true)
    expect(result.html).toContain("<wasm-counter")
    expect(result.html).toContain("Served")
  })
})
