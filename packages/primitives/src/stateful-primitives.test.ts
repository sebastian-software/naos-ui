// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/checkbox.mjs"
import "../dist/collapsible.mjs"
import "../dist/dropdown.mjs"
import "../dist/switch.mjs"
import "../dist/tab.mjs"
import "../dist/tab-panel.mjs"
import "../dist/tabs.mjs"
import "../dist/toggle.mjs"

beforeAll(() => {
  if (typeof HTMLElement.prototype.attachInternals !== "function") {
    HTMLElement.prototype.attachInternals = function attachInternals() {
      return {
        form: null,
        labels: [] as unknown as NodeList,
        shadowRoot: null,
        states: new Set(),
        validationMessage: "",
        validity: { valid: true } as ValidityState,
        willValidate: false,
        checkValidity: () => true,
        reportValidity: () => true,
        setFormValue: () => {},
        setValidity: () => {},
      } as unknown as ElementInternals
    }
  }
})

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
  it("naos-tabs keeps the selected legacy tab", async () => {
    const component = await mount("naos-tabs")
    const second = component.query<HTMLButtonElement>('[part~="tab"][data-value="second"]')
    second?.click()
    await flush()
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("second")

    await move(component.element)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("second")
    expect(second?.getAttribute("aria-selected")).toBe("true")
    expect(component.query('[part~="panel"][data-value="second"]')?.hasAttribute("hidden")).toBe(
      false,
    )
    component.unmount()
  })

  it("naos-tabs keeps the selected custom tab", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="alpha">Alpha</naos-tab>
      <naos-tab value="beta">Beta</naos-tab>
      <naos-tab-panel value="alpha">Alpha panel</naos-tab-panel>
      <naos-tab-panel value="beta">Beta panel</naos-tab-panel>`
    const component = await mount(tabs)
    const beta = tabs.querySelector<HTMLElement>('naos-tab[value="beta"]')!
    beta.click()
    await flush()
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("beta")

    await move(tabs)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("beta")
    expect(beta.getAttribute("aria-selected")).toBe("true")
    expect(tabs.querySelector('naos-tab[value="alpha"]')?.getAttribute("aria-selected")).toBe(
      "false",
    )
    component.unmount()
  })

  it("naos-tabs still seeds from the value prop on first connection", async () => {
    const component = await mount("naos-tabs", { props: { value: "third" } })
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("third")
    await move(component.element)
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("third")
    component.unmount()
  })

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
    ["naos-switch", "track", "checked"],
    ["naos-checkbox", "control", "checked"],
    ["naos-toggle", "control", "on"],
  ])("%s keeps its toggled state", async (tag, part, activeState) => {
    const component = await mount(tag)
    component.queryPart<HTMLElement>(part)?.click()
    await flush()
    expect(component.queryPart(part)?.getAttribute("data-state")).toBe(activeState)

    await move(component.element)

    expect(component.queryPart(part)?.getAttribute("data-state")).toBe(activeState)
    component.unmount()
  })

  it("naos-collapsible stays expanded", async () => {
    const component = await mount("naos-collapsible")
    component.queryPart<HTMLElement>("trigger")?.click()
    await flush()
    expect(component.queryPart("trigger")?.getAttribute("aria-expanded")).toBe("true")

    await move(component.element)

    expect(component.queryPart("trigger")?.getAttribute("aria-expanded")).toBe("true")
    component.unmount()
  })
})

describe("naos-dropdown outside-press handling", () => {
  it("registers one document pointerdown listener per connection (#441)", async () => {
    const addListener = vi.spyOn(document, "addEventListener")
    const pointerdownListeners = () =>
      addListener.mock.calls.filter(([type]) => type === "pointerdown").length
    const component = await mount("naos-dropdown")
    expect(pointerdownListeners()).toBe(1)

    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    for (let index = 0; index < 10; index += 1) {
      trigger.click()
      await flush()
    }
    expect(pointerdownListeners()).toBe(1)

    await move(component.element)
    expect(pointerdownListeners()).toBe(2)
    component.unmount()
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
