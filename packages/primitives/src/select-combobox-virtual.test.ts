// @vitest-environment happy-dom
import { mount } from "@naos-ui/testing"
import { beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/combobox.mjs"
import "../dist/select.mjs"
import type { NaosCollectionItem } from "./internal/ui-sdk/data-options.js"

// The elements load @naos-ui/virtual on demand (#455). Load it up front so
// the first virtual render is synchronous, as these tests expect.
beforeAll(async () => {
  // @ts-expect-error -- untyped build output
  const dataOptions = await import("../dist/internal/ui-sdk/data-options.js")
  await dataOptions.loadVirtualModule()
})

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

function makeItems(count: number): NaosCollectionItem[] {
  return Array.from({ length: count }, (_, idx) => ({
    value: `opt-${idx}`,
    label: `Option ${idx + 1}`,
    description: `Row #${idx + 1}`,
  }))
}

describe("naos-select data-backed virtualized collection", () => {
  it("shows selectedLabel fallback before items match, opens virtual popup, and selects unmounted End item", async () => {
    const component = await mount("naos-select", {
      props: {
        value: "remote-99",
        selectedLabel: "Saved Remote Option",
        items: makeItems(5000),
        virtual: { size: 36, overscan: 3 },
      },
    })
    const changes = component.capture<{ value: string }>("naos-change")

    expect(component.queryPart<HTMLElement>("value")?.textContent).toBe("Saved Remote Option")

    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    const list = component.queryPart<HTMLElement>("list")!
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 252 })

    trigger.click()
    await Promise.resolve()

    const initialOptions = list.querySelectorAll<HTMLElement>('[role="option"]')
    expect(initialOptions.length).toBeGreaterThan(0)
    expect(initialOptions.length).toBeLessThan(30)
    expect(initialOptions[0]?.getAttribute("aria-setsize")).toBe("5000")

    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
    await Promise.resolve()

    const lastOption = list.querySelector<HTMLElement>('[data-value="opt-4999"]')
    expect(lastOption).not.toBeNull()
    expect(trigger.getAttribute("aria-activedescendant")).toBe(lastOption?.id)

    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    await Promise.resolve()

    expect(changes.events.map((e) => e.detail.value)).toEqual(["opt-4999"])
    expect(component.queryPart<HTMLElement>("value")?.textContent).toBe("Option 5000")
    expect(component.queryPart<HTMLElement>("content")?.hidden).toBe(true)

    component.unmount()
  })
})

describe("naos-combobox data-backed virtualized collection", () => {
  it("filters 5,000 items client-side, updates aria-setsize, and commits selection via keyboard", async () => {
    const component = await mount("naos-combobox", {
      props: {
        items: makeItems(5000),
        virtual: { size: 36, overscan: 3 },
      },
    })
    const changes = component.capture<{ value: string }>("naos-change")

    const input = component.queryPart<HTMLInputElement>("input")!
    const list = component.queryPart<HTMLElement>("list")!
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 252 })

    input.value = "Option 420"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await Promise.resolve()

    // Matches: Option 420, Option 4200..4209 -> 11 items
    const filteredOptions = list.querySelectorAll<HTMLElement>('[role="option"]')
    expect(filteredOptions.length).toBeGreaterThan(0)
    expect(filteredOptions[0]?.getAttribute("aria-setsize")).toBe("11")
    expect(filteredOptions[0]?.getAttribute("data-value")).toBe("opt-419")

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    await Promise.resolve()

    expect(changes.events.map((e) => e.detail.value)).toEqual(["opt-419"])
    expect(input.value).toBe("Option 420")

    component.unmount()
  })

  it("supports server-side filter={false}, custom renderItem, remembered labels, and naos-load-more with query", async () => {
    const renderSpy = vi.fn((item: NaosCollectionItem) => {
      const span = document.createElement("span")
      span.className = "srv-opt"
      span.textContent = item.label
      return span
    })

    const component = await mount("naos-combobox", {
      props: {
        items: makeItems(30),
        virtual: { size: 36, overscan: 2 },
        filter: false,
        hasMore: true,
        renderItem: renderSpy,
      },
    })
    const loads = component.capture<{ loadedCount: number; query: string }>("naos-load-more")
    const inputs = component.capture<{ inputValue: string }>("naos-input")

    const input = component.queryPart<HTMLInputElement>("input")!
    const list = component.queryPart<HTMLElement>("list")!
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 180 })

    // Typing with filter={false} emits naos-input but does NOT filter client-side.
    input.value = "custom-server-query"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await Promise.resolve()

    expect(inputs.last?.detail.inputValue).toBe("custom-server-query")
    expect(list.querySelector('[role="option"]')?.getAttribute("aria-setsize")).toBe("30")
    expect(list.querySelectorAll(".srv-opt").length).toBeGreaterThan(0)

    // Navigating to End triggers naos-load-more with loadedCount AND active query.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
    await Promise.resolve()
    await Promise.resolve()

    expect(loads.events.map((e) => e.detail)).toEqual([
      { loadedCount: 30, query: "custom-server-query" },
    ])

    // Selecting opt-29 remembers its label even when server swaps items for a new page.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    await Promise.resolve()
    expect(input.value).toBe("Option 30")

    await component.setProps({ items: makeItems(5) })
    expect(input.value).toBe("Option 30")

    component.unmount()
  })

  it("opens naos-select with O(1) selected highlight, typeahead skips disabled items, and selectedLabel updates skip re-indexing (#541)", async () => {
    let valueReads = 0
    const items: NaosCollectionItem[] = Array.from({ length: 400 }, (_, idx) => ({
      get value() {
        valueReads += 1
        return `opt-${idx}`
      },
      label: idx === 1 ? "Banana" : idx === 2 ? "Berry" : `Option ${idx + 1}`,
      disabled: idx === 1,
    }))

    const component = await mount("naos-select", {
      props: {
        value: "opt-2",
        items,
        virtual: { size: 36, overscan: 3 },
      },
    })
    await Promise.resolve()
    const readsAfterMount = valueReads

    // Updating selectedLabel alone must not rebuild item indices.
    await component.setProps({ selectedLabel: "Fallback" })
    expect(valueReads).toBe(readsAfterMount)

    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    const list = component.queryPart<HTMLElement>("list")!
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 252 })

    // Opening highlights selected opt-2 in O(1) without scanning all items.
    trigger.click()
    await Promise.resolve()
    const opt2 = list.querySelector<HTMLElement>('[data-value="opt-2"]')!
    expect(opt2.hasAttribute("data-highlighted")).toBe(true)
    expect(trigger.getAttribute("aria-activedescendant")).toBe(opt2.id)

    // Closed typeahead "b" skips disabled "Banana" (opt-1) and selects "Berry" (opt-2).
    trigger.click()
    await component.setProps({ value: "opt-0" })
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true }))
    await Promise.resolve()
    expect(component.queryPart<HTMLElement>("value")?.textContent).toBe("Berry")

    component.unmount()
  })

  it("mutates only the 2 affected light-DOM options on highlight moves (#541)", async () => {
    const select = document.createElement("naos-select")
    select.innerHTML = Array.from(
      { length: 40 },
      (_, idx) => `<naos-select-item value="v${idx}" label="Item ${idx}"></naos-select-item>`,
    ).join("")
    const component = await mount(select)
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    await Promise.resolve()

    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await Promise.resolve()
    const first = select.querySelector<HTMLElement>('naos-select-item[value="v0"]')!
    const second = select.querySelector<HTMLElement>('naos-select-item[value="v1"]')!
    expect(first.hasAttribute("data-highlighted")).toBe(true)

    const mutations: MutationRecord[] = []
    const observer = new MutationObserver((records) => mutations.push(...records))
    observer.observe(select, { attributes: true, subtree: true })

    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await Promise.resolve()
    mutations.push(...observer.takeRecords())
    observer.disconnect()

    expect(second.hasAttribute("data-highlighted")).toBe(true)
    expect(new Set(mutations.map((r) => r.target))).toEqual(new Set([first, second]))

    component.unmount()
  })

  it("combobox filtering skips disabled prefix matches, shows empty status, and resets filter on close (#541)", async () => {
    const items: NaosCollectionItem[] = [
      { value: "x", label: "Extra Alpha" },
      { value: "a1", label: "Alpha Disabled", disabled: true },
      { value: "a2", label: "Alpha Active" },
      { value: "b", label: "Beta" },
    ]
    const component = await mount("naos-combobox", {
      props: {
        items,
        virtual: { size: 36, overscan: 2 },
      },
    })
    const input = component.queryPart<HTMLInputElement>("input")!
    const list = component.queryPart<HTMLElement>("list")!
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 180 })

    // "alpha" matches Extra Alpha (contains), Alpha Disabled (disabled), and Alpha Active (prefix).
    // Prefix match on enabled "Alpha Active" wins over "Extra Alpha" and skips disabled "Alpha Disabled".
    input.value = "alpha"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await Promise.resolve()

    const active = list.querySelector<HTMLElement>('[data-value="a2"]')!
    expect(active.hasAttribute("data-highlighted")).toBe(true)
    expect(input.getAttribute("aria-activedescendant")).toBe(active.id)

    // Non-matching query shows empty status and clears aria-activedescendant.
    input.value = "zzzzz"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await Promise.resolve()
    expect(list.querySelectorAll('[role="option"]').length).toBe(0)
    expect(list.querySelector<HTMLElement>('[part="status"]')?.hidden).toBe(false)
    expect(input.hasAttribute("aria-activedescendant")).toBe(false)

    // Closing and reopening clears the filter and restores all 4 items.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }))
    await Promise.resolve()
    input.click()
    await Promise.resolve()
    expect(list.querySelectorAll('[role="option"]').length).toBe(4)

    component.unmount()
  })
})
