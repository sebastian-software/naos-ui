import { describe, expect, expectTypeOf, it, vi } from "vitest"
import {
  containerDriver,
  fixedLayout,
  measuredLayout,
  resolveFocusedChild,
  scaledContainerDriver,
  syncHorizontalSpacer,
  syncSpacer,
  watchPinnedFocusOut,
  windowDriver,
} from "./index.js"
import { resolveHorizontalScroller, resolveScroller } from "./dom.js"
import { scrollPadding } from "./scroll-state.js"
import { computeVirtualSegments as computeSegments } from "./segments.js"

/** Segments for rows without spacing. */
const computeVirtualSegments = (
  layout: Parameters<typeof computeSegments>[0],
  start: number,
  end: number,
  persisted?: number[],
) => computeSegments(layout, start, end, persisted, [0, 0, 0])

describe("fixedLayout", () => {
  it("validates constructor parameters", () => {
    expect(() => fixedLayout(0)).toThrow(RangeError)
    expect(() => fixedLayout(-10)).toThrow(RangeError)
    expect(() => fixedLayout(Number.NaN)).toThrow(RangeError)
    expect(() => fixedLayout(Infinity)).toThrow(RangeError)
  })

  it("handles empty and large counts with pure arithmetic", () => {
    const layout = fixedLayout(32)
    expect(layout.measured).toBe(false)
    expect(layout.length()).toBe(0)
    expect(layout.total()).toBe(0)
    expect(layout.offset(0)).toBe(0)
    expect(layout.size(0)).toBe(0)
    expect(layout.findIndex(100)).toBe(0)
    expect(layout.range(0, 600)).toEqual([0, 0])

    layout.setLength(100_000)
    expect(layout.length()).toBe(100_000)
    expect(layout.total()).toBe(3_200_000)
    expect(layout.offset(0)).toBe(0)
    expect(layout.offset(50_000)).toBe(1_600_000)
    expect(layout.offset(100_000)).toBe(3_200_000)
    expect(layout.size(99_999)).toBe(32)
    expect(layout.size(100_000)).toBe(0)
    expect(layout.findIndex(1_600_015)).toBe(50_000)
    expect(layout.range(0, 320)).toEqual([0, 10])
    expect(layout.range(16, 336)).toEqual([0, 11])
    expect(layout.range(32, 64)).toEqual([1, 2])
    expect(layout.setSize(0, 48)).toBe(0)
  })

  it("accounts for the spacing between rows precisely at boundaries", () => {
    const layout = fixedLayout(32)
    layout.setLength(3)
    layout.setGap(8, 32)
    // Item 0: [0, 32), gap: [32, 40), Item 1: [40, 72), gap: [72, 80), Item 2: [80, 112)
    expect(layout.offset(0)).toBe(0)
    expect(layout.offset(1)).toBe(40)
    expect(layout.offset(2)).toBe(80)
    expect(layout.total()).toBe(112)

    expect(layout.range(0, 0)).toEqual([0, 0])
    expect(layout.range(0, 1)).toEqual([0, 1])
    expect(layout.range(31, 40)).toEqual([0, 1])
    // The gap after a row counts as part of it.
    expect(layout.range(32, 40)).toEqual([0, 1])
    expect(layout.range(32, 41)).toEqual([0, 2])
    expect(layout.range(40, 80)).toEqual([1, 2])
    expect(layout.range(40, 81)).toEqual([1, 3])

    // Rows that overlap by a shared border.
    layout.setGap(-1, 32)
    expect(layout.offset(2)).toBe(62)
    expect(layout.total()).toBe(94)
    expect(layout.range(30, 32)).toEqual([0, 2])
    expect(layout.range(32, 33)).toEqual([1, 2])
  })
})

describe("computeVirtualSegments", () => {
  it("omits zero-sized spacers at boundaries and empty lists", () => {
    const layout = fixedLayout(32)
    expect(computeVirtualSegments(layout, 0, 0)).toEqual([])

    layout.setLength(10)
    expect(computeVirtualSegments(layout, 0, 10)).toEqual([{ kind: "items", start: 0, end: 10 }])
    expect(computeVirtualSegments(layout, 0, 4)).toEqual([
      { kind: "items", start: 0, end: 4 },
      { kind: "spacer", size: 192 },
    ])
    expect(computeVirtualSegments(layout, 6, 10)).toEqual([
      { kind: "spacer", size: 192 },
      { kind: "items", start: 6, end: 10 },
    ])
    expect(computeVirtualSegments(layout, 3, 7)).toEqual([
      { kind: "spacer", size: 96 },
      { kind: "items", start: 3, end: 7 },
      { kind: "spacer", size: 96 },
    ])
  })

  it("keeps persisted outside-window rows at their exact scroll coordinates", () => {
    const layout = fixedLayout(32)
    layout.setLength(100)

    // Persisted row 5 while viewing [50, 60)
    expect(computeVirtualSegments(layout, 50, 60, [5])).toEqual([
      { kind: "spacer", size: 160 }, // offset(5)
      { kind: "items", start: 5, end: 6 },
      { kind: "spacer", size: 1408 }, // offset(50) - (offset(5) + 32)
      { kind: "items", start: 50, end: 60 },
      { kind: "spacer", size: 1280 }, // total - offset(60)
    ])

    // Adjacent persisted rows merge into the window without creating gap spacers
    expect(computeVirtualSegments(layout, 50, 60, [49, 60, 55, -1, 100])).toEqual([
      { kind: "spacer", size: 49 * 32 },
      { kind: "items", start: 49, end: 61 },
      { kind: "spacer", size: 39 * 32 },
    ])
  })

  it("preserves coordinate and total-height invariants across randomized inputs", () => {
    // Deterministic LCG so tests never flake
    let seed = 0x51a7_2026
    const nextInt = (max: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      return seed % max
    }

    for (let trial = 0; trial < 200; trial += 1) {
      const size = 16 + nextInt(64)
      const gap = nextInt(3) === 0 ? 0 : nextInt(12)
      const length = nextInt(400)
      const layout = fixedLayout(size)
      layout.setGap(gap, size)
      layout.setLength(length)

      const rawStart = length === 0 ? 0 : nextInt(length + 1)
      const rawEnd = length === 0 ? 0 : Math.min(length, rawStart + nextInt(40))
      const persistedCount = nextInt(6)
      const persisted: number[] = []
      for (let p = 0; p < persistedCount; p += 1) {
        persisted.push(nextInt(length + 10) - 5)
      }

      const segments = computeVirtualSegments(layout, rawStart, rawEnd, persisted)

      // Verify monotonic, unique item indices and exact cumulative offsets
      let cursorPx = 0
      let prevIndex = -1
      const rendered = new Set<number>()

      for (const segment of segments) {
        if (segment.kind === "spacer") {
          expect(segment.size).toBeGreaterThan(0)
          cursorPx += segment.size
        } else {
          expect(segment.start).toBeLessThan(segment.end)
          for (let i = segment.start; i < segment.end; i += 1) {
            expect(i).toBeGreaterThan(prevIndex)
            expect(cursorPx).toBe(layout.offset(i))
            cursorPx += layout.size(i)
            if (i + 1 < segment.end) cursorPx += gap
            prevIndex = i
            rendered.add(i)
          }
        }
      }

      expect(cursorPx).toBe(layout.total())

      // Every index in [rawStart, rawEnd) and every valid persisted index must be rendered
      for (let i = rawStart; i < rawEnd; i += 1) {
        expect(rendered.has(i)).toBe(true)
      }
      for (const idx of persisted) {
        if (idx >= 0 && idx < length) {
          expect(rendered.has(idx)).toBe(true)
        }
      }
    }
  })
})

type FakeEventListener = (event: Event) => void

/** Moves elements into a parent, in front of `next` or to its end. */
function insert(parent: FakeElement, elements: FakeElement[], next?: FakeElement): void {
  const rest = parent.children.filter((child) => !elements.includes(child))
  const index = next ? rest.indexOf(next) : rest.length
  parent.children = [...rest.slice(0, index), ...elements, ...rest.slice(index)]
  for (const element of elements) element.parentElement = parent
}

function createFakeElement(
  tagName: string,
  options: {
    clientHeight?: number
    clientWidth?: number
    scrollTop?: number
    scrollLeft?: number
    top?: number
    left?: number
    parentNode?: FakeElement | null
    attrs?: Record<string, string>
  } = {},
) {
  const listeners = new Map<string, Set<FakeEventListener>>()
  const attrs = new Map<string, string>(Object.entries(options.attrs ?? {}))
  const el: FakeElement = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    parentNode: options.parentNode ?? null,
    parentElement: options.parentNode?.nodeType === 1 ? options.parentNode : null,
    clientHeight: options.clientHeight ?? 0,
    clientWidth: options.clientWidth ?? 0,
    scrollTop: options.scrollTop ?? 0,
    scrollLeft: options.scrollLeft ?? 0,
    style: {} as CSSStyleDeclaration,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value)
    },
    getBoundingClientRect: () => ({ top: options.top ?? 0, left: options.left ?? 0 }) as DOMRect,
    // One box; a hidden element has none.
    checkVisibility: () => true,
    scrollTo: ({ top, left }: { top?: number; left?: number; behavior?: ScrollBehavior }) => {
      if (typeof top === "number") el.scrollTop = top
      if (typeof left === "number") el.scrollLeft = left
    },
    addEventListener: (type: string, fn: FakeEventListener) => {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener: (type: string, fn: FakeEventListener) => {
      listeners.get(type)?.delete(fn)
    },
    dispatch: (type: string, event: Partial<Event> = {}) => {
      const active = listeners.get(type)
      if (!active) return
      for (const fn of Array.from(active)) {
        fn(event as Event)
      }
    },
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
    contains: (other: unknown) => other === el,
    getRootNode: () => ({ activeElement: null }),
    children: [],
    get firstElementChild() {
      return el.children[0] ?? null
    },
    get previousElementSibling() {
      const siblings = el.parentElement!.children
      return siblings[siblings.indexOf(el) - 1] ?? null
    },
    before(...elements: FakeElement[]) {
      insert(el.parentElement!, elements, el)
    },
    append(...elements: FakeElement[]) {
      insert(el, elements)
    },
    prepend(...elements: FakeElement[]) {
      insert(el, elements, el.children[0])
    },
    remove() {
      el.parentElement!.children = el.parentElement!.children.filter((child) => child !== el)
    },
    matches: (selector: string) => selector.split(",").includes(tagName),
    hasAttribute: (name: string) => attrs.has(name),
  }
  return el
}

function installFakeResizeObserver() {
  type Record = { cb: (entries: ResizeObserverEntry[]) => void; targets: Set<unknown> }
  const observers: Record[] = []
  const prevRO = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    #record: Record
    constructor(cb: (entries: ResizeObserverEntry[]) => void) {
      this.#record = { cb, targets: new Set() }
      observers.push(this.#record)
    }
    observe(target: unknown) {
      this.#record.targets.add(target)
    }
    unobserve(target: unknown) {
      this.#record.targets.delete(target)
    }
    disconnect() {
      this.#record.targets.clear()
    }
  } as unknown as typeof ResizeObserver
  return {
    /** Delivers one batch to the observer watching the first target (a row measurer). */
    measure(pairs: ReadonlyArray<readonly [FakeElement, number]>) {
      const observer = observers.find((o) => o.targets.has(pairs[0]![0]))!
      observer.cb(
        pairs.map(
          ([target, px]) =>
            ({
              target,
              borderBoxSize: [{ blockSize: px }],
              contentRect: { height: px },
            }) as unknown as ResizeObserverEntry,
        ),
      )
    },
    /** Delivers raw entries to the observer watching the first entry's target. */
    deliver(entries: ReadonlyArray<{ target: unknown; [key: string]: unknown }>) {
      const observer = observers.find((o) => o.targets.has(entries[0]!.target))!
      observer.cb(entries as unknown as ResizeObserverEntry[])
    },
    restore() {
      globalThis.ResizeObserver = prevRO
    },
  }
}

/** Where row `index` starts in the scroller's DOM content, from the driver's segments. */
function domOffsetOf(
  driver: { segments(): ReturnType<typeof computeVirtualSegments> },
  layout: { size(index: number): number },
  index: number,
): number | null {
  let pos = 0
  for (const segment of driver.segments()) {
    if (segment.kind === "spacer") {
      pos += segment.size
      continue
    }
    for (let i = segment.start; i < segment.end; i += 1) {
      if (i === index) return pos
      pos += layout.size(i)
    }
  }
  return null
}

/** A document with a 1,000px header, a list, and a page 106,000px tall with a 600px viewport. */
function createScaledDocument() {
  const win = createFakeElement("window")
  const html = createFakeElement("html", { clientHeight: 600 })
  const doc = { documentElement: html, scrollingElement: html, defaultView: win }
  Object.assign(html, { ownerDocument: doc, scrollHeight: 1000 + 100_000 + 5000 })
  const list = createFakeElement("ul")
  list.getBoundingClientRect = () => ({ top: 1000 - html.scrollTop }) as DOMRect
  return { html, win, list }
}

/** Makes `scrollTop` round like a browser does. */
function roundScrollTop(element: FakeElement): void {
  let value = element.scrollTop
  Object.defineProperty(element, "scrollTop", {
    get: () => value,
    set: (next: number) => {
      value = Math.round(next)
    },
  })
}

type FakeElement = {
  nodeType: number
  tagName: string
  parentNode: FakeElement | { nodeType: number; host: FakeElement } | null
  parentElement: FakeElement | null
  clientHeight: number
  clientWidth: number
  scrollTop: number
  scrollLeft: number
  style: CSSStyleDeclaration
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  getBoundingClientRect(): DOMRect
  checkVisibility(): boolean
  scrollTo(options: { top?: number; left?: number; behavior?: ScrollBehavior }): void
  addEventListener(type: string, fn: FakeEventListener, options?: AddEventListenerOptions): void
  removeEventListener(type: string, fn: FakeEventListener): void
  dispatch(type: string, event?: Partial<Event>): void
  listenerCount(type: string): number
  contains(other: unknown): boolean
  getRootNode(): { activeElement: FakeElement | null }
  children: FakeElement[]
  readonly firstElementChild: FakeElement | null
  readonly previousElementSibling: FakeElement | null
  before(...elements: FakeElement[]): void
  append(...elements: FakeElement[]): void
  prepend(...elements: FakeElement[]): void
  remove(): void
  matches(selector: string): boolean
  hasAttribute(name: string): boolean
}

describe("containerDriver & DOM helpers", () => {
  it("offers axis only on the drivers that read it (#386)", () => {
    // containerDriver() and windowDriver() always virtualize vertically.
    expectTypeOf<Parameters<typeof containerDriver>[1]>().not.toHaveProperty("axis")
    expectTypeOf<Parameters<typeof windowDriver>[1]>().not.toHaveProperty("axis")
    expectTypeOf<Parameters<typeof scaledContainerDriver>[1]>().toHaveProperty("axis")
  })

  it("renders overscan * 2 items in zero-layout environments and supports data-naos-virtual=off", () => {
    const layout = fixedLayout(32)
    layout.setLength(1000)

    const container = createFakeElement("ul", { clientHeight: 0 })
    const onRange = vi.fn()
    const driver = containerDriver(container as unknown as HTMLElement, {
      layout,
      scroller: "self",
      overscan: 6,
      onRange,
    })

    expect(driver.start).toBe(0)
    expect(driver.end).toBe(12)
    expect(container.style.overflowAnchor).toBe("none")
    // Author owns overflow and block-size; driver must not set them.
    expect(container.style.overflow).toBeUndefined()
    expect(container.style.blockSize).toBeUndefined()
    driver.destroy()

    const optOut = createFakeElement("ul", {
      clientHeight: 320,
      attrs: { "data-naos-virtual": "off" },
    })
    const offDriver = containerDriver(optOut as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange,
    })
    expect(offDriver.start).toBe(0)
    expect(offDriver.end).toBe(1000)
    offDriver.destroy()
  })

  it("resolves scroller across ShadowRoot boundaries", () => {
    const outerScroller = createFakeElement("div", { clientHeight: 400 })
    const host = createFakeElement("my-list", { parentNode: outerScroller })
    const shadowRoot = { nodeType: 11, host }
    const list = createFakeElement("ul")
    list.parentNode = shadowRoot

    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = ((el: unknown) => ({
      overflowY: el === outerScroller ? "auto" : "visible",
    })) as typeof getComputedStyle

    try {
      const resolved = resolveScroller(list as unknown as HTMLElement, "parent")
      expect(resolved).toBe(outerScroller)
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("falls back to the document scrolling element when no ancestor scrolls (#341)", () => {
    const html = createFakeElement("html")
    const body = createFakeElement("body", { parentNode: html })
    const host = createFakeElement("my-feed", { parentNode: body })
    const list = createFakeElement("ul")
    list.parentNode = { nodeType: 11, host }
    const doc = { documentElement: html, body, scrollingElement: html }
    for (const el of [html, body, host, list]) Object.assign(el, { ownerDocument: doc })

    const overflow = new Map<unknown, string>()
    const overflowX = new Map<unknown, string>()
    const contain = new Map<unknown, string>()
    const containerType = new Map<unknown, string>()
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = ((el: unknown) => {
      const x = overflowX.get(el) ?? "visible"
      const y = overflow.get(el) ?? "visible"
      return {
        overflowY: y,
        overflow: x === y ? y : `${x} ${y}`,
        contain: contain.get(el) ?? "none",
        containerType: containerType.get(el) ?? "normal",
      }
    }) as typeof getComputedStyle
    try {
      // Nothing scrolls: the list shadow root's parent is not an element, so the
      // old fallback picked the list itself.
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(html)
      // `html { overflow-y: scroll }` still scrolls the viewport.
      overflow.set(html, "scroll")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(html)
      // `body { overflow-y: auto }` propagates to the viewport while the root is `visible`...
      overflow.set(html, "visible")
      overflow.set(body, "auto")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(html)
      // ...but is its own scroll container once the root sets overflow on either axis.
      overflowX.set(html, "clip")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(body)
      overflowX.delete(html)
      // Layout or paint containment on either element stops the propagation too.
      contain.set(body, "paint")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(body)
      contain.delete(body)
      contain.set(html, "content")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(body)
      contain.delete(html)
      for (const value of ["size", "inline-size", "style"]) {
        contain.set(body, value)
        expect(resolveScroller(list as unknown as HTMLElement)).toBe(body)
      }
      contain.delete(body)
      containerType.set(body, "inline-size")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(body)
      containerType.delete(body)
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(html)
      overflow.set(html, "hidden")
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(body)
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("drives the document scroller through window scroll and resize events (#341)", () => {
    const win = createFakeElement("window")
    const html = createFakeElement("html", { clientHeight: 600 })
    const list = createFakeElement("ul", { top: 200 })
    const doc = { documentElement: html, scrollingElement: html, defaultView: win }
    Object.assign(html, { ownerDocument: doc })
    // The root's own box scrolls with the page; the driver must not use it.
    html.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect

    const layout = fixedLayout(36)
    layout.setLength(20_000)
    const onRange = vi.fn()
    const driver = containerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: html as unknown as HTMLElement,
      overscan: 5,
      onRange,
    })
    expect(driver.scroller).toBe(html)
    expect(win.listenerCount("scroll")).toBe(1)
    expect(win.listenerCount("resize")).toBe(1)
    expect(html.listenerCount("scroll")).toBe(0)

    // The list starts 200px down the page; scroll so row 1000 is at the top.
    html.scrollTop = 200 + 36_000
    list.getBoundingClientRect = () => ({ top: 200 - html.scrollTop }) as DOMRect
    win.dispatch("scroll")
    expect(driver.start).toBeLessThanOrEqual(1000)
    expect(driver.end).toBeGreaterThan(1000 + 600 / 36)
    expect(driver.start).toBeGreaterThan(990)

    // A taller window widens the window of rows.
    const endBefore = driver.end
    html.clientHeight = 1200
    win.dispatch("resize")
    expect(driver.end).toBeGreaterThan(endBefore + 10)

    driver.scrollToIndex(5000, { align: "start" })
    expect(html.scrollTop).toBe(200 + 5000 * 36)

    driver.destroy()
    expect(win.listenerCount("scroll")).toBe(0)
    expect(win.listenerCount("resize")).toBe(0)
  })

  it("takes the scroll-padding of a list that scrolls with the page from the root element", () => {
    const win = createFakeElement("window")
    const html = createFakeElement("html")
    // In quirks mode, <body> scrolls the page.
    const body = createFakeElement("body", { clientHeight: 600 })
    const doc = { documentElement: html, scrollingElement: body, defaultView: win }
    Object.assign(body, { ownerDocument: doc })
    vi.stubGlobal("getComputedStyle", (el: unknown) => ({
      scrollPaddingTop: el === html ? "60px" : "auto",
    }))
    try {
      for (const create of [containerDriver, scaledContainerDriver]) {
        const list = createFakeElement("ul")
        list.getBoundingClientRect = () => ({ top: -body.scrollTop }) as DOMRect
        const layout = fixedLayout(36)
        layout.setLength(20_000)
        const driver = create(list as unknown as HTMLElement, {
          layout,
          scroller: body as unknown as HTMLElement,
          onRange() {},
        })
        driver.scrollToIndex(5000, { align: "start" })
        expect(body.scrollTop).toBe(5000 * 36 - 60)
        driver.destroy()
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    ["auto", 0],
    ["40px", 40],
    ["10%", 60],
    ["calc(10% + 8px)", 68],
    // What browsers write for `calc(10% - 20px)`, `calc(100px - 10%)` and `calc(10% - 90px)`.
    ["calc(10% - 20px)", 40],
    ["calc(-10% + 100px)", 40],
    ["calc(10% - 90px)", 0],
    // No room for rows.
    ["600px", 0],
    ["100%", 0],
  ])("understands a scroll-padding of %s", (scrollPaddingTop, px) => {
    vi.stubGlobal("getComputedStyle", () => ({ scrollPaddingTop }))
    try {
      expect(scrollPadding({} as Element, 600)).toEqual([px, 0])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("ignores the scroll-padding when both sides together leave no room for rows", () => {
    const style = { scrollPaddingTop: "40%", scrollPaddingBottom: "calc(50% + 59px)" }
    vi.stubGlobal("getComputedStyle", () => style)
    try {
      expect(scrollPadding({} as Element, 600)).toEqual([240, 359])
      style.scrollPaddingBottom = "60%"
      expect(scrollPadding({} as Element, 600)).toEqual([0, 0])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("holds the first row with a pixel below the scroll-padding", () => {
    vi.stubGlobal("getComputedStyle", () => ({ overflowY: "auto", scrollPaddingTop: "80px" }))
    try {
      for (const kind of ["container", "scaled", "window"]) {
        let top = 0
        const win = createFakeElement("window")
        const html = createFakeElement("html", { clientHeight: 600 })
        const scroller = kind === "window" ? win : createFakeElement("div", { clientHeight: 600 })
        const list = createFakeElement("ul")
        const doc = { documentElement: html, scrollingElement: html, defaultView: win }
        for (const el of [html, list]) Object.assign(el, { ownerDocument: doc })
        Object.defineProperties(win, { scrollY: { get: () => top }, innerHeight: { value: 600 } })
        Object.defineProperty(scroller, "scrollTop", { get: () => top })
        list.getBoundingClientRect = () => ({ top: -top }) as DOMRect
        const layout = fixedLayout(40)
        layout.setLength(1000)
        const options = { layout, onRange() {} }
        const element = list as unknown as HTMLElement
        const inside = { ...options, scroller: scroller as unknown as HTMLElement }
        const driver =
          kind === "window"
            ? windowDriver(element, options)
            : (kind === "scaled" ? scaledContainerDriver : containerDriver)(element, inside)

        // Row 500 starts 80 px below the top of the viewport.
        for (const [px, first] of [
          [500 * 40 - 80, 500],
          [500 * 40 - 80.4, 500],
          [500 * 40 - 82, 499],
        ] as const) {
          top = px
          scroller.dispatch("scroll")
          expect(driver.anchorRange()?.[0], `${kind} at ${px}`).toBe(first)
        }
        driver.destroy()
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("reads the scroll-padding for a jump, but not while the reader scrolls", () => {
    const style = vi.fn(() => ({ overflowY: "auto", scrollPaddingTop: "60px" }))
    vi.stubGlobal("getComputedStyle", style)
    try {
      for (const kind of ["container", "scaled", "window"]) {
        const win = createFakeElement("window")
        const html = createFakeElement("html", { clientHeight: 600 })
        const scroller = kind === "window" ? win : createFakeElement("div", { clientHeight: 600 })
        const list = createFakeElement("ul")
        const doc = { documentElement: html, scrollingElement: html, defaultView: win }
        for (const el of [html, list]) Object.assign(el, { ownerDocument: doc })
        Object.assign(html, { scrollHeight: 720_000 })
        let top = 0
        const scrollTo = (options: { top: number }) => (top = options.top)
        Object.defineProperties(win, { scrollY: { get: () => top }, innerHeight: { value: 600 } })
        Object.defineProperty(scroller, "scrollTop", { get: () => top })
        Object.assign(scroller, { scrollTo })
        list.getBoundingClientRect = () => ({ top: -top }) as DOMRect
        const layout = fixedLayout(36)
        layout.setLength(20_000)
        const onRange = vi.fn()
        const options = { layout, onRange }
        const element = list as unknown as HTMLElement
        const inside = { ...options, scroller: scroller as unknown as HTMLElement }
        const driver =
          kind === "window"
            ? windowDriver(element, options)
            : (kind === "scaled" ? scaledContainerDriver : containerDriver)(element, inside)

        style.mockClear()
        for (let step = 1; step <= 20; step += 1) {
          top = step * 300
          scroller.dispatch("scroll")
        }
        expect(onRange, kind).toHaveBeenCalled()
        expect(style, kind).not.toHaveBeenCalled()
        driver.scrollToIndex(1000, { align: "start" })
        expect(style, kind).toHaveBeenCalled()
        expect(top, kind).toBe(1000 * 36 - 60)
        driver.destroy()
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("follows the next scroller once an overflow: auto ancestor without a height grows with its rows (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      // `<div style="overflow-y: auto">` without a height, 100px down the page.
      const wrapper = createFakeElement("div", { parentNode: html })
      const list = createFakeElement("ul", { parentNode: wrapper })
      for (const el of [html, wrapper, list]) {
        Object.assign(el, { ownerDocument: doc, scrollHeight: 0 })
      }
      list.getBoundingClientRect = () => ({ top: 100 - html.scrollTop }) as DOMRect
      wrapper.getBoundingClientRect = list.getBoundingClientRect
      Object.assign(win, { innerHeight: 600 })
      vi.stubGlobal("getComputedStyle", (el: unknown) => ({
        overflowY: el === wrapper ? "auto" : "visible",
      }))

      const layout = fixedLayout(36)
      const driver = containerDriver(list as unknown as HTMLElement, {
        layout,
        overscan: 5,
        onRange() {},
      })
      expect(driver.scroller).toBe(wrapper)
      driver.setLength(20_000)

      // A sized scroller stays: one that overflows, and one that holds a short list.
      Object.assign(list, { offsetHeight: 720_000 })
      Object.assign(wrapper, { clientHeight: 400, scrollHeight: 720_000 })
      ro.deliver([{ target: wrapper }])
      expect(driver.scroller).toBe(wrapper)
      Object.assign(list, { offsetHeight: 360 })
      Object.assign(wrapper, { clientHeight: 400, scrollHeight: 400 })
      ro.deliver([{ target: wrapper }])
      expect(driver.scroller).toBe(wrapper)

      // Without a height, the wrapper grows to the whole list and never overflows.
      Object.assign(list, { offsetHeight: 720_000 })
      Object.assign(wrapper, { clientHeight: 720_000, scrollHeight: 720_000 })
      ro.deliver([{ target: wrapper }])
      expect(driver.scroller).toBe(html)
      expect(wrapper.listenerCount("scroll")).toBe(0)
      expect(win.listenerCount("scroll")).toBe(1)
      expect(driver.end - driver.start).toBeLessThan(50)

      html.scrollTop = 100 + 36_000
      win.dispatch("scroll")
      expect(driver.start).toBeGreaterThan(990)
      expect(driver.start).toBeLessThanOrEqual(1000)
      expect(driver.end - driver.start).toBeLessThan(50)
      driver.scrollToIndex(5000, { align: "start" })
      expect(html.scrollTop).toBe(100 + 5000 * 36)

      driver.destroy()
      expect(win.listenerCount("scroll")).toBe(0)
      expect(win.listenerCount("resize")).toBe(0)
    } finally {
      vi.unstubAllGlobals()
      ro.restore()
    }
  })

  it("knows the scroll-padding of the scroller it changes to", () => {
    const ro = installFakeResizeObserver()
    try {
      for (const create of [containerDriver, scaledContainerDriver]) {
        const win = createFakeElement("window")
        const html = createFakeElement("html", { clientHeight: 600 })
        const doc = { documentElement: html, scrollingElement: html, defaultView: win }
        const wrapper = createFakeElement("div", { parentNode: html })
        const list = createFakeElement("ul", { parentNode: wrapper })
        for (const el of [html, wrapper, list]) Object.assign(el, { ownerDocument: doc })
        wrapper.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
        list.getBoundingClientRect = () => ({ top: -html.scrollTop - wrapper.scrollTop }) as DOMRect
        Object.assign(win, { innerHeight: 600 })
        vi.stubGlobal("getComputedStyle", (el: unknown) => ({
          overflowY: el === wrapper ? "auto" : "visible",
          scrollPaddingTop: el === wrapper ? "72px" : "auto",
        }))
        const layout = fixedLayout(36)
        layout.setLength(20_000)
        const driver = create(list as unknown as HTMLElement, { layout, onRange() {} })

        // Without a height, the wrapper grows with its rows, so the page scrolls.
        Object.assign(list, { offsetHeight: 720_000 })
        Object.assign(wrapper, { clientHeight: 720_000, scrollHeight: 720_000 })
        ro.deliver([{ target: wrapper }])
        expect(driver.scroller).toBe(html)
        html.scrollTop = 100 * 36
        expect(driver.anchorRange()?.[0]).toBe(100)

        html.scrollTop = 0
        Object.assign(wrapper, { clientHeight: 400 })
        ro.deliver([{ target: wrapper }])
        expect(driver.scroller).toBe(wrapper)
        wrapper.scrollTop = 100 * 36 - 72
        expect(driver.anchorRange()?.[0]).toBe(100)
        driver.destroy()
      }
    } finally {
      vi.unstubAllGlobals()
      ro.restore()
    }
  })

  it("skips nested unsized ancestors and keeps explicit scrollers (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      // Two nested `overflow-y: auto` wrappers, neither with a height.
      const outer = createFakeElement("div", { parentNode: html })
      const inner = createFakeElement("div", { parentNode: outer })
      const list = createFakeElement("ul", { parentNode: inner })
      for (const el of [html, outer, inner, list]) {
        Object.assign(el, { ownerDocument: doc, scrollHeight: 0 })
      }
      list.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
      Object.assign(win, { innerHeight: 600 })
      vi.stubGlobal("getComputedStyle", (el: unknown) => ({
        overflowY: el === outer || el === inner ? "auto" : "visible",
      }))
      const grow = (height: number) => {
        for (const el of [outer, inner, list]) {
          Object.assign(el, { clientHeight: height, scrollHeight: height, offsetHeight: height })
        }
      }

      const layout = fixedLayout(36)
      layout.setLength(20_000)
      const driver = containerDriver(list as unknown as HTMLElement, { layout, onRange() {} })
      expect(driver.scroller).toBe(inner)
      // Both grow with the rows; one resize goes straight to the document.
      grow(720_000)
      ro.deliver([{ target: inner }])
      expect(driver.scroller).toBe(html)
      expect(driver.end - driver.start).toBeLessThan(50)
      driver.destroy()

      // A driver created once the wrappers are already tall starts on the document.
      const late = containerDriver(list as unknown as HTMLElement, { layout, onRange() {} })
      expect(late.scroller).toBe(html)
      expect(late.end - late.start).toBeLessThan(50)
      late.destroy()

      // An explicit scroller stays, however tall it is.
      const explicit = containerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: inner as unknown as HTMLElement,
        onRange() {},
      })
      ro.deliver([{ target: inner }])
      expect(explicit.scroller).toBe(inner)
      explicit.destroy()

      // A frame without a viewport height (hidden) never skips a scroller.
      Object.assign(win, { innerHeight: 0 })
      const hidden = containerDriver(list as unknown as HTMLElement, { layout, onRange() {} })
      expect(hidden.scroller).toBe(inner)
      hidden.destroy()
    } finally {
      vi.unstubAllGlobals()
      ro.restore()
    }
  })

  it("keeps a sized scroller taller than two viewports while its list is short (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      // `<div style="height: 1500px; overflow-y: auto">` in a 600px viewport.
      const panel = createFakeElement("div", { parentNode: html, clientHeight: 1500 })
      const list = createFakeElement("ul", { parentNode: panel })
      for (const el of [html, panel, list]) Object.assign(el, { ownerDocument: doc })
      Object.assign(panel, { scrollHeight: 1500 })
      Object.assign(list, { offsetHeight: 0 })
      Object.assign(win, { innerHeight: 600 })
      vi.stubGlobal("getComputedStyle", (el: unknown) => ({
        overflowY: el === panel ? "auto" : "visible",
      }))

      // Mounted before its data arrives: the empty list doesn't make the panel unsized.
      const layout = fixedLayout(36)
      const driver = containerDriver(list as unknown as HTMLElement, { layout, onRange() {} })
      expect(driver.scroller).toBe(panel)

      // A list that fits the panel but is taller than two viewports follows the document...
      driver.setLength(40)
      Object.assign(list, { offsetHeight: 1440 })
      ro.deliver([{ target: list }])
      expect(driver.scroller).toBe(html)
      // ...until it outgrows the panel, which scrolls again. The list's own
      // ResizeObserver entry brings the driver back.
      driver.setLength(20_000)
      Object.assign(list, { offsetHeight: 720_000 })
      Object.assign(panel, { scrollHeight: 720_000 })
      ro.deliver([{ target: list }])
      expect(driver.scroller).toBe(panel)
      expect(win.listenerCount("scroll")).toBe(0)
      expect(panel.listenerCount("scroll")).toBe(1)
      driver.destroy()
    } finally {
      vi.unstubAllGlobals()
      ro.restore()
    }
  })

  it("applies direction-aware overscan, scrollToIndex alignment, and AbortSignal teardown", () => {
    const layout = fixedLayout(32)
    layout.setLength(10_000)

    const scroller = createFakeElement("ul", { clientHeight: 320 }) // 10 visible items
    const onRange = vi.fn()
    const controller = new AbortController()

    const driver = containerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      overscan: 4,
      signal: controller.signal,
      onRange,
    })

    // Initial: visible [0, 10), ahead = max(4, ceil(320/3/32)=4) = 4
    expect(driver.start).toBe(0)
    expect(driver.end).toBe(14)

    // Scroll down to item 100 (3200px)
    scroller.scrollTop = 3200
    scroller.dispatch("scroll")
    expect(onRange).toHaveBeenCalledTimes(1)
    expect(driver.start).toBe(96)
    expect(driver.end).toBe(114)

    // scrollToIndex with align: "start", "center", "end", "nearest"
    driver.scrollToIndex(500, { align: "start" })
    expect(scroller.scrollTop).toBe(500 * 32)
    expect(driver.start).toBe(496)

    driver.scrollToIndex(500, { align: "end" })
    expect(scroller.scrollTop).toBe(501 * 32 - 320)

    driver.scrollToIndex(500, { align: "center" })
    expect(scroller.scrollTop).toBe(500 * 32 - (320 - 32) / 2)

    // AbortSignal removes listeners cleanly
    expect(scroller.listenerCount("scroll")).toBe(1)
    controller.abort()
    expect(scroller.listenerCount("scroll")).toBe(0)
  })

  it("jumps instantly for a smooth scrollToIndex when prefers-reduced-motion matches", () => {
    const layout = fixedLayout(32)
    layout.setLength(1000)

    const scrollCalls: Array<{ top?: number; behavior?: ScrollBehavior }> = []
    const scroller = createFakeElement("ul", { clientHeight: 320 })
    scroller.scrollTo = (opts) => {
      scrollCalls.push(opts)
      if (typeof opts.top === "number") scroller.scrollTop = opts.top
    }

    const prevMatchMedia = globalThis.matchMedia
    globalThis.matchMedia = (() => ({ matches: true }) as MediaQueryList) as typeof matchMedia
    try {
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange: () => {},
      })
      driver.scrollToIndex(100, { align: "start", behavior: "smooth" })
      // "auto" would still animate under CSS `scroll-behavior: smooth`.
      expect(scrollCalls).toEqual([{ top: 3200, behavior: "instant" }])
      driver.destroy()

      const windowCalls: ScrollToOptions[] = []
      const windowList = createFakeElement("ul")
      Object.assign(windowList, {
        ownerDocument: {
          defaultView: {
            scrollY: 0,
            innerHeight: 320,
            scrollTo: (options: ScrollToOptions) => windowCalls.push(options),
            addEventListener() {},
            removeEventListener() {},
          },
          documentElement: { style: {}, scrollHeight: 1e6 },
        },
      })
      const pageDriver = windowDriver(windowList as unknown as HTMLElement, {
        layout,
        onRange: () => {},
      })
      pageDriver.scrollToIndex(100, { align: "start", behavior: "smooth" })
      expect(windowCalls).toEqual([{ top: 3200, behavior: "instant" }])
      pageDriver.destroy()
    } finally {
      globalThis.matchMedia = prevMatchMedia
    }
  })

  it("resolves focused row and cleans up pinned focusout only when focus leaves the row", () => {
    const list = createFakeElement("ul")
    const row = createFakeElement("li", { parentNode: list })
    const btnA = createFakeElement("button", { parentNode: row })
    const btnB = createFakeElement("button", { parentNode: row })
    const outside = createFakeElement("button")

    list.contains = (node: unknown) => node === row || node === btnA || node === btnB
    row.contains = (node: unknown) => node === row || node === btnA || node === btnB
    list.getRootNode = () => ({ activeElement: btnA })

    expect(resolveFocusedChild(list as unknown as Element)).toBe(row)

    const onLeave = vi.fn()
    const stop = watchPinnedFocusOut(row as unknown as Element, onLeave)

    // Moving focus inside the same row does not trigger leave
    row.dispatch("focusout", { relatedTarget: btnB } as unknown as FocusEvent)
    expect(onLeave).not.toHaveBeenCalled()

    // Moving focus outside the row triggers leave once and unsubscribes
    row.dispatch("focusout", { relatedTarget: outside } as unknown as FocusEvent)
    expect(onLeave).toHaveBeenCalledTimes(1)
    expect(row.listenerCount("focusout")).toBe(0)
    stop()
  })

  it("creates semantically valid spacers per container tag", () => {
    const created: Array<{ tag: string; children: unknown[]; attrs: Record<string, string> }> = []
    const prevDocument = globalThis.document
    globalThis.document = {
      createElement: (tag: string) => {
        const record = {
          tagName: tag.toUpperCase(),
          children: [] as unknown[],
          attrs: {} as Record<string, string>,
          style: {} as Record<string, string>,
          setAttribute(k: string, v: string) {
            this.attrs[k] = v
          },
          append(...nodes: unknown[]) {
            this.children.push(...nodes)
          },
          get firstElementChild() {
            return this.children[0] ?? null
          },
        }
        created.push({ tag, children: record.children, attrs: record.attrs })
        return record
      },
    } as unknown as Document

    const container = (tag: string) =>
      ({ matches: (selector: string) => selector.split(",").includes(tag) }) as Element

    try {
      const tbodySpacer = syncSpacer(container("tbody"), undefined, 640)
      expect(tbodySpacer.tagName).toBe("TR")
      expect((tbodySpacer.firstElementChild as HTMLElement).style.height).toBe("640px")

      const ulSpacer = syncSpacer(container("ul"), undefined, 320)
      expect(ulSpacer.tagName).toBe("LI")
      expect(ulSpacer.style.blockSize).toBe("320px")

      // `<menu>` is a list element too, so it only holds `<li>` children.
      expect(syncSpacer(container("menu"), undefined, 320).tagName).toBe("LI")

      const divSpacer = syncSpacer(container("div"), undefined, 160)
      expect(divSpacer.tagName).toBe("DIV")
      expect(divSpacer.style.blockSize).toBe("160px")
      // A spacer in a flex column would otherwise shrink to nothing.
      expect(divSpacer.style.cssText).toContain("flex:none")
    } finally {
      globalThis.document = prevDocument
    }
  })
})

describe("measuredLayout (Fenwick tree, median estimate, shift)", () => {
  it("validates constructor parameters", () => {
    expect(() => measuredLayout(0)).toThrow(RangeError)
    expect(() => measuredLayout(-5)).toThrow(RangeError)
    expect(() => measuredLayout(Infinity)).toThrow(RangeError)
  })

  it("matches a brute-force prefix-sum oracle across randomized updates, prepends, and median adoption", () => {
    let seed = 0x91e1_2026
    const nextInt = (max: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      return seed % max
    }

    // Same tolerance as `toBeCloseTo(x, 5)`.
    const close = (a: number, b: number) => Math.abs(a - b) < 5e-6

    for (let trial = 0; trial < 80; trial += 1) {
      const initialEst = 24 + nextInt(40)
      const gap = nextInt(3) === 0 ? 0 : nextInt(10)
      const layout = measuredLayout(initialEst)
      layout.setGap(gap, initialEst)

      let oracleEst = initialEst
      let oracleSizes: number[] = []
      let medianAdopted = false

      const oracleSize = (i: number) => (oracleSizes[i] === -1 ? oracleEst : oracleSizes[i]!)
      const oracleOffset = (index: number) => {
        if (oracleSizes.length === 0 || index <= 0) return 0
        let sum = 0
        const limit = Math.min(index, oracleSizes.length)
        for (let i = 0; i < limit; i += 1) {
          sum += oracleSize(i) + gap
        }
        return index >= oracleSizes.length ? sum - gap : sum
      }
      const oracleTotal = () => oracleOffset(oracleSizes.length)

      const steps = 15 + nextInt(20)
      for (let s = 0; s < steps; s += 1) {
        const op = nextInt(5)
        if (op === 0) {
          // Grow or shrink (non-shift)
          const nextLen = nextInt(80)
          layout.setLength(nextLen)
          if (nextLen > oracleSizes.length) {
            while (oracleSizes.length < nextLen) oracleSizes.push(-1)
          } else {
            oracleSizes = oracleSizes.slice(0, nextLen)
          }
        } else if (op === 1) {
          // Prepend or head-drop (shift: true)
          const prevTotal = oracleTotal()
          const nextLen = nextInt(80)
          const delta = nextLen - oracleSizes.length
          const shiftPx = layout.setLength(nextLen, delta)
          if (delta > 0) {
            oracleSizes = [...Array.from({ length: delta }, () => -1), ...oracleSizes]
          } else if (delta < 0) {
            oracleSizes = oracleSizes.slice(-delta)
          }
          expect(shiftPx).toBeCloseTo(oracleTotal() - prevTotal, 5)
        } else if (op === 2 && oracleSizes.length > 0) {
          // Measure random item
          const idx = nextInt(oracleSizes.length)
          const px = 16 + nextInt(120)
          const expectedDelta = px - oracleSize(idx)
          const actualDelta = layout.setSize(idx, px)
          oracleSizes[idx] = px
          expect(actualDelta).toBeCloseTo(Math.abs(expectedDelta) > 0.01 ? expectedDelta : 0, 5)
        } else if (op === 3 && !medianAdopted) {
          // Attempt median adoption
          const measured = oracleSizes.filter((v) => v > 0)
          const viewportPx = 200
          const sumMeasured = measured.reduce((a, b) => a + b, 0)
          const adopted = layout.adoptMedian!(viewportPx)
          if (measured.length >= 8 && sumMeasured >= viewportPx) {
            medianAdopted = true
            measured.sort((a, b) => a - b)
            const mid = measured.length >> 1
            const med =
              measured.length % 2 === 1 ? measured[mid]! : (measured[mid - 1]! + measured[mid]!) / 2
            const expectedAdopted = Math.abs(med - oracleEst) >= 1
            expect(adopted).toBe(expectedAdopted)
            if (expectedAdopted) oracleEst = med
          } else {
            expect(adopted).toBe(false)
          }
        }

        // Verify full oracle parity. Offsets come from one prefix pass and mismatches are
        // collected, so the check stays linear and cheap under load.
        const offsets = [0]
        for (let i = 0; i < oracleSizes.length; i += 1) {
          offsets.push(offsets[i]! + oracleSize(i) + gap)
        }
        const mismatches: string[] = []
        for (let i = 0; i < oracleSizes.length; i += 1) {
          if (!close(layout.size(i), oracleSize(i))) {
            mismatches.push(`size(${i}) ${layout.size(i)} != ${oracleSize(i)}`)
          }
          if (!close(layout.offset(i), offsets[i]!)) {
            mismatches.push(`offset(${i}) ${layout.offset(i)} != ${offsets[i]}`)
          }
        }
        expect(mismatches).toEqual([])
        expect(layout.length()).toBe(oracleSizes.length)
        expect(layout.total()).toBeCloseTo(oracleTotal(), 5)

        // Verify range + segments telescoping invariant
        const tot = oracleTotal()
        const startPx = nextInt(Math.max(1, Math.floor(tot)))
        const endPx = startPx + 100 + nextInt(300)
        const [rStart, rEnd] = layout.range(startPx, endPx)
        const segments = computeVirtualSegments(
          layout,
          rStart,
          rEnd,
          oracleSizes.length > 0 ? [0, oracleSizes.length - 1] : [],
        )
        let cursor = 0
        for (const seg of segments) {
          if (seg.kind === "spacer") {
            cursor += seg.size
          } else {
            for (let i = seg.start; i < seg.end; i += 1) {
              if (!close(cursor, offsets[i]!)) {
                mismatches.push(`segment row ${i} at ${cursor} != ${offsets[i]}`)
              }
              cursor += oracleSize(i)
              if (i + 1 < seg.end) cursor += gap
            }
          }
        }
        expect(mismatches).toEqual([])
        expect(cursor).toBeCloseTo(tot, 5)
      }
    }
  }, 15_000)

  it("applies jump-based scroll correction above anchor and defers until scrollend when smooth/iOS", () => {
    const roCallbacks: Array<(entries: ResizeObserverEntry[]) => void> = []
    const prevRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(cb: (entries: ResizeObserverEntry[]) => void) {
        roCallbacks.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver

    try {
      const layout = measuredLayout(32)
      layout.setLength(100)
      const scroller = createFakeElement("ul", { clientHeight: 320, scrollTop: 320 }) // anchored at item 10
      const onRange = vi.fn()
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange,
      })

      const rowRoCallback = roCallbacks[0]!
      const rowAbove = createFakeElement("li")
      const rowBelow = createFakeElement("li")
      driver.observeRow(rowAbove as unknown as Element, 5)
      driver.observeRow(rowBelow as unknown as Element, 15)

      // Row 5 (above scrollTop=320) grows from 32px -> 82px (+50px): scrollTop adjusts +50px!
      rowRoCallback([
        {
          target: rowAbove as unknown as Element,
          borderBoxSize: [{ blockSize: 82 }],
          contentRect: { height: 82 },
        } as unknown as ResizeObserverEntry,
      ])
      expect(scroller.scrollTop).toBe(370)
      expect(onRange).toHaveBeenCalled()

      // Row 15 (below scrollTop=370) grows from 32px -> 64px (+32px): scrollTop stays 370!
      rowRoCallback([
        {
          target: rowBelow as unknown as Element,
          borderBoxSize: [{ blockSize: 64 }],
          contentRect: { height: 64 },
        } as unknown as ResizeObserverEntry,
      ])
      expect(scroller.scrollTop).toBe(370)

      // During programmatic smooth scroll, jumps are deferred until scrollend
      driver.scrollToIndex(30, { align: "start", behavior: "smooth" })
      const topDuringSmooth = scroller.scrollTop
      rowRoCallback([
        {
          target: rowAbove as unknown as Element,
          borderBoxSize: [{ blockSize: 102 }], // +20px above anchor
          contentRect: { height: 102 },
        } as unknown as ResizeObserverEntry,
      ])
      expect(scroller.scrollTop).toBe(topDuringSmooth)

      scroller.dispatch("scrollend")
      expect(scroller.scrollTop).toBe(topDuringSmooth + 20)

      driver.destroy()
    } finally {
      globalThis.ResizeObserver = prevRO
    }
  })

  it("corrects the jump once per batch when several rows above the anchor are measured together (#344)", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(32)
      layout.setLength(1000)
      // Row 15 sits exactly at the top edge.
      const scroller = createFakeElement("ul", { clientHeight: 320, scrollTop: 480 })
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange: () => {},
      })
      const rows = [10, 11, 12, 13, 14].map((index) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, index)
        return row
      })

      // All five rows are above the anchor, so each 28px of growth is compensated.
      ro.measure(rows.map((row) => [row, 60]))
      expect(scroller.scrollTop).toBe(480 + 5 * 28)
      expect(layout.offset(15)).toBe(scroller.scrollTop)

      // A mixed batch: rows above the anchor shrink, rows below it grow.
      const below = createFakeElement("li")
      driver.observeRow(below as unknown as Element, 20)
      ro.measure([...rows.map((row): [FakeElement, number] => [row, 40]), [below, 90]])
      expect(scroller.scrollTop).toBe(480 + 5 * 8)
      expect(layout.offset(15)).toBe(scroller.scrollTop)

      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("drops the pending scrollToIndex target once the user scrolls away (#342)", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(36)
      layout.setLength(10_000)
      const scroller = createFakeElement("ul", { clientHeight: 320 })
      Object.assign(scroller, { scrollHeight: 10_000 * 36 })
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange: () => {},
      })
      const target = createFakeElement("li")
      driver.observeRow(target as unknown as Element, 500)

      driver.scrollToIndex(500, { align: "center" })
      expect(scroller.scrollTop).toBe(500 * 36 - (320 - 36) / 2)
      // The scroll event for the programmatic jump keeps the target alive...
      scroller.dispatch("scroll")
      // ...so measuring the target row still re-centers it.
      ro.measure([[target, 100]])
      expect(scroller.scrollTop).toBe(500 * 36 - (320 - 100) / 2)
      const aligned = scroller.scrollTop
      scroller.dispatch("scroll")

      // The user scrolls elsewhere; the next measurement batch must not yank them back.
      scroller.scrollTop = 50_000
      scroller.dispatch("scroll")
      const other = createFakeElement("li")
      driver.observeRow(other as unknown as Element, 1390)
      ro.measure([[other, 36]])
      expect(scroller.scrollTop).toBe(50_000)
      expect(aligned).not.toBe(50_000)

      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("re-renders when a persisted row moves outside the window (#346)", async () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(36)
      layout.setLength(100)
      const scroller = createFakeElement("ul", { clientHeight: 320 })
      const onRange = vi.fn()
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange,
      })
      const pinned = createFakeElement("li")
      driver.observeRow(pinned as unknown as Element, 50)
      ro.measure([[pinned, 150]])
      await Promise.resolve()
      onRange.mockClear()

      // The window, total and leading offset stay the same; the spacers don't.
      driver.observeRow(pinned as unknown as Element, 80)
      await Promise.resolve()
      expect(onRange).toHaveBeenCalledTimes(1)
      expect(layout.offset(80)).toBe(80 * 36)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("keeps measured sizes on their rows across a shifted prepend (#346)", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(36)
      layout.setLength(100)
      const scroller = createFakeElement("ul", { clientHeight: 320 })
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange: () => {},
      })
      const rows = Array.from({ length: 20 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, i)
        return row
      })
      ro.measure(rows.map((row, i) => [row, 30 + i]))
      const totalBefore = layout.total()
      const estimate = layout.size(50)

      // Five items prepended: every row moves down by five.
      // The first five rows leave the window; the rest are re-observed.
      driver.setLength(105, 5)
      rows.slice(0, 5).forEach((row) => driver.unobserveRow(row as unknown as Element))
      rows.slice(5).forEach((row, i) => driver.observeRow(row as unknown as Element, i + 10))

      // The unmounted rows' sizes stay in the cache at their shifted indices.
      expect(rows.map((_, i) => layout.size(i + 5))).toEqual(rows.map((_, i) => 30 + i))
      expect(layout.total()).toBe(totalBefore + 5 * estimate)

      // A row measured after the shift lands on its new index.
      ro.measure([[rows[5]!, 80]])
      expect(layout.size(10)).toBe(80)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("drops the pending target when the user interrupts a smooth scrollToIndex (#342)", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(36)
      layout.setLength(10_000)
      const scroller = createFakeElement("ul", { clientHeight: 320 })
      Object.assign(scroller, { scrollHeight: 10_000 * 36 })
      // A smooth scroll starts where it is and moves later.
      scroller.scrollTo = ({ top, behavior }: { top?: number; behavior?: ScrollBehavior }) => {
        if (behavior !== "smooth") scroller.scrollTop = top!
      }
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange: () => {},
      })
      const row = createFakeElement("li")
      driver.observeRow(row as unknown as Element, 498)

      // Completed smooth scroll: the target survives scrollend and is re-applied.
      driver.scrollToIndex(500, { align: "start", behavior: "smooth" })
      scroller.scrollTop = 500 * 36
      scroller.dispatch("scroll")
      scroller.dispatch("scrollend")
      ro.measure([[row, 56]])
      expect(scroller.scrollTop).toBe(500 * 36 + 20)

      // Interrupted smooth scroll: the user stops it halfway.
      driver.scrollToIndex(2000, { align: "start", behavior: "smooth" })
      scroller.scrollTop = 8700
      scroller.dispatch("scroll")
      scroller.dispatch("scrollend")
      const other = createFakeElement("li")
      driver.observeRow(other as unknown as Element, 245)
      ro.measure([[other, 36]])
      expect(scroller.scrollTop).toBe(8700)

      // A smooth scroll toward offset 0 that the user stops right away.
      scroller.scrollTop = 1800
      scroller.dispatch("scroll")
      driver.scrollToIndex(0, { align: "start", behavior: "smooth" })
      scroller.dispatch("scrollend")
      ro.measure([[other, 40]])
      expect(scroller.scrollTop).toBe(1800)

      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("tracks document positions above a list that starts below the fold (#341, #342)", async () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      Object.assign(html, { ownerDocument: doc, scrollHeight: 6000 })
      html.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
      // The list starts 1,200px down the page.
      const list = createFakeElement("ul")
      list.getBoundingClientRect = () => ({ top: 1200 - html.scrollTop }) as DOMRect

      for (const create of [containerDriver, scaledContainerDriver]) {
        html.scrollTop = 0
        const layout = measuredLayout(36)
        layout.setLength(100)
        const driver = create(list as unknown as HTMLElement, {
          layout,
          scroller: html as unknown as HTMLElement,
          onRange: () => {},
        })
        const first = createFakeElement("li")
        driver.observeRow(first as unknown as Element, 0)

        // "nearest" brings row 0 up from below the fold.
        driver.scrollToIndex(0)
        expect(html.scrollTop).toBe(1200 + 36 - 600)

        // The user scrolls back above the list after a centered jump; growing
        // row 0 must not pull them back to the old target.
        driver.scrollToIndex(7, { align: "center" })
        expect(html.scrollTop).toBe(1200 + 7 * 36 - (600 - 36) / 2)
        win.dispatch("scroll")
        html.scrollTop = 0
        win.dispatch("scroll")
        ro.measure([[first, 136]])
        expect(html.scrollTop).toBe(0)

        // Prepending to a list below the viewport leaves the reader where they are.
        driver.setLength(105, 5)
        await Promise.resolve()
        await Promise.resolve()
        expect(html.scrollTop).toBe(0)
        driver.destroy()
      }
    } finally {
      ro.restore()
    }
  })

  it("tracks positions above a list below a header inside an element scroller (#342)", () => {
    const ro = installFakeResizeObserver()
    try {
      for (const create of [containerDriver, scaledContainerDriver]) {
        const scroller = createFakeElement("div", { clientHeight: 600 })
        Object.assign(scroller, { scrollHeight: 1200 + 100 * 36 })
        // A 1,200px header sits above the list inside the scroller.
        const list = createFakeElement("ul")
        list.getBoundingClientRect = () => ({ top: 1200 - scroller.scrollTop }) as DOMRect
        const layout = measuredLayout(36)
        layout.setLength(100)
        const driver = create(list as unknown as HTMLElement, {
          layout,
          scroller: scroller as unknown as HTMLElement,
          onRange: () => {},
        })
        const first = createFakeElement("li")
        driver.observeRow(first as unknown as Element, 0)

        driver.scrollToIndex(7, { align: "center" })
        expect(scroller.scrollTop).toBe(1200 + 7 * 36 - (600 - 36) / 2)
        scroller.dispatch("scroll")
        scroller.scrollTop = 0
        scroller.dispatch("scroll")
        ro.measure([[first, 136]])
        expect(scroller.scrollTop).toBe(0)
        driver.destroy()
      }
    } finally {
      ro.restore()
    }
  })

  it("re-aligns after a smooth scroll that ended at a clamped target (#342)", () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      Object.assign(html, { ownerDocument: doc, scrollHeight: 6000 })
      html.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
      const list = createFakeElement("ul")
      list.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect

      for (const create of [containerDriver, scaledContainerDriver]) {
        html.scrollTop = 0
        const layout = measuredLayout(36)
        layout.setLength(100)
        const driver = create(list as unknown as HTMLElement, {
          layout,
          scroller: html as unknown as HTMLElement,
          onRange: () => {},
        })
        const first = createFakeElement("li")
        driver.observeRow(first as unknown as Element, 0)

        // Centering row 7 asks for -30px, so the smooth scroll ends at 0.
        driver.scrollToIndex(7, { align: "center", behavior: "smooth" })
        win.dispatch("scrollend")
        ro.measure([[first, 136]])
        expect(html.scrollTop).toBe(100 + 7 * 36 - (600 - 36) / 2)
        driver.destroy()
      }
    } finally {
      ro.restore()
    }
  })

  it("keeps document scrolling past the list when correcting or pinning (#341)", async () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      Object.assign(html, { ownerDocument: doc, scrollHeight: 6000 })
      html.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect

      // 100 rows of 36px at the top of a 6,000px page; the reader is below the list.
      const list = createFakeElement("ul")
      list.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
      const layout = measuredLayout(36)
      layout.setLength(100)
      const driver = containerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: html as unknown as HTMLElement,
        onRange: () => {},
      })
      html.scrollTop = 5000
      win.dispatch("scroll")
      const last = createFakeElement("li")
      driver.observeRow(last as unknown as Element, 99)
      ro.measure([[last, 46]])
      // The list grew by 10px above the reader; the page must not snap to the list end.
      expect(html.scrollTop).toBe(5010)
      driver.destroy()

      // anchor: "end" pins to the end of the list, not the end of the page.
      for (const createDriver of [containerDriver, scaledContainerDriver]) {
        html.scrollTop = 0
        const chatLayout = measuredLayout(40)
        const chat = createDriver(list as unknown as HTMLElement, {
          layout: chatLayout,
          scroller: html as unknown as HTMLElement,
          anchor: "end",
          onRange: () => {},
        })
        chat.setLength(100)
        await Promise.resolve()
        expect(html.scrollTop).toBe(100 * 40 - 600)
        // Reading the content after the list unpins it; later updates leave the reader there.
        html.scrollTop = 5000
        win.dispatch("scroll")
        chat.setLength(100)
        chat.setLength(101)
        await Promise.resolve()
        expect(html.scrollTop).toBe(5000)
        chat.destroy()
      }

      // scaledContainerDriver behaves the same while scaling is inactive.
      html.scrollTop = 5000
      const scaledLayout = measuredLayout(36)
      scaledLayout.setLength(100)
      const scaled = scaledContainerDriver(list as unknown as HTMLElement, {
        layout: scaledLayout,
        scroller: html as unknown as HTMLElement,
        onRange: () => {},
      })
      const scaledLast = createFakeElement("li")
      scaled.observeRow(scaledLast as unknown as Element, 99)
      ro.measure([[scaledLast, 46]])
      expect(html.scrollTop).toBe(5010)
      scaled.scrollToIndex(99, { align: "start" })
      expect(html.scrollTop).toBe(99 * 36)
      scaled.destroy()
    } finally {
      ro.restore()
    }
  })

  it("carries measured sizes with retained rows when they move to a new index (#346)", async () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(32)
      layout.setLength(200)
      const scroller = createFakeElement("ul", { clientHeight: 320 })
      const onRange = vi.fn()
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange,
      })
      const rows = Array.from({ length: 8 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, i)
        return row
      })
      // Rows 0..2 are tall, the rest short (20..28px, so the median estimate is 27).
      ro.measure(rows.map((row, i) => [row, i < 3 ? 150 : 20 + 2 * (i - 3)]))
      expect(layout.offset(3)).toBe(450)

      // Sort: the short rows move to the front, the tall rows to the end.
      onRange.mockClear()
      for (let i = 3; i < 8; i += 1) driver.observeRow(rows[i] as unknown as Element, i - 3)
      for (let i = 0; i < 3; i += 1) driver.observeRow(rows[i] as unknown as Element, 197 + i)

      expect([0, 1, 2, 3, 4].map((i) => layout.size(i))).toEqual([20, 22, 24, 26, 28])
      expect([197, 198, 199].map((i) => layout.size(i))).toEqual([150, 150, 150])
      // Indices the moved rows left behind now hold unmeasured items, so they fall
      // back to the estimate instead of keeping a duplicate of the moved size.
      const estimate = layout.size(100)
      expect(estimate).toBe(27)
      expect([5, 6, 7].map((i) => layout.size(i))).toEqual([27, 27, 27])
      expect(layout.total()).toBe(120 + 3 * 150 + 192 * 27)
      // The driver re-syncs its window once, after the render pass that moved the rows.
      expect(onRange).not.toHaveBeenCalled()
      await Promise.resolve()
      expect(onRange).toHaveBeenCalledTimes(1)
      expect(driver.end).toBeGreaterThan(10)

      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("supports shift prepends and anchor: end for chat/streaming", async () => {
    const layout = measuredLayout(40)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const onRange = vi.fn()
    const driver = containerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      anchor: "end",
      overscan: 3,
      onRange,
    })

    // Initial 100 messages with anchor="end" starts at the bottom window!
    driver.setLength(100)
    expect(driver.end).toBe(100)
    expect(driver.start).toBeLessThan(100)
    await Promise.resolve()
    expect(scroller.scrollTop).toBe(100 * 40 - 400)

    // Streaming append of 5 more messages stays pinned to end
    driver.setLength(105)
    await Promise.resolve()
    expect(scroller.scrollTop).toBe(105 * 40 - 400)

    // User scrolls up away from bottom -> unpins
    scroller.scrollTop = 1000
    scroller.dispatch("scroll")
    driver.setLength(110)
    await Promise.resolve()
    expect(scroller.scrollTop).toBe(1000)

    // Prepend 20 older messages -> scrollTop moves by +800px
    driver.setLength(130, 20)
    await Promise.resolve()
    expect(scroller.scrollTop).toBe(1800)

    driver.destroy()
  })
})

describe("windowDriver", () => {
  it("tracks window scrollY, containerOffset, resize, scrollToIndex, and AbortSignal teardown", () => {
    const listeners = new Map<string, Set<FakeEventListener>>()
    const fakeWindow = {
      scrollY: 0,
      innerHeight: 500,
      scrollTo: ({ top }: { top?: number }) => {
        if (typeof top === "number") fakeWindow.scrollY = top
      },
      addEventListener: (type: string, fn: FakeEventListener) => {
        let set = listeners.get(type)
        if (!set) {
          set = new Set()
          listeners.set(type, set)
        }
        set.add(fn)
      },
      removeEventListener: (type: string, fn: FakeEventListener) => {
        listeners.get(type)?.delete(fn)
      },
      dispatch: (type: string) => {
        for (const fn of Array.from(listeners.get(type) ?? [])) fn({} as Event)
      },
    }

    const container = createFakeElement("ul")
    // Layout moves the list up as the window scrolls.
    container.getBoundingClientRect = () => ({ top: 200 - fakeWindow.scrollY }) as DOMRect
    ;(container as unknown as { ownerDocument: unknown }).ownerDocument = {
      defaultView: fakeWindow,
      documentElement: { style: {} },
    }

    const layout = fixedLayout(50)
    layout.setLength(1000)
    const onRange = vi.fn()
    const controller = new AbortController()

    const driver = windowDriver(container as unknown as HTMLElement, {
      layout,
      overscan: 4,
      signal: controller.signal,
      onRange,
    })

    // Container starts at y=200; at scrollY=0, 300px of the list is visible (items 0..6 + overscan)
    expect(driver.start).toBe(0)
    expect(driver.end).toBeGreaterThanOrEqual(10)

    // Scroll window to y=2700 -> list offset is 2500 -> item 50 at top
    fakeWindow.scrollY = 2700
    fakeWindow.dispatch("scroll")
    expect(onRange).toHaveBeenCalledTimes(1)
    expect(driver.start).toBe(46)

    driver.scrollToIndex(200, { align: "start" })
    expect(fakeWindow.scrollY).toBe(200 * 50 + 200)

    controller.abort()
    expect(listeners.get("scroll")?.size ?? 0).toBe(0)
    expect(listeners.get("resize")?.size ?? 0).toBe(0)
  })

  it("clamps scroll targets to the document limit, not innerHeight (#342)", () => {
    const fakeWindow = {
      scrollY: 0,
      // innerHeight includes a 15px horizontal scrollbar; clientHeight does not.
      innerHeight: 600,
      scrollTo: ({ top }: { top?: number }) => {
        if (typeof top === "number") fakeWindow.scrollY = top
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    const container = createFakeElement("ul", { top: 0 })
    ;(container as unknown as { ownerDocument: unknown }).ownerDocument = {
      defaultView: fakeWindow,
      documentElement: { style: {}, scrollHeight: 3600, clientHeight: 585 },
    }
    const layout = fixedLayout(36)
    layout.setLength(100)
    const driver = windowDriver(container as unknown as HTMLElement, { layout, onRange: () => {} })

    driver.scrollToIndex(99, { align: "start" })
    expect(fakeWindow.scrollY).toBe(3600 - 585)
    driver.destroy()

    // Quirks mode: <body> is the scrolling element and <html> reports the full
    // document height as its clientHeight.
    fakeWindow.scrollY = 0
    const body = { scrollHeight: 3600, clientHeight: 585 }
    ;(container as unknown as { ownerDocument: unknown }).ownerDocument = {
      defaultView: fakeWindow,
      documentElement: { style: {}, scrollHeight: 3600, clientHeight: 3600 },
      scrollingElement: body,
    }
    const quirksDriver = windowDriver(container as unknown as HTMLElement, {
      layout,
      onRange: () => {},
    })
    quirksDriver.scrollToIndex(99, { align: "start" })
    expect(fakeWindow.scrollY).toBe(3600 - 585)
    quirksDriver.destroy()

    // Quirks mode with a scrollable <body>: scrollingElement is null and the
    // limit is unknown, so the target isn't clamped to <html>'s size.
    fakeWindow.scrollY = 0
    ;(container as unknown as { ownerDocument: unknown }).ownerDocument = {
      defaultView: fakeWindow,
      documentElement: { style: {}, scrollHeight: 3600, clientHeight: 3600 },
      scrollingElement: null,
    }
    const nullDriver = windowDriver(container as unknown as HTMLElement, {
      layout,
      onRange: () => {},
    })
    nullDriver.scrollToIndex(99, { align: "start" })
    expect(fakeWindow.scrollY).toBe(99 * 36)
    nullDriver.destroy()
  })
})

describe("horizontal scaledContainerDriver & DOM helpers", () => {
  it("tracks scrollLeft, clientWidth and overflowX scroller resolution", () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    const scroller = createFakeElement("div", { clientWidth: 400 })
    const container = createFakeElement("div", { parentNode: scroller })
    container.getBoundingClientRect = () => ({ top: 0, left: -scroller.scrollLeft }) as DOMRect

    globalThis.getComputedStyle = ((el: Element) => {
      if ((el as unknown) === scroller) return { overflowX: "auto", overflowY: "hidden" }
      return { overflowX: "visible", overflowY: "visible" }
    }) as typeof getComputedStyle

    try {
      expect(resolveHorizontalScroller(container as unknown as HTMLElement, "parent")).toBe(
        scroller,
      )

      const layout = fixedLayout(100)
      layout.setLength(200)
      const onRange = vi.fn()
      const driver = scaledContainerDriver(container as unknown as HTMLElement, {
        axis: "horizontal",
        layout,
        scroller: "parent",
        overscan: 2,
        onRange,
      })

      expect(driver.scroller).toBe(scroller)
      expect(driver.start).toBe(0)
      expect(driver.end).toBeGreaterThanOrEqual(6)

      // Scroll horizontally to column 50 (5000px)
      scroller.scrollLeft = 5000
      scroller.dispatch("scroll")
      expect(onRange).toHaveBeenCalled()
      expect(driver.start).toBe(48)
      expect(driver.end).toBeGreaterThanOrEqual(56)

      // scrollToIndex updates scrollLeft
      driver.scrollToIndex(120, { align: "start" })
      expect(scroller.scrollLeft).toBe(12_000)
      expect(driver.start).toBeLessThanOrEqual(120)
      expect(driver.end).toBeGreaterThan(120)

      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("creates inline spacers that fit any one-line layout", () => {
    vi.stubGlobal("document", { createElement: (tag: string) => createFakeElement(tag) })
    try {
      for (const [tag, spacerTag] of [
        ["ul", "LI"],
        ["ol", "LI"],
        ["menu", "LI"],
        ["div", "DIV"],
      ] as const) {
        const container = {
          matches: (selector: string) => selector.split(",").includes(tag),
        } as Element
        const spacer = syncHorizontalSpacer(container, undefined, 480)
        expect(spacer.tagName).toBe(spacerTag)
        expect(spacer.getAttribute("role")).toBe(spacerTag === "LI" ? "presentation" : null)
        expect(spacer.getAttribute("aria-hidden")).toBe("true")
        expect(spacer.style.inlineSize).toBe("480px")
        expect(syncHorizontalSpacer(container, spacer, -1)).toBe(spacer)
        expect(spacer.style.inlineSize).toBe("0px")
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("scaledContainerDriver", () => {
  it("stays 1:1 below maxScrollSize and scales coordinates accurately across 1,000,000 rows", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const onRange = vi.fn()
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      overscan: 4,
      maxScrollSize: 10_000_000,
      onRange,
    })

    // Below ceiling (1,000 rows = 36,000px): exact 1:1 behavior
    driver.setLength(1_000)
    expect(driver.total).toBe(36_000)
    driver.scrollToIndex(500, { align: "start" })
    expect(scroller.scrollTop).toBe(18_000)

    // Above ceiling: 1,000,000 rows * 36px = 36,000,000px > 10,000,000px maxScrollSize
    scroller.scrollTop = 0
    driver.setLength(1_000_000)
    expect(driver.total).toBe(10_000_000)
    expect(driver.start).toBe(0)

    const sumSegments = (persisted?: readonly number[]) =>
      driver.segments(persisted).reduce((acc, seg) => {
        if (seg.kind === "spacer") return acc + seg.size
        let itemsHeight = 0
        for (let i = seg.start; i < seg.end; i += 1) itemsHeight += layout.size(i)
        return acc + itemsHeight
      }, 0)

    expect(sumSegments()).toBeCloseTo(10_000_000, 3)

    // Scroll to midpoint of DOM scroll range (~5,000,000px) -> mounts around row 500,000
    const maxDomScroll = 10_000_000 - 400
    scroller.scrollTop = maxDomScroll / 2
    scroller.dispatch("scroll")
    expect(driver.start).toBeGreaterThan(499_900)
    expect(driver.end).toBeLessThan(500_100)
    expect(sumSegments()).toBeCloseTo(10_000_000, 3)

    // Persisted outside-window rows preserve exact total DOM height
    expect(sumSegments([10, 999_990])).toBeCloseTo(10_000_000, 3)

    // Scroll to bottom -> reaches row 999,999 with zero trailing spacer
    scroller.scrollTop = maxDomScroll
    scroller.dispatch("scroll")
    expect(driver.end).toBe(1_000_000)
    const bottomSegs = driver.segments()
    expect(bottomSegs[bottomSegs.length - 1]).toEqual({
      kind: "items",
      start: driver.start,
      end: 1_000_000,
    })
    expect(sumSegments()).toBeCloseTo(10_000_000, 3)

    // scrollToIndex(750_000) maps cleanly into scaled DOM scroll space and mounts row 750,000
    driver.scrollToIndex(750_000, { align: "start" })
    expect(scroller.scrollTop).toBeGreaterThan(7_400_000)
    expect(scroller.scrollTop).toBeLessThan(7_600_000)
    expect(driver.start).toBeLessThanOrEqual(750_000)
    expect(driver.end).toBeGreaterThan(750_000)
    expect(sumSegments()).toBeCloseTo(10_000_000, 3)

    driver.destroy()
  })
})

describe("December 2026 audit, P2 regressions", () => {
  it("adopts the median estimate while scrolled without double-counting the correction (#367)", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(100)
      layout.setLength(1000)
      // Row 50 at the top.
      const scroller = createFakeElement("ul", { clientHeight: 320, scrollTop: 5000 })
      const driver = containerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange() {},
      })
      const rows = Array.from({ length: 16 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, 45 + i)
        return row
      })
      ro.measure(rows.map((row) => [row, 30]))
      expect(layout.offset(50)).toBe(1500)
      expect(scroller.scrollTop).toBe(1500)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("notices content above the list changing height on the next scroll (#369)", () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      for (const layout of [fixedLayout(36), measuredLayout(36)]) {
        layout.setLength(10_000)
        const scroller = createFakeElement("div", { clientHeight: 600 })
        let header = 0
        const list = createFakeElement("ul")
        list.getBoundingClientRect = () => ({ top: header - scroller.scrollTop }) as DOMRect
        const driver = create(list as unknown as HTMLElement, {
          layout,
          scroller: scroller as unknown as HTMLElement,
          overscan: 2,
          onRange() {},
        })
        // The header grows to 3,000px, then the reader scrolls 1,000px into the list.
        header = 3000
        scroller.scrollTop = 3000 + 1000
        scroller.dispatch("scroll")
        const top = Math.floor(1000 / 36)
        expect(driver.start).toBeLessThanOrEqual(top)
        expect(driver.end).toBeGreaterThan(top + Math.ceil(600 / 36))
        driver.destroy()
      }
    }

    const listeners = new Map<string, Set<FakeEventListener>>()
    const win = {
      scrollY: 0,
      innerHeight: 600,
      scrollTo() {},
      addEventListener: (type: string, fn: FakeEventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: FakeEventListener) => {
        listeners.get(type)?.delete(fn)
      },
    }
    let banner = 0
    const list = createFakeElement("ul")
    list.getBoundingClientRect = () => ({ top: banner - win.scrollY }) as DOMRect
    ;(list as unknown as { ownerDocument: unknown }).ownerDocument = {
      defaultView: win,
      documentElement: { style: {} },
    }
    const layout = fixedLayout(36)
    layout.setLength(10_000)
    const driver = windowDriver(list as unknown as HTMLElement, { layout, onRange() {} })
    banner = 3000
    win.scrollY = 4000
    for (const fn of listeners.get("scroll") ?? []) fn({} as Event)
    expect(driver.start).toBeLessThanOrEqual(27)
    expect(driver.end).toBeGreaterThan(27 + Math.ceil(600 / 36))
    driver.destroy()
  })

  it("measures column widths, not heights, with the horizontal driver (#373)", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(100)
      layout.setLength(50)
      const scroller = createFakeElement("div", { clientWidth: 400 })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        axis: "horizontal",
        layout,
        scroller: "self",
        onRange() {},
      })
      const column = createFakeElement("div")
      driver.observeRow(column as unknown as Element, 0)
      ro.deliver([
        {
          target: column,
          borderBoxSize: [{ inlineSize: 180, blockSize: 24 }],
          contentRect: { width: 180, height: 24 },
        },
      ])
      expect(layout.size(0)).toBe(180)
      // Without borderBoxSize, the content rect's width is used.
      const second = createFakeElement("div")
      driver.observeRow(second as unknown as Element, 1)
      ro.deliver([{ target: second, contentRect: { width: 140, height: 24 } }])
      expect(layout.size(1)).toBe(140)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("follows RTL scrollers, where scrollLeft runs from 0 to negative values (#371)", () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({
      direction: "rtl",
      overflowX: "auto",
      overflowY: "hidden",
    })) as unknown as typeof getComputedStyle
    try {
      const scroller = createFakeElement("div", { clientWidth: 400 })
      scroller.getBoundingClientRect = () => ({ left: 0, right: 400 }) as DOMRect
      // A 40px header sits at the inline start (right) before the strip.
      const strip = createFakeElement("div", { parentNode: scroller })
      strip.getBoundingClientRect = () => ({ right: 360 - scroller.scrollLeft }) as DOMRect
      const layout = fixedLayout(100)
      layout.setLength(200)
      const driver = scaledContainerDriver(strip as unknown as HTMLElement, {
        axis: "horizontal",
        layout,
        scroller: "parent",
        overscan: 2,
        onRange() {},
      })
      expect(driver.start).toBe(0)

      // Without a smooth jump, a scroll has no use for the end of the scroller.
      let reads = 0
      const scrollWidth = () => ((reads += 1), 20_040)
      Object.defineProperty(scroller, "scrollWidth", { get: scrollWidth })
      scroller.scrollLeft = -(40 + 5000)
      scroller.dispatch("scroll")
      expect(reads).toBe(0)
      expect(driver.start).toBe(48)
      expect(driver.end).toBeGreaterThanOrEqual(56)

      driver.scrollToIndex(120, { align: "start" })
      expect(scroller.scrollLeft).toBe(-(40 + 12_000))
      expect(driver.start).toBeLessThanOrEqual(120)
      expect(driver.end).toBeGreaterThan(120)
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("leaves an RTL chat at its new end when a smooth jump goes there by itself", async () => {
    vi.stubGlobal("getComputedStyle", () => ({ direction: "rtl" }))
    let count = 200
    const scroller = createFakeElement("div", { clientWidth: 400 })
    Object.defineProperty(scroller, "scrollWidth", { get: () => count * 100 })
    scroller.scrollTo = ({ left, behavior }) => {
      if (behavior !== "smooth") scroller.scrollLeft = left!
    }
    const layout = fixedLayout(100)
    layout.setLength(count)
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      axis: "horizontal",
      anchor: "end",
      layout,
      scroller: "self",
      onRange() {},
    })
    const add = async () => {
      count += 1
      driver.setLength(count)
      await Promise.resolve()
      await Promise.resolve()
    }
    try {
      driver.scrollToIndex(100, { align: "start" })
      scroller.dispatch("scroll")
      scroller.dispatch("scrollend")
      driver.scrollToIndex(199, { align: "end", behavior: "smooth" })
      scroller.scrollLeft = -15_000
      scroller.dispatch("scroll")
      await add()
      // Chromium keeps the distance to the other end, which has moved.
      scroller.scrollLeft = -19_700
      scroller.dispatch("scroll")
      scroller.dispatch("scrollend")
      expect(scroller.scrollLeft).toBe(-19_700)
      await add()
      expect(scroller.scrollLeft).toBe(-19_800)
    } finally {
      driver.destroy()
      vi.unstubAllGlobals()
    }
  })

  it("keeps the rows under the viewport when a scaled list's length changes (#375)", async () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    scroller.scrollTop = 5_000_000
    scroller.dispatch("scroll")
    const topRow = driver.start + 6
    const before = domOffsetOf(driver, layout, topRow)! - scroller.scrollTop

    for (const length of [1_000_100, 1_100_000, 900_000]) {
      driver.setLength(length)
      await Promise.resolve()
      await Promise.resolve()
      scroller.dispatch("scroll")
      expect(domOffsetOf(driver, layout, topRow)! - scroller.scrollTop).toBeCloseTo(before, 6)
    }

    // Dropping below the scaling threshold moves the DOM to the same row 1:1.
    driver.setLength(1_000_000)
    scroller.scrollTop = 1_000_000
    scroller.dispatch("scroll")
    const lowRow = driver.start + 6
    const lowBefore = domOffsetOf(driver, layout, lowRow)! - scroller.scrollTop
    driver.setLength(200_000)
    await Promise.resolve()
    await Promise.resolve()
    scroller.dispatch("scroll")
    expect(scroller.scrollTop).toBeGreaterThan(3_000_000)
    expect(domOffsetOf(driver, layout, lowRow)! - scroller.scrollTop).toBeCloseTo(lowBefore, 6)
    driver.destroy()
  })

  it("moves scaled lists 1:1 for small steps and lands scrollToIndex exactly (#377)", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    roundScrollTop(scroller)
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    const maxDom = 10_000_000 - 400
    const maxLogical = 360_000_000 - 400
    // 1:1 for two viewports at each end, by ratio in between.
    const zone = 800
    const ratio = (maxLogical - 2 * zone) / (maxDom - 2 * zone)

    for (const target of [3_141_593, 5_000_123, 7_777_777]) {
      driver.scrollToIndex(target, { align: "start" })
      scroller.dispatch("scroll")
      expect(domOffsetOf(driver, layout, target)).toBe(scroller.scrollTop)
    }

    // Arrow key, wheel notch and page steps move the content by the same amount.
    const target = 7_777_777
    const probe = target + 12
    let moved = 0
    for (const step of [40, 100, 350, -60]) {
      scroller.scrollTop += step
      scroller.dispatch("scroll")
      moved += step
      expect(domOffsetOf(driver, layout, probe)! - scroller.scrollTop).toBe(12 * 36 - moved)
    }

    // Once the scroll settles, the DOM position moves back onto the ratio
    // without moving the content.
    scroller.dispatch("scrollend")
    const ratioTop = zone + (target * 36 + moved - zone) / ratio
    expect(Math.abs(scroller.scrollTop - ratioTop)).toBeLessThanOrEqual(1)
    expect(domOffsetOf(driver, layout, probe)! - scroller.scrollTop).toBe(12 * 36 - moved)

    // A scrollbar drag still maps by ratio, and the DOM edges reach the list edges.
    scroller.scrollTop = 2_500_000
    scroller.dispatch("scroll")
    const dragged = Math.floor((zone + (2_500_000 - zone) * ratio) / 36)
    expect(driver.start).toBeLessThanOrEqual(dragged)
    expect(driver.end).toBeGreaterThan(dragged)
    scroller.scrollTop = maxDom
    scroller.dispatch("scroll")
    expect(driver.end).toBe(10_000_000)
    scroller.scrollTop = 0
    scroller.dispatch("scroll")
    expect(driver.start).toBe(0)
    driver.destroy()
  })

  it("pins a scaled anchor-end list to the new end after an append", async () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    Object.assign(scroller, { scrollHeight: 10_000_000 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      anchor: "end",
      onRange() {},
    })
    driver.setLength(10_000_000)
    await Promise.resolve()
    await Promise.resolve()
    expect(driver.end).toBe(10_000_000)
    driver.setLength(10_000_100)
    await Promise.resolve()
    await Promise.resolve()
    expect(driver.end).toBe(10_000_100)
    expect(domOffsetOf(driver, layout, 10_000_099)! + 36 - scroller.scrollTop).toBe(400)
    driver.destroy()
  })

  it("corrects scaled measured lists from the position before the batch", () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(100)
      layout.setLength(10_004)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        maxScrollSize: 100_400,
        onRange() {},
      })
      // A user scroll (no pending scrollToIndex to re-align afterwards).
      scroller.scrollTop = 50_000
      scroller.dispatch("scroll")
      let top = driver.start
      while (domOffsetOf(driver, layout, top + 1)! <= scroller.scrollTop) top += 1
      expect(top).toBeGreaterThan(4000)
      const rows = Array.from({ length: 14 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, top - 5 + i)
        return row
      })
      // Median adoption shrinks the list from 1,000,400px to about 300,000px.
      ro.measure(rows.map((row) => [row, 30]))
      scroller.dispatch("scroll")
      expect(layout.total()).toBeLessThan(400_000)
      // The row after the one straddling the top edge is still just below it.
      const next = domOffsetOf(driver, layout, top + 1)! - scroller.scrollTop
      expect(next).toBeGreaterThan(0)
      expect(next).toBeLessThanOrEqual(30)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("keeps rows in place near the top of a scaled list", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    scroller.scrollTop = 40
    scroller.dispatch("scroll")
    expect(domOffsetOf(driver, layout, 1)! - scroller.scrollTop).toBe(-4)
    scroller.dispatch("scrollend")
    expect(domOffsetOf(driver, layout, 1)! - scroller.scrollTop).toBe(-4)

    driver.scrollToIndex(10, { align: "start" })
    expect(domOffsetOf(driver, layout, 10)).toBe(scroller.scrollTop)
    driver.destroy()
  })

  it("leaves a scaled document list alone while the reader is in the footer", () => {
    const win = createFakeElement("window")
    const html = createFakeElement("html", { clientHeight: 400 })
    const doc = { documentElement: html, scrollingElement: html, defaultView: win }
    Object.assign(html, { ownerDocument: doc, scrollHeight: 10_000_000 + 3000 })
    const list = createFakeElement("ul")
    list.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
    const layout = fixedLayout(36)
    layout.setLength(10_000_000)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: html as unknown as HTMLElement,
      onRange() {},
    })
    html.scrollTop = 10_000_800
    win.dispatch("scroll")
    win.dispatch("scrollend")
    expect(html.scrollTop).toBe(10_000_800)
    expect(driver.end).toBe(10_000_000)
    driver.destroy()
  })

  it("keeps large scaled steps continuous after an append", async () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    scroller.scrollTop = 5_000_000
    scroller.dispatch("scroll")
    scroller.dispatch("scrollend")
    driver.setLength(1_100_000)
    await Promise.resolve()
    await Promise.resolve()
    scroller.dispatch("scroll")
    const before = driver.start
    scroller.scrollTop -= 1000
    scroller.dispatch("scroll")
    expect(driver.start).toBeLessThan(before)
    expect(before - driver.start).toBeLessThan(200)
    driver.destroy()
  })

  it("moves smooth scaled scrollToIndex frames steadily toward the exact target", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    driver.scrollToIndex(5_000_000, { align: "start" })
    scroller.dispatch("scroll")
    const from = scroller.scrollTop
    let to = from
    scroller.scrollTo = ({ top }: { top?: number }) => {
      to = top ?? to
    }
    driver.scrollToIndex(5_000_600, { align: "start", behavior: "smooth" })
    expect(to - from).toBeGreaterThan(400)
    let previous = driver.start
    for (let pos = from + 20; pos < to; pos += 20) {
      scroller.scrollTop = pos
      scroller.dispatch("scroll")
      expect(driver.start - previous).toBeLessThanOrEqual(40)
      previous = driver.start
    }
    scroller.scrollTop = to
    scroller.dispatch("scroll")
    expect(driver.start - previous).toBeLessThanOrEqual(40)
    expect(domOffsetOf(driver, layout, 5_000_600)).toBeCloseTo(scroller.scrollTop, 6)
    driver.destroy()
  })

  it("measures RTL offsets from the padding edge of a bordered scroller", () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({
      direction: "rtl",
      overflowX: "auto",
      overflowY: "hidden",
    })) as unknown as typeof getComputedStyle
    try {
      // 4px borders: the padding box spans 4..404 inside a 408px border box.
      const scroller = createFakeElement("div", { clientWidth: 400 })
      Object.assign(scroller, { offsetWidth: 408, clientLeft: 4 })
      scroller.getBoundingClientRect = () => ({ left: 0, right: 408 }) as DOMRect
      const strip = createFakeElement("div", { parentNode: scroller })
      strip.getBoundingClientRect = () => ({ right: 404 - scroller.scrollLeft }) as DOMRect
      const layout = fixedLayout(100)
      layout.setLength(200)
      const driver = scaledContainerDriver(strip as unknown as HTMLElement, {
        axis: "horizontal",
        layout,
        scroller: "parent",
        onRange() {},
      })
      driver.scrollToIndex(120, { align: "start" })
      expect(scroller.scrollLeft).toBe(-12_000)
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("keeps the reader's row when a measured batch ends scaling", async () => {
    const ro = installFakeResizeObserver()
    try {
      const layout = measuredLayout(100)
      layout.setLength(10_004)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        maxScrollSize: 500_400,
        onRange() {},
      })
      scroller.scrollTop = 250_000
      scroller.dispatch("scroll")
      let top = driver.start
      while (domOffsetOf(driver, layout, top + 1)! <= scroller.scrollTop) top += 1
      expect(top).toBeGreaterThan(4000)
      const rows = Array.from({ length: 14 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, top - 5 + i)
        return row
      })
      // Median adoption shrinks the list below the scaling threshold.
      ro.measure(rows.map((row) => [row, 30]))
      for (let i = 0; i < 4; i += 1) await Promise.resolve()
      scroller.dispatch("scroll")
      expect(layout.total()).toBeLessThan(500_400)
      const next = domOffsetOf(driver, layout, top + 1)! - scroller.scrollTop
      expect(next).toBeGreaterThan(0)
      expect(next).toBeLessThanOrEqual(30)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("resolves scrollToIndex against a scaled correction still waiting for the render", async () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    driver.scrollToIndex(5_000_000, { align: "start" })
    scroller.dispatch("scroll")
    driver.setLength(11_000_000)
    driver.scrollToIndex(5_500_005)
    // No scroll event: the range must already be right.
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    const row = domOffsetOf(driver, layout, 5_500_005)! - scroller.scrollTop
    expect(row).toBeGreaterThanOrEqual(0)
    expect(row).toBeLessThanOrEqual(400 - 36)
    driver.destroy()
  })

  it("drops a stale scaled correction when the length changes back", async () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    scroller.scrollTop = 5_000_000
    scroller.dispatch("scroll")
    const topRow = driver.start + 6
    const before = domOffsetOf(driver, layout, topRow)! - scroller.scrollTop
    driver.setLength(1_100_000)
    driver.setLength(1_000_000)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    scroller.dispatch("scroll")
    expect(scroller.scrollTop).toBe(5_000_000)
    expect(domOffsetOf(driver, layout, topRow)! - scroller.scrollTop).toBeCloseTo(before, 6)
    driver.destroy()
  })

  it("forgets a smooth scaled target once an instant jump replaces it", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    const scrollTo = scroller.scrollTo
    scroller.scrollTo = () => {}
    driver.scrollToIndex(8_000_000, { align: "start", behavior: "smooth" })
    scroller.scrollTop = 1_000_000
    scroller.dispatch("scroll")
    scroller.scrollTo = scrollTo
    driver.scrollToIndex(2_000_000, { align: "start" })
    scroller.dispatch("scroll")
    scroller.scrollTop += 40
    scroller.dispatch("scroll")
    expect(domOffsetOf(driver, layout, 2_000_001)! - scroller.scrollTop).toBe(36 - 40)
    driver.destroy()
  })

  it("leaves a document footer alone when a scaled list grows", async () => {
    const win = createFakeElement("window")
    const html = createFakeElement("html", { clientHeight: 400 })
    const doc = { documentElement: html, scrollingElement: html, defaultView: win }
    Object.assign(html, { ownerDocument: doc, scrollHeight: 10_000_000 + 3000 })
    const list = createFakeElement("ul")
    list.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
    const layout = fixedLayout(36)
    layout.setLength(10_000_000)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: html as unknown as HTMLElement,
      onRange() {},
    })
    html.scrollTop = 10_000_800
    win.dispatch("scroll")
    win.dispatch("scrollend")
    driver.setLength(10_000_100)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(html.scrollTop).toBe(10_000_800)
    driver.destroy()
  })

  it("keeps a reader in a scaled list's footer when rows above them are measured (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const { html, win, list } = createScaledDocument()
      const layout = measuredLayout(36)
      layout.setLength(10_000)
      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: html as unknown as HTMLElement,
        maxScrollSize: 100_000,
        onRange() {},
      })
      // 2,000px into the footer, with the list's last rows above the viewport.
      html.scrollTop = 1000 + 100_000 + 2000
      win.dispatch("scroll")
      const rows = Array.from({ length: 5 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, driver.start + i)
        return row
      })
      ro.measure(rows.map((row) => [row, 50]))
      // A scaled list keeps its DOM size, so the footer doesn't move.
      expect(html.scrollTop).toBe(1000 + 100_000 + 2000)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("scrolls a scaled list's last row into view from the footer (#341)", () => {
    const { html, win, list } = createScaledDocument()
    const layout = fixedLayout(36)
    layout.setLength(10_000)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: html as unknown as HTMLElement,
      maxScrollSize: 100_000,
      onRange() {},
    })
    html.scrollTop = 1000 + 100_000 + 2000
    win.dispatch("scroll")
    driver.scrollToIndex(9999)
    // The last row sits at the bottom of the viewport, at the end of the list.
    expect(html.scrollTop).toBe(1000 + 100_000 - 600)
    driver.destroy()
  })

  it("keeps a footer reader in place when a scaled list grows or shrinks (#341)", async () => {
    const ro = installFakeResizeObserver()
    try {
      const { html, win, list } = createScaledDocument()
      Object.assign(html, { scrollHeight: 1000 + 100_000 + 50_000 })
      const layout = measuredLayout(36)
      layout.setLength(10_000)
      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: html as unknown as HTMLElement,
        maxScrollSize: 100_000,
        onRange() {},
      })
      html.scrollTop = 1000 + 100_000 + 2000
      win.dispatch("scroll")
      for (const count of [9000, 11_000]) {
        driver.setLength(count)
        for (let i = 0; i < 4; i += 1) await Promise.resolve()
        // A row above the reader grows by a pixel; the footer doesn't move.
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, count - 1)
        ro.measure([[row, 37]])
        expect(html.scrollTop).toBe(1000 + 100_000 + 2000)
        driver.unobserveRow(row as unknown as Element)
      }
      // From there, a row 34,000px above the footer is out of view.
      driver.scrollToIndex(10_060)
      expect(html.scrollTop).toBeLessThan(1000 + 100_000)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("keeps a footer reader in place when a measured batch starts scaling (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const { html, win, list } = createScaledDocument()
      Object.assign(html, { scrollHeight: 1000 + 100_000 + 10_000 })
      const layout = measuredLayout(36)
      // 99,720px: just below the 100,000px scaling threshold.
      layout.setLength(2770)
      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: html as unknown as HTMLElement,
        maxScrollSize: 100_000,
        onRange() {},
      })
      html.scrollTop = 1000 + 102_000
      win.dispatch("scroll")
      // The last 100 rows grow by 24px each (+2,400px) and scaling starts. The
      // list's DOM grows by 280px to its 100,000px cap, and so does the
      // footer's offset.
      const rows = Array.from({ length: 100 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, 2670 + i)
        return row
      })
      ro.measure(rows.map((row) => [row, 60]))
      expect(html.scrollTop).toBe(1000 + 102_000 + 280)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("keeps a footer reader in place when a measured batch stops scaling (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const { html, win, list } = createScaledDocument()
      Object.assign(html, { scrollHeight: 1000 + 100_000 + 10_000 })
      const layout = measuredLayout(36)
      // 102,600px: scaled, with the list's DOM capped at 100,000px.
      layout.setLength(2850)
      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: html as unknown as HTMLElement,
        maxScrollSize: 100_000,
        onRange() {},
      })
      html.scrollTop = 1000 + 102_000
      win.dispatch("scroll")
      // The last 100 rows shrink to 6px and scaling stops. The footer moves up
      // with the list's DOM end, from its 100,000px cap to the new total.
      const rows = Array.from({ length: 100 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, 2750 + i)
        return row
      })
      ro.measure(rows.map((row) => [row, 6]))
      expect(layout.total()).toBeLessThan(100_000)
      expect(html.scrollTop).toBe(1000 + 102_000 - (100_000 - layout.total()))
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("keeps a collapsed scroller's position when a measured batch stops scaling (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const scroller = createFakeElement("ul", { clientHeight: 600 })
      const layout = measuredLayout(36)
      layout.setLength(2770)
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        maxScrollSize: 100_000,
        onRange() {},
      })
      const rows = Array.from({ length: 31 }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, i)
        return row
      })
      // The first 7 rows are 500px tall (+3,248px), so the list scales.
      ro.measure(rows.map((row, i) => [row, i < 7 ? 500 : 36]))
      expect(layout.total()).toBeGreaterThan(100_000)
      scroller.scrollTop = 50_000
      scroller.dispatch("scroll")
      // The scroller collapses but keeps its position, which isn't past the
      // list's end. The 7 rows shrink back and scaling stops.
      scroller.clientHeight = 0
      driver.measure()
      ro.measure(rows.slice(0, 7).map((row) => [row, 36]))
      expect(layout.total()).toBeLessThan(100_000)
      // Logical position 51,493 before the batch, minus the 3,248px above it.
      expect(Math.abs(scroller.scrollTop - 48_245)).toBeLessThan(1)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("keeps a footer reader in place when rows are prepended to or removed from a scaled list (#341)", async () => {
    const { html, win, list } = createScaledDocument()
    Object.assign(html, { scrollHeight: 1000 + 100_000 + 10_000 })
    const layout = fixedLayout(36)
    // 99,720px: just below the 100,000px scaling threshold.
    layout.setLength(2770)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: html as unknown as HTMLElement,
      maxScrollSize: 100_000,
      onRange() {},
    })
    const settle = async () => {
      for (let i = 0; i < 4; i += 1) await Promise.resolve()
      win.dispatch("scroll")
    }
    html.scrollTop = 1000 + 102_000
    win.dispatch("scroll")
    // 100 rows prepended: scaling starts, and the list's DOM grows by 280px to
    // its cap. The footer moves down with it.
    driver.setLength(2870, 100)
    await settle()
    expect(html.scrollTop).toBe(1000 + 102_280)
    // More rows prepended: the capped DOM, and the footer, stay put.
    driver.setLength(2970, 100)
    await settle()
    expect(html.scrollTop).toBe(1000 + 102_280)
    // Removed from the front again: scaling stops, and the footer moves back up.
    driver.setLength(2770, -200)
    await settle()
    expect(html.scrollTop).toBe(1000 + 102_000)
    driver.destroy()
  })

  it("scrolls a scaled list's first row into view from a header above it (#341)", () => {
    const { html, win, list } = createScaledDocument()
    const layout = fixedLayout(36)
    layout.setLength(10_000)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: html as unknown as HTMLElement,
      maxScrollSize: 100_000,
      onRange() {},
    })
    // The 1,000px header fills the 600px viewport; the list starts below it.
    html.scrollTop = 0
    win.dispatch("scroll")
    driver.scrollToIndex(0)
    expect(html.scrollTop).toBe(1000)
    driver.destroy()
  })

  it("follows the next scroller once a scaled list's unsized overflow: auto ancestor grows (#341)", () => {
    const ro = installFakeResizeObserver()
    try {
      const win = createFakeElement("window")
      const html = createFakeElement("html", { clientHeight: 600 })
      const doc = { documentElement: html, scrollingElement: html, defaultView: win }
      const wrapper = createFakeElement("div", { parentNode: html })
      const list = createFakeElement("ul", { parentNode: wrapper })
      for (const el of [html, wrapper, list]) {
        Object.assign(el, { ownerDocument: doc, scrollHeight: 0 })
      }
      list.getBoundingClientRect = () => ({ top: 100 - html.scrollTop }) as DOMRect
      Object.assign(win, { innerHeight: 600 })
      vi.stubGlobal("getComputedStyle", (el: unknown) => ({
        overflowY: el === wrapper ? "auto" : "visible",
      }))

      const layout = fixedLayout(36)
      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        maxScrollSize: 100_000,
        onRange() {},
      })
      expect(driver.scroller).toBe(wrapper)
      driver.setLength(20_000)
      // The wrapper grows to the list's scaled DOM size; `measure()` notices
      // before the ResizeObserver does.
      Object.assign(list, { offsetHeight: 100_000 })
      Object.assign(wrapper, { clientHeight: 100_000, scrollHeight: 100_000 })
      driver.measure()
      expect(driver.scroller).toBe(html)
      expect(wrapper.listenerCount("scroll")).toBe(0)
      expect(win.listenerCount("scroll")).toBe(1)

      // Halfway down the list's DOM range, rendered rows cover the viewport top.
      html.scrollTop = 100 + 50_000
      win.dispatch("scroll")
      expect(driver.end - driver.start).toBeLessThan(60)
      const top = Array.from(
        { length: driver.end - driver.start },
        (_, i) => driver.start + i,
      ).find((index) => {
        const offset = domOffsetOf(driver, layout, index)!
        return offset <= 50_000 && offset + 36 > 50_000
      })
      expect(top).toBeGreaterThan(9000)

      // Given a height, the wrapper scrolls its rows again. It's still
      // observed, so the driver goes back to it.
      Object.assign(wrapper, { clientHeight: 400 })
      ro.deliver([{ target: wrapper }])
      expect(driver.scroller).toBe(wrapper)
      expect(wrapper.listenerCount("scroll")).toBe(1)
      expect(win.listenerCount("scroll")).toBe(0)
      driver.destroy()
      expect(wrapper.listenerCount("scroll")).toBe(0)
    } finally {
      vi.unstubAllGlobals()
      ro.restore()
    }
  })

  it("starts the scaled position at the list start when scaling begins above the list", () => {
    const scroller = createFakeElement("div", { clientHeight: 400 })
    const list = createFakeElement("ul")
    // A 600px header sits above the list.
    list.getBoundingClientRect = () => ({ top: 600 - scroller.scrollTop }) as DOMRect
    const layout = fixedLayout(36)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: scroller as unknown as HTMLElement,
      onRange() {},
    })
    driver.setLength(10_000_000)
    scroller.scrollTop = 800
    scroller.dispatch("scroll")
    expect(domOffsetOf(driver, layout, 5)! - (scroller.scrollTop - 600)).toBe(5 * 36 - 200)
    scroller.dispatch("scrollend")
    expect(scroller.scrollTop).toBe(800)
    driver.destroy()
  })

  it("forgets the scaled position when the list is cleared and refilled", async () => {
    const layout = fixedLayout(40)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    driver.scrollToIndex(10_000, { align: "start" })
    scroller.dispatch("scroll")
    driver.setLength(0)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    scroller.scrollTop = 0
    scroller.dispatch("scroll")
    driver.setLength(25_000)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(scroller.scrollTop).toBe(0)
    expect(driver.start).toBe(0)
    driver.destroy()
  })

  it("refreshes the range when a scaled list shrinks below the reader", async () => {
    const layout = fixedLayout(40)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    // The browser clamps scrollTop to the content.
    let top = 0
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (next: number) => {
        top = Math.max(0, Math.min(Math.min(layout.total(), 10_000_000) - 400, next))
      },
    })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    scroller.scrollTop = 5_000_000
    scroller.dispatch("scroll")
    driver.setLength(125_010)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    // The last 10 rows fill the viewport at the end of the list.
    expect(driver.start).toBeLessThanOrEqual(125_000)
    expect(domOffsetOf(driver, layout, 125_000)).toBe(scroller.scrollTop)
    driver.destroy()
  })

  it("leaves a smooth scaled jump when the reader scrolls against it", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    const scrollTo = scroller.scrollTo
    scroller.scrollTo = () => {}
    driver.scrollToIndex(5_000_000, { align: "start", behavior: "smooth" })
    scroller.scrollTo = scrollTo
    scroller.scrollTop = 1_000_000
    scroller.dispatch("scroll")
    const probe = driver.start + 8
    const before = domOffsetOf(driver, layout, probe)! - scroller.scrollTop
    scroller.scrollTop -= 40
    scroller.dispatch("scroll")
    expect(domOffsetOf(driver, layout, probe)! - scroller.scrollTop).toBe(before + 40)
    driver.destroy()
  })

  it("lands a smooth scaled jump exactly when rounding splits the last frames", () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(10_000_000)
    let to = 0
    const scrollTo = scroller.scrollTo
    scroller.scrollTo = ({ top }: { top?: number }) => {
      to = top ?? to
    }
    driver.scrollToIndex(5_000_000, { align: "start", behavior: "smooth" })
    scroller.scrollTo = scrollTo
    expect(to % 1).not.toBe(0)
    for (const frame of [Math.floor(to), Math.ceil(to)]) {
      scroller.scrollTop = frame
      scroller.dispatch("scroll")
    }
    expect(domOffsetOf(driver, layout, 5_000_000)).toBe(scroller.scrollTop)
    driver.destroy()
  })

  it("writes scaled corrections instantly under CSS scroll-behavior: smooth", async () => {
    const layout = fixedLayout(36)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    // Like CSS `scroll-behavior: smooth`: only instant writes move right away;
    // the rest start an animation (recorded here).
    let top = 0
    const animations: number[] = []
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (next: number) => {
        animations.push(next)
      },
    })
    scroller.scrollTo = ({ top: next, behavior }: { top?: number; behavior?: ScrollBehavior }) => {
      if (typeof next !== "number") return
      if (behavior === "instant") top = next
      else animations.push(next)
    }
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    top = 5_000_000
    scroller.dispatch("scroll")
    const probe = driver.start + 8
    const before = domOffsetOf(driver, layout, probe)! - top

    // An append re-anchors the DOM onto the new ratio.
    driver.setLength(2_000_000)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    scroller.dispatch("scroll")
    expect(animations).toEqual([])
    expect(top).not.toBe(5_000_000)
    expect(domOffsetOf(driver, layout, probe)! - top).toBeCloseTo(before, 6)

    // So does scrollend after a 1:1 step.
    top += 40
    scroller.dispatch("scroll")
    const settled = top
    scroller.dispatch("scrollend")
    expect(animations).toEqual([])
    expect(top).not.toBe(settled)
    expect(domOffsetOf(driver, layout, probe)! - top).toBeCloseTo(before - 40, 6)
    driver.destroy()
  })

  it("drops a queued scaled correction when the list is cleared", async () => {
    const layout = fixedLayout(40)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    // The browser clamps scrollTop to the content.
    let top = 0
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (next: number) => {
        top = Math.max(0, Math.min(Math.min(layout.total(), 10_000_000) - 400, next))
      },
    })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.setLength(1_000_000)
    scroller.scrollTop = 5_000_000
    scroller.dispatch("scroll")
    scroller.dispatch("scrollend")
    // An append queues a correction; the list is cleared and refilled before it runs.
    driver.setLength(1_100_000)
    driver.setLength(0)
    scroller.scrollTop = 0
    driver.setLength(25_000)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(scroller.scrollTop).toBe(0)
    expect(driver.start).toBe(0)
    driver.destroy()
  })

  it("keeps scrollToIndex's auto behavior when the scroll is retried", async () => {
    const layout = fixedLayout(36)
    layout.setLength(1000)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    // Like CSS `scroll-behavior: smooth`: "auto" animates (recorded here),
    // only "instant" moves right away.
    const writes: Array<ScrollBehavior | undefined> = []
    scroller.scrollTo = ({ top, behavior }: { top?: number; behavior?: ScrollBehavior }) => {
      writes.push(behavior)
      if (behavior === "instant" && typeof top === "number") scroller.scrollTop = top
    }
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      onRange() {},
    })
    driver.scrollToIndex(500, { align: "start" })
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(writes).not.toContain("instant")
    expect(scroller.scrollTop).toBe(0)
    driver.destroy()
  })

  it("doesn't let a dropped scroll's task apply the refill's scroll before it renders", async () => {
    const layout = fixedLayout(40)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    // The browser clamps scrollTop to what is rendered.
    let rendered = 0
    let top = 0
    Object.defineProperty(scroller, "scrollHeight", { get: () => rendered })
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (next: number) => {
        top = Math.max(0, Math.min(Math.max(0, rendered - 400), next))
      },
    })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      anchor: "end",
      onRange() {},
    })
    rendered = 10_000_000
    driver.setLength(1_000_000)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()

    driver.setLength(1_100_000)
    driver.setLength(0)
    rendered = 0
    top = 0
    // The refill renders in a microtask, after the driver queued its scroll.
    queueMicrotask(() => {
      rendered = 500 * 40
    })
    driver.setLength(500)
    for (let i = 0; i < 6; i += 1) await Promise.resolve()
    expect(top).toBe(500 * 40 - 400)
    driver.destroy()
  })

  it("still shifts the reader when a shifted removal empties the list", async () => {
    const scroller = createFakeElement("div", { clientHeight: 400 })
    // 100 rows of 40px, followed by a 5,000px footer.
    Object.assign(scroller, { scrollHeight: 4000 + 5000 })
    const list = createFakeElement("ul")
    list.getBoundingClientRect = () => ({ top: -scroller.scrollTop }) as DOMRect
    const layout = fixedLayout(40)
    layout.setLength(100)
    const driver = scaledContainerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: scroller as unknown as HTMLElement,
      onRange() {},
    })
    scroller.scrollTop = 2000
    scroller.dispatch("scroll")
    driver.setLength(0, -100)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(scroller.scrollTop).toBe(0)
    driver.destroy()
  })

  it("queues a replaced post-render scroll after the render the new one follows", async () => {
    const layout = fixedLayout(40)
    const scroller = createFakeElement("ul", { clientHeight: 400 })
    // The browser clamps scrollTop to what is rendered.
    let rendered = 0
    let top = 0
    Object.defineProperty(scroller, "scrollHeight", { get: () => rendered })
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (next: number) => {
        top = Math.max(0, Math.min(Math.max(0, rendered - 400), next))
      },
    })
    const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
      layout,
      scroller: "self",
      anchor: "end",
      onRange() {},
    })
    rendered = 100 * 40
    driver.setLength(100)
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(top).toBe(100 * 40 - 400)

    driver.setLength(200)
    // A render queued after the first correction, for the change below.
    queueMicrotask(() => {
      rendered = 300 * 40
    })
    driver.setLength(300)
    for (let i = 0; i < 6; i += 1) await Promise.resolve()
    expect(top).toBe(300 * 40 - 400)
    driver.destroy()
  })

  it("follows a scaled auto jump that CSS scroll-behavior: smooth animates", () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({
      direction: "ltr",
      overflowY: "auto",
      scrollBehavior: "smooth",
    })) as unknown as typeof getComputedStyle
    try {
      const layout = fixedLayout(36)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange() {},
      })
      driver.setLength(10_000_000)
      // "auto" animates under CSS smooth: nothing moves until the frames come.
      const writes: Array<ScrollBehavior | undefined> = []
      let to = 0
      scroller.scrollTo = ({ top, behavior }: { top?: number; behavior?: ScrollBehavior }) => {
        writes.push(behavior)
        if (behavior === "instant") scroller.scrollTop = top ?? 0
        else to = top ?? to
      }
      driver.scrollToIndex(5_000_000, { align: "start" })
      expect(writes).toEqual(["auto"])
      // Eased frames: small steps at both ends, large ones in between.
      for (let frame = 1; frame <= 600; frame += 1) {
        scroller.scrollTop = (to * (1 - Math.cos((Math.PI * frame) / 600))) / 2
        scroller.dispatch("scroll")
      }
      scroller.dispatch("scrollend")
      expect(writes).toEqual(["auto"])
      expect(domOffsetOf(driver, layout, 5_000_000)).toBeCloseTo(scroller.scrollTop, 6)
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("arrives with a smooth jump that first touches the end of a scaled list", () => {
    const ro = installFakeResizeObserver()
    vi.stubGlobal("getComputedStyle", () => ({ overflowY: "auto", scrollPaddingBottom: "90px" }))
    try {
      // 30px of a footer follow the list, so the jump goes that much further.
      const end = 20_000 + 30 - 400
      const scroller = createFakeElement("div", { clientHeight: 400 })
      Object.defineProperty(scroller, "scrollHeight", { value: 20_000 + 30 })
      const list = createFakeElement("ul", { parentNode: scroller })
      list.getBoundingClientRect = () => ({ top: -scroller.scrollTop }) as DOMRect
      const writes: Array<number | undefined> = []
      scroller.scrollTo = ({ top, behavior }: { top?: number; behavior?: ScrollBehavior }) => {
        writes.push(top)
        if (behavior === "instant") scroller.scrollTop = Math.min(end, top ?? 0)
      }
      const layout = measuredLayout(44)
      layout.setLength(1000)
      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: scroller as unknown as HTMLElement,
        maxScrollSize: 20_000,
        onRange() {},
      })
      driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      expect(writes).toEqual([end])

      const scrollTo = (top: number) => {
        scroller.scrollTop = top
        scroller.dispatch("scroll")
      }
      scrollTo(10_000)
      // The rows on the way are taller than estimated, and so is the rest of the list.
      const rows = Array.from({ length: driver.end - driver.start }, (_, i) => {
        const row = createFakeElement("li")
        driver.observeRow(row as unknown as Element, driver.start + i)
        return [row, 50] as const
      })
      ro.measure(rows)
      scrollTo(20_000 - 400 - 0.5)
      scrollTo(end)
      scroller.dispatch("scrollend")
      expect(scroller.scrollTop).toBe(end)
      driver.destroy()
    } finally {
      vi.unstubAllGlobals()
      ro.restore()
    }
  })

  it("jumps instantly for a reduced-motion smooth scaled scrollToIndex", () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    const prevMatchMedia = globalThis.matchMedia
    globalThis.getComputedStyle = (() => ({
      direction: "ltr",
      overflowY: "auto",
      scrollBehavior: "smooth",
    })) as unknown as typeof getComputedStyle
    globalThis.matchMedia = (() => ({ matches: true }) as MediaQueryList) as typeof matchMedia
    try {
      const layout = fixedLayout(36)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange() {},
      })
      driver.setLength(10_000_000)
      const writes: Array<ScrollBehavior | undefined> = []
      scroller.scrollTo = ({ top, behavior }: { top?: number; behavior?: ScrollBehavior }) => {
        writes.push(behavior)
        if (behavior === "instant") scroller.scrollTop = top ?? 0
      }
      driver.scrollToIndex(5_000_000, { align: "start", behavior: "smooth" })
      expect(writes).toEqual(["instant"])
      scroller.dispatch("scroll")
      expect(domOffsetOf(driver, layout, 5_000_000)).toBeCloseTo(scroller.scrollTop, 6)
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
      globalThis.matchMedia = prevMatchMedia
    }
  })

  it("starts a CSS-smooth auto jump once the rows it runs to render", async () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({
      direction: "ltr",
      overflowY: "auto",
      scrollBehavior: "smooth",
    })) as unknown as typeof getComputedStyle
    try {
      const layout = fixedLayout(36)
      layout.setLength(50)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      let rendered = 50 * 36
      Object.defineProperty(scroller, "scrollHeight", { get: () => rendered })
      // CSS smooth animates toward the target, but no further than the rows reach.
      const targets: number[] = []
      scroller.scrollTo = ({ top }: { top?: number }) => {
        targets.push(Math.min(top ?? 0, rendered - 400))
      }
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange() {},
      })
      driver.setLength(1000)
      // The render for the new length, queued before the jump.
      queueMicrotask(() => {
        rendered = 1000 * 36
      })
      driver.scrollToIndex(500, { align: "start" })
      for (let i = 0; i < 4; i += 1) await Promise.resolve()
      expect(targets).toEqual([500 * 36])
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("forgets a CSS-smooth scaled target the scroller can't move toward", async () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({
      direction: "ltr",
      overflowY: "auto",
      scrollBehavior: "smooth",
    })) as unknown as typeof getComputedStyle
    try {
      const layout = fixedLayout(36)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      // Only 50 rows rendered so far, and the reader sits at their end.
      let rendered = 50 * 36
      Object.defineProperty(scroller, "scrollHeight", { get: () => rendered })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange() {},
      })
      driver.setLength(10_000_000)
      scroller.scrollTop = rendered - 400
      scroller.dispatch("scroll")
      // An animation that can't go further doesn't move at all.
      scroller.scrollTo = () => {}
      driver.scrollToIndex(5_000_000, { align: "start" })
      for (let i = 0; i < 4; i += 1) await Promise.resolve()

      // Later the rows render and the reader steps 40px down: a 1:1 step.
      rendered = 10_000_000
      const before = driver.start
      scroller.scrollTop += 40
      scroller.dispatch("scroll")
      expect(driver.start - before).toBeLessThanOrEqual(2)
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })

  it("forgets a CSS-smooth scaled target while the scroller is shorter than its viewport", async () => {
    const prevGetComputedStyle = globalThis.getComputedStyle
    globalThis.getComputedStyle = (() => ({
      direction: "ltr",
      overflowY: "auto",
      scrollBehavior: "smooth",
    })) as unknown as typeof getComputedStyle
    try {
      const layout = fixedLayout(36)
      const scroller = createFakeElement("ul", { clientHeight: 400 })
      // Nothing rendered yet (or the scroller is hidden), reader at the top.
      let rendered = 0
      Object.defineProperty(scroller, "scrollHeight", { get: () => rendered })
      const driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange() {},
      })
      driver.setLength(10_000_000)
      // An animation that can't go further doesn't move at all.
      scroller.scrollTo = () => {}
      driver.scrollToIndex(5_000_000, { align: "start" })
      for (let i = 0; i < 4; i += 1) await Promise.resolve()

      // Later the rows render and the reader steps 40px down: a 1:1 step.
      rendered = 10_000_000
      const before = driver.start
      scroller.scrollTop += 40
      scroller.dispatch("scroll")
      expect(driver.start - before).toBeLessThanOrEqual(2)
      driver.destroy()
    } finally {
      globalThis.getComputedStyle = prevGetComputedStyle
    }
  })
})

describe("performance hot paths (#540)", () => {
  it("matches the naive oracle across incremental setLength appends, truncations, capacity growth, and mixed measured/estimated rows", () => {
    let seed = 0x540_2026
    const nextInt = (max: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      return seed % max
    }
    const close = (a: number, b: number) => Math.abs(a - b) < 5e-6

    const layout = measuredLayout(36)
    layout.setLength(5)
    layout.setGap(4, 36)
    layout.setLength(0)
    const oracle: number[] = []
    const est = 36
    const gap = 4

    const assertOracle = () => {
      expect(layout.length()).toBe(oracle.length)
      let acc = 0
      const mismatches: string[] = []
      for (let i = 0; i < oracle.length; i += 1) {
        const expectedSize = oracle[i] === -1 ? est : oracle[i]!
        if (!close(layout.size(i), expectedSize)) {
          mismatches.push(`size(${i})=${layout.size(i)} != ${expectedSize}`)
        }
        if (!close(layout.offset(i), acc)) {
          mismatches.push(`offset(${i})=${layout.offset(i)} != ${acc}`)
        }
        acc += expectedSize + gap
      }
      expect(mismatches).toEqual([])
      const expectedTotal = oracle.length === 0 ? 0 : acc - gap
      expect(layout.total()).toBeCloseTo(expectedTotal, 5)
      if (oracle.length > 0) {
        const probe = nextInt(Math.max(1, Math.floor(expectedTotal)))
        const idx = layout.findIndex(probe)
        expect(idx).toBeGreaterThanOrEqual(0)
        expect(idx).toBeLessThan(oracle.length)
        expect(layout.offset(idx)).toBeLessThanOrEqual(probe + 1e-6)
        if (idx + 1 < oracle.length) {
          expect(layout.offset(idx + 1)).toBeGreaterThan(probe - 1e-6)
        }
      }
    }

    // Stream row-by-row past multiple capacity doublings (64 -> 128 -> 256 -> 512)
    // with interleaved measurements so tree[i] copies across reallocations.
    for (let i = 0; i < 300; i += 1) {
      layout.setLength(i + 1)
      oracle.push(-1)
      if (i % 3 === 0) {
        const px = 20 + nextInt(80)
        layout.setSize(i, px)
        oracle[i] = px
      }
      if (i === 63 || i === 64 || i === 127 || i === 128 || i === 255 || i === 256 || i === 299) {
        assertOracle()
      }
    }

    // Truncate, mutate retained rows (leaving stale tree slots beyond count),
    // then grow back past the old length and across another capacity boundary.
    layout.setLength(40)
    oracle.length = 40
    assertOracle()

    for (let i = 0; i < 15; i += 1) {
      const idx = nextInt(40)
      const px = 18 + nextInt(100)
      layout.setSize(idx, px)
      oracle[idx] = px
    }
    assertOracle()

    layout.setLength(600)
    while (oracle.length < 600) oracle.push(-1)
    assertOracle()

    // Randomized sequence of tail appends, tail truncations, measurements,
    // full clears, and occasional shift prepends.
    for (let step = 0; step < 120; step += 1) {
      const op = nextInt(6)
      if (op === 0 || op === 1) {
        // Tail append (1..40 rows)
        const add = 1 + nextInt(40)
        layout.setLength(oracle.length + add)
        for (let k = 0; k < add; k += 1) oracle.push(-1)
      } else if (op === 2 && oracle.length > 0) {
        // Tail truncate (keep 0..oracle.length-1)
        const nextLen = nextInt(oracle.length)
        layout.setLength(nextLen)
        oracle.length = nextLen
      } else if (op === 3 && oracle.length > 0) {
        // Measure random entries
        for (let k = 0; k < 4; k += 1) {
          const idx = nextInt(oracle.length)
          const px = 16 + nextInt(120)
          layout.setSize(idx, px)
          oracle[idx] = px
        }
      } else if (op === 4) {
        // Shift prepend / head drop
        const delta = nextInt(25) - 10
        const nextLen = Math.max(0, oracle.length + delta)
        layout.setLength(nextLen, nextLen - oracle.length)
        if (nextLen === 0) {
          oracle.length = 0
        } else if (nextLen > oracle.length) {
          oracle.unshift(...Array.from({ length: nextLen - oracle.length }, () => -1))
        } else if (nextLen < oracle.length) {
          oracle.splice(0, oracle.length - nextLen)
        }
      } else {
        // Clear and refill
        layout.setLength(0)
        oracle.length = 0
      }
      assertOracle()
    }
  })

  it("avoids getBoundingClientRect on steady-state scrolls inside overscan across all drivers", () => {
    // 1. containerDriver and scaledContainerDriver (unscaled)
    for (const create of [containerDriver, scaledContainerDriver]) {
      const layout = fixedLayout(50)
      layout.setLength(1000)
      const scroller = createFakeElement("div", { clientHeight: 500 })
      const list = createFakeElement("ul", { parentNode: scroller })
      let header = 100
      const listRect = vi.fn(() => ({ top: header - scroller.scrollTop }) as DOMRect)
      const scrollerRect = vi.fn(() => ({ top: 0, left: 0, right: 400 }) as DOMRect)
      list.getBoundingClientRect = listRect
      scroller.getBoundingClientRect = scrollerRect

      const onRange = vi.fn()
      const driver = create(list as unknown as HTMLElement, {
        layout,
        scroller: scroller as unknown as HTMLElement,
        overscan: 5,
        onRange,
      })

      // Move just past the header into row 0 so visRange is [0, 11), then clear counters.
      scroller.scrollTop = 101
      scroller.dispatch("scroll")
      listRect.mockClear()
      scrollerRect.mockClear()
      onRange.mockClear()

      // Scroll inside the current row (rel 1..49px): range [0, 16) does not change.
      for (const top of [105, 112, 120, 130, 145]) {
        scroller.scrollTop = top
        scroller.dispatch("scroll")
      }
      expect(onRange).toHaveBeenCalledTimes(0)
      expect(listRect).toHaveBeenCalledTimes(0)
      expect(scrollerRect).toHaveBeenCalledTimes(0)

      // Crossing a range boundary refreshes containerOffset before mounting new rows.
      header = 400
      scroller.scrollTop = 400 + 250
      scroller.dispatch("scroll")
      expect(listRect).toHaveBeenCalledTimes(1)
      expect(onRange).toHaveBeenCalledTimes(1)
      expect(driver.start).toBe(0)
      expect(driver.end).toBeGreaterThan(15)

      // scrollend catches above-list height shifts even when scrolling stayed inside overscan.
      listRect.mockClear()
      header = 2000
      scroller.scrollTop = 2000 + 1000
      scroller.dispatch("scrollend")
      expect(listRect).toHaveBeenCalledTimes(1)
      expect(driver.start).toBe(15)

      driver.destroy()
      expect(scroller.listenerCount("scrollend")).toBe(0)
    }

    // 2. scaledContainerDriver in scaled mode (> maxScrollSize)
    {
      const layout = fixedLayout(50)
      layout.setLength(10_000) // 500,000px > 100,000px maxScrollSize
      const scroller = createFakeElement("div", { clientHeight: 500 })
      const list = createFakeElement("ul", { parentNode: scroller })
      let header = 100
      const listRect = vi.fn(() => ({ top: header - scroller.scrollTop }) as DOMRect)
      const scrollerRect = vi.fn(() => ({ top: 0, left: 0, right: 400 }) as DOMRect)
      list.getBoundingClientRect = listRect
      scroller.getBoundingClientRect = scrollerRect

      const driver = scaledContainerDriver(list as unknown as HTMLElement, {
        layout,
        scroller: scroller as unknown as HTMLElement,
        maxScrollSize: 100_000,
        overscan: 5,
        onRange() {},
      })
      scroller.scrollTop = 101
      scroller.dispatch("scroll")
      listRect.mockClear()
      scrollerRect.mockClear()

      // Small 1:1 steps within the same item range do not poll getBoundingClientRect.
      for (const top of [105, 115, 125, 135]) {
        scroller.scrollTop = top
        scroller.dispatch("scroll")
      }
      expect(listRect).toHaveBeenCalledTimes(0)
      expect(scrollerRect).toHaveBeenCalledTimes(0)

      // Header shifts and a large scroll crosses the range boundary: offset refreshes
      // and scaled logical state re-syncs cleanly from the refreshed offset.
      header = 2000
      scroller.scrollTop = 2000 + 500
      scroller.dispatch("scroll")
      expect(listRect).toHaveBeenCalledTimes(1)
      expect(driver.start).toBe(5)
      driver.destroy()
    }

    // 3. windowDriver
    {
      const listeners = new Map<string, Set<FakeEventListener>>()
      const win = {
        scrollY: 0,
        innerHeight: 500,
        scrollTo() {},
        addEventListener: (type: string, fn: FakeEventListener) => {
          if (!listeners.has(type)) listeners.set(type, new Set())
          listeners.get(type)!.add(fn)
        },
        removeEventListener: (type: string, fn: FakeEventListener) => {
          listeners.get(type)?.delete(fn)
        },
        dispatch: (type: string) => {
          for (const fn of Array.from(listeners.get(type) ?? [])) fn({} as Event)
        },
      }
      let header = 100
      const list = createFakeElement("ul")
      const listRect = vi.fn(() => ({ top: header - win.scrollY }) as DOMRect)
      list.getBoundingClientRect = listRect
      ;(list as unknown as { ownerDocument: unknown }).ownerDocument = {
        defaultView: win,
        documentElement: { style: {} },
      }

      const layout = fixedLayout(50)
      layout.setLength(1000)
      const onRange = vi.fn()
      const driver = windowDriver(list as unknown as HTMLElement, {
        layout,
        overscan: 5,
        onRange,
      })

      win.scrollY = 101
      win.dispatch("scroll")
      listRect.mockClear()
      onRange.mockClear()

      // Steady-state scroll inside overscan does not poll getBoundingClientRect.
      for (const y of [105, 115, 125, 140]) {
        win.scrollY = y
        win.dispatch("scroll")
      }
      expect(onRange).toHaveBeenCalledTimes(0)
      expect(listRect).toHaveBeenCalledTimes(0)

      // Range crossing refreshes containerOffset before calling onRange.
      header = 1000
      win.scrollY = 1000 + 1000
      win.dispatch("scroll")
      expect(listRect).toHaveBeenCalledTimes(1)
      expect(onRange).toHaveBeenCalledTimes(1)
      expect(driver.start).toBe(15)

      // scrollend refreshes containerOffset and cleans up on destroy.
      listRect.mockClear()
      header = 2000
      win.scrollY = 2000 + 1500
      win.dispatch("scrollend")
      expect(listRect).toHaveBeenCalledTimes(1)
      expect(driver.start).toBe(25)

      driver.destroy()
      expect(listeners.get("scrollend")?.size ?? 0).toBe(0)
    }
  })

  it("skips ancestor getComputedStyle walks on container-only resizes while overflowing", () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      const ro = installFakeResizeObserver()
      try {
        const win = createFakeElement("window")
        const html = createFakeElement("html", { clientHeight: 800 })
        const doc = { documentElement: html, scrollingElement: html, defaultView: win }
        const outer = createFakeElement("div", { parentNode: html })
        const scroller = createFakeElement("div", { parentNode: outer, clientHeight: 400 })
        const list = createFakeElement("ul", { parentNode: scroller })
        for (const el of [html, outer, scroller, list]) {
          Object.assign(el, { ownerDocument: doc })
        }
        Object.assign(scroller, { scrollHeight: 10_000 })
        Object.assign(list, { offsetHeight: 10_000 })

        const listRect = vi.fn(() => ({ top: -scroller.scrollTop }) as DOMRect)
        const scrollerRect = vi.fn(() => ({ top: 0, left: 0, right: 400 }) as DOMRect)
        list.getBoundingClientRect = listRect
        scroller.getBoundingClientRect = scrollerRect

        const styleSpy = vi.fn()
        // The CSS `zoom` is read from everything around the list, other styles aren't.
        const stubStyle = (el: unknown) => ({
          zoom: "1",
          direction: "ltr",
          get overflowY() {
            styleSpy(el)
            return el === scroller ? "auto" : "visible"
          },
        })
        Object.assign(win, { innerHeight: 800 })
        vi.stubGlobal("getComputedStyle", stubStyle)

        const layout = measuredLayout(36)
        layout.setLength(300)
        const driver = create(list as unknown as HTMLElement, { layout, onRange() {} })
        expect(driver.scroller).toBe(scroller)

        styleSpy.mockClear()
        listRect.mockClear()
        scrollerRect.mockClear()

        // Row measurement batches resize container while scroller overflows:
        // must skip resolveScroller() and measureGeometry().
        ro.deliver([{ target: list }])
        ro.deliver([{ target: list }])
        expect(styleSpy).toHaveBeenCalledTimes(0)
        expect(listRect).toHaveBeenCalledTimes(0)
        expect(scrollerRect).toHaveBeenCalledTimes(0)

        // When scroller itself resizes, re-resolution and geometry refresh run.
        ro.deliver([{ target: scroller }])
        expect(styleSpy.mock.calls.length).toBeGreaterThan(0)
        expect(listRect).toHaveBeenCalledTimes(1)

        // When scroller stops overflowing (unsized ancestor #341), container-only
        // resize still re-resolves and falls back to the document scroller.
        styleSpy.mockClear()
        Object.assign(scroller, { clientHeight: 10_000, scrollHeight: 10_000 })
        ro.deliver([{ target: list }])
        expect(driver.scroller).toBe(html)
        expect(styleSpy.mock.calls.length).toBeGreaterThan(0)
        driver.destroy()

        // Explicit scroller (target !== "parent") never walks ancestors on resize or measure().
        styleSpy.mockClear()
        Object.assign(scroller, { clientHeight: 400, scrollHeight: 10_000 })
        const explicit = create(list as unknown as HTMLElement, {
          layout,
          scroller: scroller as unknown as HTMLElement,
          onRange() {},
        })
        styleSpy.mockClear()
        ro.deliver([{ target: scroller }])
        explicit.measure()
        // containerDriver reads zero styles when scroller !== container; scaledContainerDriver
        // reads only scroller's own computed style (never outer or html).
        for (const [el] of styleSpy.mock.calls) {
          expect(el).toBe(scroller)
        }
        explicit.destroy()
      } finally {
        vi.unstubAllGlobals()
        ro.restore()
      }
    }
  })
})

describe("pre-2.0 audit regressions (#580)", () => {
  /** Drivers over a list at `header()` px, all with 30px rows in a 300px viewport. */
  function setupDrivers(header: () => number, options: { measured?: boolean } = {}) {
    const createLayout = () => {
      const layout = options.measured ? measuredLayout(30) : fixedLayout(30)
      layout.setLength(1000)
      return layout
    }
    const element = (create: typeof containerDriver, maxScrollSize?: number) => {
      const scroller = createFakeElement("div", { clientHeight: 300 })
      const list = createFakeElement("ul")
      list.getBoundingClientRect = () => ({ top: header() - scroller.scrollTop }) as DOMRect
      const onRange = vi.fn()
      const driver = create(list as unknown as HTMLElement, {
        layout: createLayout(),
        scroller: scroller as unknown as HTMLElement,
        overscan: 2,
        onRange,
        ...(maxScrollSize ? { maxScrollSize } : {}),
      })
      return { driver, onRange, top: () => scroller.scrollTop }
    }
    const win = {
      scrollY: 0,
      innerHeight: 300,
      scrollTo: ({ top }: { top: number }) => {
        win.scrollY = top
      },
      addEventListener() {},
      removeEventListener() {},
    }
    const windowList = createFakeElement("ul")
    windowList.getBoundingClientRect = () => ({ top: header() - win.scrollY }) as DOMRect
    ;(windowList as unknown as { ownerDocument: unknown }).ownerDocument = {
      defaultView: win,
      documentElement: { style: {} },
    }
    const onRange = vi.fn()
    return [
      element(containerDriver),
      element(scaledContainerDriver),
      // 30,000px of rows in a 10,000px scroll range.
      element(scaledContainerDriver, 10_000),
      {
        driver: windowDriver(windowList as unknown as HTMLElement, {
          layout: createLayout(),
          overscan: 2,
          onRange,
        }),
        onRange,
        top: () => win.scrollY,
      },
    ]
  }

  it("scrolls to the row after content above the list changed height", () => {
    for (const measured of [false, true]) {
      for (const behavior of ["auto", "smooth"] as const) {
        let header = 0
        for (const { driver, top } of setupDrivers(() => header, { measured })) {
          header = 0
          driver.measure()
          driver.scrollToIndex(10, { align: "start", behavior })
          expect(top()).toBe(300)

          // Neither a resize nor a scroll event reports the new header.
          header = 200
          driver.scrollToIndex(20, { align: "start", behavior })
          // 600px stays in the 1:1 zone at the start of the scaled range.
          expect(top()).toBe(800)
          expect(driver.start).toBeLessThanOrEqual(20)
          expect(driver.end).toBeGreaterThanOrEqual(30)
          driver.destroy()
        }
      }
    }
  })

  it("mounts the visible rows when the target needs no scroll after the list moved", () => {
    let header = 3000
    for (const { driver, onRange, top } of setupDrivers(() => header)) {
      header = 3000
      driver.measure()
      driver.scrollToIndex(0, { align: "start" })
      expect(top()).toBe(3000)
      onRange.mockClear()

      // The list moves up under the viewport, which now shows rows 16 to 26.
      header = 2500
      driver.scrollToIndex(20)
      expect(top()).toBe(3000)
      expect(onRange).toHaveBeenCalledTimes(1)
      expect(driver.start).toBeLessThanOrEqual(16)
      expect(driver.end).toBeGreaterThanOrEqual(27)
      driver.destroy()
    }
  })

  it("keeps row sizes and the total in sync across tiny measurement steps", () => {
    const layout = measuredLayout(20)
    layout.setLength(1)
    for (let step = 1; step <= 2000; step += 1) {
      layout.setSize(0, 20 + step * 0.005)
      expect(Math.abs(layout.size(0) - layout.total())).toBeLessThan(1e-6)
      expect(Math.abs(layout.size(0) - (20 + step * 0.005))).toBeLessThan(0.011)
    }
    expect(layout.total()).toBeCloseTo(30, 1)
  })

  it("counts rows measured within the threshold of the estimate toward the median", () => {
    const layout = measuredLayout(20)
    layout.setLength(20)
    for (let index = 0; index < 4; index += 1) expect(layout.setSize(index, 20.005)).toBe(0)
    for (let index = 4; index < 9; index += 1) layout.setSize(index, 40)
    expect(layout.total()).toBe(4 * 20 + 5 * 40 + 11 * 20)
    expect(layout.adoptMedian!(100)).toBe(true)
    expect(layout.size(0)).toBe(20)
    expect(layout.total()).toBe(4 * 20 + 16 * 40)
  })
})

describe("scaled footer and scroller detection edge cases (#521)", () => {
  /** A scaled measured list between a 1,000px header and a footer, in a 600px viewport. */
  function createFooterFixture(count: number, options: { ios?: boolean } = {}) {
    if (options.ios) vi.stubGlobal("navigator", { userAgent: "iPhone" })
    const ro = installFakeResizeObserver()
    const page = createScaledDocument()
    Object.assign(page.html, { scrollHeight: 1000 + 100_000 + 10_000 })
    const layout = measuredLayout(36)
    layout.setLength(count)
    const driver = scaledContainerDriver(page.list as unknown as HTMLElement, {
      layout,
      scroller: page.html as unknown as HTMLElement,
      maxScrollSize: 100_000,
      onRange() {},
    })
    const rows = new Map<number, FakeElement>()
    return {
      ...page,
      layout,
      driver,
      /** Scrolls so the viewport top is `raw` px below the list's start. */
      scrollTo(raw: number) {
        page.html.scrollTop = 1000 + raw
        page.win.dispatch("scroll")
      },
      /** Measures rows `from` up to (not including) `to` at `px` in one batch. */
      measure(from: number, to: number, px: number) {
        const pairs = Array.from({ length: to - from }, (_, i) => {
          const row = rows.get(from + i) ?? createFakeElement("li")
          rows.set(from + i, row)
          driver.observeRow(row as unknown as Element, from + i)
          return [row, px] as const
        })
        ro.measure(pairs)
      },
      /** Where a row's top edge sits in the viewport. */
      rowTop: (index: number) => 1000 + domOffsetOf(driver, layout, index)! - page.html.scrollTop,
      async settle() {
        for (let i = 0; i < 4; i += 1) await Promise.resolve()
        page.win.dispatch("scroll")
      },
      cleanup() {
        driver.destroy()
        ro.restore()
        vi.unstubAllGlobals()
      },
    }
  }

  it("keeps rows in place when scaling stops while the list end and the footer are visible", async () => {
    // 100,404px: scaled, with the DOM capped at 100,000px. At 99,410 the viewport
    // ends 10px into the footer; at 99,400 it ends exactly with the list.
    for (const raw of [99_400, 99_410, 99_500]) {
      const page = createFooterFixture(2789)
      try {
        page.scrollTo(raw)
        const next = page.layout.findIndex(raw + 404) + 1
        const before = page.rowTop(next)
        expect(before).toBeGreaterThan(0)
        expect(before).toBeLessThanOrEqual(36)
        // Rows below the top one shrink; it doesn't move, so there's no jump.
        page.measure(next, 2789, 1)
        expect(page.layout.total()).toBeLessThan(100_000)
        await page.settle()
        expect(page.rowTop(next)).toBeCloseTo(before)
      } finally {
        page.cleanup()
      }
    }
  })

  it("keeps rows in place when rows at the end of a scaled list change size below the reader", async () => {
    const page = createFooterFixture(10_000)
    try {
      page.scrollTo(99_600)
      const next = page.layout.findIndex(360_000 - 600 + 200) + 1
      const before = page.rowTop(next)
      expect(before).toBeGreaterThan(0)
      for (const px of [90, 20]) {
        page.measure(next + 2, next + 6, px)
        await page.settle()
        expect(page.rowTop(next)).toBeCloseTo(before)
      }
    } finally {
      page.cleanup()
    }
  })

  it("continues from the right position when scaling starts while the list end and the footer are visible", async () => {
    // Three rows below the reader grow by 600px (the reader is inside the
    // scaled list then) or by 300px (still 180px past its last scroll position).
    for (const px of [236, 136]) {
      // 99,720px: just below the 100,000px scaling threshold.
      const page = createFooterFixture(2770)
      try {
        page.scrollTo(99_600)
        const before = page.rowTop(2767)
        expect(before).toBe(12)
        page.measure(2767, 2770, px)
        expect(page.layout.total()).toBeGreaterThan(100_000)
        await page.settle()
        expect(page.rowTop(2767)).toBeCloseTo(before)
        // Rows far above the reader grow later; the reader stays (it moved up
        // by the stranded distance before).
        page.measure(2755, 2757, 60)
        await page.settle()
        expect(page.rowTop(2767)).toBeCloseTo(before)
      } finally {
        page.cleanup()
      }
    }
  })

  it("corrects a collapsed scroller in logical coordinates when scaling stops", async () => {
    const ro = installFakeResizeObserver()
    try {
      for (const header of [0, 1000]) {
        const scroller = createFakeElement("div", { clientHeight: 600 })
        const list = createFakeElement("ul")
        list.getBoundingClientRect = () => ({ top: header - scroller.scrollTop }) as DOMRect
        const layout = measuredLayout(36)
        layout.setLength(2770)
        const driver = scaledContainerDriver(list as unknown as HTMLElement, {
          layout,
          scroller: scroller as unknown as HTMLElement,
          maxScrollSize: 100_000,
          onRange() {},
        })
        const rows = Array.from({ length: 7 }, (_, i) => {
          const row = createFakeElement("li")
          driver.observeRow(row as unknown as Element, i)
          return row
        })
        // The first 7 rows add 100,000px: scaled about 2:1.
        ro.measure(rows.map((row) => [row, 36 + 100_000 / 7]))
        expect(layout.total()).toBeCloseTo(199_720)
        scroller.scrollTop = header + 75_000
        scroller.dispatch("scroll")
        // It collapses, then the 7 rows shrink back and scaling stops.
        scroller.clientHeight = 0
        driver.measure()
        ro.measure(rows.map((row) => [row, 36]))
        for (let i = 0; i < 4; i += 1) await Promise.resolve()
        expect(layout.total()).toBeLessThan(100_000)
        // Logical position 150,870 before the batch, minus the 100,000px above it.
        expect(Math.abs(scroller.scrollTop - header - 50_870)).toBeLessThan(1)
        driver.destroy()
      }
    } finally {
      ro.restore()
    }
  })

  it("corrects a footer reader once when a momentum frame lands before the deferred jump", () => {
    const footer = 102_000
    for (const [label, count, batches, moved] of [
      ["stays scaled", 10_000, [[9990, 10_000, 60]], 0],
      [
        "stays scaled, two batches",
        10_000,
        [
          [9990, 10_000, 60],
          [9980, 9990, 20],
        ],
        0,
      ],
      // The list's DOM grows by 280px to its cap, and the footer with it.
      ["starts scaling", 2770, [[2670, 2770, 60]], 280],
      // 102,600px shrinks to 99,810px: the DOM end moves up from its cap by 190px.
      ["stops scaling", 2850, [[2760, 2850, 5]], -190],
    ] as const) {
      const page = createFooterFixture(count, { ios: true })
      try {
        page.scrollTo(footer)
        // Lifting the finger starts momentum, which defers corrections.
        page.win.dispatch("touchend")
        let raw = footer
        for (const [from, to, px] of batches) {
          page.measure(from, to, px)
          expect(page.html.scrollTop, label).toBe(1000 + raw)
          raw += 30
          page.scrollTo(raw)
        }
        page.win.dispatch("scrollend")
        expect(page.html.scrollTop, label).toBeCloseTo(1000 + raw + moved)
      } finally {
        page.cleanup()
      }
    }
  })

  it("doesn't correct a momentum scroll that reached a scaled list's edge", () => {
    for (const [edge, landed] of [
      [0, 0],
      [99_400, 99_400],
    ] as const) {
      const page = createFooterFixture(10_000, { ios: true })
      try {
        page.scrollTo(50_000)
        page.win.dispatch("touchend")
        page.measure(page.driver.start, page.driver.start + 3, 100)
        page.scrollTo(edge)
        page.win.dispatch("scrollend")
        expect(page.html.scrollTop).toBeCloseTo(1000 + landed)
      } finally {
        page.cleanup()
      }
    }
  })

  /** `<html><div style="overflow-y: auto"><ul>` in a 600px viewport. */
  function createWrappedList(options: { panelHeight?: number } = {}) {
    const win = Object.assign(createFakeElement("window"), { innerHeight: 600 })
    const html = createFakeElement("html", { clientHeight: 600 })
    const doc = { documentElement: html, scrollingElement: html, defaultView: win }
    const panel = createFakeElement("div", { parentNode: html })
    const list = createFakeElement("ul", { parentNode: panel })
    for (const el of [html, panel, list]) {
      Object.assign(el, { ownerDocument: doc, scrollHeight: 0, offsetHeight: 0 })
    }
    Object.assign(panel, {
      clientHeight: options.panelHeight ?? 0,
      scrollHeight: options.panelHeight ?? 0,
    })
    panel.getBoundingClientRect = () => ({ top: -html.scrollTop }) as DOMRect
    list.getBoundingClientRect = () => ({ top: -html.scrollTop - panel.scrollTop }) as DOMRect
    vi.stubGlobal("getComputedStyle", (el: unknown) => ({
      overflowY: el === panel ? "auto" : "visible",
    }))
    return { win, html, panel, list }
  }

  it("skips an unsized ancestor of an inline list that reports a tiny offsetHeight", () => {
    try {
      const { html, panel, list } = createWrappedList({ panelHeight: 720_000 })
      Object.assign(list, { offsetHeight: 18 })
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(panel)
      list.getBoundingClientRect = () => ({ top: 0, height: 720_000 }) as DOMRect
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(html)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("compares against the viewport of the list's own window", () => {
    try {
      const { win, html, panel, list } = createWrappedList({ panelHeight: 1500 })
      Object.assign(list, { offsetHeight: 1500 })
      // The script runs in a frame with another viewport height.
      vi.stubGlobal("innerHeight", 2000)
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(html)
      vi.stubGlobal("innerHeight", 100)
      Object.assign(win, { innerHeight: 2000 })
      expect(resolveScroller(list as unknown as HTMLElement)).toBe(panel)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("returns to a sized panel once rows spill out of its fixed-height list", async () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      for (const anchor of ["start", "end"] as const) {
        const ro = installFakeResizeObserver()
        try {
          const { win, html, panel, list } = createWrappedList({ panelHeight: 1500 })
          // `height: 100%` in the 1,500px panel, mounted empty.
          Object.assign(list, { clientHeight: 1500, scrollHeight: 1500, offsetHeight: 1500 })
          const layout = fixedLayout(36)
          const onRange = vi.fn()
          const driver = create(list as unknown as HTMLElement, { layout, anchor, onRange })
          expect(driver.scroller).toBe(html)

          // The rows render in the same task and overflow the list and the
          // panel. No box changes size, so no ResizeObserver fires.
          driver.setLength(20_000)
          Object.assign(list, { scrollHeight: 720_000 })
          Object.assign(panel, { scrollHeight: 720_000 })
          for (let i = 0; i < 4; i += 1) await Promise.resolve()
          expect(driver.scroller).toBe(panel)
          expect(win.listenerCount("scroll")).toBe(0)
          // A list pinned to its end scrolls the panel there, not the page.
          expect(html.scrollTop).toBe(0)
          expect(panel.scrollTop).toBe(anchor === "end" ? 720_000 - 1500 : 0)
          panel.dispatch("scroll")
          expect(onRange).toHaveBeenCalled()
          expect(driver.start).toBeLessThanOrEqual(panel.scrollTop / 36)
          expect(driver.end).toBeGreaterThanOrEqual((panel.scrollTop + 1500) / 36)

          panel.scrollTop = 36_000
          panel.dispatch("scroll")
          expect(driver.start).toBeLessThanOrEqual(1000)
          expect(driver.end).toBeGreaterThanOrEqual(1000 + Math.ceil(1500 / 36))
          expect(driver.end - driver.start).toBeLessThan(80)
          driver.destroy()
        } finally {
          vi.unstubAllGlobals()
          ro.restore()
        }
      }
    }
  })

  it("doesn't re-resolve the scroller after renders that keep the list's size", async () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      const { list } = createWrappedList({ panelHeight: 400 })
      try {
        const layout = fixedLayout(36)
        const driver = create(list as unknown as HTMLElement, { layout, onRange() {} })
        const reads = vi.fn(() => 0)
        Object.defineProperty(list, "scrollHeight", { get: reads })
        driver.setLength(1000)
        await Promise.resolve()
        expect(reads).toHaveBeenCalledTimes(1)
        driver.setLength(1000)
        await Promise.resolve()
        expect(reads).toHaveBeenCalledTimes(1)
        driver.destroy()
      } finally {
        vi.unstubAllGlobals()
      }
    }
  })

  it('keeps data-naos-virtual="off" on an unsized wrapper the driver moves past', () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      const ro = installFakeResizeObserver()
      try {
        const { html, panel, list } = createWrappedList()
        panel.setAttribute("data-naos-virtual", "off")
        const layout = fixedLayout(36)
        const driver = create(list as unknown as HTMLElement, { layout, onRange() {} })
        driver.setLength(2000)
        expect([driver.start, driver.end]).toEqual([0, 2000])

        // The wrapper grows with its rows, and the list follows the document.
        Object.assign(list, { offsetHeight: 72_000 })
        Object.assign(panel, { clientHeight: 72_000, scrollHeight: 72_000 })
        ro.deliver([{ target: panel }])
        expect(driver.scroller).toBe(html)
        expect([driver.start, driver.end]).toEqual([0, 2000])
        // Programmatic scrolling still works there.
        driver.scrollToIndex(1000, { align: "start" })
        expect(html.scrollTop).toBe(36_000)

        // Opting back in windows the rows again.
        panel.setAttribute("data-naos-virtual", "on")
        driver.measure()
        expect(driver.end - driver.start).toBeLessThan(60)
        driver.destroy()
      } finally {
        vi.unstubAllGlobals()
        ro.restore()
      }
    }
  })
})

describe("scrollToIndex before initial measurement (#594)", () => {
  function createClampingScroller(axis: "vertical" | "horizontal", viewport: number, rtl = false) {
    const horizontal = axis === "horizontal"
    const scroller = createFakeElement("div", {
      clientHeight: horizontal ? 40 : viewport,
      clientWidth: horizontal ? viewport : 300,
    })
    let rendered = 0
    let pos = 0
    const clamp = (next: number): number => {
      const max = Math.max(0, rendered - viewport)
      return rtl ? Math.min(0, Math.max(-max, next)) : Math.max(0, Math.min(max, next))
    }
    Object.defineProperty(scroller, horizontal ? "scrollWidth" : "scrollHeight", {
      get: () => rendered,
    })
    Object.defineProperty(scroller, horizontal ? "scrollLeft" : "scrollTop", {
      get: () => pos,
      set: (next: number) => {
        pos = clamp(next)
      },
    })
    scroller.scrollTo = (opts: { top?: number; left?: number }) => {
      const next = horizontal ? opts.left : opts.top
      if (typeof next === "number") pos = clamp(next)
    }
    return {
      scroller,
      get pos() {
        return rtl ? -pos : pos
      },
      setRendered(px: number) {
        rendered = px
        pos = clamp(pos)
      },
    }
  }

  it("keeps the scrollToIndex target alive across deferred post-render scrolls in vertical drivers", async () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      const ro = installFakeResizeObserver()
      try {
        const viewport = 200
        const layout = measuredLayout(36)
        const scrollerState = createClampingScroller("vertical", viewport)
        const { scroller, setRendered } = scrollerState
        let driver!: ReturnType<typeof create>
        const rows = new Map<number, ReturnType<typeof createFakeElement>>()
        const render = () => {
          setRendered(layout.total())
          for (let i = driver.start; i < driver.end; i += 1) {
            if (!rows.has(i)) {
              const row = createFakeElement("div")
              rows.set(i, row)
              driver.observeRow(row as unknown as Element, i)
            }
          }
        }
        driver = create(scroller as unknown as HTMLElement, {
          layout,
          scroller: "self",
          onRange: render,
        })

        // Start short, then grow and jump to the end before the new spacer renders.
        driver.setLength(10)
        setRendered(10 * 36)
        driver.setLength(2_000)
        driver.scrollToIndex(1_999, { align: "nearest" })
        for (let i = 0; i < 4; i += 1) await Promise.resolve()

        // The deferred post-render scroll fires a browser scroll event at the landed offset.
        scroller.dispatch("scroll")
        expect(scrollerState.pos).toBe(2_000 * 36 - viewport)

        // Newly mounted rows measure taller than estimated (triggering median adoption too).
        const batch: Array<[ReturnType<typeof createFakeElement>, number]> = []
        for (let i = driver.start; i < driver.end; i += 1) {
          batch.push([rows.get(i)!, 56])
        }
        ro.measure(batch)
        for (let i = 0; i < 4; i += 1) await Promise.resolve()
        scroller.dispatch("scroll")

        const itemStart = layout.offset(1_999)
        const itemEnd = itemStart + layout.size(1_999)
        expect(scrollerState.pos).toBeLessThanOrEqual(itemStart)
        expect(scrollerState.pos + viewport).toBeGreaterThanOrEqual(itemEnd)
        driver.destroy()
      } finally {
        ro.restore()
      }
    }
  })

  it("aligns the last row in horizontal LTR and RTL lists when real rows differ from estimates", async () => {
    for (const rtl of [false, true]) {
      for (const measuredWidth of [140, 60]) {
        const ro = installFakeResizeObserver()
        vi.stubGlobal("getComputedStyle", () => ({
          direction: rtl ? "rtl" : "ltr",
          overflowX: "auto",
          overflowY: "hidden",
        }))
        try {
          const viewport = 200
          const layout = measuredLayout(96)
          const scrollerState = createClampingScroller("horizontal", viewport, rtl)
          const { scroller, setRendered } = scrollerState
          let driver!: ReturnType<typeof scaledContainerDriver>
          const rows = new Map<number, ReturnType<typeof createFakeElement>>()
          const render = () => {
            // Simulate actual DOM width: spacers use layout estimates, mounted rows render at measuredWidth.
            let domWidth = 0
            for (const seg of driver.segments()) {
              if (seg.kind === "spacer") domWidth += seg.size
              else {
                for (let i = seg.start; i < seg.end; i += 1) {
                  domWidth += measuredWidth
                  if (!rows.has(i)) {
                    const row = createFakeElement("div")
                    rows.set(i, row)
                    driver.observeRow(row as unknown as Element, i)
                  }
                }
              }
            }
            setRendered(domWidth)
          }
          driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
            layout,
            axis: "horizontal",
            scroller: "self",
            onRange: render,
          })

          // Jump to the last item before the 2,000-item spacer is rendered.
          driver.setLength(10)
          setRendered(10 * measuredWidth)
          driver.setLength(2_000)
          driver.scrollToIndex(1_999, { align: "nearest" })
          for (let i = 0; i < 4; i += 1) await Promise.resolve()

          // Browser dispatches scroll for the deferred post-render scroll.
          scroller.dispatch("scroll")

          // ResizeObserver reports the real inline widths of the mounted rows.
          const entries = []
          for (let i = driver.start; i < driver.end; i += 1) {
            entries.push({
              target: rows.get(i)!,
              borderBoxSize: [{ inlineSize: measuredWidth, blockSize: 40 }],
              contentRect: { width: measuredWidth, height: 40 },
            })
          }
          ro.deliver(entries)
          for (let i = 0; i < 4; i += 1) await Promise.resolve()
          scroller.dispatch("scroll")

          const itemStart = layout.offset(1_999)
          const itemEnd = itemStart + layout.size(1_999)
          expect(scrollerState.pos).toBeLessThanOrEqual(itemStart)
          expect(scrollerState.pos + viewport).toBeGreaterThanOrEqual(itemEnd)
          driver.destroy()
        } finally {
          vi.unstubAllGlobals()
          ro.restore()
        }
      }
    }
  })

  it("preserves the logical position of a scaled scrollToIndex when the DOM clamps before render", async () => {
    const ro = installFakeResizeObserver()
    try {
      const viewport = 400
      const layout = measuredLayout(40)
      const { scroller, setRendered } = createClampingScroller("vertical", viewport)
      let driver!: ReturnType<typeof scaledContainerDriver>
      const rows = new Map<number, ReturnType<typeof createFakeElement>>()
      const render = () => {
        setRendered(Math.min(layout.total(), 10_000_000))
        for (let i = driver.start; i < driver.end; i += 1) {
          if (!rows.has(i)) {
            const row = createFakeElement("div")
            rows.set(i, row)
            driver.observeRow(row as unknown as Element, i)
          }
        }
      }
      driver = scaledContainerDriver(scroller as unknown as HTMLElement, {
        layout,
        scroller: "self",
        onRange: render,
      })

      // 500,000 * 40 = 20,000,000px (> 10M scaled threshold), while rendered DOM is still 0px.
      driver.setLength(500_000)
      driver.scrollToIndex(499_999, { align: "nearest" })
      expect(driver.end).toBe(500_000)
      for (let i = 0; i < 4; i += 1) await Promise.resolve()
      scroller.dispatch("scroll")

      // Measure mounted rows at 60px; the end target must remain tracked and visible.
      const batch: Array<[ReturnType<typeof createFakeElement>, number]> = []
      for (let i = driver.start; i < driver.end; i += 1) {
        batch.push([rows.get(i)!, 60])
      }
      ro.measure(batch)
      for (let i = 0; i < 4; i += 1) await Promise.resolve()
      scroller.dispatch("scroll")

      expect(driver.end).toBe(500_000)
      expect(scroller.scrollTop).toBe(10_000_000 - viewport)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("still drops the pending target if the user scrolls away after the deferred scroll lands (#342)", async () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      const ro = installFakeResizeObserver()
      try {
        const viewport = 200
        const layout = measuredLayout(36)
        const scrollerState = createClampingScroller("vertical", viewport)
        const { scroller, setRendered } = scrollerState
        let driver!: ReturnType<typeof create>
        const rows = new Map<number, ReturnType<typeof createFakeElement>>()
        driver = create(scroller as unknown as HTMLElement, {
          layout,
          scroller: "self",
          onRange: () => {
            setRendered(layout.total())
            for (let i = driver.start; i < driver.end; i += 1) {
              if (!rows.has(i)) {
                const row = createFakeElement("div")
                rows.set(i, row)
                driver.observeRow(row as unknown as Element, i)
              }
            }
          },
        })

        driver.setLength(2_000)
        driver.scrollToIndex(1_999, { align: "nearest" })
        for (let i = 0; i < 4; i += 1) await Promise.resolve()
        scroller.dispatch("scroll")

        // User scrolls back to the middle of the list; measuring must not yank them back to 1,999.
        scroller.scrollTop = 20_000
        scroller.dispatch("scroll")
        const belowViewport = rows.get(driver.end - 1)!
        ro.measure([[belowViewport, 56]])
        for (let i = 0; i < 4; i += 1) await Promise.resolve()

        expect(scrollerState.pos).toBe(20_000)
        driver.destroy()
      } finally {
        ro.restore()
      }
    }
  })
})

describe("scrollToIndex in a list that stays at its end", () => {
  /** Drivers over 1,000 rows of 30px in a 300px viewport, scrolled to the end or not yet. */
  async function setupDrivers(atEnd = true) {
    const createLayout = () => {
      const layout = fixedLayout(30)
      layout.setLength(1000)
      return layout
    }
    const element = (create: typeof containerDriver, maxScrollSize?: number) => {
      const scroller = createFakeElement("ul", { clientHeight: 300 })
      Object.assign(scroller, { scrollHeight: 1e9 })
      // A smooth scroll starts where it is and moves later.
      scroller.scrollTo = ({ top, behavior }) => {
        if (behavior !== "smooth") scroller.scrollTop = top!
      }
      const driver = create(scroller as unknown as HTMLElement, {
        layout: createLayout(),
        scroller: "self",
        anchor: "end",
        overscan: 2,
        onRange() {},
        ...(maxScrollSize ? { maxScrollSize } : {}),
      })
      return {
        driver,
        element: scroller,
        scroll: () => scroller.dispatch("scroll"),
        top: () => scroller.scrollTop,
      }
    }
    let onWindowScroll = (): void => {}
    const win = {
      scrollY: 0,
      innerHeight: 300,
      scrollTo: ({ top, behavior }: { top: number; behavior?: ScrollBehavior }) => {
        if (behavior !== "smooth") win.scrollY = top
      },
      addEventListener(type: string, listener: () => void) {
        if (type === "scroll") onWindowScroll = listener
      },
      removeEventListener() {},
    }
    const windowList = createFakeElement("ul")
    windowList.getBoundingClientRect = () => ({ top: -win.scrollY }) as DOMRect
    Object.assign(windowList, {
      ownerDocument: { defaultView: win, documentElement: { style: {}, scrollHeight: 1e9 } },
    })
    const lists = [
      element(containerDriver),
      element(scaledContainerDriver),
      // 30,000px of rows in a 10,000px scroll range.
      element(scaledContainerDriver, 10_000),
      {
        driver: windowDriver(windowList as unknown as HTMLElement, {
          layout: createLayout(),
          anchor: "end",
          overscan: 2,
          onRange() {},
        }),
        element: windowList,
        scroll: () => onWindowScroll(),
        top: () => win.scrollY,
      },
    ]
    if (!atEnd) return lists
    for (const { driver, scroll } of lists) {
      driver.setLength(1001)
      await settle()
      scroll()
      expect(driver.end).toBe(1001)
    }
    return lists
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
  }

  it("jumps away although the scroll to a new last row still waits for the render", async () => {
    for (const { driver, scroll, top } of await setupDrivers()) {
      driver.setLength(1002)
      driver.scrollToIndex(0, { align: "start" })
      await settle()
      scroll()
      expect(top()).toBe(0)
      expect(driver.start).toBe(0)
      driver.destroy()
    }
  })

  it("jumps to a row near the top although the list still waits to start at its end", async () => {
    for (const { driver, scroll, top } of await setupDrivers(false)) {
      // The scroller is still at 0, where row 1 is in view.
      driver.setLength(1001)
      driver.scrollToIndex(1)
      await settle()
      scroll()
      expect(top()).toBeLessThanOrEqual(30)
      expect(driver.start).toBe(0)
      driver.destroy()
    }
  })

  it("doesn't scroll the content around a hidden list", async () => {
    for (const { driver, element, top } of await setupDrivers(false)) {
      element.checkVisibility = () => false
      driver.setLength(1001)
      await settle()
      expect(top()).toBe(0)

      element.checkVisibility = () => true
      driver.setLength(1002)
      await settle()
      expect(top()).toBeGreaterThan(300)
      driver.destroy()
    }
  })

  it("leaves a smooth jump away alone when rows are added meanwhile", async () => {
    for (const { driver, top } of await setupDrivers()) {
      const before = top()
      driver.scrollToIndex(0, { align: "start", behavior: "smooth" })
      driver.setLength(1100)
      await settle()
      expect(top()).toBe(before)
      driver.destroy()
    }
  })

  it("leaves a smooth jump back to the end alone when rows are added meanwhile", async () => {
    for (const { driver, scroll, top } of await setupDrivers()) {
      driver.scrollToIndex(0, { align: "start" })
      scroll()
      driver.scrollToIndex(1000, { align: "end", behavior: "smooth" })
      driver.setLength(1100)
      await settle()
      expect(top()).toBe(0)
      driver.destroy()
    }
  })
})

describe("scrollToIndex near the end of a measured list", () => {
  it("keeps the last row in view when rows shorter than their estimate move the end up", async () => {
    for (const create of [containerDriver, scaledContainerDriver]) {
      const ro = installFakeResizeObserver()
      try {
        const layout = measuredLayout(40)
        layout.setLength(1000)
        const scroller = createFakeElement("ul", { clientHeight: 400 })
        let scrollHeight = 40_000
        Object.defineProperty(scroller, "scrollHeight", { get: () => scrollHeight })
        const driver = create(scroller as unknown as HTMLElement, {
          layout,
          scroller: "self",
          onRange() {},
        })
        const last = createFakeElement("li")
        driver.observeRow(last as unknown as Element, 999)
        driver.scrollToIndex(999, { align: "end" })
        scroller.dispatch("scroll")
        expect(scroller.scrollTop).toBe(39_600)

        // The rows rendered 200px shorter; the browser clamps the scroll offset
        // and reports that before the rows are measured.
        scrollHeight = 39_800
        scroller.scrollTop = 39_400
        scroller.dispatch("scroll")

        // The last row then measures 60px taller: the jump still aims at it.
        ro.measure([[last, 100]])
        for (let i = 0; i < 4; i += 1) await Promise.resolve()
        expect(scroller.scrollTop + 400).toBe(layout.offset(999) + 100)
        driver.destroy()
      } finally {
        ro.restore()
      }
    }
  })
})

describe("measured rows and layout reads", () => {
  function setup(anchor: "start" | "end") {
    const layout = measuredLayout(40)
    layout.setLength(1000)
    const scroller = createFakeElement("div", { clientHeight: 400 })
    let reads = 0
    Object.defineProperty(scroller, "scrollHeight", {
      get: () => {
        reads += 1
        return 40_000
      },
    })
    const list = createFakeElement("ul", { parentNode: scroller })
    const rows = Array.from({ length: 3 }, () => {
      const row = createFakeElement("li", { parentNode: list })
      row.getBoundingClientRect = () => ({ height: 0 }) as DOMRect
      return row
    })
    const onRange = vi.fn()
    const driver = containerDriver(list as unknown as HTMLElement, {
      layout,
      scroller: scroller as unknown as HTMLElement,
      anchor,
      onRange,
    })
    rows.forEach((row, index) => driver.observeRow(row as unknown as Element, index))
    const readsWhile = (run: () => void) => {
      const before = reads
      run()
      return reads - before
    }
    return { driver, layout, list, onRange, readsWhile, rows, scroller }
  }

  it("ignores the empty boxes of a hidden list, but not a row of its own without height", () => {
    const ro = installFakeResizeObserver()
    try {
      const { driver, layout, list, rows } = setup("start")
      ro.measure([[rows[0]!, 60]])
      list.checkVisibility = () => false
      ro.measure(rows.map((row) => [row, 0] as const))
      expect([layout.size(0), layout.size(1), layout.total()]).toEqual([60, 40, 40_020])

      list.checkVisibility = () => true
      ro.measure([[rows[1]!, 0]])
      expect(layout.size(1)).toBe(0)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })

  it("asks a list that stays at its end to go there once its rows show", () => {
    const ro = installFakeResizeObserver()
    try {
      for (const [anchor, updates] of [
        ["end", 1],
        ["start", 0],
      ] as const) {
        const { driver, onRange, rows } = setup(anchor)
        onRange.mockClear()
        // The rows have the size that was estimated, so the layout stays the same.
        ro.measure(rows.map((row) => [row, 40] as const))
        expect(onRange, anchor).toHaveBeenCalledTimes(updates)
        driver.destroy()
      }
    } finally {
      ro.restore()
    }
  })

  it("reads no scroll size while scrolling without a jump", () => {
    const ro = installFakeResizeObserver()
    try {
      const { driver, readsWhile, scroller } = setup("start")
      scroller.scrollTop = 4
      expect(readsWhile(() => scroller.dispatch("scroll"))).toBe(0)
      driver.scrollToIndex(500, { align: "start" })
      expect(readsWhile(() => scroller.dispatch("scroll"))).toBeGreaterThan(0)
      driver.destroy()
    } finally {
      ro.restore()
    }
  })
})

describe("spacing between rows and the pinned end", () => {
  type DriverKind = "container" | "scaled" | "window"
  const KINDS: DriverKind[] = ["container", "scaled", "window"]

  type Spacing = {
    /** Between all children, like `gap` in a flex column. */
    gap?: number
    /** Row margins, which collapse unless there's a `gap`, and which spacers don't have. */
    before?: number
    after?: number
    /** Added to `after` of every other row. */
    everyOther?: number
    /** Space at both ends of the list. */
    padding?: number
  }

  /** Renders a driver's segments and lays them out like a browser does. */
  function createRenderedList({
    kind = "container",
    measured = false,
    spacing = {},
    size = 40,
    rowSize = 40,
    anchor = "start",
    maxScrollSize,
    count = 1000,
    footer = 0,
    border = 0,
    landsShort = 0,
    everyRender = true,
    zoom = 1,
    zoomedRects = true,
  }: {
    kind?: DriverKind
    measured?: boolean
    spacing?: Spacing
    /** What the layout is told. */
    size?: number
    /** What the rows really are. */
    rowSize?: number | ((index: number) => number)
    anchor?: "start" | "end"
    maxScrollSize?: number
    count?: number
    /** Content below a window list. */
    footer?: number
    /** At the top of a list that scrolls itself. */
    border?: number
    /** How far from the end the furthest scroll stops: 1px in long lists in Firefox. */
    landsShort?: number
    /** Components set the length in every render, other lists only when it changes. */
    everyRender?: boolean
    /** CSS `zoom` around the list. Everything else here is in pixels of the list. */
    zoom?: number
    /** Client rects have the `zoom`, as they do since Chrome 128 and Safari 26.4. */
    zoomedRects?: boolean
  }) {
    const ro = installFakeResizeObserver()
    const css = { gap: 0, before: 0, after: 0, everyOther: 0, padding: 0, ...spacing }
    const isWindow = kind === "window"
    // The window list starts 100px down the page.
    const listTop = isWindow ? 100 : 0
    const list = createFakeElement("ul", { clientHeight: 400 })
    const win = createFakeElement("window")
    Object.defineProperty(list, "clientTop", { value: border })
    let viewport = 400
    let width = 800
    let scrollPos = 0
    let reads = 0
    let scrolls = 0
    let scale = 1
    let renders = 0
    let zoomReads = 0
    let persisted: number[] = []

    /** Lays the children out from top to bottom, whatever they are at the moment. */
    const layOut = () => {
      const tops = new Map<FakeElement, number>()
      let end = css.padding
      let previousAfter: number | undefined
      for (const element of scale ? list.children : []) {
        const isRow = !element.hasAttribute("data-naos-virtual-spacer")
        const index = isRow ? Number(element.getAttribute("data-id")) : 0
        const before = isRow ? css.before : 0
        const after = isRow ? css.after + (index % 2) * css.everyOther : 0
        // Margins collapse, but not in a flex column.
        const between = css.gap
          ? css.gap + (previousAfter ?? 0) + before
          : Math.max(previousAfter ?? 0, before)
        const top = end + (previousAfter === undefined ? before : between)
        tops.set(element, top)
        end = top + heightOf(element)
        previousAfter = after
      }
      return { tops, size: scale && end + (previousAfter ?? 0) + css.padding }
    }
    const sizeOf = (i: number): number => (typeof rowSize === "number" ? rowSize : rowSize(i))
    const heightOf = (element: FakeElement): number =>
      element.hasAttribute("data-naos-virtual-spacer")
        ? Number.parseFloat(element.style.blockSize)
        : sizeOf(Number(element.getAttribute("data-id")))
    const clampScroll = (px: number): number =>
      Math.max(0, Math.min(listTop + layOut().size + footer - viewport - landsShort, px))
    const scrollable = {
      get: () => scrollPos,
      set: (px: number) => {
        scrollPos = clampScroll(px)
      },
    }
    vi.stubGlobal("getComputedStyle", (element: unknown) => ({
      get zoom() {
        zoomReads += 1
        return String(element === list ? zoom : 1)
      },
    }))
    const rectZoom = () => (zoomedRects ? zoom : 1)
    // The page has its own pixels.
    const unit = () => (isWindow ? zoom : 1)
    Object.defineProperties(win, {
      scrollY: { get: () => scrollPos * zoom },
      innerHeight: { get: () => viewport * zoom },
    })
    // A test moves a smooth scroll along itself.
    let glide = [0, 0]
    win.scrollTo = ({ top, behavior }) => {
      scrolls += 1
      const to = top === undefined ? scrollPos : top / unit()
      glide = [scrollPos, to]
      if (behavior !== "smooth") scrollPos = clampScroll(to)
    }
    if (!isWindow) list.scrollTo = win.scrollTo
    if (isWindow) {
      Object.assign(list, {
        ownerDocument: {
          defaultView: win,
          documentElement: {
            style: {},
            get scrollHeight() {
              return (listTop + layOut().size + footer) * zoom
            },
            get clientHeight() {
              return viewport * zoom
            },
          },
        },
      })
    } else {
      Object.defineProperties(list, {
        scrollTop: scrollable,
        scrollHeight: { get: () => layOut().size },
        clientHeight: { get: () => viewport },
        offsetHeight: { get: () => viewport },
      })
    }
    Object.defineProperty(list, "offsetWidth", { get: () => width })
    list.getBoundingClientRect = () => {
      reads += 1
      const top = (isWindow ? listTop - scrollPos : 0) * rectZoom()
      return {
        top,
        width: width * scale * rectZoom(),
        height: layOut().size * rectZoom(),
      } as DOMRect
    }

    const layout = measured ? measuredLayout(size) : fixedLayout(size)
    const createElement = (attrs: Record<string, string> = {}): FakeElement => {
      const element = createFakeElement("li", { attrs })
      element.parentElement = list
      Object.defineProperty(element, "offsetHeight", {
        // Firefox rounds very large boxes differently here than below.
        get: () => heightOf(element) + (heightOf(element) > 1e6 ? 1 : 0),
      })
      element.getBoundingClientRect = () => {
        reads += 1
        const top = listTop + border + layOut().tops.get(element)! - scrollPos
        return {
          // Browsers round positions that are far away.
          top: (Math.abs(top) > 1e6 ? Math.round(top / 2) * 2 : top) * scale * rectZoom(),
          height: heightOf(element) * scale * rectZoom(),
        } as DOMRect
      }
      return element
    }
    vi.stubGlobal("document", { createElement: () => createElement() })
    const rows = new Map<number, FakeElement>()
    const unmeasured = new Set<number>()
    let queued = false

    function render(): void {
      queued = false
      renders += 1
      // A test counts the renders: an endless loop of microtasks can't time out.
      if (renders > 500) return
      if (everyRender || count !== layout.length()) driver.setLength(count)
      const children: FakeElement[] = []
      for (const segment of driver.segments(persisted)) {
        if (segment.kind === "spacer") {
          children.push(syncSpacer(list as never, undefined, segment.size) as never)
          continue
        }
        for (let i = segment.start; i < segment.end; i += 1) {
          if (!rows.has(i)) {
            rows.set(i, createElement({ "data-id": String(i) }))
            unmeasured.add(i)
          }
          children.push(rows.get(i)!)
        }
      }
      for (const [i, element] of rows) {
        if (children.includes(element)) continue
        driver.unobserveRow(element as unknown as Element)
        rows.delete(i)
        unmeasured.delete(i)
      }
      list.children = children
      scrollPos = clampScroll(scrollPos)
      if (measured) {
        for (const i of unmeasured) driver.observeRow(rows.get(i) as never, i)
      }
    }
    const invalidate = (): void => {
      if (queued) return
      queued = true
      queueMicrotask(render)
    }

    const common = { layout, anchor, onRange: invalidate }
    const driver =
      kind === "window"
        ? windowDriver(list as unknown as HTMLElement, common)
        : (kind === "scaled" ? scaledContainerDriver : containerDriver)(
            list as unknown as HTMLElement,
            { ...common, scroller: "self", ...(maxScrollSize ? { maxScrollSize } : {}) },
          )

    invalidate()

    let reported = 0
    let reportedSize = 0
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 100; i += 1) await Promise.resolve()
    }
    /** What a browser does in a few frames: scroll events, then ResizeObserver, then the end of the scroll. */
    async function settle(scrollEnds = false): Promise<void> {
      if (!isWindow && reportedSize === 0) {
        reportedSize = viewport
        await flush()
        ro.deliver([{ target: list }])
      }
      for (let frame = 0; frame < 3; frame += 1) {
        await flush()
        if (scrollPos !== reported) {
          reported = scrollPos
          ;(isWindow ? win : list).dispatch("scroll")
          await flush()
          if (scrollEnds) (isWindow ? win : list).dispatch("scrollend")
          await flush()
        }
        // Only a window list at its end is observed and grows. Firefox and WebKit
        // report that before the sizes of its new rows.
        if (isWindow && anchor === "end" && layOut().size !== reportedSize) {
          reportedSize = layOut().size
          ro.deliver([{ target: list }])
          await flush()
        }
        if (measured && unmeasured.size > 0) {
          const batch = Array.from(unmeasured, (i) => [rows.get(i)!, sizeOf(i)] as const)
          unmeasured.clear()
          ro.measure(batch)
          await flush()
        }
      }
    }

    /** Where a row is relative to the viewport's top; `NaN` when it isn't mounted. */
    const top = (i: number): number =>
      rows.has(i) ? listTop + layOut().tops.get(rows.get(i)!)! - scrollPos : Number.NaN

    return {
      driver,
      layout,
      css,
      settle,
      flush,
      ro,
      invalidate,
      top,
      /** The first row that is completely visible. */
      firstRow: () => Array.from(rows.keys()).find((i) => top(i) >= 0)!,
      /** The spacing the layout has. */
      gap: () => layout.offset(1) - layout.size(0),
      /** How far the last row's end is below the viewport's end. */
      belowEnd: () => top(count - 1) + sizeOf(count - 1) - viewport,
      contentSize: () => layOut().size,
      position: () => scrollPos,
      renders: () => renders,
      scrollBy(px: number) {
        scrollPos = clampScroll(scrollPos + px)
      },
      scrollEnd: () => (isWindow ? win : list).dispatch("scrollend"),
      append(added = 1) {
        count += added
        invalidate()
      },
      /** Changes the viewport height and reports it, like a keyboard that opens. */
      resize(px: number) {
        viewport = px
        scrollPos = clampScroll(scrollPos)
        if (isWindow) win.dispatch("resize")
        else ro.deliver([{ target: list }])
      },
      /** Changes the viewport height, and doesn't report it yet. */
      setViewport(px: number) {
        viewport = px
      },
      setFooter(px: number) {
        footer = px
      },
      /** Changes the width, and doesn't report it yet. */
      setWidth(px: number) {
        width = px
      },
      /** `display: none` on an ancestor: rows report it before the scroller does. */
      hide() {
        viewport = scrollPos = scale = 0
        ro.measure(Array.from(rows.values(), (element) => [element, 0] as const))
      },
      setVisible(visible: boolean) {
        list.checkVisibility = () => visible
      },
      /** Keeps rows mounted outside the window. */
      persist(indices: number[]) {
        persisted = indices
        invalidate()
      },
      setScale(value: number) {
        scale = value
      },
      /** Nothing reports this. The window keeps its size and position. */
      setZoom(value: number) {
        if (isWindow) {
          viewport *= zoom / value
          scrollPos *= zoom / value
        }
        zoom = value
      },
      takeZoomReads() {
        const taken = zoomReads
        zoomReads = 0
        return taken
      },
      takeReads() {
        const taken = reads
        reads = 0
        return taken
      },
      /** Moves a smooth scroll along: 1 is its target. */
      glideTo(part: number) {
        scrollPos = clampScroll(glide[0]! + (glide[1]! - glide[0]!) * part)
      },
      /** How often the driver scrolled. */
      takeScrolls() {
        const taken = scrolls
        scrolls = 0
        return taken
      },
      /** Reports the size of a row that changed. */
      measureRow(i: number) {
        ro.measure([[rows.get(i)!, sizeOf(i)]])
      },
      destroy() {
        driver.destroy()
        vi.unstubAllGlobals()
        ro.restore()
      },
    }
  }

  const SPACINGS: Array<[string, Spacing]> = [
    ["no spacing", {}],
    ["gap", { gap: 8 }],
    ["margin-bottom", { after: 8 }],
    ["margin-top", { before: 8 }],
    ["margins that collapse", { before: 6, after: 8 }],
    ["padding", { padding: 20 }],
    ["gap and padding", { gap: 8, padding: 20 }],
  ]

  for (const kind of KINDS) {
    for (const measured of [false, true]) {
      it(`keeps rows in place with spacing from CSS (${kind}, ${measured ? "measured" : "fixed"})`, async () => {
        for (const [name, spacing] of SPACINGS) {
          const list = createRenderedList({ kind, measured, spacing })
          try {
            await list.settle()
            const between = (spacing.gap ?? 0) + Math.max(spacing.before ?? 0, spacing.after ?? 0)
            expect(list.layout.total(), name).toBe(1000 * 40 + 999 * between)

            list.driver.scrollToIndex(500, { align: "start" })
            await list.settle()
            expect(list.top(500), name).toBeCloseTo(0)

            // Rows move by exactly what the reader scrolls, also past the first spacer.
            for (const step of [-90, -300, 120, 300]) {
              const row = list.firstRow()
              const before = list.top(row)
              list.scrollBy(step)
              await list.settle()
              expect(list.top(row), name).toBeCloseTo(before - step)
            }
            list.driver.scrollToIndex(12, { align: "start" })
            await list.settle()
            expect(list.top(12), name).toBeCloseTo(0)
          } finally {
            list.destroy()
          }
        }
      })
    }
  }

  it("accepts a size that includes the spacing", async () => {
    for (const kind of KINDS) {
      for (const spacing of [{ after: 8 }, { gap: 8 }, { before: 8, after: 8 }]) {
        const list = createRenderedList({ kind, size: 40, rowSize: 32, spacing })
        try {
          await list.settle()
          expect(list.layout.total()).toBe(1000 * 32 + 999 * 8)
          for (const [align, top] of [
            ["start", 0],
            ["center", (400 - 32) / 2],
            ["end", 400 - 32],
          ] as const) {
            list.driver.scrollToIndex(500, { align })
            await list.settle()
            expect(list.top(500), `${kind} ${align}`).toBeCloseTo(top)
          }
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("keeps the content as tall as with all rows at every position", async () => {
    for (const kind of KINDS) {
      for (const measured of [false, true]) {
        for (const [name, spacing] of SPACINGS) {
          const list = createRenderedList({ kind, measured, spacing })
          const { gap = 0, before = 0, after = 0, padding = 0 } = spacing
          const between = gap + Math.max(before, after)
          try {
            await list.settle()
            for (const index of [0, 12, 500, 999, 700, 0]) {
              list.driver.scrollToIndex(index)
              await list.settle()
              // The first and the last row keep their margins.
              expect(list.contentSize(), `${kind} ${name} ${index}`).toBeCloseTo(
                1000 * 40 + 999 * between + before + after + 2 * padding,
              )
            }
          } finally {
            list.destroy()
          }
        }
      }
    }
  })

  it("jumps exactly in a list with a million rows", async () => {
    // Its spacers are so large that Firefox rounds their height.
    for (const measured of [false, true]) {
      for (const spacing of [{ after: 8 }, { gap: 8 }]) {
        const list = createRenderedList({ kind: "scaled", measured, spacing, count: 1_000_000 })
        try {
          await list.settle()
          for (const index of [500_000, 999_000, 40]) {
            list.driver.scrollToIndex(index, { align: "start" })
            await list.settle()
            expect(list.top(index)).toBeCloseTo(0)
          }
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("starts without a spacer when the spacing isn't a whole number", () => {
    const layout = fixedLayout(40)
    layout.setLength(100)
    expect(computeSegments(layout, 0, 10, undefined, [-1.5e-5, 4.8, 4.8])[0]).toEqual({
      kind: "items",
      start: 0,
      end: 10,
    })
  })

  it("measures from inside the scroller's border", async () => {
    for (const kind of ["container", "scaled"] as const) {
      for (const spacing of [{}, { after: 8 }]) {
        const list = createRenderedList({ kind, spacing, border: 3 })
        try {
          await list.settle()
          list.driver.scrollToIndex(500, { align: "start" })
          await list.settle()
          expect(list.top(500)).toBeCloseTo(0)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("leaves out the spacing around a spacer between two runs of rows", async () => {
    for (const kind of KINDS) {
      for (const spacing of [{ gap: 8 }, { after: 8 }, { before: 6, after: 8 }]) {
        const list = createRenderedList({ kind, spacing })
        try {
          await list.settle()
          // A focused row stays mounted above the window, then below it.
          for (const focused of [200, 800]) {
            list.persist([focused])
            list.driver.scrollToIndex(500, { align: "start" })
            await list.settle()
            expect(list.top(500)).toBeCloseTo(0)
            expect(list.top(focused)).toBeCloseTo((focused - 500) * 48)
          }
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("keeps the list's height when rows have margins of their own", async () => {
    const list = createRenderedList({ spacing: { after: 8, everyOther: 10 } })
    try {
      await list.settle()
      const total = list.layout.total()
      for (let i = 0; i < 20; i += 1) {
        list.scrollBy(130)
        await list.settle()
        list.scrollEnd()
        await list.settle()
        expect(list.layout.total()).toBe(total)
      }
    } finally {
      list.destroy()
    }
  })

  it("keeps scaled rows in place with spacing from CSS", async () => {
    for (const spacing of [{ after: 8 }, { gap: 8 }]) {
      const list = createRenderedList({ kind: "scaled", spacing, maxScrollSize: 9000 })
      try {
        await list.settle()
        for (const index of [500, 700, 999]) {
          list.driver.scrollToIndex(index, { align: "end" })
          await list.settle()
          expect(list.top(index)).toBeCloseTo(400 - 40)
          // Only the last row's own margin comes on top of the limit.
          expect(list.contentSize()).toBeCloseTo(9000 + (spacing.after ?? 0))
        }
      } finally {
        list.destroy()
      }
    }
  })

  const CHANGES: Array<[Spacing, Spacing]> = [
    [{ gap: 8 }, { gap: 18 }],
    [{ after: 8 }, { after: 2 }],
    [{ before: 8 }, { before: 18 }],
    [{ before: 6, after: 8 }, { before: 20 }],
    [{ gap: 8 }, { gap: 0 }],
    [{}, { gap: 8 }],
  ]

  for (const kind of KINDS) {
    it(`follows spacing that changes and keeps the reader's row (${kind})`, async () => {
      for (const measured of [false, true]) {
        for (const [spacing, next] of CHANGES) {
          const name = `${JSON.stringify([spacing, next])} ${measured}`
          const list = createRenderedList({ kind, measured, spacing })
          try {
            await list.settle()
            list.driver.scrollToIndex(300, { align: "start" })
            await list.settle()
            // A media query: the viewport changes with it, before anything paints.
            Object.assign(list.css, next)
            list.resize(380)
            await list.settle()
            expect(list.top(300), name).toBeCloseTo(0)
            for (const index of [600, 300]) {
              list.driver.scrollToIndex(index, { align: "start" })
              await list.settle()
              expect(list.top(index), name).toBeCloseTo(0)
            }

            // A theme that changes on its own is noticed after the next scroll.
            Object.assign(list.css, spacing)
            const row = list.firstRow()
            const painted = list.top(row)
            list.scrollEnd()
            await list.settle()
            expect(list.top(row), name).toBeCloseTo(painted)
            list.driver.scrollToIndex(600, { align: "start" })
            await list.settle()
            expect(list.top(600), name).toBeCloseTo(0)
          } finally {
            list.destroy()
          }
        }
      }
    })
  }

  it("reads no layout while the reader scrolls and waits for a transform to end", async () => {
    for (const measured of [false, true]) {
      // Measured rows change the layout while the reader scrolls.
      const rowSize = (i: number) => (measured ? 40 + (i % 3) : 40)
      const list = createRenderedList({ measured, rowSize, spacing: { after: 8 } })
      try {
        // A dialog that opens with a scale animation.
        list.setScale(0.9)
        await list.settle()
        expect(list.layout.offset(1)).toBe(40)
        list.setScale(1)
        list.scrollEnd()
        expect(list.layout.offset(1)).toBe(48)

        list.scrollBy(5000)
        await list.settle()
        list.takeReads()
        for (let i = 0; i < 10; i += 1) {
          list.scrollBy(60)
          await list.settle()
        }
        expect(list.takeReads()).toBe(0)
      } finally {
        list.destroy()
      }
    }
  })

  for (const kind of KINDS) {
    it(`keeps a list pinned to its end when the viewport changes (${kind})`, async () => {
      for (const measured of [false, true]) {
        for (const spacing of [{}, { gap: 8 }]) {
          const list = createRenderedList({ kind, measured, spacing, anchor: "end" })
          try {
            await list.settle()
            expect(list.belowEnd()).toBeCloseTo(0)
            // The keyboard opens, a message arrives, the keyboard closes.
            list.resize(250)
            await list.settle()
            expect(list.belowEnd()).toBeCloseTo(0)
            list.append()
            await list.settle()
            expect(list.belowEnd()).toBeCloseTo(0)
            list.resize(500)
            await list.settle()
            expect(list.belowEnd()).toBeCloseTo(0)

            // A reader who scrolled up stays, also when the resize comes before the scroll event.
            list.scrollBy(-1000)
            await list.settle()
            const row = list.firstRow()
            const before = list.top(row)
            list.resize(250)
            await list.settle()
            expect(list.top(row)).toBe(before)
            list.scrollBy(10_000)
            await list.settle()
            expect(list.belowEnd()).toBeCloseTo(0)
            list.scrollBy(-1000)
            const position = list.position()
            list.resize(400)
            await list.settle()
            expect(list.position()).toBe(position)
          } finally {
            list.destroy()
          }
        }
      }
    })
  }

  for (const kind of KINDS) {
    it(`scrolls and jumps as usual with CSS zoom (${kind})`, async () => {
      for (const [zoom, zoomedRects] of [
        [0.9, true],
        [1.25, true],
        [2, true],
        [2, false],
      ] as const) {
        for (const measured of [false, true]) {
          const name = `${zoom} ${zoomedRects} ${measured}`
          const rowSize = (i: number) => (measured ? 40 + (i % 3) * 8 : 40)
          const spacing = { gap: 8 }
          const list = createRenderedList({ kind, measured, rowSize, spacing, zoom, zoomedRects })
          try {
            await list.settle()
            expect(list.gap(), name).toBeCloseTo(8)
            for (const [align, at] of [
              ["start", 0],
              ["center", 0.5],
              ["end", 1],
            ] as const) {
              list.driver.scrollToIndex(500, { align })
              await list.settle()
              expect(list.top(500), `${name} ${align}`).toBeCloseTo((400 - rowSize(500)) * at)
            }
            // Rows fill the viewport, and move by what the reader scrolls.
            list.scrollBy(2000)
            await list.settle()
            expect(list.top(list.firstRow()), name).toBeLessThan(64)
            for (const step of [-90, -300, 120, 300]) {
              const row = list.firstRow()
              const before = list.top(row)
              list.scrollBy(step)
              await list.settle()
              expect(list.top(row), name).toBeCloseTo(before - step)
            }
            list.driver.scrollToIndex(999, { align: "end" })
            await list.settle()
            expect(list.belowEnd(), name).toBeCloseTo(0)
          } finally {
            list.destroy()
          }
        }
      }
    })

    it(`notices a CSS zoom that is set later after the next scroll (${kind})`, async () => {
      const list = createRenderedList({ kind, spacing: { gap: 8 } })
      try {
        await list.settle()
        list.driver.scrollToIndex(700, { align: "start" })
        await list.settle(true)
        list.setZoom(2)
        list.css.gap = 12
        list.scrollBy(10)
        await list.settle(true)
        await list.settle()
        expect(list.top(list.firstRow())).toBeLessThan(52)
        expect(list.gap()).toBeCloseTo(12)
        // A jump doesn't need the scroll.
        list.setZoom(1.25)
        list.driver.scrollToIndex(300, { align: "start" })
        await list.settle()
        expect(list.top(300)).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    })
  }

  it("goes on to its row when a smooth jump ends where the end of the list was on its way", async () => {
    for (const kind of KINDS) {
      for (const isPast of [false, true]) {
        // Small rows in the middle move the end up, and tall ones at the end move it down again.
        let small = 20
        const rowSize = (i: number) =>
          i === 500 ? small : i >= 980 ? 60 : i >= 300 && i < 900 ? 20 : 40
        const list = createRenderedList({ kind, measured: true, size: 40, rowSize })
        // Everything above a window list scrolls, too.
        const end = () => (kind === "window" ? 100 : 0) + list.contentSize() - 400
        try {
          await list.settle()
          list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
          list.glideTo(0.5)
          await list.settle()
          // This end shows until the next scroll, which brings new rows.
          small = 19
          list.measureRow(500)
          await list.flush()
          const nearestEnd = end()
          list.glideTo(0.98)
          await list.settle()
          if (isPast) {
            list.glideTo(0.985)
            await list.settle()
          }
          expect(list.position() > nearestEnd, kind).toBe(isPast)
          // WebKit still goes to where the end was.
          list.scrollBy(nearestEnd - list.position())
          expect(end() - nearestEnd, `${kind}, ${isPast}`).toBeGreaterThan(100)
          await list.settle(true)
          expect(list.belowEnd(), `${kind}, ${isPast}`).toBeCloseTo(0)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("goes on to its row when rows push a smooth jump back", async () => {
    for (const kind of KINDS) {
      // The browser can report its new position after the next rows were measured.
      for (const isLate of [false, true]) {
        let last = 40
        const rowSize = (i: number) => (i >= 990 ? last : 40)
        const list = createRenderedList({ kind, measured: true, size: 40, rowSize })
        const resize = async (px: number) => {
          last = px
          for (let i = 990; i < 1000; i += 1) list.measureRow(i)
          await list.flush()
        }
        try {
          await list.settle()
          list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
          list.glideTo(0.999)
          await list.settle()
          const position = list.position()
          await resize(20)
          expect(list.position(), `${kind}, ${isLate}`).toBeLessThan(position - 100)
          if (!isLate) await list.settle()
          await resize(60)
          await list.settle()
          list.scrollEnd()
          await list.settle()
          expect(list.belowEnd(), `${kind}, ${isLate}`).toBeCloseTo(0)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("leaves a reader alone who turns back during a smooth jump", async () => {
    for (const kind of ["container", "window"] as const) {
      // With a wheel, Chromium can end the jump before it reports a step back.
      for (const step of [0, -100]) {
        const rowSize = (i: number) => (i >= 980 ? 120 : i >= 300 && i < 900 ? 20 : 40)
        const list = createRenderedList({ kind, measured: true, size: 40, rowSize })
        const name = `${kind}, ${step}`
        try {
          await list.settle()
          list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
          list.glideTo(0.5)
          await list.settle()
          const nearestEnd = (kind === "window" ? 100 : 0) + list.contentSize() - 400
          for (const part of [0.98, 0.99]) {
            list.glideTo(part)
            await list.settle()
          }
          list.scrollBy(step)
          expect(list.position(), name).toBeGreaterThan(nearestEnd + 100)
          await list.settle()
          list.scrollEnd()
          await list.settle()
          const row = list.firstRow()
          expect(list.top(row), name).toBeLessThan(120)
          await list.settle(true)
          expect(list.firstRow(), name).toBe(row)
          expect(list.belowEnd(), name).not.toBeCloseTo(0)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("scrolls to its end again when the browser undoes that after a smooth jump, but only once", async () => {
    for (const kind of KINDS) {
      for (const isReader of [false, true]) {
        const list = createRenderedList({ kind, anchor: "end" })
        try {
          await list.settle()
          list.driver.scrollToIndex(800, { align: "start" })
          await list.settle(true)
          list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
          list.glideTo(0.5)
          await list.settle()
          list.append()
          await list.settle()
          list.glideTo(1)
          const goal = list.position()
          await list.settle(true)
          expect(list.belowEnd(), kind).toBeCloseTo(0)

          // Chromium goes there directly, a reader comes past it.
          if (isReader) {
            list.scrollBy(-15)
            await list.settle(true)
          }
          list.scrollBy(goal - list.position())
          await list.settle(true)
          expect(list.belowEnd(), kind).toBeCloseTo(isReader ? 40 : 0)
          // The next time, it's the reader in any case.
          list.scrollBy(goal - list.position())
          await list.settle(true)
          expect(list.belowEnd(), kind).toBeCloseTo(40)
          list.append()
          await list.settle()
          expect(list.belowEnd(), kind).toBeCloseTo(80)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("lets a reader go back to where a smooth jump went", async () => {
    for (const kind of KINDS) {
      // Safari before 26.2 has no `scrollend`.
      for (const [part, scrollEnds] of [
        [1, true],
        [1, false],
        [0.5, false],
      ] as const) {
        vi.useFakeTimers({ toFake: ["Date"] })
        const list = createRenderedList({ kind })
        try {
          await list.settle()
          list.driver.scrollToIndex(500, { align: "start", behavior: "smooth" })
          const goal = 500 * 40 + (kind === "window" ? 100 : 0)
          list.glideTo(part)
          await list.settle(scrollEnds)
          if (part === 1 && !scrollEnds) vi.setSystemTime(Date.now() + 1100)
          list.driver.scrollToIndex(750, { align: "start" })
          await list.settle()
          // By now, no browser would go on with the smooth jump.
          if (part < 1) vi.setSystemTime(Date.now() + 1100)
          list.scrollBy(goal - list.position())
          await list.settle()
          expect(list.position(), `${kind}, ${part}, ${scrollEnds}`).toBe(goal)
        } finally {
          list.destroy()
          vi.useRealTimers()
        }
      }
    }
  })

  it("leaves a reader alone who stops a smooth jump just before the end of the list", async () => {
    for (const kind of KINDS) {
      const rowSize = (i: number) => (i >= 980 ? 60 : i >= 300 && i < 900 ? 20 : 40)
      const list = createRenderedList({ kind, measured: true, size: 40, rowSize })
      try {
        await list.settle()
        // Rows that are measured on the way move the end, but not on the second one.
        for (const parts of [[0.5, 1], [0.999]]) {
          list.driver.scrollToIndex(0, { align: "start" })
          await list.settle(true)
          list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
          for (const part of parts) {
            list.glideTo(part)
            await list.settle(part > 0.5)
          }
          expect(list.belowEnd(), kind).toBeCloseTo(parts.length > 1 ? 0 : 39, -1)
        }
      } finally {
        list.destroy()
      }
    }
  })

  it("leaves a reader alone who stops a smooth jump where the end of the list was long ago", async () => {
    for (const kind of ["container", "window"] as const) {
      const rowSize = (i: number) => (i >= 980 ? 110 : i >= 300 && i < 900 ? 20 : 40)
      const list = createRenderedList({ kind, measured: true, size: 40, rowSize })
      try {
        await list.settle()
        list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        list.glideTo(0.5)
        await list.settle()
        const formerEnd = (kind === "window" ? 100 : 0) + list.contentSize() - 400
        for (const part of [0.6, 0.98]) {
          list.glideTo(part)
          await list.settle()
        }
        list.scrollBy(formerEnd - list.position())
        await list.settle(true)
        expect(list.belowEnd(), kind).toBeGreaterThan(100)
      } finally {
        list.destroy()
      }
    }
  })

  it("leaves a reader alone who goes back to where the smooth jump before ended", async () => {
    for (const kind of ["container", "window"] as const) {
      const list = createRenderedList({ kind, measured: true })
      try {
        await list.settle()
        list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        list.glideTo(1)
        await list.settle(true)
        const position = list.position()
        list.append(100)
        await list.settle()
        list.driver.scrollToIndex(1099, { align: "end", behavior: "smooth" })
        list.glideTo(0.5)
        await list.settle()
        list.scrollBy(position - list.position())
        await list.settle(true)
        expect(list.position(), kind).toBe(position)
      } finally {
        list.destroy()
      }
    }
  })

  it("leaves a reader alone who scrolls past the row of a smooth jump to the end of the list", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, measured: true, size: 40, rowSize: 40 })
      try {
        await list.settle()
        list.driver.scrollToIndex(900, { align: "start", behavior: "smooth" })
        list.glideTo(0.5)
        await list.settle()
        list.scrollBy(1000 * 40)
        await list.settle(true)
        expect(list.belowEnd(), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("reads the CSS zoom again after an animation hid it", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, spacing: { gap: 8 }, zoom: 1.25 })
      try {
        // A dialog that grows from 80% makes its rows look as if nothing was zoomed.
        list.setScale(0.8)
        list.driver.measure()
        await list.settle()
        list.setScale(1)
        list.scrollBy(3000)
        await list.settle(true)
        list.scrollBy(3000)
        await list.settle()
        expect(list.gap(), kind).toBeCloseTo(8)
        expect(list.top(list.firstRow()), kind).toBeLessThan(48)
      } finally {
        list.destroy()
      }
    }
  })

  it("renders a row that a jump finds in a viewport that grew with the CSS zoom gone", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, zoom: 2, maxScrollSize: 20_000 })
      try {
        await list.settle()
        // Only the viewport of the window has more room for the list then.
        list.setZoom(1)
        if (kind !== "window") list.setViewport(800)
        list.driver.scrollToIndex(16)
        await list.flush()
        expect(list.driver.end, kind).toBeGreaterThan(16)
        expect(list.top(16), kind).toBeGreaterThan(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("doesn't look for a CSS zoom while the reader scrolls", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, measured: true, rowSize: (i) => 40 + (i % 3) })
      try {
        await list.settle()
        list.takeZoomReads()
        for (let i = 0; i < 10; i += 1) {
          list.scrollBy(60)
          await list.settle()
        }
        expect(list.takeZoomReads(), kind).toBe(0)
        list.scrollEnd()
        expect(list.takeZoomReads(), kind).toBe(1)
      } finally {
        list.destroy()
      }
    }
  })

  it("keeps the pin of a hidden list without scrolling the content around it", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, spacing: { gap: 8 }, anchor: "end" })
      try {
        await list.settle()
        list.setVisible(false)
        // Without the list, the content is shorter and the browser scrolls up.
        list.scrollBy(-1000)
        const position = list.position()
        // The resize can come before the scroll event.
        list.resize(250)
        await list.settle()
        list.append()
        await list.settle()
        expect(list.position(), kind).toBe(position)

        list.setVisible(true)
        list.resize(400)
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("keeps the place of a list that was measured while it was hidden", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, spacing: { gap: 8 } })
      try {
        await list.settle()
        list.driver.scrollToIndex(500, { align: "start" })
        await list.settle()
        // Other content keeps the page as tall as it was.
        list.setVisible(false)
        list.setScale(0)
        list.driver.measure()
        await list.settle()
        list.setVisible(true)
        list.setScale(1)
        list.invalidate()
        await list.settle()
        expect(list.top(500), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("ends a smooth jump at an end that came closer on the way", async () => {
    for (const kind of KINDS) {
      for (const anchor of ["start", "end"] as const) {
        const list = createRenderedList({ kind, anchor, maxScrollSize: 20_000 })
        try {
          await list.settle()
          list.driver.scrollToIndex(800, { align: "start" })
          await list.settle()
          list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
          list.scrollBy(100)
          await list.settle()
          list.resize(600)
          await list.settle()
          // Safari before 26.2 sends no `scrollend`.
          list.scrollBy(1e6)
          await list.settle()
          expect(list.belowEnd(), `${kind} ${anchor}`).toBeCloseTo(0)
          if (anchor === "end") {
            list.append()
            await list.settle()
            expect(list.belowEnd(), kind).toBeCloseTo(0)
          }
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("goes on to the end of the page when a taller window cuts a smooth jump short", async () => {
    let size = 40
    const list = createRenderedList({
      kind: "window",
      measured: true,
      rowSize: () => size,
      anchor: "end",
    })
    try {
      await list.settle()
      const end = list.position()
      list.driver.scrollToIndex(500, { align: "start" })
      await list.settle(true)
      list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      list.scrollBy(100)
      await list.settle()
      // WebKit on Linux moves the jump's target up with the taller window, before
      // a media query makes the rows taller.
      size = 44
      list.resize(600)
      await list.settle()
      list.scrollBy(end - 200 - list.position())
      await list.settle()
      list.scrollEnd()
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(0)
      list.append()
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(0)
    } finally {
      list.destroy()
    }
  })

  it("stays at its end when a smooth jump ends there before the list noticed", async () => {
    for (const kind of KINDS) {
      let changing = 40
      const list = createRenderedList({
        kind,
        measured: true,
        rowSize: (i) => (i === 988 ? changing : 40),
        spacing: { gap: 8 },
        anchor: "end",
      })
      try {
        await list.settle()
        const end = list.position()
        list.driver.scrollToIndex(500, { align: "start" })
        await list.settle()
        // A row above the last viewport shrinks, so the end is 4px closer.
        changing = 36
        list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        // The last scroll event comes just before that end and renders the rows.
        // The correction for the smaller row waits for `scrollend`.
        list.scrollBy(end - 4.4 - list.position())
        await list.settle()
        list.scrollBy(1)
        list.scrollEnd()
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
        list.append()
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("ignores the end of an earlier scroll when a smooth jump starts", async () => {
    for (const kind of KINDS) {
      for (const measured of [false, true]) {
        // WebKit on Linux reports it after the jump's first step.
        for (const firstStep of [0, 0.001]) {
          let above = 40
          const list = createRenderedList({
            kind,
            measured,
            rowSize: (i) => (i === 97 ? above : 40),
            // The scaled list has more rows than its scroller can hold.
            maxScrollSize: 20_000,
          })
          const name = `${kind} ${measured} ${firstStep}`
          try {
            await list.settle()
            list.driver.scrollToIndex(100, { align: "start" })
            await list.settle()
            list.driver.scrollToIndex(700, { align: "start", behavior: "smooth" })
            list.glideTo(firstStep)
            await list.settle()
            const from = list.position()
            list.scrollEnd()
            expect(list.driver.anchorRange(), name).toBeUndefined()
            // Correcting the position now would stop the jump.
            if (measured) {
              above = 52
              list.measureRow(97)
              await list.settle()
            }
            expect(list.position(), name).toBe(from)

            for (const part of [0.3, 0.8, 1]) {
              list.glideTo(part)
              await list.settle()
            }
            list.scrollEnd()
            await list.settle()
            expect(Math.abs(list.top(700)), name).toBeLessThan(1)
            expect(list.driver.anchorRange(), name).toBeDefined()
          } finally {
            list.destroy()
          }
        }
      }
    }
  })

  it("doesn't scroll again in the last frame of a smooth jump to its end", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, anchor: "end" })
      try {
        await list.settle()
        list.driver.scrollToIndex(500, { align: "start" })
        await list.settle(true)
        list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        list.scrollBy(1e6)
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
        list.takeScrolls()
        // Spacers can change the size of the list by a fraction of a pixel.
        list.driver.measure()
        await list.settle()
        expect(list.takeScrolls(), kind).toBe(0)
        list.scrollEnd()
        list.driver.measure()
        await list.settle()
        expect(list.takeScrolls(), kind).toBe(1)
      } finally {
        list.destroy()
      }
    }
  })

  it("ends a smooth jump at its row when rows on the way have other sizes", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({
        kind,
        measured: true,
        rowSize: (i) => (i === 499 ? 52 : 40),
      })
      try {
        await list.settle()
        list.driver.scrollToIndex(500, { align: "start", behavior: "smooth" })
        // The row before the target shows, and moves it.
        for (const part of [0.99, 1]) {
          list.glideTo(part)
          await list.settle()
        }
        list.scrollEnd()
        await list.settle()
        expect(list.top(500), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("ends a smooth jump at its row when the rows around it are far from their estimate", async () => {
    for (const kind of KINDS) {
      for (const [align, at] of [
        ["start", 0],
        ["center", 0.5],
        ["end", 1],
      ] as const) {
        // Every correction brings more of the small rows.
        const rowSize = (i: number) => (i < 600 ? 200 : 20 + (i % 3) * 4)
        const list = createRenderedList({ kind, measured: true, size: 200, rowSize })
        try {
          await list.settle()
          list.driver.scrollToIndex(700, { align, behavior: "smooth" })
          list.glideTo(0.5)
          await list.settle()
          // The scroll ends before its last rows are measured.
          list.glideTo(1)
          await list.settle(true)
          await list.settle()
          expect(list.top(700), `${kind} ${align}`).toBeCloseTo((400 - rowSize(700)) * at, 0)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("glides to the row of a smooth jump in a scaled list while rows on the way turn out taller", async () => {
    for (const [index, align] of [
      [999, "end"],
      [600, "start"],
    ] as const) {
      const list = createRenderedList({
        kind: "scaled",
        maxScrollSize: 20_000,
        measured: true,
        rowSize: (i) => (i < 100 ? 40 : 60),
      })
      try {
        await list.settle()
        list.driver.scrollToIndex(index, { align, behavior: "smooth" })
        for (let step = 1; step < 40; step += 1) {
          list.glideTo(step / 40)
          await list.settle()
        }
        // The list got much longer, but the last step is no leap. Its own rows turn
        // out taller, too, which moves the others by a few rows.
        list.glideTo(0.999)
        await list.settle()
        const last = align === "end" ? list.driver.end - 1 : list.firstRow()
        expect(Math.abs(last - index), `to ${index}`).toBeLessThanOrEqual(12)
        list.glideTo(1)
        await list.settle(true)
        await list.settle()
        expect(align === "end" ? list.belowEnd() : list.top(index), `to ${index}`).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("ends a smooth jump in a scaled list at its row when that is measured after the scroll", async () => {
    for (const [align, at] of [
      ["start", 0],
      ["center", 0.5],
      ["end", 1],
      // From above, the row shows at the end.
      ["nearest", 1],
    ] as const) {
      const list = createRenderedList({
        kind: "scaled",
        maxScrollSize: 20_000,
        measured: true,
        rowSize: (i) => (i < 100 ? 40 : 60),
      })
      try {
        await list.settle()
        list.driver.scrollToIndex(700, { align, behavior: "smooth" })
        // The rows on the way move the target already.
        for (const part of [0.3, 0.6, 0.9]) {
          list.glideTo(part)
          await list.settle()
        }
        list.glideTo(1)
        await list.settle(true)
        await list.settle()
        expect(list.top(700), align).toBeCloseTo((400 - 60) * at, 0)
      } finally {
        list.destroy()
      }
    }
  })

  it("ends a smooth jump to the end of a chat at the message that came in meanwhile", async () => {
    // Also where the scaled driver has nothing to scale, as in horizontal lists.
    for (const maxScrollSize of [20_000, 1e6]) {
      // The list ends further on, or, as its new rows are smaller, before the target.
      for (const size of [40, 36]) {
        const list = createRenderedList({
          kind: "scaled",
          maxScrollSize,
          measured: true,
          rowSize: (i) => (i < 1000 ? 40 : size),
          anchor: "end",
          everyRender: false,
        })
        try {
          await list.settle()
          list.driver.scrollToIndex(500, { align: "start" })
          await list.settle(true)
          list.append(20)
          await list.settle()
          list.driver.scrollToIndex(1019, { align: "end", behavior: "smooth" })
          list.append()
          for (const part of [0.5, 0.99, 1]) {
            list.glideTo(part)
            await list.settle(part === 1)
          }
          await list.settle()
          expect(list.belowEnd(), `${maxScrollSize} ${size}`).toBeCloseTo(0)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("forgets a smooth jump when an instant one replaces it", async () => {
    const list = createRenderedList({ kind: "scaled" })
    try {
      await list.settle()
      list.driver.scrollToIndex(600, { align: "start", behavior: "smooth" })
      list.glideTo(0.5)
      await list.settle()
      list.driver.scrollToIndex(300, { align: "start", behavior: "instant" })
      // The reader goes on right away, close to where the first jump went.
      list.scrollBy(300 * 40 + 1)
      await list.settle(true)
      expect(list.position()).toBe(600 * 40 + 1)
    } finally {
      list.destroy()
    }
  })

  it("goes on to the end when smaller rows stopped a smooth jump shortly before it", async () => {
    const list = createRenderedList({
      kind: "scaled",
      maxScrollSize: 20_000,
      measured: true,
      rowSize: (i) => (i < 980 ? 40 : 34),
    })
    try {
      await list.settle()
      list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      list.glideTo(0.5)
      await list.settle()
      const target = 20_000 - 400
      // The last rows render, and the list is shorter until they are measured.
      list.glideTo(1)
      await list.settle()
      expect(list.position()).toBeLessThan(target - 10)
      list.scrollEnd()
      await list.settle()
      expect(list.position()).toBe(target)
      expect(list.belowEnd()).toBeCloseTo(0)
    } finally {
      list.destroy()
    }
  })

  it("lets go of a smooth jump that the reader stopped, without a scrollend", async () => {
    for (const measured of [false, true]) {
      const list = createRenderedList({
        kind: "scaled",
        maxScrollSize: 20_000,
        measured,
        rowSize: (i) => (measured && i >= 100 ? 60 : 40),
      })
      try {
        await list.settle()
        list.driver.scrollToIndex(900, { align: "start", behavior: "smooth" })
        for (let step = 1; step <= 20; step += 1) {
          list.glideTo(step / 50)
          await list.settle()
        }
        list.scrollBy(-100)
        await list.settle()
        const row = list.firstRow() + 2
        const top = list.top(row)
        // Rows follow the reader right away, also in the direction of the jump.
        for (let i = 0; i < 3; i += 1) {
          list.scrollBy(20)
          await list.settle()
        }
        expect(list.top(row)).toBeCloseTo(top - 60)
      } finally {
        list.destroy()
      }
    }
  })

  it("stays at the rows where the reader stopped a smooth jump over rows of different sizes", async () => {
    const list = createRenderedList({
      kind: "scaled",
      maxScrollSize: 20_000,
      measured: true,
      rowSize: (i) => (i % 5 === 0 ? 300 : 75),
    })
    try {
      await list.settle()
      list.driver.scrollToIndex(900, { align: "start", behavior: "smooth" })
      for (let step = 1; step <= 20; step += 1) {
        list.glideTo(step / 50)
        await list.settle()
      }
      // All rows here are measured, and the position includes that.
      list.glideTo(0.401)
      await list.settle()
      list.scrollBy(-10)
      await list.settle()
      const row = list.firstRow() + 1
      const top = list.top(row)
      list.scrollEnd()
      await list.settle()
      expect(list.top(row)).toBeCloseTo(top)
    } finally {
      list.destroy()
    }
  })

  it("stays at its end when the viewport grows before the new rows are measured", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({
        kind,
        measured: true,
        rowSize: (i) => (i < 1000 ? 40 : 30),
        anchor: "end",
        everyRender: false,
      })
      try {
        await list.settle()
        // The content ends before the list expects it, and the browser moves the
        // reader up to that end.
        list.append(10)
        await list.flush()
        list.resize(600)
        // Before the scroll event for that.
        list.append()
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("goes to its end when the reader scrolls down after the content below it grew", async () => {
    for (const kind of KINDS) {
      let last = 40
      const list = createRenderedList({
        kind,
        rowSize: (i) => (i === 999 ? last : 40),
        anchor: "end",
        everyRender: false,
      })
      try {
        await list.settle()
        // Nothing tells the list.
        last = 140
        list.scrollBy(10)
        await list.settle()
        // On the page, the end is where the list expects it.
        expect(list.belowEnd(), kind).toBeCloseTo(kind === "window" ? 90 : 0)
      } finally {
        list.destroy()
      }
    }
  })

  it("follows its end from the moment a smooth jump arrives", async () => {
    for (const kind of KINDS) {
      let last = 40
      const list = createRenderedList({
        kind,
        measured: true,
        rowSize: (i) => (i === 999 ? last : i > 900 ? 36 : 40),
        anchor: "end",
        everyRender: false,
      })
      try {
        await list.settle()
        list.driver.scrollToIndex(500, { align: "start" })
        await list.settle(true)
        list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        list.scrollBy(1e6)
        await list.settle()
        // Before the `scrollend`, also when the last row grows.
        expect(list.belowEnd(), kind).toBeCloseTo(0)
        last = 70
        list.measureRow(999)
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("stays at its end when rows shorten the list for a moment at the end of a smooth jump", async () => {
    let last = 40
    const list = createRenderedList({
      kind: "scaled",
      measured: true,
      rowSize: (i) => (i > 900 ? last : 40),
      anchor: "end",
      maxScrollSize: 20_000,
    })
    try {
      await list.settle()
      list.driver.scrollToIndex(500, { align: "start" })
      await list.settle(true)
      list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      // The last rows are smaller than before, so the browser stops here. The list
      // is as long as it was once they are measured.
      last = 36
      list.glideTo(0.998)
      await list.settle()
      list.scrollEnd()
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(0)
    } finally {
      list.destroy()
    }
  })

  it("doesn't scroll after it was destroyed", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({ kind, spacing: { after: 8 } })
      try {
        // The first render, before the driver reads the spacing of its rows.
        await Promise.resolve()
        list.driver.destroy()
        list.scrollBy(800)
        await list.flush()
        expect(list.takeScrolls(), kind).toBe(0)
        expect(list.position(), kind).toBe(800)
      } finally {
        list.destroy()
      }
    }
  })

  it("keeps the row a jump went to in view when there is space below the list", async () => {
    for (const kind of ["container", "scaled"] as const) {
      for (const maxScrollSize of [undefined, 20_000]) {
        for (const [padding, rowSize, row, align, top, follows] of [
          // The whole row just fits above the space.
          [360, 40, 999, "end", 0, true],
          [361, 40, 999, "end", 360, false],
          [399, 40, 999, "end", 360, false],
          // Not the last row, but as far as the list goes.
          [8, 40, 990, "start", 0, false],
          [300, 40, 990, "start", 0, false],
          [8, 40, 995, "center", 192, true],
          // The row is taller than the viewport.
          [200, 500, 999, "end", -300, true],
          [201, 500, 999, "end", -100, false],
        ] as const) {
          for (const behavior of ["instant", "smooth"] as const) {
            const list = createRenderedList({
              kind,
              maxScrollSize,
              spacing: { padding },
              size: rowSize,
              rowSize,
              anchor: "end",
            })
            const name = `${kind} ${maxScrollSize} ${padding}px, row ${row} ${align} ${behavior}`
            try {
              await list.settle()
              list.driver.scrollToIndex(900, { align: "start" })
              await list.settle()
              list.driver.scrollToIndex(row, { align, behavior })
              list.glideTo(1)
              await list.settle(true)
              expect(list.top(row), name).toBeCloseTo(top)
              list.append()
              await list.settle(true)
              expect(list.belowEnd(), name).toBeCloseTo(follows ? -padding : rowSize)
            } finally {
              list.destroy()
            }
          }
        }
      }
    }
  })

  it("keeps rows in place when their spacing changes at the end of a scroll", async () => {
    for (const kind of KINDS) {
      // A window reports its size before the scroll ends, other elements after.
      for (const isPainted of kind === "window" ? [true] : [true, false]) {
        const list = createRenderedList({ kind, spacing: { gap: 8 }, maxScrollSize: 20_000 })
        try {
          await list.settle()
          list.driver.scrollToIndex(500, { align: "start" })
          await list.settle(true)
          const before = list.top(500)
          list.css.gap = 18
          const painted = list.top(500)
          expect(painted, kind).not.toBeCloseTo(before)
          if (!isPainted) list.setWidth(480)
          list.scrollEnd()
          await list.settle()
          expect(list.gap(), kind).toBe(18)
          expect(list.top(500), `${kind} ${isPainted}`).toBeCloseTo(isPainted ? painted : before)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("leaves a reader below a window list alone when the window shrinks", async () => {
    for (const spacing of [{}, { gap: 8 }]) {
      const list = createRenderedList({ kind: "window", spacing, anchor: "end", footer: 300 })
      try {
        await list.settle()
        expect(list.belowEnd()).toBeCloseTo(0)
        list.scrollBy(10)
        await list.settle()
        const position = list.position()
        list.resize(210)
        await list.settle()
        expect(list.position()).toBe(position)
        // Nor when it renders again on the way through the content below it.
        list.resize(400)
        await list.settle()
        for (let px = 50; px < 290; px += 50) {
          list.scrollBy(50)
          await list.settle()
          expect(list.position()).toBe(position + px)
        }
        list.append()
        await list.settle()
        expect(list.position()).toBe(position + 250)
      } finally {
        list.destroy()
      }
    }
  })

  it("keeps a reader at the bottom of the page there when the window changes", async () => {
    // A body margin, and a real footer. The browser moves the reader up before
    // it reports a taller window.
    for (const footer of [8, 300]) {
      const list = createRenderedList({ kind: "window", anchor: "end", footer })
      try {
        await list.settle()
        list.scrollBy(1000)
        await list.settle()
        for (const height of [210, 610, 400]) {
          list.resize(height)
          await list.settle()
          expect(list.belowEnd(), `${footer}px below, ${height}px high`).toBeCloseTo(-footer)
        }
        // They scrolled up just before the window changed.
        list.scrollBy(-50)
        const position = list.position()
        list.resize(210)
        await list.settle()
        expect(list.position(), `${footer}px below`).toBe(position)
      } finally {
        list.destroy()
      }
    }
  })

  it("keeps following at the bottom of the page when content below the list grows", async () => {
    const list = createRenderedList({ kind: "window", anchor: "end", footer: 300 })
    try {
      await list.settle()
      list.scrollBy(1000)
      await list.settle()
      // Without a scroll, the reader is still where they followed the list.
      list.setFooter(400)
      list.scrollEnd()
      list.append()
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(-300)
      // They can read on, and aren't at the bottom of the page then.
      for (const below of [-330, -360]) {
        list.scrollBy(30)
        await list.settle()
        expect(list.belowEnd()).toBeCloseTo(below)
      }
      // Back at the end of the list, they follow that again.
      list.scrollBy(1000)
      await list.settle()
      list.scrollBy(-400)
      await list.settle()
      list.append()
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(0)
    } finally {
      list.destroy()
    }
  })

  it("follows a window chat with a little space below it", async () => {
    // The default body margin.
    const list = createRenderedList({ kind: "window", anchor: "end", footer: 8 })
    try {
      await list.settle()
      list.scrollBy(1000)
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(-8)
      list.append()
      await list.settle()
      expect(list.belowEnd()).toBeCloseTo(-8)
    } finally {
      list.destroy()
    }
  })

  it("keeps following when the end moves away while the list scrolls there", async () => {
    // The last of 20 new rows are smaller than their estimate, so the scroll
    // ends early and shows more rows. Those are larger and push the end down.
    for (const kind of KINDS) {
      for (const [large, small] of [
        [44, 25],
        [60, 30],
        [90, 20],
        [90, 30],
      ] as const) {
        for (let last = 2; last < 20; last += 1) {
          const list = createRenderedList({
            kind,
            measured: true,
            rowSize: (i) => (i < 1000 ? 40 : i < 1020 - last ? large : small),
            spacing: { gap: 8 },
            anchor: "end",
            everyRender: false,
          })
          try {
            await list.settle(true)
            list.append(20)
            // Every correction takes a frame.
            await list.settle(true)
            await list.settle(true)
            const name = `${kind}, ${20 - last} rows of ${large}px and ${last} of ${small}px`
            expect(list.belowEnd(), name).toBeCloseTo(0)
          } finally {
            list.destroy()
          }
        }
      }
    }
  })

  it("keeps following a chat that grows past the viewport", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({
        kind,
        measured: true,
        size: 72,
        rowSize: 24,
        anchor: "end",
        count: 3,
      })
      try {
        await list.settle()
        for (let i = 0; i < 25; i += 1) {
          list.append()
          await list.settle()
          expect(list.belowEnd(), `${kind}, ${i} added`).toBeLessThanOrEqual(0)
        }
        expect(list.belowEnd(), kind).toBeCloseTo(0)
      } finally {
        list.destroy()
      }
    }
  })

  it("starts at the end and follows new rows that are smaller than their estimate", async () => {
    for (const kind of KINDS) {
      const list = createRenderedList({
        kind,
        measured: true,
        size: 72,
        rowSize: 24,
        anchor: "end",
      })
      try {
        await list.settle()
        expect(list.belowEnd(), kind).toBeCloseTo(0)
        for (let i = 0; i < 5; i += 1) {
          list.append()
          await list.settle()
          expect(list.belowEnd(), kind).toBeCloseTo(0)
        }
      } finally {
        list.destroy()
      }
    }
  })

  it("doesn't render forever when a scaled list starts at its end", async () => {
    for (const [size, rowSize] of [
      [72, 24],
      [40, 72],
    ]) {
      const list = createRenderedList({
        kind: "scaled",
        measured: true,
        size,
        rowSize,
        anchor: "end",
        maxScrollSize: 9000,
      })
      try {
        await list.settle()
        expect(list.renders()).toBeLessThan(20)
        expect(list.belowEnd()).toBeCloseTo(0)
        list.hide()
        await list.settle()
        expect(list.renders()).toBeLessThan(40)
      } finally {
        list.destroy()
      }
    }
  })

  it("measures no spacing while the rows are too far away to read", async () => {
    for (const kind of KINDS) {
      for (const spacing of [{}, { after: 8 }]) {
        const list = createRenderedList({
          kind,
          measured: true,
          spacing,
          size: 72,
          rowSize: 25,
          anchor: "end",
          count: 400_000,
        })
        try {
          await list.flush()
          // Before the first paint, and without guessing on the way.
          expect(list.renders(), kind).toBeLessThan(10)
          expect(list.gap(), kind).toBeCloseTo(spacing.after ?? 0)
          await list.settle()
          expect(list.renders(), kind).toBeLessThan(20)
        } finally {
          list.destroy()
        }
      }
    }
  })

  it("reads the space next to a spacer only from rows it can read exactly", async () => {
    for (const kind of KINDS) {
      // Far away, positions round to 2px. Rows 48px apart still show their 7px,
      // but a spacer of 41px between them doesn't.
      const spacing = { after: 7 }
      const rowSize = 41
      const count = 400_000
      const list = createRenderedList({
        kind,
        spacing,
        size: rowSize,
        rowSize,
        anchor: "end",
        count,
        maxScrollSize: 1e8,
      })
      try {
        await list.settle()
        expect(list.gap(), kind).toBe(7)
        // Row 200,000 is kept, so there is a spacer before and after it.
        const sizes = list.driver
          .segments([200_000])
          .flatMap((segment) => (segment.kind === "spacer" ? segment.size : []))
        expect(sizes, kind).toEqual([200_000 * 48, (list.driver.start - 200_001) * 48])
      } finally {
        list.destroy()
      }
    }
  })

  it("doesn't render forever when a scroll to the end of a scaled list lands short", async () => {
    for (const measured of [false, true]) {
      const list = createRenderedList({
        kind: "scaled",
        measured,
        size: 120,
        rowSize: 120,
        anchor: "end",
        maxScrollSize: 200_000,
        landsShort: 1,
      })
      try {
        await list.settle()
        // From 120,000px, which scroll 1:1, to more than the scroller holds.
        list.append(1000)
        await list.settle()
        expect(list.renders()).toBeLessThan(20)
        expect(Math.abs(list.belowEnd())).toBeLessThanOrEqual(1)
      } finally {
        list.destroy()
      }
    }
  })
})
