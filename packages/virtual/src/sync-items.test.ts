import { afterEach, describe, expect, it, vi } from "vitest"
import {
  containerDriver,
  fixedLayout,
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

/** The numbers from 0 to `count` in an order that depends only on `seed`. */
function shuffled(count: number, seed: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i)
  let state = seed
  for (let i = count - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    const other = Math.floor((state / 2 ** 32) * (i + 1))
    ;[order[i], order[other]] = [order[other]!, order[i]!]
  }
  return order
}

describe("syncItems", () => {
  /**
   * What the driver is told when the reader sees the rows `[first, last)`:
   * which row to hold, before and after the change, and how many keys it took.
   */
  function sync<Item>(
    previous: Item[],
    items: Item[],
    visible: readonly [number, number] | undefined,
    keyOf: (item: Item, index: number) => unknown,
  ) {
    const setLength = vi.fn()
    const key = vi.fn(keyOf)
    syncItems({ anchorRange: () => visible, setLength }, previous, items, key)
    expect(setLength).toHaveBeenCalledOnce()
    const [count, shift, at] = setLength.mock.calls[0]!
    expect(count).toBe(items.length)
    return { held: at >= 0 ? [at, at + shift] : undefined, keys: key.mock.calls.length }
  }
  const held = (previous: Row[], items: Row[], visible: readonly [number, number]) =>
    sync(previous, items, visible, byId).held

  it("compares nothing for a scroll render or without a reader to hold", () => {
    const rows = range(0, 100)
    expect(sync(rows, rows, [50, 60], byId)).toEqual({ held: undefined, keys: 0 })
    expect(sync(rows, range(-5, 100), undefined, byId)).toEqual({ held: undefined, keys: 0 })
    expect(sync([], rows, [0, 0], byId)).toEqual({ held: undefined, keys: 0 })
  })

  it("holds the first visible row wherever rows are added or removed", () => {
    const rows = range(0, 100)
    const visible = [50, 60] as const
    expect(held(rows, range(0, 130), visible)).toEqual([50, 50])
    expect(held(rows, range(-20, 100), visible)).toEqual([50, 70])
    expect(held(rows, range(-3, 140), visible)).toEqual([50, 53])
    expect(held(rows, range(7, 100), visible)).toEqual([50, 43])
    // A fixed-length log that drops its oldest rows.
    expect(held(rows, range(5, 105), visible)).toEqual([50, 45])
    // In the middle of the list, and directly above the reader.
    const inserted = [...range(0, 30), ...range(1000, 1004), ...range(30, 100)]
    expect(held(rows, inserted, visible)).toEqual([50, 54])
    const directly = [...range(0, 50), ...range(1000, 1004), ...range(50, 100)]
    expect(held(rows, directly, visible)).toEqual([50, 54])
    const removed = rows.filter((row) => row.id < 20 || row.id >= 26)
    expect(held(rows, removed, visible)).toEqual([50, 44])
  })

  it("holds the first visible row that still exists, however many are gone", () => {
    const rows = range(0, 5000)
    const without = (from: number, to: number) =>
      rows.filter((row) => row.id < from || row.id >= to)
    expect(held(rows, without(48, 53), [50, 60])).toEqual([53, 48])
    // 80 rows of 10px are on screen and the first 50 of them go away.
    expect(held(rows, without(2000, 2050), [2000, 2080])).toEqual([2050, 2000])
    // Only every tenth row stays, here 2,000 to 2,040 around the reader.
    const filtered = rows.filter((row) => row.id % 10 === 0)
    expect(held(rows, filtered, [2015, 2023])).toEqual([2020, 202])
  })

  it("moves the next row up when none of the visible rows is left", () => {
    const rows = range(0, 5000)
    const others = rows.filter((row) => row.id < 48 || row.id >= 62)
    expect(held(rows, others, [50, 60])).toEqual([50, 48])
    expect(held(rows, [...range(-5, 0), ...others], [50, 60])).toEqual([50, 53])
    // Every tenth row stays, and none of them is on screen.
    const filtered = rows.filter((row) => row.id % 10 === 0)
    expect(held(rows, filtered, [2011, 2018])).toEqual([2011, 202])
  })

  it("doesn't follow a single row that moves elsewhere", () => {
    const rows = range(0, 100)
    const moved = (id: number, to: number, added: Row[] = []) => {
      const others = rows.filter((row) => row.id !== id)
      return [...added, ...others.slice(0, to), rows[id]!, ...others.slice(to)]
    }
    const visible = [50, 60] as const
    // To the top and to the end, from the first visible row and from others.
    expect(held(rows, moved(50, 0), visible)).toEqual([51, 51])
    expect(held(rows, moved(50, 0, range(-3, 0)), visible)).toEqual([51, 54])
    expect(held(rows, moved(50, 99), visible)?.[0]).toBeGreaterThan(50)
    expect(held(rows, moved(55, 0), visible)).toEqual([50, 51])
    expect(held(rows, moved(80, 0), visible)).toEqual([50, 51])
    expect(held(rows, moved(10, 99), visible)).toEqual([50, 49])
    expect(held(rows, moved(45, 99), visible)).toEqual([50, 49])
  })

  it("doesn't follow several visible rows that move together", () => {
    const rows = range(0, 5000)
    const moved = (ids: number[], toEnd = false) => {
      const others = rows.filter((row) => !ids.includes(row.id))
      const some = ids.map((id) => rows[id]!)
      return toEnd ? [...others, ...some] : [...some, ...others]
    }
    const visible = [3005, 3013] as const
    expect(held(rows, moved([3005, 3006]), visible)).toBeUndefined()
    expect(held(rows, moved([3006, 3010]), visible)).toBeUndefined()
    expect(held(rows, moved([3005, 3006], true), visible)).toBeUndefined()
    expect(held(rows, moved([3006, 3010], true), visible)).toBeUndefined()
  })

  it("holds nothing when the rows around the reader are in a new order", () => {
    // The row in the middle keeps its index, all others move.
    const reversed = range(0, 5001).reverse()
    expect(held(range(0, 5001), reversed, [3005, 3015])).toBeUndefined()
    const rows = range(0, 20_000)
    const visible = [10_000, 10_012] as const
    for (let seed = 1; seed <= 20; seed += 1) {
      expect(
        held(
          rows,
          shuffled(20_000, seed).map((i) => rows[i]!),
          visible,
        ),
      ).toBeUndefined()
    }
    // Days in reverse order, with ten rows per day in the same order as before.
    const day = (row: Row) => Math.floor(row.id / 10)
    const byDay = [...rows].sort((a, b) => day(b) - day(a) || a.id - b.id)
    expect(held(rows, byDay, visible)).toBeUndefined()
    // Two rows that swap their places are two that moved.
    const swapped = [...range(-5, 0), ...rows]
    ;[swapped[10_008], swapped[10_014]] = [swapped[10_014]!, swapped[10_008]!]
    expect(held(rows, swapped.slice(0, -8), visible)).toBeUndefined()
  })

  it("isn't fooled by a row that ends up where rows added above would move it", () => {
    const rows = range(0, 5001)
    // Row 3000 moves up by the 1,000 rows that are gone, but the order is reversed.
    const reversed = [...rows].reverse().slice(0, 4001)
    expect(held(rows, reversed, [3000, 3010])).toBeUndefined()
    // The same with days in reverse order: its direct neighbors move with it.
    const day = (row: Row) => Math.floor(row.id / 10)
    const byDay = [...rows].sort((a, b) => day(b) - day(a) || a.id - b.id)
    const index = byDay.findIndex((row) => row.id === 3005)
    const gone = byDay.length + index - 3005
    expect(held(rows, byDay.slice(0, gone), [3005, 3015])).toBeUndefined()
    // One row added above, and the last of 999 new ones has the key of row 3000.
    const added = [...range(-1, 5001), ...range(6000, 6999)]
    const key = (row: Row, i: number) => (i === 4000 ? 3000 : row.id)
    const setLength = vi.fn()
    const driver = { anchorRange: () => [3000, 3010] as const, setLength }
    syncItems(driver, rows, added, (row, i) => (added[i] === row ? key(row, i) : row.id))
    expect(setLength).toHaveBeenCalledExactlyOnceWith(6001, 1, 3000)
  })

  it("looks further when only a few rows near the reader are left", () => {
    const rows = range(0, 5000)
    for (const step of [15, 40, 400]) {
      const filtered = rows.filter((row) => row.id % step === 0)
      const first = Math.ceil(1500 / step) * step
      expect(held(rows, filtered, [first, first + 10])).toEqual([first, first / step])
      // Also when none of the rows on screen or right around them is left.
      if (step > 100) expect(held(rows, filtered, [1450, 1460])).toEqual([1450, 4])
    }
    // More rows also show that the order is a different one.
    const some = rows.filter((row) => row.id % 15 === 0).reverse()
    expect(held(rows, some, [1500, 1510])).toBeUndefined()
  })

  it("holds nothing when too few rows are left to tell their order", () => {
    const rows = range(0, 1000)
    const results = [rows[505]!, rows[510]!, rows[990]!, ...range(5000, 5100)]
    expect(held(rows, results, [500, 510])).toBeUndefined()
    expect(held(rows, range(5000, 6000), [500, 510])).toBeUndefined()
    expect(held(rows, [], [500, 510])).toBeUndefined()
    // One of these six has moved, and the other five are too few to be sure.
    const moved = [507, 500, 502, 505, 509, 511].map((id) => rows[id]!)
    expect(held(rows, [...moved, ...range(5000, 5100)], [500, 510])).toBeUndefined()
    // In a short list, all rows are enough.
    expect(held(range(0, 2), range(-10, 5), [0, 1])).toEqual([0, 10])
    expect(held(range(0, 6), range(2, 5), [1, 4])).toEqual([2, 0])
    expect(held(range(0, 5000), range(3001, 3006), [3000, 3010])).toEqual([3001, 0])
    expect(held(range(0, 3), range(0, 3).reverse(), [0, 2])).toBeUndefined()
  })

  it("holds nothing when several rows share a key", () => {
    const rows = range(0, 100_000)
    const shared = (row: Row) => (row.id + 100_000) % 100
    const visible = [5000, 5010] as const
    // Seven rows added above, some removed at the end: the key is at 1,000 places.
    expect(sync(rows, range(-7, 99_950), visible, shared).held).toBeUndefined()
    expect(sync(rows, range(3, 99_950), visible, shared).held).toBeUndefined()
    expect(sync(rows, range(-1, 100_000), visible, shared).held).toBeUndefined()
    expect(sync(rows, range(-7, 99_950), visible, () => "row").held).toBeUndefined()
    expect(sync(range(0, 20), range(-5, 16), [10, 20], () => "row").held).toBeUndefined()
  })

  it("holds the end of the list for a reader in the content after it", () => {
    const rows = range(0, 5000)
    expect(held(rows, range(0, 5010), [5000, 5000])).toEqual([5000, 5010])
    expect(held(rows, range(0, 4990), [5000, 5000])).toEqual([5000, 4990])
    expect(held(rows, range(-4, 4900), [5000, 5000])).toEqual([5000, 4904])
    expect(held(rows, range(9000, 9100), [5000, 5000])).toEqual([5000, 100])
  })

  it("looks through the whole list only when rows near the reader are gone or far away", () => {
    const rows = range(0, 100_000)
    const visible = [50_000, 50_020] as const
    for (const items of [range(0, 100_010), range(-20, 99_000), range(300, 100_000)]) {
      const { held, keys } = sync(rows, items, visible, byId)
      expect(held).toEqual([50_000, 50_000 - items[0]!.id])
      expect(keys).toBeLessThan(1100)
    }
    // One pass more, not one per row it looks for.
    expect(sync(rows, range(-5000, 100_000), visible, byId).keys).toBeLessThan(107_000)
  })

  it("survives a previous array that the author shortened in place", () => {
    const rows = range(0, 100)
    rows.length = 55
    expect(held(rows, range(200, 255), [50, 60])).toBeUndefined()
    expect(held(rows, range(0, 55), [70, 80])).toEqual([70, 70])
  })
})

describe("layouts that move rows in setLength", () => {
  it("returns how far fixed rows moved", () => {
    const layout = fixedLayout(30)
    layout.setGap(10, 30)
    layout.setLength(100)
    expect(layout.setLength(115, 5)).toBe(200)
    expect(layout.setLength(108, -7)).toBe(-280)
    expect(layout.setLength(200)).toBe(0)
  })

  it("moves measured sizes along with the rows and returns how far the held row moved", () => {
    const layout = measuredLayout(10)
    layout.setLength(6)
    ;[11, 12, 13, 14, 15, 16].forEach((px, i) => layout.setSize(i, px))
    const sizes = () => Array.from({ length: layout.length() }, (_, i) => layout.size(i))

    // Two rows added at the start, one at the end.
    expect(layout.setLength(9, 2)).toBe(20)
    expect(sizes()).toEqual([10, 10, 11, 12, 13, 14, 15, 16, 10])
    expect(layout.total()).toBe(111)

    // Three rows removed above the one at index 5, and the last two.
    const before = layout.offset(5)
    expect(layout.setLength(4, -3, 5)).toBe(layout.offset(2) - before)
    expect(sizes()).toEqual([12, 13, 14, 15])
    expect(layout.offset(2)).toBe(25)

    // Rows removed at the end, which is what a reader after the list holds.
    expect(layout.setLength(2, -2, 4)).toBe(-29)
    expect(sizes()).toEqual([12, 13])
    expect(layout.setLength(5, 3, 2)).toBe(30)
    expect(sizes()).toEqual([12, 13, 10, 10, 10])
  })

  it("matches a plain array across random moves", () => {
    let seed = 0x2026_1231
    const next = (max: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      return seed % max
    }
    const layout = measuredLayout(20)
    let oracle: number[] = []
    const sum = (sizes: number[]) => sizes.reduce((total, px) => total + px, 0)
    for (let step = 0; step < 500; step += 1) {
      const at = next(oracle.length + 1)
      const shift = next(2) ? next(6) : 0 - next(Math.min(5, at) + 1)
      // Rows change at the start, except below a reader after the list's end.
      const kept =
        at === oracle.length
          ? [...oracle]
          : [...Array.from({ length: Math.max(0, shift) }, () => 20), ...oracle.slice(-shift)]
      if (at < oracle.length && shift >= 0) kept.splice(shift, Infinity, ...oracle)
      const count = at === oracle.length ? at + shift : Math.max(0, kept.length + next(5) - 2)
      const before = sum(oracle.slice(0, at))
      const moved = layout.setLength(count, shift, at)
      oracle = Array.from({ length: count }, (_, i) => kept[i] ?? 20)
      // The end is cut off after the move, so only a kept row's distance counts.
      if (at + shift <= count) expect(moved).toBe(sum(oracle.slice(0, at + shift)) - before)
      if (count) {
        const index = next(count)
        oracle[index] = 10 + next(50)
        layout.setSize(index, oracle[index]!)
      }
      expect(Array.from({ length: count }, (_, i) => layout.size(i))).toEqual(oracle)
      expect(layout.total()).toBe(sum(oracle))
    }
  })
})

type Listener = (event: Event) => void
type Scroll = { top?: number; left?: number; behavior?: ScrollBehavior }

/** A list in a 400px scroller, between `state.header` and `state.footer` pixels of content. */
function setup(
  kind: "self" | "parent" | "window" | "scaled" | "horizontal",
  options: {
    anchor?: "start" | "end"
    layout?: NaosVirtualLayout
    maxScrollSize?: number
    /** Under CSS `scroll-behavior: smooth`. */
    css?: boolean
  } = {},
) {
  if (options.css) {
    vi.stubGlobal("getComputedStyle", () => ({ overflowY: "auto", scrollBehavior: "smooth" }))
  }
  const listeners = new Map<string, Listener>()
  const state = {
    header: kind === "parent" || kind === "window" ? 100 : 0,
    footer: 0,
    pos: 0,
    limit: Infinity,
    hidden: false,
  }
  const scrolls: Scroll[] = []
  const layout = options.layout ?? fixedLayout(40)
  const move = (scroll: Scroll): void => {
    scrolls.push(scroll)
    // A smooth scroll is still where it started. Browsers round the others.
    if (scroll.behavior === "smooth" || (scroll.behavior === "auto" && options.css)) return
    state.pos = Math.max(0, Math.min(state.limit, Math.round(scroll.top ?? scroll.left ?? 0)))
  }
  const isScaled = kind === "scaled" || kind === "horizontal"
  const domTotal = (): number =>
    Math.min(layout.total(), (isScaled && options.maxScrollSize) || Infinity)
  const scroller = {
    nodeType: 1,
    style: {},
    children: [],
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
        children: [],
        parentNode: scroller,
        ownerDocument: { defaultView: win, documentElement: scroller },
        getAttribute: () => null,
        checkVisibility: () => !state.hidden,
        getBoundingClientRect: () => ({ top: state.hidden ? 0 : state.header - state.pos }),
      }) as unknown as HTMLElement
  const common = { layout, overscan: 2, onRange: () => {}, anchor: options.anchor }
  const element = scroller as unknown as HTMLElement
  let driver: NaosVirtualDriver<HTMLElement | Window>
  if (kind === "window") driver = windowDriver(container, common)
  else if (isScaled)
    driver = scaledContainerDriver(container, {
      ...common,
      axis: kind === "horizontal" ? "horizontal" : "vertical",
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
    vi.useRealTimers()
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
        // A scaled list renders for the exact position, and the browser rounds it.
        expect(Math.abs(view.screenTop(id) - before)).toBeLessThanOrEqual(
          list === "a scaled list" ? 0.5 : 0.001,
        )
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
      // Also when it gets shorter.
      view.set(range(-5, 100))
      await settle()
      expect(view.state.pos).toBe(end + 50 + 5 * 40)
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

  it("doesn't drift when the browser rounds every correction", async () => {
    for (const kind of ["self", "parent", "window", "scaled", "horizontal"] as const) {
      const view = setup(kind, { layout: fixedLayout(40.3) })
      let rows = range(0, 1000)
      view.set(rows)
      await settle()
      view.scrollTo(4010)
      const before = view.screenTop(100)
      for (let id = -1; id >= -101; id -= 1) {
        rows = [{ id }, ...rows]
        view.set(rows)
        await settle()
        view.dispatch("scroll")
        view.dispatch("scrollend")
        expect(Math.abs(view.screenTop(100) - before)).toBeLessThanOrEqual(0.501)
      }
    }
  })

  it("forgets what was rounded off once the reader scrolls", async () => {
    for (const kind of ["self", "parent", "window", "scaled", "horizontal"] as const) {
      const view = setup(kind, { layout: fixedLayout(40.25) })
      view.set(range(0, 1000))
      await settle()
      view.scrollTo(4010)
      view.set(range(-1, 1000))
      await settle()
      expect(view.state.pos).toBe(4050)
      view.scrollTo(4100)
      view.set(range(-2, 1000))
      await settle()
      // 4,140.25, not 4,140.5.
      expect(view.state.pos).toBe(4140)
    }
  })

  it("counts from where the scroller stopped when it can't scroll as far as asked", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      const view = setup(kind)
      view.set(range(0, 1000))
      await settle()
      view.state.limit = 2010
      view.driver.scrollToIndex(200, { align: "start" })
      await settle()
      expect(view.state.pos).toBe(2010)
      view.state.limit = Infinity
      view.set(range(-10, 1000))
      await settle()
      expect(view.state.pos).toBe(2410)
    }
  })

  it("doesn't drift in a list that is scaled", async () => {
    const view = setup("scaled", { layout: fixedLayout(40.5), maxScrollSize: 20_000 })
    let rows = range(0, 1000)
    view.set(rows)
    await settle()
    view.scrollTo(4010)
    const id = view.driver.start + 4
    const before = view.screenTop(id)
    for (let added = -1; added >= -101; added -= 1) {
      rows = [{ id: added }, ...rows]
      view.set(rows)
      await settle()
      view.dispatch("scroll")
      view.dispatch("scrollend")
    }
    expect(Math.abs(view.screenTop(id) - before)).toBeLessThanOrEqual(1)
  })

  it("corrects without animating under CSS scroll-behavior: smooth", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      for (const anchor of ["start", "end"] as const) {
        const view = setup(kind, { css: true, anchor })
        view.set(range(0, 100))
        await settle()
        // A chat opens at its end and stays there.
        view.set(range(0, 110))
        await settle()
        const end = view.state.header + 110 * 40 - 400
        expect(view.state.pos).toBe(anchor === "end" ? end : 0)
        view.scrollTo(2010)
        view.set(range(-10, 110))
        await settle()
        expect(view.state.pos).toBe(2410)
        expect(view.scrolls.every((scroll) => scroll.behavior === "instant")).toBe(true)
      }
    }
  })

  for (const css of [false, true]) {
    it(`doesn't stop a smooth scrollToIndex halfway${css ? " under CSS smooth scrolling" : ""}`, async () => {
      vi.useFakeTimers()
      for (const kind of ["self", "window", "scaled"] as const) {
        const view = setup(kind, { css })
        let rows = range(0, 100)
        view.set(rows)
        await settle()
        view.scrollTo(410)
        const jump = async () => {
          view.driver.scrollToIndex(80, { align: "start", behavior: css ? "auto" : "smooth" })
          await settle()
          view.scrolls.length = 0
        }
        const prepend = async () => {
          rows = [{ id: -rows.length }, ...rows]
          view.set(rows)
          await settle()
        }
        await jump()
        // It takes longer than any browser needs, and one frame hangs for a while.
        await prepend()
        for (const [pos, ms] of [
          [420, 100],
          [1500, 3000],
          [2900, 800],
        ] as const) {
          vi.advanceTimersByTime(ms)
          view.scrollTo(pos)
          await prepend()
        }
        expect(view.scrolls).toEqual([])
        // It arrived, so the next row is held.
        view.scrollTo(view.state.header + 80 * 40)
        await prepend()
        expect(view.scrolls).toHaveLength(1)

        // The user scrolls the other way halfway through, with and without `scrollend`.
        view.scrollTo(2000)
        await jump()
        view.scrollTo(3000)
        view.scrollTo(2990)
        await prepend()
        expect(view.scrolls).toHaveLength(1)
        view.scrollTo(410)
        view.dispatch("scrollend")
        await jump()
        view.scrollTo(500)
        view.dispatch("scrollend")
        await prepend()
        expect(view.scrolls).toHaveLength(1)
      }
    })
  }

  it("holds the rows of a reader who turned around before a smooth jump came closer", async () => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind)
      view.set(range(0, 1000))
      await settle()
      view.scrollTo(8000)
      view.driver.scrollToIndex(900, { align: "start", behavior: "smooth" })
      view.scrollTo(7990)
      view.scrollTo(7970)
      view.scrolls.length = 0
      view.set(range(-1, 1000))
      await settle()
      expect(view.scrolls, kind).toHaveLength(1)
      // The jump before this one doesn't count any more.
      const { pos } = view.state
      view.driver.scrollToIndex(10, { align: "start", behavior: "smooth" })
      view.scrollTo(pos + 10)
      view.scrollTo(pos + 30)
      view.scrolls.length = 0
      view.set(range(-2, 1000))
      await settle()
      expect(view.scrolls, kind).toHaveLength(1)
    }
  })

  it.each([
    ["away from its row", 100, [9500, 10_000, 7000], 7100],
    ["past its row", 250, [9500, 11_000, 10_500], 10_600],
  ])("lets the jump before a smooth jump go on %s", async (_, row, steps, back) => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind)
      let rows = range(0, 1000)
      view.set(rows)
      await settle()
      const jump = (index: number) =>
        view.driver.scrollToIndex(index, { align: "start", behavior: "smooth" })
      const moveTo = async (top: number) => {
        view.scrollTo(top)
        rows = [{ id: -rows.length }, ...rows]
        view.set(rows)
        await settle()
      }
      jump(900)
      view.scrollTo(8000)
      jump(row)
      view.scrolls.length = 0
      // Firefox slows down first, and WebKit reports the end of the first jump late.
      await moveTo(steps[0]!)
      view.dispatch("scrollend")
      await moveTo(steps[1]!)
      await moveTo(steps[2]!)
      expect(view.scrolls, kind).toEqual([])
      // From here on, going back is the user again.
      await moveTo(back)
      expect(view.scrolls, kind).toHaveLength(1)
    }
  })

  it("lets a smooth jump in a scaled list reach its row while the list grows", async () => {
    const view = setup("scaled", { maxScrollSize: 20_000 })
    view.set(range(0, 5000))
    await settle()
    view.driver.scrollToIndex(4000, { align: "start", behavior: "smooth" })
    const target = view.scrolls[0]!.top!
    for (const part of [0.2, 0.6]) {
      view.scrollTo(target * part)
      const index = view.driver.start
      view.set(range(part === 0.2 ? -500 : -700, 5000))
      await settle()
      // Rows aren't held, but the frame after the change continues where it was.
      expect(Math.abs(view.driver.start - index)).toBeLessThanOrEqual(1)
    }
    expect(view.scrolls).toHaveLength(1)
    view.scrollTo(target)
    view.dispatch("scrollend")
    // Row 3300 is at index 4000 now, and the scrollbar moved to the new ratio.
    expect(view.screenTop(3300)).toBeCloseTo(0)
    expect(view.scrolls).toHaveLength(2)
  })

  it("turns a smooth jump to its row when the list starts or stops being scaled", async () => {
    for (const [before, after] of [
      [400, 5000],
      [5000, 400],
    ] as const) {
      const view = setup("scaled", { maxScrollSize: 20_000 })
      view.set(range(0, before))
      await settle()
      view.driver.scrollToIndex(300, { align: "start", behavior: "smooth" })
      const first = view.scrolls[0]!.top!
      view.scrollTo(first / 2)
      view.set(range(0, after))
      await settle()
      expect(view.scrolls).toHaveLength(2)
      const { top, behavior } = view.scrolls[1]!
      expect(behavior).toBe("smooth")
      expect(Math.abs(top! - first)).toBeGreaterThan(1000)
      view.scrollTo((first / 2 + top!) / 2)
      view.scrollTo(top!)
      await settle()
      expect(Math.abs(view.screenTop(300))).toBeLessThanOrEqual(0.5)
    }
  })

  it("isn't pulled back to the end by a row that arrives as a smooth jump away starts", async () => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind, { anchor: "end" })
      view.set(range(0, 100))
      await settle()
      view.scrolls.length = 0
      view.driver.scrollToIndex(10, { align: "start", behavior: "smooth" })
      view.set(range(0, 101))
      await settle()
      view.scrollTo(view.state.pos - 1)
      view.set(range(0, 102))
      await settle()
      expect(view.scrolls).toHaveLength(1)
    }
  })

  it("finishes a smooth jump to the end, then goes on to the rows that arrived on the way", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      for (const scrollend of [false, true]) {
        const view = setup(kind, { anchor: "end" })
        view.set(range(0, 100))
        await settle()
        view.scrollTo(1000)
        view.driver.scrollToIndex(99, { align: "end", behavior: "smooth" })
        const target = view.scrolls.at(-1)!.top!
        view.scrolls.length = 0
        view.scrollTo(1500)
        view.set(range(-1, 104))
        await settle()
        view.scrollTo(2000)
        view.set(range(-1, 109))
        await settle()
        expect(view.scrolls).toEqual([])
        view.scrollTo(target)
        await settle()
        if (scrollend) view.dispatch("scrollend")
        await settle()
        const end = view.state.header + 110 * 40 - 400
        expect(view.state.pos).toBe(end)
        // It is pinned there again.
        view.set(range(-1, 110))
        await settle()
        expect(view.state.pos).toBe(end + 40)
      }
    }
  })

  it("doesn't scroll once more when a smooth jump has reached the end", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      const view = setup(kind, { anchor: "end", maxScrollSize: 20_000 })
      view.set(range(0, 1000))
      await settle()
      view.scrollTo(1000)
      view.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      const target = view.scrolls.at(-1)!.top!
      view.scrolls.length = 0
      // A scaled list doesn't get longer, but it shows the rows that arrived.
      const last = kind === "scaled" ? 1010 : 1000
      view.set(range(0, last))
      view.scrollTo(target)
      await settle()
      expect(view.scrolls).toEqual([])
      expect(view.screenTop(last - 1)).toBeCloseTo(400 - 40)
      view.set(range(0, 1020))
      await settle()
      expect(view.screenTop(1019)).toBeCloseTo(400 - 40)
    }
  })

  it("forgets the end when the reader stops a smooth jump to it", async () => {
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind, { anchor: "end" })
      view.set(range(0, 100))
      await settle()
      view.scrollTo(1000)
      view.dispatch("scrollend")
      view.driver.scrollToIndex(99, { align: "end", behavior: "smooth" })
      const target = view.scrolls.at(-1)!.top!
      view.set(range(0, 120))
      view.scrollTo(1500)
      view.dispatch("scrollend")
      await settle()
      expect(view.state.pos).toBe(1500)
      // Later they pass the place where the end was, which means nothing now.
      view.scrollTo(target)
      await settle()
      expect(view.state.pos).toBe(target)
    }
  })

  it("holds rows again a second after a smooth jump stopped without a scrollend", async () => {
    vi.useFakeTimers()
    for (const kind of ["self", "window", "scaled"] as const) {
      const view = setup(kind)
      view.set(range(0, 1000))
      await settle()
      view.scrollTo(410)
      view.driver.scrollToIndex(800, { align: "start", behavior: "smooth" })
      vi.advanceTimersByTime(900)
      view.scrollTo(4010)
      // Slow, but still on its way.
      vi.advanceTimersByTime(900)
      view.set(range(-1, 1000))
      await settle()
      expect(view.state.pos).toBe(4010)
      vi.advanceTimersByTime(200)
      view.set(range(-2, 1000))
      await settle()
      expect(view.state.pos).toBe(4050)
    }
  })

  it("jumps where scrollToIndex says when rows were added above in the same tick", async () => {
    for (const kind of ["self", "parent", "window", "scaled"] as const) {
      for (const anchor of ["start", "end"] as const) {
        const view = setup(kind, { anchor })
        view.set(range(0, 100))
        await settle()
        view.scrollTo(view.state.header + 2010)
        view.set(range(-10, 100))
        view.driver.scrollToIndex(70, { align: "start" })
        await settle()
        expect(view.screenTop(60)).toBe(0)
        // Then its row is held like any other.
        view.set(range(-15, 100))
        await settle()
        expect(view.screenTop(60)).toBe(0)
      }
    }
  })

  it("doesn't scroll the page around a hidden list", async () => {
    for (const kind of ["parent", "window"] as const) {
      for (const anchor of ["start", "end"] as const) {
        for (const pos of [2010, Infinity]) {
          const view = setup(kind, { anchor })
          view.set(range(0, 100))
          await settle()
          view.state.footer = 1000
          view.scrollTo(Math.min(pos, view.state.header + 100 * 40 + 1000 - 400))
          view.scrolls.length = 0
          // Hidden with the page where it was, first in the same render.
          view.set(range(-10, 105))
          view.state.hidden = true
          await settle()
          view.set(range(-20, 110))
          await settle()
          expect(view.scrolls).toEqual([])
          // Rows that arrive just before it shows aren't held either: the reader
          // hasn't seen the list yet. One that stays at its end goes there.
          view.set(range(-22, 110))
          view.state.hidden = false
          await settle()
          expect(view.scrolls).toHaveLength(anchor === "end" && pos === Infinity ? 1 : 0)
          // Once it shows, rows are held as before.
          view.scrollTo(view.state.header + 2010)
          const before = view.screenTop(31)
          view.set(range(-25, 110))
          await settle()
          expect(view.screenTop(31)).toBe(before)
        }
      }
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

  it("forgets the target of scrollToIndex when its row is removed", async () => {
    const measure = stubResizeObserver()
    const view = setup("self", { layout: measuredLayout(40) })
    const rows = range(0, 200)
    view.set(rows)
    await settle()
    const above = {} as Element
    view.driver.observeRow(above, 99)
    measure([above], 70)
    view.driver.scrollToIndex(100, { align: "start" })
    await settle()
    const before = view.screenTop(101)
    view.set(rows.filter((row) => row.id !== 100))
    view.driver.observeRow(above, 99)
    await settle()
    // The next measurement must not move row 99 to where row 100 was.
    const below = {} as Element
    view.driver.observeRow(below, 110)
    measure([below], 50)
    await settle()
    expect(view.screenTop(101)).toBe(before)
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

  it("holds the next visible row when the first one is gone and measured rows are above it", async () => {
    const measure = stubResizeObserver()
    const view = setup("self", { layout: measuredLayout(40) })
    const rows = range(0, 100)
    view.set(rows)
    await settle()
    view.scrollTo(50 * 40 + 10)
    const elements = [48, 49, 50, 51].map((index) => {
      const element = {} as Element
      view.driver.observeRow(element, index)
      return element
    })
    elements.forEach((element, i) => measure([element], 60 + 10 * i))
    await settle()
    const before = view.screenTop(51)
    view.set(rows.filter((row) => row.id !== 50))
    view.driver.unobserveRow(elements[2]!)
    // Rows 48 and 49 keep their index, row 51 moves up.
    ;[48, 49, 50].forEach((index, i) => view.driver.observeRow(elements[i === 2 ? 3 : i]!, index))
    await settle()
    expect(view.screenTop(51)).toBeCloseTo(before)
    expect([48, 49, 50].map((index) => view.layout.size(index))).toEqual([60, 70, 90])
  })
})
