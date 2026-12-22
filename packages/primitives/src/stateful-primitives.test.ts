// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/accordion.mjs"
import "../dist/accordion-item.mjs"
import "../dist/checkbox.mjs"
import "../dist/collapsible.mjs"
import "../dist/dropdown.mjs"
import "../dist/radio.mjs"
import "../dist/radio-group.mjs"
import "../dist/rating-group.mjs"
import "../dist/segmented-control.mjs"
import "../dist/segmented-item.mjs"
import "../dist/select.mjs"
import "../dist/select-item.mjs"
import "../dist/switch.mjs"
import "../dist/tab.mjs"
import "../dist/tab-panel.mjs"
import "../dist/tabs.mjs"
import "../dist/toggle.mjs"
import "../dist/toggle-group.mjs"
import "../dist/toggle-item.mjs"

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

  it("naos-tabs falls back when the selected custom tab was removed while detached", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="alpha">Alpha</naos-tab>
      <naos-tab value="beta">Beta</naos-tab>
      <naos-tab-panel value="alpha">Alpha panel</naos-tab-panel>
      <naos-tab-panel value="beta">Beta panel</naos-tab-panel>`
    const component = await mount(tabs)
    tabs.querySelector<HTMLElement>('naos-tab[value="beta"]')!.click()
    await flush()

    tabs.remove()
    tabs.querySelector('naos-tab[value="beta"]')!.remove()
    tabs.querySelector('naos-tab-panel[value="beta"]')!.remove()
    await move(tabs)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("alpha")
    const alpha = tabs.querySelector<HTMLElement>('naos-tab[value="alpha"]')!
    expect(alpha.getAttribute("aria-selected")).toBe("true")
    expect(alpha.tabIndex).toBe(0)
    component.unmount()
  })

  it.each([{ value: "beta" }, {}])(
    "naos-tabs falls back to the first enabled tab after a removal while detached (%o)",
    async (props) => {
      const tabs = document.createElement("naos-tabs")
      tabs.innerHTML = `
      <naos-tab value="alpha" disabled>Alpha</naos-tab>
      <naos-tab value="beta">Beta</naos-tab>
      <naos-tab value="gamma">Gamma</naos-tab>
      <naos-tab-panel value="alpha">Alpha panel</naos-tab-panel>
      <naos-tab-panel value="beta">Beta panel</naos-tab-panel>
      <naos-tab-panel value="gamma">Gamma panel</naos-tab-panel>`
      const component = await mount(tabs, { props })
      tabs.querySelector<HTMLElement>('naos-tab[value="beta"]')!.click()
      await flush()
      expect(component.queryPart("root")?.getAttribute("data-state")).toBe("beta")

      tabs.remove()
      tabs.querySelector('naos-tab[value="beta"]')!.remove()
      tabs.querySelector('naos-tab-panel[value="beta"]')!.remove()
      await move(tabs)

      expect(component.queryPart("root")?.getAttribute("data-state")).toBe("gamma")
      expect(tabs.querySelector<HTMLElement>('naos-tab[value="gamma"]')!.tabIndex).toBe(0)
      component.unmount()
    },
  )

  it("naos-tabs ignores a value prop whose tab was removed while detached", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="alpha">Alpha</naos-tab>
      <naos-tab value="beta">Beta</naos-tab>
      <naos-tab-panel value="alpha">Alpha panel</naos-tab-panel>
      <naos-tab-panel value="beta">Beta panel</naos-tab-panel>`
    const component = await mount(tabs, { props: { value: "beta" } })
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("beta")

    tabs.remove()
    tabs.querySelector('naos-tab[value="beta"]')!.remove()
    tabs.querySelector('naos-tab-panel[value="beta"]')!.remove()
    await move(tabs)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("alpha")
    expect(tabs.querySelector<HTMLElement>('naos-tab[value="alpha"]')!.tabIndex).toBe(0)
    component.unmount()
  })

  it("naos-rating-group keeps its rating", async () => {
    const component = await mount("naos-rating-group")
    component.queryAll<HTMLElement>('[part~="item"]')[2]?.click()
    await flush()
    expect(component.queryPart("root")?.getAttribute("data-value")).toBe("3")

    await move(component.element)

    expect(component.queryPart("root")?.getAttribute("data-value")).toBe("3")
    component.unmount()
  })

  it.each([
    {
      tag: "naos-segmented-control",
      items: `<naos-segmented-item value="one" label="One"></naos-segmented-item>
        <naos-segmented-item value="two" label="Two"></naos-segmented-item>`,
      item: "naos-segmented-item",
    },
    {
      tag: "naos-accordion",
      items: `<naos-accordion-item value="one" label="One">One</naos-accordion-item>
        <naos-accordion-item value="two" label="Two">Two</naos-accordion-item>`,
      item: "naos-accordion-item",
    },
    {
      tag: "naos-radio-group",
      items: `<naos-radio value="one" label="One"></naos-radio>
        <naos-radio value="two" label="Two"></naos-radio>`,
      item: "naos-radio",
    },
    {
      tag: "naos-toggle-group",
      items: `<naos-toggle-item value="one" label="One"></naos-toggle-item>
        <naos-toggle-item value="two" label="Two"></naos-toggle-item>`,
      item: "naos-toggle-item",
    },
  ])("$tag keeps its selected item", async ({ tag, items, item }) => {
    const group = document.createElement(tag)
    group.innerHTML = items
    const component = await mount(group)
    const second = group.querySelector<HTMLElement>(`${item}[value="two"]`)!
    const trigger = second.shadowRoot?.querySelector<HTMLElement>('[part~="trigger"]') ?? second
    trigger.click()
    await flush()
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("two")

    await move(group)

    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("two")
    component.unmount()
  })

  it("naos-select keeps its selected option", async () => {
    const select = document.createElement("naos-select")
    select.innerHTML = `<naos-select-item value="one" label="One"></naos-select-item>
      <naos-select-item value="two" label="Two"></naos-select-item>`
    const component = await mount(select)
    const changes = component.capture<{ value: string }>("naos-change")
    component.queryPart<HTMLElement>("trigger")?.click()
    await flush()
    select.querySelector<HTMLElement>('naos-select-item[value="two"]')!.click()
    await flush()
    expect(changes.last?.detail.value).toBe("two")
    expect(component.queryPart("value")?.textContent).toBe("Two")

    await move(select)

    expect(component.queryPart("value")?.textContent).toBe("Two")
    expect(
      select.querySelector('naos-select-item[value="two"]')?.getAttribute("aria-selected"),
    ).toBe("true")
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
