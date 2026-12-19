// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Compiles a `<For motion="flip">` list and runs it against the runtime
// source with a stub motion module: rows are measured only when the key order
// or the set of keys changes (#454), not for every patch of a row.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const source = `
import { For, state } from "@naos-ui/core"

type Row = { id: string; label: string }

export function FlipRows() {
  const rows = state<Row[]>([
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
    { id: "c", label: "Gamma" },
  ])
  return (
    <section>
      <button class="rename" onClick={() => rows.set(rows().map((row) => row.id === "b" ? { ...row, label: "Bravo" } : row))}>rename</button>
      <button class="reverse" onClick={() => rows.set([...rows()].reverse())}>reverse</button>
      <button class="add" onClick={() => rows.set([...rows(), { id: "d", label: "Delta" }])}>add</button>
      <button class="swap" onClick={() => rows.set([{ id: "x", label: "X" }, ...rows().slice(1)])}>swap</button>
      <button class="drop" onClick={() => rows.set(rows().slice(1))}>drop</button>
      <ul>
        <For each={rows()} motion="flip">
          {(row) => <li key={row.id}>{row.label}</li>}
        </For>
      </ul>
    </section>
  )
}
`

const motionModule = `
export const calls = []
export function flipMovedElements(rects) { calls.push(rects.size); return [] }
`

let directory = ""
let tagName = ""
let calls: number[] = []

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeAll(async () => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated module goes to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-flip-"))
  writeFileSync(join(directory, "motion.js"), motionModule)
  const result = transformComponent({
    filename: join(sourceDirectory, "flip-rows.wc.tsx"),
    packageJsonPath,
    source,
  })
  tagName = result.tagName
  writeFileSync(
    join(directory, "flip-rows.gen.js"),
    result.code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"@naos-ui/motion"', JSON.stringify(fileUrl(join(directory, "motion.js")))),
  )
  calls = (
    (await import(/* @vite-ignore */ fileUrl(join(directory, "motion.js")))) as {
      calls: number[]
    }
  ).calls
  await import(/* @vite-ignore */ fileUrl(join(directory, "flip-rows.gen.js")))
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

describe("generated flip list", () => {
  it("measures rows only when keys can move", async () => {
    const host = document.createElement(tagName)
    document.body.append(host)
    await tick()
    const root = host.shadowRoot!
    const labels = () => [...root.querySelectorAll("li")].map((item) => item.textContent)
    expect(labels()).toEqual(["Alpha", "Beta", "Gamma"])
    const measure = vi.spyOn(Element.prototype, "getBoundingClientRect")
    calls.length = 0

    const click = async (name: string) => {
      measure.mockClear()
      root.querySelector<HTMLButtonElement>(`.${name}`)!.click()
      await tick()
    }

    // A text change in one row keeps every key in place: no layout read.
    await click("rename")
    expect(labels()).toEqual(["Alpha", "Bravo", "Gamma"])
    expect(measure).not.toHaveBeenCalled()
    expect(calls).toEqual([])

    await click("reverse")
    expect(labels()).toEqual(["Gamma", "Bravo", "Alpha"])
    expect(measure).toHaveBeenCalledTimes(3)
    expect(calls).toEqual([3])

    await click("add")
    expect(labels()).toEqual(["Gamma", "Bravo", "Alpha", "Delta"])
    expect(calls).toEqual([3, 3])

    // Same length, one key replaced.
    await click("swap")
    expect(labels()).toEqual(["X", "Bravo", "Alpha", "Delta"])
    expect(calls).toEqual([3, 3, 4])

    await click("drop")
    expect(labels()).toEqual(["Bravo", "Alpha", "Delta"])
    expect(calls).toEqual([3, 3, 4, 4])
  })
})
