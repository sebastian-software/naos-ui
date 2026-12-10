// @vitest-environment happy-dom
import { expect, it } from "vitest"

import { createDataOptionView } from "./data-options.js"

it("keeps the active data option mounted when its row leaves the virtual window", async () => {
  const list = document.createElement("div")
  document.body.append(list)
  Object.defineProperty(list, "clientHeight", { configurable: true, value: 240 })
  const view = createDataOptionView({
    list,
    getOptionId: (value) => `option-${value}`,
    getHighlightedValue: () => "0",
    getState: (item) => ({ blocked: false, checked: false, highlighted: item.value === "0" }),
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
    const original = view.syncStates()
    expect(original?.id).toBe("option-0")

    list.scrollTop = 3600
    list.dispatchEvent(new Event("scroll"))
    await Promise.resolve()

    expect(list.querySelector("#option-100")).not.toBeNull()
    expect(list.querySelectorAll('[role="option"]').length).toBeLessThan(30)
    expect(list.querySelector("#option-0")).toBe(original)
    expect(view.syncStates()).toBe(original)
  } finally {
    view.destroy()
    list.remove()
  }
})
