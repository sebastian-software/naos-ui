// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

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
import { For, Show, host, onConnected, type VirtualListHandle } from "@naos-ui/core"

export function JumpList({
  rows = [],
  start = -1,
  open = false,
  onList,
  onReady,
}: {
  rows?: number[]
  open?: boolean
  start?: number
  onList?: (list: VirtualListHandle) => void
  onReady?: (list: VirtualListHandle | null) => void
} = {}) {
  let list = null as VirtualListHandle | null
  let shown = null as VirtualListHandle | null
  onConnected(() => {
    onReady?.(list)
    if (start >= 0) list?.scrollToIndex(start, { align: "start" })
  })
  return (
    <div>
      <button class="now" onClick={() => { list?.scrollToIndex(700); host().flushSync() }}>now</button>
      <button class="show" onClick={() => shown?.scrollToIndex(500, { align: "start" })}>show</button>
      <Show when={open}>
        <ul class="branch">
          <For each={rows} virtual={{ size: 30, overscan: 2, scroller: "self", ref: shown }}>
            {(row) => <li key={row} data-row={row}>{row}</li>}
          </For>
        </ul>
      </Show>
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
  open: boolean
  start: number
  onList: (list: Handle) => void
  onReady: (list: Handle | null) => void
}

let directory = ""
let tagName = ""
const thousand = Array.from({ length: 1000 }, (_, row) => row)
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight")
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const frame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
/** The size of every list. 0 while they are hidden. */
let listHeight = 300
let observers: FakeResizeObserver[] = []

class FakeResizeObserver {
  targets = new Set<Element>()
  constructor(readonly callback: () => void) {
    observers.push(this)
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
  }
}

/** Hides or shows the lists the way `display: none` on an element around them does. */
async function setHidden(hidden: boolean) {
  listHeight = hidden ? 0 : 300
  for (const observer of observers.filter((one) => one.targets.size > 0)) observer.callback()
  await tick()
}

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
  listHeight = 300
  observers = []
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => listHeight,
  })
  // The first row, which shows where a list starts, moves up when the list scrolls.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, -(this.parentElement?.scrollTop ?? 0))
  })
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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

  it("wins over holding the reader's rows when rows are added above in the same tick", async () => {
    let list!: Handle
    const { element, rows } = create({ onList: (handle) => (list = handle), rows: thousand })
    document.body.append(element)
    await tick()
    const second = element.shadowRoot!.querySelector<HTMLElement>(".second")!
    let first = 0
    for (const jumpFirst of [false, true]) {
      second.scrollTop = 6010
      second.dispatchEvent(new Event("scroll"))
      await tick()
      first -= 20
      if (jumpFirst) list.scrollToIndex(700, { align: "start" })
      element.rows = [...Array.from({ length: 20 }, (_, i) => first + i), ...element.rows]
      if (!jumpFirst) list.scrollToIndex(700, { align: "start" })
      await tick()
      expect(second.scrollTop).toBe(700 * 30)
      expect(rows("second")).toContain(700 + first)

      // Without a jump, the next rows leave it where it went.
      first -= 5
      element.rows = [...Array.from({ length: 5 }, (_, i) => first + i), ...element.rows]
      await tick()
      expect(second.scrollTop).toBe(705 * 30)
    }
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

  it("keeps the last jump of a hidden list until it shows, and only once", async () => {
    await setHidden(true)
    const { element, rows } = create({ rows: thousand, start: 500 })
    document.body.append(element)
    await frame()
    // Hidden lists still render their first rows.
    expect(rows("first")).toContain(0)
    expect(rows("first").length).toBeLessThan(30)

    // An update meanwhile doesn't lose the jump, nor does a resize that shows nothing.
    element.rows = [...thousand, 1000]
    await setHidden(true)
    await frame()
    await setHidden(false)
    expect(rows("first")).toContain(500)
    expect(rows("second")).toContain(0)

    const first = element.shadowRoot!.querySelector(".first")!
    first.scrollTop = 0
    first.dispatchEvent(new Event("scroll"))
    await setHidden(true)
    await setHidden(false)
    expect(rows("first")).toContain(0)
  })

  it("watches a hidden list once, however many jumps wait for it", async () => {
    await setHidden(true)
    let list!: Handle
    const { element, rows } = create({ onList: (handle) => (list = handle), rows: thousand })
    document.body.append(element)
    await tick()
    const before = observers.length
    for (const row of [100, 200, 300]) {
      list.scrollToIndex(row, { align: "start" })
      await tick()
    }
    expect(observers).toHaveLength(before + 1)
    await setHidden(false)
    expect(rows("second")).toContain(300)
    // Only the drivers still watch their lists.
    expect(observers.filter((observer) => observer.targets.size > 0)).toHaveLength(before)
  })

  it("tells the reader's scrolling from the list's own while it is hidden", async () => {
    for (const reader of [false, true]) {
      let list!: Handle
      const { element, rows } = create({ onList: (handle) => (list = handle), rows: thousand })
      document.body.append(element)
      await tick()
      const watching = () => observers.filter((observer) => observer.targets.size > 0).length
      const before = watching()
      const second = element.shadowRoot!.querySelector<HTMLElement>(".second")!
      second.checkVisibility = () => false
      list.scrollToIndex(500, { align: "start" })
      await frame()
      if (reader) {
        second.scrollTop = 60
        second.dispatchEvent(new Event("scroll"))
        await tick()
        // The wait ends right away, not only with the next update.
        expect(watching()).toBe(before)
      }
      Reflect.deleteProperty(second, "checkVisibility")
      // The list corrects its offset when it shows. The scroll event follows a frame later.
      if (!reader) second.scrollTop = 60
      element.rows = [...thousand]
      await tick()
      expect(rows("second").includes(500), String(reader)).toBe(!reader)
      element.remove()
    }
  })

  it("leaves nothing behind once a wait is over", async () => {
    /** Counts the listeners that are added to `target` and not removed again. */
    const countListeners = (target: EventTarget) => {
      let count = 0
      const { addEventListener, removeEventListener } = target
      type Args = Parameters<EventTarget["addEventListener"]>
      vi.spyOn(target, "addEventListener").mockImplementation(function (
        this: EventTarget,
        ...args: Args
      ) {
        count += 1
        addEventListener.apply(this, args)
      })
      vi.spyOn(target, "removeEventListener").mockImplementation(function (
        this: EventTarget,
        ...args: Args
      ) {
        count -= 1
        removeEventListener.apply(this, args)
      })
      return () => count
    }
    const abortListeners = countListeners(AbortSignal.prototype)
    const watching = () => observers.filter((observer) => observer.targets.size > 0).length
    try {
      let list!: Handle
      const { element, rows } = create({ onList: (handle) => (list = handle), rows: thousand })
      document.body.append(element)
      await tick()
      const second = element.shadowRoot!.querySelector<HTMLElement>(".second")!
      const scrollListeners = countListeners(second)
      const waits = () => [abortListeners(), scrollListeners(), watching()]
      const before = waits()
      const hide = () => (second.checkVisibility = () => false)
      const show = () => Reflect.deleteProperty(second, "checkVisibility")

      // The jump runs.
      hide()
      list.scrollToIndex(300, { align: "start" })
      await frame()
      expect(waits()).toEqual(before.map((count) => count + 1))
      show()
      await setHidden(false)
      expect(rows("second")).toContain(300)
      expect(waits()).toEqual(before)

      // An update runs it before the observer notices that the list shows.
      hide()
      list.scrollToIndex(500, { align: "start" })
      await frame()
      show()
      element.rows = [...thousand]
      await tick()
      expect(rows("second")).toContain(500)
      expect(waits()).toEqual(before)

      // The reader scrolls the content around the hidden list.
      hide()
      list.scrollToIndex(700, { align: "start" })
      await frame()
      second.scrollTop = 60
      element.rows = [...thousand]
      await tick()
      expect(waits()).toEqual(before)
    } finally {
      vi.restoreAllMocks()
    }
  })

  for (const waitsFor of ["rows", "a viewport"] as const) {
    /** Mounts a list with a jump to row 500 that waits, and a way to end the wait. */
    async function mountWaiting() {
      let list!: Handle
      if (waitsFor === "a viewport") await setHidden(true)
      const { element, rows } = create({
        onList: (handle) => (list = handle),
        rows: waitsFor === "rows" ? [] : thousand,
      })
      document.body.append(element)
      list.scrollToIndex(500, { align: "start" })
      await frame()
      const end = async () => {
        element.rows = thousand
        await setHidden(false)
      }
      return { element, end, list, rows }
    }

    it(`runs a jump that waited for ${waitsFor}`, async () => {
      const { end, rows } = await mountWaiting()
      await end()
      expect(rows("second")).toContain(500)
    })

    it(`drops a jump that waits for ${waitsFor} when the element disconnects`, async () => {
      const { element, end, list, rows } = await mountWaiting()
      element.remove()
      expect(observers.filter((observer) => observer.targets.size > 0)).toHaveLength(0)
      document.body.append(element)
      await end()
      expect(rows("second")).toContain(0)
      expect(rows("second")).not.toContain(500)

      list.scrollToIndex(700)
      await tick()
      expect(rows("second")).toContain(700)
    })
  }

  it("drops a jump that waits for rows when the reader scrolls first", async () => {
    let list!: Handle
    const { element, rows } = create({ onList: (handle) => (list = handle) })
    document.body.append(element)
    list.scrollToIndex(500, { align: "start" })
    await frame()
    // The list shares its scroller with content that is already there.
    const second = element.shadowRoot!.querySelector(".second")!
    second.scrollTop = 60
    second.dispatchEvent(new Event("scroll"))
    element.rows = thousand
    await tick()
    expect(second.scrollTop).toBe(60)
    expect(rows("second")).toContain(2)
    expect(rows("second")).not.toContain(500)

    // The next jump counts from there.
    list.scrollToIndex(500, { align: "start" })
    await tick()
    expect(rows("second")).toContain(500)
  })

  it("treats a list in a closed <Show> like any other hidden list", async () => {
    for (const scrollsFirst of [false, true]) {
      const { element, rows } = create({ rows: thousand })
      document.body.append(element)
      element.shadowRoot!.querySelector<HTMLElement>(".show")!.click()
      await frame()
      if (scrollsFirst) element.shadowRoot!.querySelector(".branch")!.scrollTop = 60
      element.open = true
      await tick()
      expect(rows("branch").includes(500), String(scrollsFirst)).toBe(!scrollsFirst)
      expect(rows("branch").length).toBeGreaterThan(9)
      element.remove()
    }
  })

  it("keeps a jump requested while the element is disconnected", async () => {
    let list!: Handle
    const { element, rows } = create({ onList: (handle) => (list = handle), rows: thousand })
    document.body.append(element)
    await tick()
    element.remove()
    list.scrollToIndex(500, { align: "start" })
    await frame()
    // Until it is back, the page around it scrolls without this list.
    element.shadowRoot!.querySelector(".second")!.scrollTop = 60
    document.body.append(element)
    await tick()
    expect(rows("second")).toContain(500)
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
