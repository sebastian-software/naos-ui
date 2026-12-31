// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it, vi } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/dropdown.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/tooltip.mjs"

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function trackMutationObservers() {
  const NativeObserver = globalThis.MutationObserver
  const counts = { constructed: 0, observed: 0, disconnected: 0 }
  globalThis.MutationObserver = class extends NativeObserver {
    constructor(callback: MutationCallback) {
      super(callback)
      counts.constructed += 1
    }
    override observe(target: Node, options?: MutationObserverInit) {
      counts.observed += 1
      super.observe(target, options)
    }
    override disconnect() {
      counts.disconnected += 1
      super.disconnect()
    }
  } as typeof MutationObserver
  return {
    counts,
    restore() {
      globalThis.MutationObserver = NativeObserver
    },
  }
}

describe("menu observers ignore unrelated descendant mutations (#542)", () => {
  it("naos-menu ignores descendant badge updates without rebuilding item bindings", async () => {
    const menu = document.createElement("naos-menu") as HTMLElement & { open: boolean }
    menu.innerHTML = `
      <button slot="trigger">Inbox <span id="trigger-badge">1</span></button>
      <naos-menu-item value="one">One <span id="item-badge">1</span></naos-menu-item>
      <naos-menu-item value="two">Two</naos-menu-item>`
    const component = await mount(menu)
    menu.open = true
    await flush()

    const querySpy = vi.spyOn(menu, "querySelectorAll")
    const triggerBadge = menu.querySelector("#trigger-badge")!
    const itemBadge = menu.querySelector("#item-badge")!

    triggerBadge.textContent = "2"
    itemBadge.textContent = "9"
    const extra = document.createElement("em")
    extra.textContent = "new"
    itemBadge.append(extra)
    await flush()

    expect(querySpy).not.toHaveBeenCalled()

    // Adding an actual menu item still refreshes bindings.
    const third = document.createElement("naos-menu-item")
    third.setAttribute("value", "three")
    third.textContent = "Three"
    menu.append(third)
    await flush()

    expect(querySpy).toHaveBeenCalled()
    expect(third.getAttribute("role")).toBe("menuitem")
    component.unmount()
  })
})

describe("menus keep persistent observers and listeners (#542)", () => {
  it.each(["naos-menu", "naos-context-menu"])(
    "%s doesn't recreate observers or re-attach listeners while its highlight moves",
    async (tag) => {
      const tracker = trackMutationObservers()
      try {
        const menu = document.createElement(tag) as HTMLElement & { open: boolean }
        menu.innerHTML = `
          <naos-menu-item value="one">One</naos-menu-item>
          <naos-menu-item value="two">Two</naos-menu-item>
          <naos-menu-item value="three">Three</naos-menu-item>`
        const component = await mount(menu)
        menu.open = true
        await flush()

        const items = Array.from(menu.querySelectorAll<HTMLElement>("naos-menu-item"))
        const content = component.queryPart<HTMLElement>("content")!
        const arrowDown = async () => {
          content.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
          await flush()
        }
        // The first highlight starts the listbox controller; later moves must not.
        await arrowDown()
        const trigger = component.queryPart<HTMLElement>("trigger")!
        const spies = [menu, trigger, content, ...items].flatMap((target) => [
          vi.spyOn(target, "addEventListener"),
          vi.spyOn(target, "removeEventListener"),
        ])
        const { constructed, observed, disconnected } = tracker.counts

        const highlighted: Array<string | null | undefined> = []
        for (let step = 0; step < 6; step += 1) {
          await arrowDown()
          highlighted.push(menu.querySelector("[data-highlighted]")?.getAttribute("value"))
        }
        expect(new Set(highlighted)).toEqual(new Set(["one", "two", "three"]))

        expect(tracker.counts).toMatchObject({ constructed, observed, disconnected })
        for (const spy of spies) expect(spy).not.toHaveBeenCalled()

        vi.restoreAllMocks()
        component.unmount()
        expect(tracker.counts.disconnected).toBeGreaterThan(disconnected)
      } finally {
        tracker.restore()
      }
    },
  )

  it("a closed dropdown, tooltip and hover card allocate no MutationObserver", async () => {
    const tracker = trackMutationObservers()
    try {
      for (const tag of ["naos-dropdown", "naos-tooltip", "naos-hover-card"]) await mount(tag)
      expect(tracker.counts.constructed).toBe(0)
    } finally {
      tracker.restore()
    }
  })
})
