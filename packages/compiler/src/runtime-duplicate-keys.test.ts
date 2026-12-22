// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Duplicate keys in a keyed list (#236). Every row renders with a record of
// its own, and every record the list creates is released again: a row's
// listeners, in-flight event signals, refs and keyed-selector registrations
// never outlive it. Covers plain, `motion="flip"` and virtual lists.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const virtualEntry = resolve(sourceDirectory, "../../virtual/src/index.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const logModule = `
export const log = []
export const signals = []
export function record(entry) { log.push(entry) }
export function keepSignal(signal) { signals.push(signal) }
`

const motionModule = `
export const flips = []
export function flipMovedElements(rects) { flips.push(rects.size) }
`

const listSource = (name: string, forProps: string) => `
import { For, state } from "@naos-ui/core"
import { keepSignal, record } from "./log.js"

export function ${name}() {
  const rows = state([
    { id: 1, label: "a" },
    { id: 1, label: "b" },
    { id: 2, label: "c" },
  ])
  const selected = state(0)
  const isSelected = (id: number) => selected() === id

  return (
    <section>
      <button class="unique" onClick={() => rows.set([{ id: 1, label: "a" }, { id: 2, label: "c" }])}>unique</button>
      <button class="triple" onClick={() => rows.set([{ id: 2, label: "x" }, { id: 2, label: "y" }, { id: 2, label: "z" }])}>triple</button>
      <button class="relabel" onClick={() => rows.set(rows().map((row) => ({ ...row, label: row.label + "!" })))}>relabel</button>
      <button class="select" onClick={() => selected.set(selected() === 2 ? 1 : 2)}>select</button>
      <button class="clear" onClick={() => rows.set([])}>clear</button>
      <button class="unkeyed" onClick={() => rows.set([{ id: 1, label: "a" }, { id: 2, label: "c" }, { id: undefined, label: "u" }])}>unkeyed</button>
      <ul>
        <For each={rows()}${forProps}>
          {(row) => (
            <li
              key={row.id}
              class={isSelected(row.id) ? "on" : ""}
              ref={() => {
                record("ref " + row.label)
                return () => record("unref " + row.label)
              }}
            >
              {row.label}
              <button class="pick" onClick={(event, signal) => keepSignal(signal)}>pick</button>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
`

const variants = {
  plain: "",
  flip: ' motion="flip"',
  virtual: " virtual={{ size: 32 }}",
} as const
type Variant = keyof typeof variants
const variantNames = Object.keys(variants) as Variant[]

type LogModule = { log: string[]; signals: AbortSignal[] }
type KeyedListEntry = {
  rows(): Iterable<{ key?: unknown }>
  keyOf?: (record: unknown) => unknown
}
type Kernel = {
  cold: {
    keyedBindings: Map<string, Map<unknown, unknown>> | null
    keyedLists: Map<string, KeyedListEntry[]> | null
  } | null
}

let directory = ""
let logs: LogModule
let motion: { flips: number[] }
let kernelSymbol: symbol
const tags = {} as Record<Variant, string>
const codes = {} as Record<Variant, string>

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function compile(name: string, source: string) {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  const code = result.code
    .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
    .replaceAll('"@naos-ui/virtual"', JSON.stringify(fileUrl(virtualEntry)))
    .replaceAll('"@naos-ui/motion"', JSON.stringify(fileUrl(join(directory, "motion.js"))))
    .replaceAll('"./log.js"', JSON.stringify(fileUrl(join(directory, "log.js"))))
  writeFileSync(join(directory, `${name}.gen.js`), code)
  return result
}

beforeAll(async () => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-duplicate-keys-"))
  writeFileSync(join(directory, "log.js"), logModule)
  writeFileSync(join(directory, "motion.js"), motionModule)
  for (const variant of variantNames) {
    // Each variant needs its own component name, and so its own tag.
    const name = `${variant[0]!.toUpperCase()}${variant.slice(1)}DuplicateList`
    const result = compile(`duplicate-${variant}`, listSource(name, variants[variant]))
    tags[variant] = result.tagName
    codes[variant] = result.code
  }
  logs = (await import(/* @vite-ignore */ fileUrl(join(directory, "log.js")))) as LogModule
  motion = (await import(/* @vite-ignore */ fileUrl(join(directory, "motion.js")))) as {
    flips: number[]
  }
  kernelSymbol = ((await import(/* @vite-ignore */ fileUrl(runtimeEntry))) as { K: symbol }).K
  expect(new Set(Object.values(tags)).size).toBe(variantNames.length)
  for (const variant of variantNames) {
    await import(/* @vite-ignore */ fileUrl(join(directory, `duplicate-${variant}.gen.js`)))
  }
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  document.body.replaceChildren()
  logs.log.length = 0
  logs.signals.length = 0
  motion.flips.length = 0
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
})

async function mount(variant: Variant) {
  const element = document.createElement(tags[variant]) as HTMLElement & Record<symbol, Kernel>
  document.body.append(element)
  await tick()
  const root = element.shadowRoot!
  const kernel = element[kernelSymbol]!
  const rows = () => [...root.querySelectorAll("li")]
  const labels = () => rows().map((row) => row.firstChild!.textContent)
  // The key of every live row tracked by the list-level keyed-selector
  // registration, with zero per-row closure registrations in `keyedBindings`.
  const registrations = () => {
    expect(kernel.cold?.keyedBindings).toBeUndefined()
    const keys: unknown[] = []
    for (const entries of kernel.cold?.keyedLists?.values() ?? []) {
      for (const entry of entries) {
        for (const record of entry.rows()) {
          keys.push(entry.keyOf ? entry.keyOf(record) : record.key)
        }
      }
    }
    return keys.sort()
  }
  const click = async (selector: string, scope: ParentNode = root) => {
    scope.querySelector<HTMLElement>(selector)!.click()
    await tick()
  }
  // Labels of the row refs whose cleanup has not run yet.
  const liveRefs = () => {
    const live: string[] = []
    for (const entry of logs.log) {
      if (entry.startsWith("ref ")) live.push(entry.slice(4))
      else if (entry.startsWith("unref ")) live.splice(live.indexOf(entry.slice(6)), 1)
    }
    return live.sort()
  }
  return { rows, labels, registrations, click, liveRefs }
}

describe.each(variantNames)("duplicate list keys (%s)", (variant) => {
  it("renders every row and releases each row's registrations", async () => {
    const view = await mount(variant)
    expect(view.labels()).toEqual(["a", "b", "c"])
    expect(view.registrations()).toEqual([1, 1, 2])
    expect(view.liveRefs()).toEqual(["a", "b", "c"])

    // An update keeps the first row of a key and rebuilds the duplicate.
    const [first, second, third] = view.rows()
    await view.click(".relabel")
    expect(view.labels()).toEqual(["a!", "b!", "c!"])
    expect(view.rows()[0]).toBe(first)
    expect(view.rows()[2]).toBe(third)
    expect(second!.isConnected).toBe(false)
    expect(view.registrations()).toEqual([1, 1, 2])
    expect(view.liveRefs()).toEqual(["a!", "b!", "c!"])

    // Dropping the duplicate releases its row.
    await view.click(".unique")
    expect(view.labels()).toEqual(["a", "c"])
    expect(view.registrations()).toEqual([1, 2])
    expect(view.liveRefs()).toEqual(["a", "c"])

    await view.click(".triple")
    expect(view.labels()).toEqual(["x", "y", "z"])
    expect(view.registrations()).toEqual([2, 2, 2])

    await view.click(".clear")
    expect(view.rows()).toEqual([])
    expect(view.registrations()).toEqual([])
    expect(view.liveRefs()).toEqual([])
  })

  it("updates duplicate rows through the keyed selector and releases their listeners", async () => {
    const view = await mount(variant)
    await view.click(".select")
    expect(view.rows().map((row) => row.className)).toEqual(["", "", "on"])
    await view.click(".select")
    expect(view.rows().map((row) => row.className)).toEqual(["on", "on", ""])

    // The duplicate row's pending invocation signal aborts once its row goes.
    await view.click(".pick", view.rows()[1])
    expect(logs.signals.map((signal) => signal.aborted)).toEqual([false])
    await view.click(".unique")
    expect(logs.signals.map((signal) => signal.aborted)).toEqual([true])
  })

  it("measures the rows when a duplicate row goes away", async () => {
    const view = await mount(variant)
    motion.flips.length = 0
    await view.click(".unique")
    expect(view.labels()).toEqual(["a", "c"])
    // Same key order as the records map, but a row was dropped.
    expect(motion.flips).toEqual(variant === "flip" ? [2] : [])
  })

  it("measures the rows on the update after one with duplicate keys", async () => {
    const view = await mount(variant)
    motion.flips.length = 0
    // As many rows as before and the map's keys in order, then one more key.
    await view.click(".unkeyed")
    expect(view.labels()).toEqual(["a", "c", "u"])
    expect(motion.flips).toEqual(variant === "flip" ? [2] : [])
  })

  it("warns once per list in development builds", async () => {
    const view = await mount(variant)
    await view.click(".relabel")
    await view.click(".triple")
    expect(warn).toHaveBeenCalledTimes(1)
    const message = String(warn.mock.calls[0]![0])
    expect(message).toContain("duplicate key 1")
    expect(message).toContain(`<${tags[variant]}>`)
    expect(codes[variant]).not.toContain("#isDevelopment")
    expect(codes[variant]).toMatch(
      /import\.meta\.env\?\.DEV \?\? true[\s\S]*__naosWarnDuplicateKey\(/,
    )
  })
})
