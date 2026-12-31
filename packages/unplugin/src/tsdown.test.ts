import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { build, type InlineConfig } from "tsdown"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { naosPlugin, type NaosUnpluginOptions } from "./index.js"

const FILES = {
  "package.json": '{"name":"lib","version":"1.0.0","type":"module","naos":{"tagPrefix":"lib"}}\n',
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      jsx: "preserve",
      module: "esnext",
      moduleResolution: "bundler",
      strict: true,
      target: "es2023",
      types: [],
    },
    include: ["src"],
  }),
  "src/css.d.ts": 'declare module "*.css?inline" {\n  const css: string\n  export default css\n}\n',
  "src/table.css": "/* note */\n:host {\n  display: block;\n}\n",
  "src/types.ts": "export interface Row {\n  id: string\n}\n",
  "src/table.wc.tsx": `import { event } from "@naos-ui/core"
import css from "./table.css?inline"
import type { Row } from "./types"

export type TableProps = { rows: Row[]; order?: string[]; title?: string }
export const PAGE_SIZE = 10

/** Styles of the table. */
export const options = { styles: [css] }

/** Shows rows. */
export function Table({ rows, order = ["asc"], title = "Rows" }: TableProps) {
  const select = event<{ id: string }>("select")
  return <button onClick={() => select.emit({ id: "1" })}>{title}{rows.length}{order.length}</button>
}
`,
  "src/pill.wc.tsx": `export default function Pill({ format }: { format?: (value: string) => string }) {
  return <b>{format ? format("x") : "x"}</b>
}
`,
  "src/index.ts": `export { PAGE_SIZE, Table, type TableProps } from "./table.wc"
export { default as Pill } from "./pill.wc.tsx"
`,
}

let root: string

beforeEach(async () => {
  // TypeScript compares real paths, and the temp directory can be a link.
  root = await realpath(await mkdtemp(join(tmpdir(), "naos-unplugin-tsdown-")))
  await mkdir(join(root, "src"))
  for (const [path, contents] of Object.entries(FILES)) {
    await writeFile(join(root, path), contents)
  }
})

afterEach(async () => {
  await rm(root, { force: true, recursive: true })
})

async function buildLibrary(config: InlineConfig = {}, options?: NaosUnpluginOptions) {
  await build({
    config: false,
    cwd: root,
    deps: { neverBundle: true },
    dts: true,
    entry: ["src/index.ts"],
    format: "esm",
    logLevel: "silent",
    platform: "neutral",
    plugins: [naosPlugin.rolldown(options)],
    ...config,
  })
  return (file: string) => readFile(join(root, "dist", file), "utf8")
}

describe("tsdown", () => {
  it("declares the element class for ESM and CommonJS", async () => {
    const read = await buildLibrary({ format: ["esm", "cjs"] }, { mode: "production" })

    for (const file of ["index.d.ts", "index.d.cts"]) {
      const declaration = await read(file)
      expect(declaration, file).toContain("/** Shows rows. */\ndeclare class TableElement")
      expect(declaration, file).toContain('"lib-table": TableElement;')
      expect(declaration, file).toContain('"lib-pill": PillElement;')
      expect(declaration, file).toMatch(
        /export \{.*PillElement as Pill, TableElement as Table, type TableProps \}/,
      )
      expect(declaration, file).not.toContain("declare function")
    }
  })

  it("types props and events as authored", async () => {
    const read = await buildLibrary()
    const declaration = await read("index.d.ts")

    expect(declaration).toContain('rows: TableProps["rows"];')
    expect(declaration).toContain('order: Exclude<TableProps["order"], undefined>;')
    expect(declaration).toContain("title: string;")
    expect(declaration).toContain("format: ((value: string) => string) | undefined;")
    expect(declaration).toMatch(/"select": CustomEvent<\{\s*id: string;\s*\}>;/)
    // The types those refer to come along.
    expect(declaration).toContain("interface Row {")
  })

  it("keeps the module's other exports and drops the compiled-away options", async () => {
    const read = await buildLibrary()
    const [code, declaration] = [await read("index.js"), await read("index.d.ts")]

    expect(code).toContain("PAGE_SIZE")
    expect(declaration).toContain("PAGE_SIZE = 10")
    expect(declaration).not.toContain("styles")
    expect(declaration).not.toContain("Styles of the table.")
  })

  it("leaves dev checks to the app and minifies ?inline CSS by default", async () => {
    const code = await (await buildLibrary())("index.js")

    expect(code).toContain("import.meta.env?.DEV")
    expect(code).toContain(":host{display:block}")
  })

  it("respects mode and minifyCss", async () => {
    const code = await (
      await buildLibrary({}, { minifyCss: false, mode: "production" })
    )("index.js")

    expect(code).not.toContain("import.meta.env")
    expect(code).toContain("/* note */")
  })

  it("supports builds that only emit declarations", async () => {
    const read = await buildLibrary({ dts: { dtsOnly: true } })

    expect(await read("index.d.ts")).toContain("declare class TableElement")
    await expect(read("index.js")).rejects.toThrow(/ENOENT/)
  })

  it.each([
    ["an object", (probe: object) => ({ plugins: [probe] })],
    [
      "a function",
      (probe: object) => (options: { plugins?: unknown }) => ({
        ...options,
        plugins: [options.plugins, probe],
      }),
    ],
    [
      "a function that changes its argument",
      (probe: object) => (options: { plugins?: unknown[] }) => {
        options.plugins?.push(probe)
      },
    ],
  ])("keeps inputOptions given as %s", async (_label, createInputOptions) => {
    const buildStart = vi.fn()
    const inputOptions = createInputOptions({ name: "probe", buildStart })
    const read = await buildLibrary(
      { format: ["esm", "cjs"], inputOptions: inputOptions as InlineConfig["inputOptions"] },
      { mode: "production" },
    )

    expect(await read("index.d.cts")).toContain("declare class TableElement")
    // ESM, CommonJS, and the CommonJS declarations.
    expect(buildStart).toHaveBeenCalledTimes(3)
  })
})
