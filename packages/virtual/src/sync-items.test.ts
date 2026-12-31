import { afterEach, describe, expect, it, vi } from "vitest"
import {
  containerDriver,
  fixedLayout,
  horizontalContainerDriver,
  measuredLayout,
  scaledContainerDriver,
  syncItems,
  windowDriver,
  type NaosVirtualDriver,
  type NaosVirtualLayout,
} from "./index.js"

type Row = { id: number }

const range = (from: number, to: number): Row[] =>
  Array.from({ length: to - from }, (_, i) => ({ id: from + i }))
const byId = (row: Row): number => row.id

describe("syncItems", () => {
  /** The `setLength()` calls for a reader who sees the rows `[first, last)`. */
  function calls(previous: Row[], items: Row[], visible?: readonly [number, number]) {
    const setLength = vi.fn()
    const keyOf = vi.fn(byId)
    syncItems({ anchorRange: () => visible, setLength }, previous, items, keyOf)
    return { args: setLength.mock.calls, keys: keyOf.mock.calls.length }
  }

  it("only passes the length on for a scroll render or without a reader to hold", () => {
    const rows = range(0, 100)
    expect(calls(rows, rows, [50, 60])).toEqual({ args: [[100]], keys: 0 })
    expect(calls(rows, range(-5, 100))).toEqual({ args: [[105]], keys: 0 })
  })

  it("compares a single row when nothing changed above the reader", () => {
    const { args, keys } = calls(range(0, 100_000), range(0, 100_010), [500, 520])
    expect(args).toEqual([[100_010, 0, 500]])
    expect(keys).toBe(2)
  })

  it("counts rows added or removed above the reader and finds where", () => {
    const rows = range(0, 100)
    expect(calls(rows, range(-20, 100), [50, 60]).args).toEqual([[120, 20, 0]])
    // Added at both ends: only the rows above count.
    expect(calls(rows, range(-3, 140), [50, 60]).args).toEqual([[143, 3, 0]])
    expect(calls(rows, range(7, 100), [50, 60]).args).toEqual([[93, -7, 7]])
    // In the middle of the list.
    const inserted = [...range(0, 30), ...range(1000, 1004), ...range(30, 100)]
    expect(calls(rows, inserted, [50, 60]).args).toEqual([[104, 4, 30]])
    const removed = rows.filter((row) => row.id < 20 || row.id >= 26)
    expect(calls(rows, removed, [50, 60]).args).toEqual([[94, -6, 26]])
    // A fixed-length log that drops its oldest rows.
    expect(calls(rows, range(5, 105), [50, 60]).args).toEqual([[100, -5, 5]])
  })

  it("continues with the next visible row, then with the rows above, when rows are gone", () => {
    const rows = range(0, 100)
    const without = (from: number, to: number) => [
      ...range(-2, 0),
      ...rows.filter((row) => row.id < from || row.id >= to),
    ]
    // Rows 48 to 52 are gone: row 53 takes the reference's place.
    expect(calls(rows, without(48, 53), [50, 60]).args).toEqual([[97, -3, 53]])
    // Every visible row is gone: the row above the gap stays, the rest moves up.
    expect(calls(rows, without(48, 62), [50, 60]).args).toEqual([[88, 2, 0]])
  })

  it("holds the other rows when some visible rows move elsewhere", () => {
    const rows = range(0, 100)
    // The first visible row jumps to the top together with a new row.
    const bumped = [rows[50]!, { id: 900 }, ...rows.filter((row) => row.id !== 50)]
    expect(calls(rows, bumped, [50, 60]).args[0]!.slice(0, 2)).toEqual([101, 1])
    // A row below the viewport jumps to the top: everything moves by one.
    const fromBelow = [rows[80]!, ...rows.filter((row) => row.id !== 80)]
    expect(calls(rows, fromBelow, [50, 60]).args).toEqual([[100, 1, 0]])
  })

  it("leaves the offset alone after a new order or a new result set", () => {
    const rows = range(0, 100)
    const shuffled = [...rows].sort((a, b) => ((a.id * 7919) % 101) - ((b.id * 7919) % 101))
    for (const items of [[...rows].reverse(), shuffled, range(500, 600), []]) {
      expect(calls(rows, items, [50, 60]).args).toEqual([[items.length]])
    }
  })

  it("holds content after the list, but not when the list is refilled", () => {
    const rows = range(0, 100)
    // Appended rows are above that reader as well.
    expect(calls(rows, range(0, 110), [100, 100]).args).toEqual([
      [100, 0, 0],
      [110, 10, 100],
    ])
    expect(calls(rows, range(-4, 97), [100, 100]).args).toEqual([
      [104, 4, 0],
      [101, -3, 104],
    ])
    expect(calls(rows, range(500, 550), [100, 100]).args).toEqual([[50]])
    expect(calls([], rows, [0, 0]).args).toEqual([[100]])
  })

  it("compares a bounded number of rows, however long the list is", () => {
    const rows = range(0, 100_000)
    expect(calls(rows, range(-20, 100_000), [50_000, 50_020]).keys).toBeLessThan(1500)
    // Nothing to find: the search still ends.
    expect(calls(rows, range(200_000, 300_000), [50_000, 50_020]).keys).toBeLessThan(2500)
    // Very small rows fill the viewport.
    expect(calls(rows, [...rows].reverse(), [40_000, 60_000]).keys).toBeLessThan(25_000)
  })

  it("survives a previous array that the author shortened in place", () => {
    const rows = range(0, 100)
    rows.length = 55
    expect(calls(rows, range(200, 255), [50, 60]).args).toEqual([[55]])
  })
})

describe("layouts that move rows in setLength", () => {
  it("returns how far fixed rows moved", () => {
    const layout = fixedLayout(30, { gap: 10 })
    layout.setLength(100)
    expect(layout.setLength(115, 5)).toBe(200)
    expect(layout.setLength(108, -7)).toBe(-280)
    expect(layout.setLength(200)).toBe(0)
  })

  it("moves measured sizes from the row where the change happened", () => {
    const layout = measuredLayout(10)
    layout.setLength(6)
    ;[11, 12, 13, 14, 15, 16].forEach((px, i) => layout.setSize(i, px))
    const sizes = () => Array.from({ length: layout.length() }, (_, i) => layout.size(i))

    // Two rows inserted before row 3, one appended.
    expect(layout.setLength(9, 2, 3)).toBe(20)
    expect(sizes()).toEqual([11, 12, 13, 10, 10, 14, 15, 16, 10])
    expect(layout.total()).toBe(111)

    // Rows 1 and 2 removed, and the last one.
    expect(layout.setLength(6, -2, 3)).toBe(-25)
    expect(sizes()).toEqual([11, 10, 10, 14, 15, 16])
    expect(layout.total()).toBe(76)
    expect(layout.offset(3)).toBe(31)
  })

  it("matches a plain array across random moves", () => {
    let seed = 0x2026_1231
    const next = (max: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      return seed % max
    }
    const layout = measuredLayout(20)
    let oracle: number[] = []
    for (let step = 0; step < 500; step += 1) {
      const at = next(oracle.length + 1)
      const shift = next(2) ? next(6) : -next(Math.min(5, at) + 1)
      const kept = [
        ...oracle.slice(0, Math.min(at, at + shift)),
        ...Array.from({ length: Math.max(0, shift) }, () => 20),
        ...oracle.slice(at),
      ]
      const count = Math.max(0, kept.length + next(5) - 2)
      const removed = oracle.slice(at + Math.min(0, shift), at).reduce((sum, px) => sum + px, 0)
      const moved = layout.setLength(count, shift, at)
      // The end is cut off after the move, so only a kept row's distance counts.
      if (at + shift < count) expect(moved).toBe(shift > 0 ? shift * 20 : 0 - removed)
      oracle = Array.from({ length: count }, (_, i) => kept[i] ?? 20)
      if (count) {
        const index = next(count)
        oracle[index] = 10 + next(50)
        layout.setSize(index, oracle[index]!)
      }
      expect(Array.from({ length: count }, (_, i) => layout.size(i))).toEqual(oracle)
      expect(layout.total()).toBe(oracle.reduce((sum, px) => sum + px, 0))
    }
  })
})

type Listener = (event: Event) => void
type Scroll = { top?: number; left?: number; behavior?: ScrollBehavior }

/** A list in a 400px scroller, between `state.header` and `state.footer` pixels of content. */
function setup(
  kind: "self" | "parent" | "window" | "scaled" | "horizontal",
  options: { anchor?: "start" | "end"; layout?: NaosVirtualLayout; maxScrollSize?: number } = {},
) {
  const listeners = new Map<string, Listener>()
  const state = { header: kind === "parent" || kind === "window" ? 100 : 0, footer: 0, pos: 0 }
  const scrolls: Scroll[] = []
  const layout = options.layout ?? fixedLayout(40)
  const move = (scroll: Scroll): void => {
    scrolls.push(scroll)
    // A smooth scroll is still where it started.
    if (scroll.behavior !== "smooth") state.pos = Math.max(0, scroll.top ?? scroll.left ?? 0)
  }
  const domTotal = (): number => Math.min(layout.total(), options.maxScrollSize ?? Infinity)
  const scroller = {
    nodeType: 1,
    style: {},
    clientHeight: 400,
    clientWidth: 400,
    get scrollHeight() {
      return state.header + domTotal() + state.footer
    },
    get scrollWidth() {
      return this.scrollHeight
    },
    get scrollTop() {
      return state.pos
    },
    set scrollTop(top: number) {
      move({ top })
    },
    get scrollLeft() {
      return state.pos
    },
    set scrollLeft(left: number) {
      move({ left })
    },
    scrollTo: move,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 0, left: 0 }),
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  }
  const win = {
    innerHeight: 400,
    get scrollY() {
      return state.pos
    },
    scrollTo: move,
    addEventListener: scroller.addEventListener,
    removeEventListener: scroller.removeEventListener,
  }
  const self = kind === "self" || kind === "scaled" || kind === "horizontal"
  const container = (self
    ? scroller
    : {
        nodeType: 1,
        style: {},
        parentNode: scroller,
        ownerDocument: { defaultView: win, documentElement: { style: {} } },
        getAttribute: () => null,
        getBoundingClientRect: () => ({ top: state.header - state.pos }),
      }) as unknown as HTMLElement
  const common = { layout, overscan: 2, onRange: () => {}, anchor: options.anchor }
  const element = scroller as unknown as HTMLElement
  let driver: NaosVirtualDriver<HTMLElement | Window>
  if (kind === "window") driver = windowDriver(container, common)
  else if (kind === "horizontal")
    driver = horizontalContainerDriver(container, { ...common, scroller: "self" })
  else if (kind === "scaled")
    driver = scaledContainerDriver(container, {
      ...common,
      scroller: "self",
      maxScrollSize: options.maxScrollSize,
    })
  else driver = containerDriver(container, { ...common, scroller: element })

  let items: Row[] = []
  return {
    driver,
    layout,
    state,
    scrolls,
    dispatch: (type: string) => listeners.get(type)?.({} as Event),
    scrollTo(pos: number) {
      state.pos = pos
      listeners.get("scroll")?.({} as Event)
    },
    set(next: Row[]) {
      syncItems(driver, items, next, byId)
      items = next
    },
    /** Where a mounted row is on screen. */
    screenTop(id: number): number {
      const index = items.findIndex((row) => row.id === id)
      let pos = state.header - state.pos
      for (const segment of driver.segments()) {
        if (segment.kind === "spacer") pos += segment.size
        else if (index < segment.start || index >= segment.end)
          for (let i = segment.start; i < segment.end; i += 1) pos += layout.size(i)
        else {
          for (let i = segment.start; i < index; i += 1) pos += layout.size(i)
          return pos
        }
      }
      return Number.NaN
    },
  }
}

/** Returns a function that reports a size for observed rows, as the browser would. */
function stubResizeObserver() {
  const observers: Array<(entries: unknown[]) => void> = []
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: unknown[]) => void) {
        observers.push(callback)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  // The first observer belongs to the row measurer.
  return (rows: Element[], blockSize: number): void =>
    observers[0]!(rows.map((target) => ({ target, borderBoxSize: [{ blockSize }] })))
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}

const changes: Record<string, (rows: Row[]) => Row[]> = {
  "rows added above": (rows) => [...range(-20, 0), ...rows],
  "rows added at both ends": (rows) => [...range(-20, 0), ...rows, ...range(1000, 1030)],
  "rows removed above": (rows) => rows.slice(15),
  "rows removed and added in the middle": (rows) => [
    ...rows.slice(0, 30),
    ...range(2000, 2008),
    ...rows.slice(35),
  ],
  "a list of a fixed length that moves on": (rows) => [...rows.slice(10), ...range(1000, 1010)],
}

const lists: Record<string, () => ReturnType<typeof setup>> = {
  "scroller: self": () => setup("self"),
  "scroller: parent": () => setup("parent"),
  "scroller: window": () => setup("window"),
  "a scaled list": () => setup("scaled", { maxScrollSize: 20_000 }),
  "a scaled list below its limit": () => setup("scaled"),
  "a horizontal list": () => setup("horizontal"),
  "measured rows": () => setup("self", { layout: measuredLayout(40) }),
}

describe("keeping the reader's place", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  for (const [list, create] of Object.entries(lists)) {
    for (const [change, apply] of Object.entries(changes)) {
      it(`holds the visible rows of ${list} with ${change}`, async () => {
        const view = create()
        view.set(range(0, 1000))
        await settle()
        // Row 100 starts 25px above the viewport.
        view.scrollTo(view.state.header + 100 * 40 + 25)
        // The scaled list reached that spot in one large jump: find its row.
        const id = view.driver.start + 4
        const before = view.screenTop(id)
        view.set(apply(range(0, 1000)))
        await settle()
        expect(view.screenTop(id)).toBeCloseTo(before, 3)
        view.driver.destroy()
      })
    }
  }

  it("shows new rows to a reader at the very top, but holds the first message of a chat", async () => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const start = setup(kind)
      start.set(range(0, 100))
      await settle()
      start.set(range(-20, 100))
      await settle()
      expect(start.state.pos).toBe(0)
      expect(start.driver.start).toBe(0)

      const chat = setup(kind, { anchor: "end" })
      chat.set(range(0, 100))
      await settle()
      chat.scrollTo(0)
      const before = chat.screenTop(0)
      chat.set(range(-20, 100))
      await settle()
      expect(chat.screenTop(0)).toBe(before)
      expect(chat.state.pos).toBe(20 * 40)
    }
  })

  it("keeps a list that is pinned to its end at the end", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      const view = setup(kind, { anchor: "end" })
      view.set(range(0, 100))
      await settle()
      const end = view.state.header + 100 * 40 - 400
      expect(view.state.pos).toBe(end)
      view.set([...range(-20, 0), ...range(0, 105)])
      await settle()
      expect(view.state.pos).toBe(end + 25 * 40)
    }
  })

  it("holds content after the list when rows change anywhere in it", async () => {
    for (const kind of ["parent", "window"] as const) {
      const view = setup(kind)
      view.set(range(0, 100))
      await settle()
      view.state.footer = 1000
      const end = view.state.header + 100 * 40
      view.scrollTo(end + 50)
      view.set(range(-5, 120))
      await settle()
      expect(view.state.pos).toBe(end + 50 + 25 * 40)
      // A new result set isn't followed.
      view.set(range(5000, 5100))
      await settle()
      expect(view.state.pos).toBe(end + 50 + 25 * 40)
    }
  })

  it("counts content above the list that goes away in the same render", async () => {
    for (const kind of ["parent", "window"] as const) {
      const view = setup(kind)
      view.set(range(0, 100))
      await settle()
      view.scrollTo(100 + 30 * 40)
      const before = view.screenTop(31)
      view.set(range(-10, 100))
      // The "loading" row above the list is gone before the scroll is applied.
      view.state.header = 60
      await settle()
      expect(view.screenTop(31)).toBe(before)
    }
  })

  it("adds up several updates before the scroll is applied", async () => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind)
      view.set(range(0, 100))
      await settle()
      view.scrollTo(2010)
      const before = view.screenTop(51)
      view.set(range(-10, 100))
      view.set(range(-10, 100).slice(3))
      view.set(range(-30, 120))
      await settle()
      expect(view.screenTop(51)).toBe(before)
    }
  })

  it("corrects without animating under CSS scroll-behavior: smooth", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      const view = setup(kind)
      view.set(range(0, 100))
      await settle()
      view.scrollTo(2010)
      view.scrolls.length = 0
      view.set(range(-10, 100))
      await settle()
      expect(view.scrolls).toEqual([{ top: 2410, behavior: "instant" }])
    }
  })

  it("doesn't stop a smooth scrollToIndex halfway", async () => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind)
      view.set(range(0, 100))
      await settle()
      view.scrollTo(2010)
      view.driver.scrollToIndex(80, { align: "start", behavior: "smooth" })
      view.scrolls.length = 0
      view.set(range(-10, 100))
      await settle()
      expect(view.scrolls).toEqual([])
      view.dispatch("scrollend")
      view.set(range(-20, 100))
      await settle()
      expect(view.scrolls).toEqual([{ top: 2410, behavior: "instant" }])
    }
  })

  it("moves the target of scrollToIndex along with its row", async () => {
    const measure = stubResizeObserver()
    const view = setup("self", { layout: measuredLayout(40) })
    view.set(range(0, 200))
    await settle()
    view.driver.scrollToIndex(100, { align: "start" })
    await settle()
    view.set(range(-10, 200))
    await settle()
    // Row 100 is at index 110 now. Rows above it turn out to be taller.
    const rows = [108, 109, 110].map((index) => {
      const element = {} as Element
      view.driver.observeRow(element, index)
      return element
    })
    measure(rows, 70)
    await settle()
    expect(view.screenTop(100)).toBe(0)
  })

  it("holds the reader's row when a measured row moves in above it", async () => {
    const measure = stubResizeObserver()
    const view = setup("self", { layout: measuredLayout(40) })
    const rows = range(0, 100)
    view.set(rows)
    await settle()
    view.scrollTo(50 * 40 + 10)
    // Row 53 is 90px tall and jumps to the top of the list with its size.
    const element = {} as Element
    view.driver.observeRow(element, 53)
    measure([element], 90)
    const before = view.screenTop(51)
    view.set([rows[53]!, ...rows.filter((row) => row.id !== 53)])
    view.driver.observeRow(element, 0)
    await settle()
    expect(view.layout.size(0)).toBe(90)
    expect(view.screenTop(51)).toBe(before)
  })
})
