import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { rolldown } from "rolldown"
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

const run = promisify(execFile)
const typescript = dirname(fileURLToPath(import.meta.resolve("typescript/package.json")))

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
  vi.unstubAllEnvs()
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
      expect(declaration.match(/declare class TableElement/g), file).toHaveLength(1)
    }
  })

  it("leaves the tag of a component with `define: false` to the library's subclass", async () => {
    await writeFile(
      join(root, "src/field.wc.tsx"),
      `export const options = { define: false }

export function Field({ label = "" }: { label?: string }) {
  return <b>{label}</b>
}
`,
    )
    await writeFile(
      join(root, "src/index.ts"),
      `import { Field as FieldBase } from "./field.wc"

// The component is a function in its source and a class in every other file.
const Base = FieldBase as unknown as new () => HTMLElement & { label: string }

export class Field extends Base {
  clear(): void {
    this.label = ""
  }
}
export { FieldBase }

declare global {
  interface HTMLElementTagNameMap {
    "lib-field": Field
  }
}
`,
    )
    const declaration = await (await buildLibrary())("index.d.ts")

    expect(declaration).toContain("declare class FieldElement extends HTMLElement")
    expect(declaration.match(/"lib-field":/g)).toHaveLength(1)
    expect(declaration).toMatch(/"lib-field": Field;/)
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

  it.each([
    ["ESM", "index.js"],
    ["CommonJS", "index.cjs"],
  ])("type-checks in a strict %s consumer", async (_label, file) => {
    await writeFile(
      join(root, "src", "card.wc.tsx"),
      `export type CardProps = { size?: "small" | "large"; tone?: "calm" | "loud"; level?: 1 | 2; dir?: "ltr" | "rtl" }

export const options = { tag: "lib-card" }

export function Card({ size, tone = "calm", level, dir = "ltr" }: CardProps) {
  return <p dir={dir}>{size}{tone}{level}</p>
}

// Types that refer to what the compiled module no longer has.
export type CardInput = Parameters<typeof Card>[0]
export type CardOptions = typeof options
`,
    )
    // Types that are called like something in the generated declaration.
    await writeFile(
      join(root, "src", "note.wc.tsx"),
      `export type NoteElement = { size?: "small" | "large" }

export function Note({ size }: NoteElement) {
  return <p>{size}</p>
}
`,
    )
    await writeFile(
      join(root, "src", "chip.wc.tsx"),
      `type NonNullable = "small" | "large"

export function Chip({ size, tone }: { size?: NonNullable; tone?: "calm" | "loud" }) {
  return <p>{size}{tone}</p>
}
`,
    )
    await writeFile(
      join(root, "src", "index.ts"),
      'export * from "./card.wc"\nexport * from "./chip.wc"\nexport * from "./note.wc"\n',
    )
    await buildLibrary({ format: ["esm", "cjs"] }, { mode: "production" })
    await writeFile(
      join(root, "consumer.ts"),
      `import { Card, type CardInput, type CardOptions, Chip, Note, type NoteElement } from "./dist/${file}"

const input: CardInput = { size: "small" }
const options: CardOptions = { tag: "x" }
// Without a default, props start empty.
const unset: Pick<Card, "size" | "level"> = { size: "", level: 0 }
const card = new Card()
card.size = "large"
card.tone = "loud"
card.level = 2
card.dir = "rtl"

// @ts-expect-error not one of the sizes
card.size = "huge"
// @ts-expect-error tone has a default, so it is never empty
card.tone = ""
// @ts-expect-error not one of the levels
card.level = 3
// @ts-expect-error not one of the sizes
document.createElement("lib-card").size = "huge"

const noteProps: NoteElement = { size: "small" }
const note: Note = document.createElement("lib-note")
note.size = "large"
// @ts-expect-error not one of the sizes
new Note().size = "huge"
const chipTone: string = new Chip().tone

export { chipTone, input, noteProps, options, unset }
`,
    )
    await writeFile(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { module: "nodenext", noEmit: true, strict: true, types: [] },
        files: ["consumer.ts"],
      }),
    )
    const check = run(process.execPath, [join(typescript, "bin/tsc"), "-p", root])
    await expect(check.catch((error: { stdout: string }) => error)).resolves.toMatchObject({
      stdout: "",
    })
  })

  it("doesn't change how the same plugin instance builds with Rolldown", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const plugin = naosPlugin.rolldown()
    const bundle = async () => {
      const build = await rolldown({
        external: /^@naos-ui\//,
        input: join(root, "src/pill.wc.tsx"),
        plugins: [plugin],
      })
      const { output } = await build.generate()
      await build.close()
      return output[0].code
    }

    const before = await bundle()
    expect(before).not.toContain("import.meta.env")
    const read = await buildLibrary({ plugins: [plugin] })
    expect(await read("index.js")).toContain("import.meta.env?.DEV")
    expect(await bundle()).toBe(before)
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
