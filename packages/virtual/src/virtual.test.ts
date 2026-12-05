import { describe, expect, it, vi } from "vitest"
import {
  computeVirtualSegments,
  containerDriver,
  fixedLayout,
  resolveFocusedChild,
  resolveScroller,
  syncSpacer,
  watchPinnedFocusOut,
} from "./index.js"

describe("fixedLayout", () => {
  it("validates constructor parameters", () => {
    expect(() => fixedLayout(0)).toThrow(RangeError)
    expect(() => fixedLayout(-10)).toThrow(RangeError)
    expect(() => fixedLayout(Number.NaN)).toThrow(RangeError)
    expect(() => fixedLayout(32, { gap: -1 })).toThrow(RangeError)
    expect(() => fixedLayout(32, { padding: [-2, 0] })).toThrow(RangeError)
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

  it("accounts for gap and padding precisely at boundaries", () => {
    const layout = fixedLayout(32, { gap: 8, padding: [10, 20] })
    layout.setLength(3)
    // Item 0: [10, 42), gap: [42, 50), Item 1: [50, 82), gap: [82, 90), Item 2: [90, 122), padEnd: [122, 142)
    expect(layout.offset(0)).toBe(10)
    expect(layout.offset(1)).toBe(50)
    expect(layout.offset(2)).toBe(90)
    expect(layout.total()).toBe(142)

    expect(layout.range(0, 10)).toEqual([0, 0])
    expect(layout.range(0, 11)).toEqual([0, 1])
    expect(layout.range(41, 50)).toEqual([0, 1])
    expect(layout.range(42, 50)).toEqual([1, 1])
    expect(layout.range(42, 51)).toEqual([1, 2])
    expect(layout.range(50, 90)).toEqual([1, 2])
    expect(layout.range(50, 91)).toEqual([1, 3])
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
      const padStart = nextInt(20)
      const padEnd = nextInt(20)
      const length = nextInt(400)
      const layout = fixedLayout(size, { gap, padding: [padStart, padEnd] })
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

function createFakeElement(
  tagName: string,
  options: {
    clientHeight?: number
    scrollTop?: number
    top?: number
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
    scrollTop: options.scrollTop ?? 0,
    style: {} as CSSStyleDeclaration,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value)
    },
    getBoundingClientRect: () => ({ top: options.top ?? 0 }) as DOMRect,
    scrollTo: ({ top }: { top?: number; behavior?: ScrollBehavior }) => {
      if (typeof top === "number") el.scrollTop = top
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
  }
  return el
}

type FakeElement = {
  nodeType: number
  tagName: string
  parentNode: FakeElement | { nodeType: number; host: FakeElement } | null
  parentElement: FakeElement | null
  clientHeight: number
  scrollTop: number
  style: CSSStyleDeclaration
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  getBoundingClientRect(): DOMRect
  scrollTo(options: { top?: number; behavior?: ScrollBehavior }): void
  addEventListener(type: string, fn: FakeEventListener, options?: AddEventListenerOptions): void
  removeEventListener(type: string, fn: FakeEventListener): void
  dispatch(type: string, event?: Partial<Event>): void
  listenerCount(type: string): number
  contains(other: unknown): boolean
  getRootNode(): { activeElement: FakeElement | null }
}

describe("containerDriver & DOM helpers", () => {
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

  it("downgrades smooth scrollToIndex to auto when prefers-reduced-motion matches", () => {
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
      expect(scrollCalls).toEqual([{ top: 3200, behavior: "auto" }])
      driver.destroy()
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

    try {
      const tbodySpacer = syncSpacer({ tagName: "TBODY" } as Element, undefined, 640)
      expect(tbodySpacer.tagName).toBe("TR")
      expect((tbodySpacer.firstElementChild as HTMLElement).style.height).toBe("640px")

      const ulSpacer = syncSpacer({ tagName: "UL" } as Element, undefined, 320)
      expect(ulSpacer.tagName).toBe("LI")
      expect(ulSpacer.style.blockSize).toBe("320px")

      const divSpacer = syncSpacer({ tagName: "DIV" } as Element, undefined, 160)
      expect(divSpacer.tagName).toBe("DIV")
      expect(divSpacer.style.blockSize).toBe("160px")
    } finally {
      globalThis.document = prevDocument
    }
  })
})
