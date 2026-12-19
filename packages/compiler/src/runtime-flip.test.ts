// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// Compiles a `<For motion="flip">` list and runs it against the runtime
// source with a stub motion module: rows are measured only when the key order
// or the set of keys changes (#454), not for every patch of a row.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const filename = join(sourceDirectory, "flip-rows.wc.tsx")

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
let generatedCode = ""

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeAll(async () => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated module goes to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-flip-"))
  writeFileSync(join(directory, "motion.js"), motionModule)
  const result = transformComponent({ filename, packageJsonPath, source })
  tagName = result.tagName
  generatedCode = result.code
    .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
    .replaceAll('"@naos-ui/motion"', JSON.stringify(fileUrl(join(directory, "motion.js"))))
  writeFileSync(join(directory, "flip-rows.gen.js"), generatedCode)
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

type ParsedElement = DefaultTreeAdapterMap["element"]

/** Builds the parse5 tree as live DOM, the way a browser would after parsing. */
function materialize(node: DefaultTreeAdapterMap["childNode"]): Node {
  if (node.nodeName === "#text") return document.createTextNode((node as { value: string }).value)
  if (node.nodeName === "#comment") return document.createComment((node as { data: string }).data)
  const element = node as ParsedElement
  const created = document.createElementNS(element.namespaceURI, element.tagName)
  for (const attribute of element.attrs) created.setAttribute(attribute.name, attribute.value)
  for (const child of element.childNodes) created.append(materialize(child))
  return created
}

async function expectGatedMeasurements(root: ShadowRoot) {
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
}

describe("generated flip list", () => {
  it("measures rows only when keys can move", async () => {
    const host = document.createElement(tagName)
    document.body.append(host)
    await tick()
    await expectGatedMeasurements(host.shadowRoot!)
  })

  it("does the same after hydrating prerendered rows", async () => {
    // A second copy of the module under its own tag, so the host is parsed
    // (with its shadow tree) before the element is defined and hydrates.
    const hydratedTag = `${tagName}-hydrated`
    const html = renderDeclarativeShadowDom({ filename, packageJsonPath, source }).html
    const parsedHost = parseFragment(html.replaceAll(tagName, hydratedTag)).childNodes.find(
      (node): node is ParsedElement => "tagName" in node,
    )!
    const template = parsedHost.childNodes.find(
      (node): node is DefaultTreeAdapterMap["template"] =>
        "tagName" in node && node.tagName === "template",
    )!
    const host = document.createElement(hydratedTag)
    for (const attribute of parsedHost.attrs) host.setAttribute(attribute.name, attribute.value)
    const root = host.attachShadow({ mode: "open" })
    for (const child of template.content.childNodes) root.append(materialize(child))
    document.body.append(host)
    const serverList = root.querySelector("ul")
    expect(serverList).not.toBeNull()

    const file = join(directory, "flip-rows-hydrated.gen.js")
    writeFileSync(file, generatedCode.replaceAll(`"${tagName}"`, JSON.stringify(hydratedTag)))
    await import(/* @vite-ignore */ fileUrl(file))
    await tick()
    // Hydration adopted the server tree instead of rendering a new one.
    expect(host.shadowRoot).toBe(root)
    expect(root.querySelector("ul")).toBe(serverList)
    await expectGatedMeasurements(root)
  })
})
