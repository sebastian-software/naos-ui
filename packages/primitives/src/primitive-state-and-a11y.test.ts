// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/dropdown.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/popover.mjs"
import "../dist/tooltip.mjs"

afterEach(() => {
  document.body.replaceChildren()
})

/** Waits for the `setTimeout(0)` a component schedules after a press. */
function nextTask() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** An outside press the way a browser runs it: `pointerdown`, then focus moves. */
async function pressOutside(target: HTMLElement) {
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }))
  if (target.tabIndex >= 0 || target instanceof HTMLInputElement) target.focus()
  else (document.activeElement as HTMLElement | null)?.blur()
  await nextTask()
  await flush()
}

describe("overlays leave focus where an outside press put it (#298)", () => {
  it("naos-dropdown keeps focus on a field the user clicked", async () => {
    const field = document.createElement("input")
    document.body.append(field)
    const component = await mount("naos-dropdown")
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    trigger.focus()
    await flush()
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("open")

    await pressOutside(field)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("closed")
    expect(document.activeElement).toBe(field)
    component.unmount()
  })

  it("naos-dropdown returns focus to its trigger when nothing else took it", async () => {
    const blank = document.createElement("div")
    document.body.append(blank)
    const component = await mount("naos-dropdown")
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    await flush()

    await pressOutside(blank)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("closed")
    expect(component.shadow().activeElement).toBe(trigger)
    component.unmount()
  })

  it("naos-menu keeps focus on a field the user clicked", async () => {
    const field = document.createElement("input")
    document.body.append(field)
    const menu = document.createElement("naos-menu")
    menu.innerHTML = `<naos-menu-item value="ship" label="Ship"></naos-menu-item>`
    const component = await mount(menu)
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    await flush()
    expect(trigger.getAttribute("aria-expanded")).toBe("true")

    await pressOutside(field)

    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement).toBe(field)
    component.unmount()
  })

  it("naos-menu still returns focus to its trigger on Escape", async () => {
    const menu = document.createElement("naos-menu")
    menu.innerHTML = `<naos-menu-item value="ship" label="Ship"></naos-menu-item>`
    const component = await mount(menu)
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    await flush()
    const content = component.queryPart<HTMLElement>("content")!
    content.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
    )
    await nextTask()

    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(component.shadow().activeElement).toBe(trigger)
    component.unmount()
  })
})

describe("live .open (#301)", () => {
  it("naos-dropdown follows the trigger and applies later writes to .open", async () => {
    const component = await mount("naos-dropdown")
    const element = component.element as HTMLElement & { open: boolean }
    const changes = component.capture<{ open: boolean }>("naos-open-change")
    component.queryPart<HTMLButtonElement>("trigger")?.click()
    await flush()
    expect(element.open).toBe(true)

    element.open = false
    await flush()
    expect(element.open).toBe(false)
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("closed")
    expect(changes.details).toEqual([{ open: true }])
    component.unmount()
  })
})

describe("live .open on menus, tooltip and hover card (#301)", () => {
  it.each(["naos-menu", "naos-context-menu", "naos-tooltip", "naos-hover-card"])(
    "%s .open opens and closes it on writes, without an open-change",
    async (tag) => {
      const element = document.createElement(tag) as HTMLElement & { open: boolean }
      if (tag.endsWith("menu"))
        element.innerHTML = `<naos-menu-item value="one" label="One"></naos-menu-item>`
      const component = await mount(element)
      const changes = component.capture<{ open: boolean }>("naos-open-change")
      const trigger = component.queryPart<HTMLElement>("trigger")!

      element.open = true
      await flush()
      expect(element.open).toBe(true)
      expect(trigger.getAttribute("data-state")).toBe("open")
      element.open = false
      await flush()
      expect(element.open).toBe(false)
      expect(trigger.getAttribute("data-state")).toBe("closed")
      // Like a native control, a script write doesn't report a change.
      expect(changes.details).toEqual([])
      // The attribute still holds the initial value.
      expect(element.hasAttribute("open")).toBe(false)
      component.unmount()
    },
  )

  it("naos-menu .open follows the trigger and honors a veto from its listener", async () => {
    const menu = document.createElement("naos-menu") as HTMLElement & { open: boolean }
    menu.innerHTML = `<naos-menu-item value="one" label="One"></naos-menu-item>`
    const component = await mount(menu)
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    await flush()
    expect(menu.open).toBe(true)
    trigger.click()
    await flush()
    expect(menu.open).toBe(false)

    const veto = (event: Event) => {
      if ((event as CustomEvent<{ open: boolean }>).detail.open) menu.open = false
    }
    menu.addEventListener("naos-open-change", veto)
    trigger.click()
    await flush()
    expect(menu.open).toBe(false)
    expect(component.queryPart<HTMLElement>("content")?.hidden).toBe(true)
    menu.removeEventListener("naos-open-change", veto)
    component.unmount()
  })

  it.each(["naos-menu", "naos-context-menu", "naos-tooltip", "naos-hover-card"])(
    "%s stays closed when disabled, even after .open was written while disconnected",
    async (tag) => {
      const component = await mount(tag, { attrs: { disabled: "" } })
      const element = component.element as HTMLElement & { open: boolean }
      element.remove()
      element.open = true
      document.body.append(element)
      await flush()
      expect(element.open).toBe(false)
      expect(component.queryPart("trigger")?.getAttribute("data-state")).toBe("closed")
      component.unmount()
    },
  )
})

describe("overlays remain visible when open in non-Popover-API runtimes like happy-dom", () => {
  it.each(["naos-popover", "naos-tooltip", "naos-hover-card"])(
    "%s toggles computed visibility cleanly without native showPopover()",
    async (tag) => {
      const component = await mount(tag)
      const element = component.element as HTMLElement & { open: boolean }
      const positioner = component.queryPart<HTMLElement>("positioner")!
      const content = component.queryPart<HTMLElement>("content")!

      expect(positioner.hasAttribute("data-popover-fallback")).toBe(true)
      expect(getComputedStyle(positioner).display).toBe("none")

      element.open = true
      await flush()
      expect(getComputedStyle(positioner).display).not.toBe("none")
      expect(getComputedStyle(content).opacity).not.toBe("0")

      element.open = false
      await flush()
      expect(getComputedStyle(positioner).display).toBe("none")
      component.unmount()
    },
  )

  it("moves focus inside a modal naos-popover opened programmatically without showPopover()", async () => {
    const outside = document.createElement("button")
    outside.textContent = "Outside"
    document.body.append(outside)
    outside.focus()
    expect(document.activeElement).toBe(outside)

    const component = await mount("naos-popover", { attrs: { modal: "" } })
    const element = component.element as HTMLElement & { open: boolean }
    element.open = true
    await flush()

    expect(document.activeElement).not.toBe(outside)
    expect(component.shadow().activeElement).toBe(component.queryPart("close"))
    component.unmount()
  })
})
