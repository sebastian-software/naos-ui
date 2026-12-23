// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it, vi } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/dialog.mjs"
import "../dist/dropdown.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/popover.mjs"
import "../dist/tooltip.mjs"

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

/** Moves an element to a fresh container: a disconnect followed by a connect. */
async function move(element: HTMLElement) {
  const target = document.createElement("div")
  document.body.append(target)
  target.append(element)
  await flush()
}

function pointerdown(target: EventTarget) {
  target.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }))
}

describe("stateful primitives keep their state when moved in the DOM (#442)", () => {
  it("naos-dropdown stays open", async () => {
    const component = await mount("naos-dropdown")
    component.queryPart<HTMLButtonElement>("trigger")?.click()
    await flush()
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("open")

    await move(component.element)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("open")
    component.unmount()
  })

  it.each([
    "naos-context-menu",
    "naos-dialog",
    "naos-hover-card",
    "naos-menu",
    "naos-popover",
    "naos-tooltip",
  ])("%s keeps its live .open, without reporting a change", async (tag) => {
    // Non-modal: happy-dom fires a synchronous close when a modal dialog re-opens.
    const attrs: Record<string, string> = tag === "naos-dialog" ? { modal: "false" } : {}
    const component = await mount(tag, { attrs })
    const element = component.element as HTMLElement & { open: boolean }
    element.open = true
    await flush()
    expect(element.open).toBe(true)
    const changes = component.capture("naos-open-change")

    await move(element)
    expect(element.open).toBe(true)
    expect(component.queryPart("trigger")?.getAttribute("data-state")).toBe("open")

    element.open = false
    await flush()
    await move(element)
    expect(element.open).toBe(false)
    expect(component.queryPart("trigger")?.getAttribute("data-state")).toBe("closed")
    expect(changes.details).toEqual([])
    component.unmount()
  })

  it("naos-menu keeps the checked state of its items", async () => {
    const menu = document.createElement("naos-menu")
    menu.innerHTML = `
      <naos-menu-item type="checkbox" value="grid" label="Grid"></naos-menu-item>
      <naos-menu-item type="radio" name="density" value="roomy" label="Roomy" checked></naos-menu-item>
      <naos-menu-item type="radio" name="density" value="compact" label="Compact"></naos-menu-item>`
    const component = await mount(menu)
    const [grid, roomy, compact] = Array.from(menu.querySelectorAll<HTMLElement>("naos-menu-item"))
    const checked = () =>
      [grid, roomy, compact].map((item) => item!.getAttribute("aria-checked") === "true")
    grid!.click()
    compact!.click()
    await flush()
    expect(checked()).toEqual([true, false, true])

    await move(menu)
    expect(checked()).toEqual([true, false, true])
    component.unmount()
  })
})

describe("naos-dropdown outside-press handling", () => {
  it("attaches document pointerdown only while open and cleans up on close or disconnect (#441, #542)", async () => {
    const addListener = vi.spyOn(document, "addEventListener")
    const pointerdownSignals = () =>
      addListener.mock.calls
        .filter(([type]) => type === "pointerdown")
        .map(([, , options]) => (options as AddEventListenerOptions).signal)
    const activePointerdownListeners = () =>
      pointerdownSignals().filter((signal) => signal && !signal.aborted).length

    const component = await mount("naos-dropdown")
    expect(pointerdownSignals()).toHaveLength(0)

    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    // Open and close 5 times (10 clicks): never leaks active listeners.
    for (let index = 0; index < 10; index += 1) {
      trigger.click()
      await flush()
      expect(activePointerdownListeners()).toBe(index % 2 === 0 ? 1 : 0)
    }
    expect(activePointerdownListeners()).toBe(0)

    // Leave open, then move: the previous connection's listener is aborted and
    // replaced by one active listener for the new connection.
    trigger.click()
    await flush()
    expect(activePointerdownListeners()).toBe(1)
    const beforeMove = pointerdownSignals().at(-1)

    await move(component.element)
    expect(beforeMove?.aborted).toBe(true)
    expect(activePointerdownListeners()).toBe(1)

    component.unmount()
    expect(activePointerdownListeners()).toBe(0)
  })

  it("closes on an outside press and refocuses the trigger", async () => {
    const component = await mount("naos-dropdown")
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    const opens = component.capture<{ open: boolean }>("naos-open-change")
    trigger.click()
    await flush()

    pointerdown(document.body)
    await flush()

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("closed")
    expect(opens.details).toEqual([{ open: true }, { open: false }])
    component.unmount()
  })

  it("works inside another component's shadow root (#297)", async () => {
    const outer = document.createElement("div")
    document.body.append(outer)
    const shadow = outer.attachShadow({ mode: "open" })
    shadow.innerHTML = `<naos-dropdown label="Menu"><button id="inside">Inside</button></naos-dropdown>`
    await flush()
    const dropdown = shadow.querySelector("naos-dropdown")!
    const root = dropdown.shadowRoot!.querySelector('[part~="root"]')!
    const trigger = dropdown.shadowRoot!.querySelector<HTMLButtonElement>('[part~="trigger"]')!
    const inside = shadow.querySelector<HTMLButtonElement>("#inside")!

    trigger.click()
    await flush()
    expect(root.getAttribute("data-state")).toBe("open")

    // A press on slotted content inside the open panel keeps it open.
    pointerdown(inside)
    inside.click()
    await flush()
    expect(root.getAttribute("data-state")).toBe("open")

    // A press on the trigger doesn't close it early, so its click closes it.
    pointerdown(trigger)
    await flush()
    expect(root.getAttribute("data-state")).toBe("open")
    trigger.click()
    await flush()
    expect(root.getAttribute("data-state")).toBe("closed")

    // A press elsewhere in the outer shadow root still counts as outside.
    trigger.click()
    await flush()
    const sibling = document.createElement("span")
    shadow.append(sibling)
    pointerdown(sibling)
    await flush()
    expect(root.getAttribute("data-state")).toBe("closed")
  })
})
