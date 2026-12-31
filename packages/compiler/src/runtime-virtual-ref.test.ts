// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { transformComponent } from "./index.js"

// `virtual={{ ref }}`: when the list handle is there, and which rows are
// rendered after a jump. Pixel positions are tested in real browsers, in
// examples/counter/tests/virtual-list.spec.ts.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const virtualEntry = resolve(sourceDirectory, "../../virtual/src/index.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const fileUrl = (path: string) => pathToFileURL(path).href

const source = `
import { For, host, onConnected, type VirtualListHandle } from "@naos-ui/core"

export function JumpList({
  rows = [],
  start = -1,
  onList,
  onReady,
}: {
  rows?: number[]
  start?: number
  onList?: (list: VirtualListHandle) => void
  onReady?: (list: VirtualListHandle | null) => void
} = {}) {
  let list = null as VirtualListHandle | null
  onConnected(() => {
    onReady?.(list)
    if (start >= 0) list?.scrollToIndex(start, { align: "start" })
  })
  return (
    <div>
      <button class="now" onClick={() => { list?.scrollToIndex(700); host().flushSync() }}>now</button>
      <ul class="first">
        <For each={rows} virtual={{ size: 30, overscan: 2, scroller: "self", ref: list }}>
          {(row) => <li key={row} data-row={row}>{row}</li>}
        </For>
      </ul>
      <ul class="second">
        <For each={rows} virtual={{ size: 30, overscan: 2, scroller: "self", ref: (handle) => onList?.(handle) }}>
          {(row) => <li key={row} data-row={row}>{row}</li>}
        </For>
      </ul>
    </div>
  )
}
`

type Handle = { scrollToIndex(index: number, options?: { align?: string }): void }
type JumpList = HTMLElement & {
  rows: number[]
  start: number
  onList: (list: Handle) => void
  onReady: (list: Handle | null) => void
}

let directory = ""
let tagName = ""
const thousand = Array.from({ length: 1000 }, (_, row) => row)
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight")
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-virtual-ref-"))
  const result = transformComponent({
    filename: join(sourceDirectory, "jump-list.wc.tsx"),
    packageJsonPath,
    source,
  })
  tagName = result.tagName
  const file = join(directory, "jump-list.gen.js")
  writeFileSync(
    file,
    result.code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"@naos-ui/virtual"', JSON.stringify(fileUrl(virtualEntry))),
  )
  await import(/* @vite-ignore */ fileUrl(file))
})

afterAll(() => {
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  // Lists of 300px: ten rows fit.
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => 300,
  })
})

afterEach(() => {
  document.body.replaceChildren()
  if (clientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight)
})

function create(props: Partial<JumpList> = {}) {
  const element = Object.assign(document.createElement(tagName) as JumpList, props)
  const rows = (list: string) =>
    [...element.shadowRoot!.querySelectorAll<HTMLElement>(`.${list} li[data-row]`)].map((row) =>
      Number(row.dataset.row),
    )
  return { element, rows }
}

describe("the ref of a virtual list", () => {
  it("is assigned once, before onConnected() runs, and stays through a reconnect", async () => {
    const ready: Array<Handle | null> = []
    const lists: Handle[] = []
    const { element, rows } = create({
      onList: (list) => lists.push(list),
      onReady: (list) => ready.push(list),
      rows: thousand,
    })
    document.body.append(element)
    await tick()
    element.remove()
    await tick()
    document.body.append(element)
    await tick()

    expect(ready).toHaveLength(2)
    expect(ready[0]).toEqual({ scrollToIndex: expect.any(Function) })
    expect(ready[1]).toBe(ready[0])
    expect(lists).toHaveLength(1)
    expect(lists[0]).not.toBe(ready[0])

    lists[0]!.scrollToIndex(500, { align: "start" })
    await tick()
    expect(rows("second")).toContain(500)
    expect(rows("first")).toContain(0)
  })

  it("renders the row in the update that applies the jump", async () => {
    const { element, rows } = create({ rows: thousand })
    document.body.append(element)
    await tick()
    element.shadowRoot!.querySelector<HTMLElement>(".now")!.click()
    // host().flushSync() ran that update; no promise or frame passed.
    expect(rows("first")).toContain(700)
    expect(rows("first").length).toBeLessThan(30)
    await tick()
    expect(rows("first")).toContain(700)
  })

  it("starts at a row without ever creating the first ones", async () => {
    const created: number[] = []
    const { element, rows } = create({ rows: thousand, start: 500 })
    const insert = Node.prototype.insertBefore
    Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, before: Node) {
      const row = node instanceof HTMLElement && node.dataset.row
      if (row && (this as Element).className === "first") created.push(Number(row))
      return insert.call(this, node, before) as T
    }
    try {
      document.body.append(element)
      await tick()
    } finally {
      Node.prototype.insertBefore = insert
    }
    expect(rows("first")).toContain(500)
    expect(Math.min(...rows("first"), ...created)).toBeGreaterThan(480)
  })

  it("keeps the last jump of an empty list until it has rows, and only once", async () => {
    let list!: Handle
    const { element, rows } = create({ onList: (handle) => (list = handle), start: 500 })
    document.body.append(element)
    list.scrollToIndex(100)
    list.scrollToIndex(300, { align: "start" })
    await tick()
    element.rows = thousand
    await tick()
    expect(rows("first")).toContain(500)
    expect(rows("second")).toContain(300)

    // The next rows don't jump again.
    const second = element.shadowRoot!.querySelector(".second")!
    second.scrollTop = 0
    second.dispatchEvent(new Event("scroll"))
    element.rows = [...thousand, 1000]
    await tick()
    expect(rows("second")).toContain(0)
  })

  it("goes to the first or last row for an index outside the list", async () => {
    let list!: Handle
    const { element, rows } = create({ onList: (handle) => (list = handle), rows: thousand })
    document.body.append(element)
    await tick()
    for (const [index, row] of [
      [5000, 999],
      [-1, 0],
      [Infinity, 999],
    ] as const) {
      list.scrollToIndex(index)
      await tick()
      expect(rows("second"), String(index)).toContain(row)
    }
  })
})
