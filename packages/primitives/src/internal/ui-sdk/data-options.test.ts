// @vitest-environment happy-dom
import { beforeAll, expect, it, vi } from "vitest"

import {
  createDataOptionView,
  indexCollectionItems,
  loadVirtualModule,
  type NaosCollectionItem,
} from "./data-options.js"

// The view loads @naos-ui/virtual on demand (#455). Load it up front so the
// first virtual render is synchronous.
beforeAll(async () => {
  await loadVirtualModule()
})

function createScrollList(clientHeight = 240) {
  const list = document.createElement("div")
  list.style.overflowY = "auto"
  document.body.append(list)
  Object.defineProperty(list, "clientHeight", { configurable: true, value: clientHeight })
  let scrollTop = 0
  Object.defineProperty(list, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  return {
    list,
    scrollTo(top: number) {
      const rows = list.querySelector<HTMLElement>("[data-naos-data-list]")
      if (!rows) throw new Error("Missing data list container.")
      rows.getBoundingClientRect = () => new DOMRect(0, -scrollTop, 0, 0)
      list.scrollTop = top
      list.dispatchEvent(new Event("scroll"))
    },
  }
}

it.each([
  ["enabled", false],
  // A disabled list keeps its highlight, so the row is still there on re-enable.
  ["disabled", true],
])(
  "keeps the active data option mounted when its row leaves the virtual window (%s)",
  async (_, blocked) => {
    const { list, scrollTo } = createScrollList(240)
    const view = createDataOptionView({
      list,
      getOptionId: (value) => `option-${value}`,
      getHighlightedValue: () => "0",
      getState: (item) => ({
        blocked,
        checked: false,
        highlighted: !blocked && item.value === "0",
      }),
      onNearEnd: () => {},
    })
    try {
      view.update({
        items: Array.from({ length: 5000 }, (_, index) => ({
          value: String(index),
          label: `Option ${index}`,
        })),
        virtual: { size: 36, overscan: 2 },
      })
      const original = list.querySelector("#option-0")
      expect(original).not.toBeNull()
      expect(view.syncStates()).toBe(blocked ? undefined : original)

      // happy-dom has no layout: move the rows up with the scroll offset, as a
      // browser would, so the driver sees the list scrolled by 3600px.
      scrollTo(3600)
      await Promise.resolve()

      expect(list.querySelector("#option-100")).not.toBeNull()
      expect(list.querySelectorAll('[role="option"]').length).toBeLessThan(30)
      expect(list.querySelector("#option-0")).toBe(original)
      expect(view.syncStates()).toBe(blocked ? undefined : original)
    } finally {
      view.destroy()
      list.remove()
    }
  },
)

it("mutates only the 2 affected rows on highlight move and skips full-window re-renders for visible scrollToIndex", () => {
  const { list } = createScrollList(240)
  const items: NaosCollectionItem[] = Array.from({ length: 500 }, (_, i) => ({
    value: `v-${i}`,
    label: `Option ${i}`,
  }))
  const indices = indexCollectionItems(items)
  let highlighted: string | null = "v-0"
  const getState = vi.fn((item: NaosCollectionItem) => ({
    blocked: false,
    checked: false,
    highlighted: highlighted === item.value,
  }))
  const view = createDataOptionView({
    list,
    getOptionId: (value) => `opt-${value}`,
    getHighlightedValue: () => highlighted,
    getState,
    onNearEnd: () => {},
  })

  try {
    view.update({ items, indices, virtual: { size: 36, overscan: 2 } })
    // Prime lastStateKey = 0 on first sync.
    expect(view.syncStates(0)).toBe(list.querySelector("#opt-v-0"))
    getState.mockClear()

    const records: MutationRecord[] = []
    const observer = new MutationObserver((changes) => records.push(...changes))
    observer.observe(list, { attributes: true, childList: true, subtree: true })

    highlighted = "v-1"
    const active = view.syncStates(0)
    // Target row v-1 is already mounted and visible: scrollToIndex must not re-render.
    expect(view.scrollToIndex(1)).toBe(false)
    records.push(...observer.takeRecords())
    observer.disconnect()

    expect(active).toBe(list.querySelector("#opt-v-1"))
    // O(1): only prev (v-0) and next (v-1) had getState called and attributes mutated.
    expect(getState).toHaveBeenCalledTimes(2)
    const touched = new Set(records.map((r) => r.target))
    expect(touched).toEqual(
      new Set([list.querySelector("#opt-v-0"), list.querySelector("#opt-v-1")]),
    )
    expect(list.querySelector("#opt-v-0")?.hasAttribute("data-highlighted")).toBe(false)
    expect(list.querySelector("#opt-v-1")?.hasAttribute("data-highlighted")).toBe(true)
  } finally {
    view.destroy()
    list.remove()
  }
})

it("recycles detached default-row DOM nodes across scrolls and resets attributes and descriptions cleanly", async () => {
  const { list, scrollTo } = createScrollList(216)
  const items: NaosCollectionItem[] = Array.from({ length: 1000 }, (_, i) => ({
    value: `row-${i}`,
    label: `Label ${i}`,
    description: i % 2 === 0 ? `Desc ${i}` : undefined,
    disabled: i % 5 === 0,
  }))
  const indices = indexCollectionItems(items)
  let highlighted: string | null = "row-1"
  const view = createDataOptionView({
    list,
    getOptionId: (value) => `id-${value}`,
    getHighlightedValue: () => highlighted,
    getState: (item) => ({
      blocked: !!item.disabled,
      checked: item.value === "row-2",
      highlighted: !item.disabled && highlighted === item.value,
    }),
    onNearEnd: () => {},
  })

  try {
    view.update({ items, indices, virtual: { size: 36, overscan: 2 } })
    const pinnedRow = list.querySelector<HTMLDivElement>("#id-row-1")!
    expect(pinnedRow).not.toBeNull()

    // Scroll through two disjoint middle windows so the free-list reaches full window size.
    scrollTo(3600)
    await Promise.resolve()
    scrollTo(7200)
    await Promise.resolve()

    const createSpy = vi.spyOn(document, "createElement")
    const priorWindowNodes = new Set(list.querySelectorAll<HTMLDivElement>('[role="option"]'))

    // Steady-state scroll to a disjoint window pops from the free-list with zero new option divs.
    scrollTo(10800)
    await Promise.resolve()

    const createdDivs = createSpy.mock.calls.filter(([tag]) => tag.toLowerCase() === "div")
    expect(createdDivs.length).toBe(0)
    createSpy.mockRestore()

    // Pinned highlighted row kept its exact DOM node identity.
    expect(list.querySelector("#id-row-1")).toBe(pinnedRow)
    expect(pinnedRow.hasAttribute("data-highlighted")).toBe(true)

    // Verify recycled rows have exact ARIA, attributes, labels, and optional descriptions.
    const row300 = list.querySelector<HTMLElement>('[data-value="row-300"]')!
    const row301 = list.querySelector<HTMLElement>('[data-value="row-301"]')!
    expect(row300).not.toBeNull()
    expect(row301).not.toBeNull()
    expect(row300.id).toBe("id-row-300")
    expect(row300.getAttribute("aria-posinset")).toBe("301")
    expect(row300.getAttribute("aria-setsize")).toBe("1000")
    expect(row300.getAttribute("aria-disabled")).toBe("true")
    expect(row300.getAttribute("aria-selected")).toBe("false")
    expect(row300.hasAttribute("data-highlighted")).toBe(false)
    expect(row300.querySelector('[part="option-label"]')?.textContent).toBe("Label 300")
    expect(row300.querySelector('[part="option-description"]')?.textContent).toBe("Desc 300")

    expect(row301.id).toBe("id-row-301")
    expect(row301.getAttribute("aria-posinset")).toBe("302")
    expect(row301.hasAttribute("aria-disabled")).toBe(false)
    expect(row301.hasAttribute("data-disabled")).toBe(false)
    expect(row301.querySelector('[part="option-label"]')?.textContent).toBe("Label 301")
    expect(row301.querySelector('[part="option-description"]')).toBeNull()

    expect(priorWindowNodes.size).toBeGreaterThan(0)
  } finally {
    view.destroy()
    list.remove()
  }
})

it("updates loading/status metadata without re-rendering rows when items reference is unchanged", () => {
  const { list } = createScrollList(216)
  const items: NaosCollectionItem[] = Array.from({ length: 50 }, (_, i) => ({
    value: `item-${i}`,
    label: `Item ${i}`,
  }))
  const indices = indexCollectionItems(items)
  const getState = vi.fn(() => ({ blocked: false, checked: false, highlighted: false }))
  const renderItem = vi.fn((item: NaosCollectionItem) => {
    const span = document.createElement("span")
    span.textContent = item.label
    return span
  })
  const view = createDataOptionView({
    list,
    getOptionId: (value) => `opt-${value}`,
    getHighlightedValue: () => null,
    getState,
    onNearEnd: () => {},
  })

  try {
    view.update({ items, indices, virtual: { size: 36, overscan: 2 }, renderItem, loading: false })
    getState.mockClear()
    renderItem.mockClear()

    // Metadata-only updates should touch status/aria-busy only and never re-render rows.
    view.update({
      items,
      indices,
      virtual: { size: 36, overscan: 2 },
      renderItem,
      loading: true,
      loadingText: "Fetching…",
    })
    expect(list.getAttribute("aria-busy")).toBe("true")
    expect(list.querySelector('[part="status"]')?.textContent).toBe("Fetching…")
    expect(getState).not.toHaveBeenCalled()
    expect(renderItem).not.toHaveBeenCalled()
  } finally {
    view.destroy()
    list.remove()
  }
})
