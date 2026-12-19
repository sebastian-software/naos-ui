// @vitest-environment happy-dom
import { mount } from "@naos-ui/testing"
import { beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/listbox.mjs"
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
    value: `item-${idx}`,
    label: `Option ${idx + 1}`,
    description: idx % 2 === 0 ? `Detail ${idx + 1}` : undefined,
    disabled: idx === 1,
  }))
}

describe("naos-listbox data-backed virtualized collection", () => {
  it("renders a windowed virtual slice with ARIA positions and navigates unmounted items via keyboard", async () => {
    const component = await mount("naos-listbox", {
      props: {
        items: makeItems(5000),
        virtual: { size: 36, overscan: 3 },
      },
    })
    const changes = component.capture<{ value: string[] }>("naos-change")

    const content = component.queryPart<HTMLElement>("content")!
    expect(content.hasAttribute("data-virtual")).toBe(true)

    const initialOptions = content.querySelectorAll<HTMLElement>('[role="option"]')
    expect(initialOptions.length).toBeGreaterThan(0)
    expect(initialOptions.length).toBeLessThan(30)
    expect(initialOptions[0]?.getAttribute("aria-setsize")).toBe("5000")
    expect(initialOptions[0]?.getAttribute("aria-posinset")).toBe("1")

    // Give content a mock viewport height in happy-dom so containerDriver computes a real scroll offset.
    Object.defineProperty(content, "clientHeight", { configurable: true, value: 288 })
    await component.setProps({ virtual: { size: 36, overscan: 4 } })

    // Pressing End jumps highlight to item-4999 (unmounted), mounts it, and sets same-root aria-activedescendant.
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
    await Promise.resolve()

    const lastOption = content.querySelector<HTMLElement>('[data-value="item-4999"]')
    expect(lastOption).not.toBeNull()
    expect(lastOption?.hasAttribute("data-highlighted")).toBe(true)
    expect(lastOption?.getAttribute("aria-posinset")).toBe("5000")
    expect(content.getAttribute("aria-activedescendant")).toBe(lastOption?.id)

    // Pressing Enter chooses item-4999 and emits naos-change.
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(changes.events.map((e) => e.detail.value)).toEqual([["item-4999"]])
    expect(lastOption?.getAttribute("aria-selected")).toBe("true")
    expect(lastOption?.getAttribute("data-state")).toBe("checked")

    component.unmount()
  })

  it("invokes custom renderItem once per mounted item and does not re-render on highlight/selection changes", async () => {
    const renderSpy = vi.fn((item: NaosCollectionItem) => {
      const span = document.createElement("span")
      span.className = "custom-row"
      span.textContent = `Custom: ${item.label}`
      return span
    })

    const component = await mount("naos-listbox", {
      props: {
        items: makeItems(20),
        renderItem: renderSpy,
      },
    })

    const content = component.queryPart<HTMLElement>("content")!
    expect(content.querySelectorAll(".custom-row").length).toBe(20)
    const callsAfterMount = renderSpy.mock.calls.length
    expect(callsAfterMount).toBe(20)

    // Moving highlight down twice (skipping disabled item-1) and selecting must NOT re-call renderItem!
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    await Promise.resolve()

    expect(renderSpy).toHaveBeenCalledTimes(callsAfterMount)
    expect(
      content.querySelector<HTMLElement>('[data-value="item-2"]')?.getAttribute("aria-selected"),
    ).toBe("true")

    component.unmount()
  })

  it("emits naos-load-more when keyboard reaches the end with hasMore and suppresses duplicates while loading", async () => {
    const component = await mount("naos-listbox", {
      props: {
        items: makeItems(40),
        virtual: { size: 36, overscan: 2 },
        hasMore: true,
        loading: false,
      },
    })
    const loads = component.capture<{ loadedCount: number }>("naos-load-more")

    const content = component.queryPart<HTMLElement>("content")!
    Object.defineProperty(content, "clientHeight", { configurable: true, value: 216 })
    await component.setProps({ virtual: { size: 36, overscan: 3 } })

    content.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
    await Promise.resolve()
    await Promise.resolve()

    expect(loads.events.map((e) => e.detail.loadedCount)).toEqual([40])

    // While loading is true, status is shown and aria-busy is set.
    await component.setProps({ loading: true })
    expect(content.getAttribute("aria-busy")).toBe("true")
    expect(content.querySelector<HTMLElement>('[part="status"]')?.hidden).toBe(false)

    // Appending page 2 clears loading and allows the next end-reach to emit again.
    await component.setProps({ items: makeItems(80), loading: false })
    expect(content.hasAttribute("aria-busy")).toBe(false)

    content.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
    await Promise.resolve()
    await Promise.resolve()
    expect(loads.events.map((e) => e.detail.loadedCount)).toEqual([40, 80])

    component.unmount()
  })
})
