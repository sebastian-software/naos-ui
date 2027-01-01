// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Compiled virtual lists keep the reader's rows in place when items change
// above them, without a call from the author. The browser tests cover real
// layout; here every scroller is 400px tall and rows are 40px.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const virtualEntry = resolve(sourceDirectory, "../../virtual/src/index.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const fileUrl = (path: string) => pathToFileURL(path).href

const twoLists = `
import { For } from "@naos-ui/core"

type Row = { id: number }

export function TwoPlaceLists({ first = [], second = [] }: { first?: Row[]; second?: Row[] } = {}) {
  return (
    <div>
      <ul class="first">
        <For each={first} virtual={{ size: 40, scroller: "self" }}>
          {(row) => <li key={row.id} data-id={row.id}><button>{row.id}</button></li>}
        </For>
      </ul>
      <ul class="second">
        <For each={second} virtual={{ size: 40, scroller: "self", anchor: "end" }}>
          {(message, index) => <li key={"row-" + message.id} data-id={message.id} data-index={index}>{message.id}</li>}
        </For>
      </ul>
    </div>
  )
}
`

const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => ({ id: from + i }))
const settle = () => new Promise((done) => setTimeout(done, 0))

let directory = ""
let tagName = ""

beforeAll(async () => {
  const result = transformComponent({
    filename: join(sourceDirectory, "two-place-lists.wc.tsx"),
    packageJsonPath,
    source: twoLists,
  })
  tagName = result.tagName
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-virtual-place-"))
  const file = join(directory, "lists.gen.js")
  writeFileSync(
    file,
    result.code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"@naos-ui/virtual"', JSON.stringify(fileUrl(virtualEntry))),
  )
  await import(/* @vite-ignore */ fileUrl(file))
  // happy-dom has no layout.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1e6)
  // The first row, which shows where a list starts, moves up when the list scrolls.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, -(this.parentElement?.scrollTop ?? 0))
  })
})

afterAll(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
})

async function mount(props: Record<string, unknown>) {
  const element = document.createElement(tagName) as HTMLElement & Record<string, unknown>
  Object.assign(element, props)
  document.body.append(element)
  await settle()
  const root = element.shadowRoot!
  return {
    element,
    async scroll(selector: string, top: number) {
      const list = root.querySelector(selector)!
      list.scrollTop = top
      list.dispatchEvent(new Event("scroll"))
      await settle()
    },
    top: (selector: string) => root.querySelector(selector)!.scrollTop,
    row: (selector: string, id: number) =>
      root.querySelector<HTMLElement>(`${selector} [data-id="${id}"]`),
    root,
  }
}

describe("compiled virtual lists keep the reader's place", () => {
  it("holds each list of a component on its own", async () => {
    const view = await mount({ first: range(0, 200), second: range(0, 200) })
    await view.scroll(".first", 2010)
    await view.scroll(".second", 4010)
    const row = view.row(".first", 52)
    const other = view.row(".second", 102)
    expect(row).not.toBeNull()
    expect(other).not.toBeNull()

    view.element.first = range(-20, 230)
    await settle()
    expect(view.top(".first")).toBe(2010 + 20 * 40)
    expect(view.top(".second")).toBe(4010)
    expect(view.row(".first", 52)).toBe(row)

    // Both at once, after a scroll that renders without new items.
    await view.scroll(".first", 2850)
    await view.scroll(".second", 4050)
    view.element.first = range(-15, 230)
    view.element.second = range(-7, 200)
    await settle()
    expect(view.top(".first")).toBe(2850 - 5 * 40)
    expect(view.top(".second")).toBe(4050 + 7 * 40)
    expect(view.row(".second", 102)).toBe(other)
    expect(other!.dataset.index).toBe("109")
  })

  it("adds up updates that happen before one render", async () => {
    const view = await mount({ first: range(0, 200) })
    await view.scroll(".first", 2010)
    view.element.first = range(-20, 200)
    view.element.first = range(-30, 200)
    view.element.first = range(-27, 200)
    await settle()
    expect(view.top(".first")).toBe(2010 + 27 * 40)
  })

  it("holds the visible rows while a focused row is kept out of view", async () => {
    const view = await mount({ first: range(0, 200) })
    const button = view.row(".first", 1)!.querySelector("button")!
    button.focus()
    await view.scroll(".first", 4010)
    expect(view.row(".first", 1)).not.toBeNull()
    view.element.first = range(-20, 200)
    await settle()
    expect(view.top(".first")).toBe(4010 + 20 * 40)
    expect(view.root.activeElement).toBe(button)
  })
})
