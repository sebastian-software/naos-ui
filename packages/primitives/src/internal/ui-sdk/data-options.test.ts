// @vitest-environment happy-dom
import { beforeAll, expect, it } from "vitest"

import { createDataOptionView, loadVirtualModule } from "./data-options.js"

// The view loads @naos-ui/virtual on demand (#455). Load it up front so the
// first virtual render is synchronous.
beforeAll(async () => {
  await loadVirtualModule()
})

it.each([
  ["enabled", false],
  // A disabled list keeps its highlight, so the row is still there on re-enable.
  ["disabled", true],
])(
  "keeps the active data option mounted when its row leaves the virtual window (%s)",
  async (_, blocked) => {
    const list = document.createElement("div")
    list.style.overflowY = "auto"
    document.body.append(list)
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 240 })
    let scrollTop = 0
    Object.defineProperty(list, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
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
      const rows = list.querySelector<HTMLElement>("[data-naos-data-list]")
      if (!rows) throw new Error("Missing data list container.")
      rows.getBoundingClientRect = () => new DOMRect(0, -scrollTop, 0, 0)
      list.scrollTop = 3600
      list.dispatchEvent(new Event("scroll"))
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
