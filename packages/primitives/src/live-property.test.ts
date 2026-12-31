// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it, vi } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/dialog.mjs"
import "../dist/dropdown.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/popover.mjs"
import "../dist/tooltip.mjs"
import { installLiveProperty } from "./internal/behavior/live-property.js"

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

async function move(element: HTMLElement) {
  const container = document.createElement("div")
  document.body.append(container)
  container.append(element)
  await flush()
}

const overlayTags = [
  "naos-context-menu",
  "naos-dialog",
  "naos-dropdown",
  "naos-hover-card",
  "naos-menu",
  "naos-popover",
  "naos-tooltip",
] as const

type Overlay = HTMLElement & { open: boolean }

// Non-modal: happy-dom fires a synchronous close when a modal dialog re-opens.
const overlayAttrs = (tag: string): Record<string, string> =>
  tag === "naos-dialog" ? { modal: "false" } : {}

describe("prototype-backed live host properties (#542)", () => {
  it.each(overlayTags)(
    "%s defines open on its class prototype once and never on instances",
    async (tag) => {
      const defineSpy = vi.spyOn(Object, "defineProperty")
      const definePropsSpy = vi.spyOn(Object, "defineProperties")
      const elements = Array.from({ length: 10 }, () => document.createElement(tag))
      document.body.append(...elements)
      await flush()

      const proto = Object.getPrototypeOf(elements[0]!) as object
      for (const element of elements) expect(Object.hasOwn(element, "open")).toBe(false)
      const descriptor = Object.getOwnPropertyDescriptor(proto, "open")
      expect(descriptor?.get).toBeTypeOf("function")
      expect(descriptor?.set).toBeTypeOf("function")
      expect(
        defineSpy.mock.calls.filter(([target, key]) => target === proto && key === "open"),
      ).toHaveLength(1)

      const instances = new Set<object>(elements)
      for (const spy of [defineSpy, definePropsSpy]) {
        const calls = spy.mock.calls as unknown as Array<[object]>
        expect(calls.filter(([target]) => instances.has(target))).toHaveLength(0)
      }
    },
  )

  it("installs a prototype accessor once across 50 custom instances and keeps instances monomorphic", () => {
    class MockControl extends HTMLElement {
      #propValue = "initial"
      get value() {
        return this.#propValue
      }
      set value(next: string) {
        this.#propValue = next
      }
    }
    customElements.define("test-live-prop-monomorphic", MockControl)

    const defineSpy = vi.spyOn(Object, "defineProperty")
    const elements: MockControl[] = []

    for (let index = 0; index < 50; index += 1) {
      const el = new MockControl()
      let live = `live-${index}`
      installLiveProperty(el, "value", {
        get: () => live,
        set(next) {
          live = String(next)
        },
      })
      elements.push(el)
    }

    const protoCalls = defineSpy.mock.calls.filter(
      ([target, key]) => target === MockControl.prototype && key === "value",
    )
    expect(protoCalls).toHaveLength(1)

    const instanceSet = new Set<object>(elements)
    expect(defineSpy.mock.calls.filter(([target]) => instanceSet.has(target as object))).toEqual([])

    for (let index = 0; index < elements.length; index += 1) {
      const el = elements[index]!
      expect(Object.hasOwn(el, "value")).toBe(false)
      expect(el.value).toBe(`live-${index}`)
      el.value = `updated-${index}`
      expect(el.value).toBe(`updated-${index}`)
    }
  })

  it("delegates pre-connect reads and writes to the original prototype descriptor", () => {
    const originalGets: object[] = []
    const originalSets: Array<{ target: object; value: unknown }> = []

    class PreConnectControl extends HTMLElement {
      #backing = "default"
      get value() {
        originalGets.push(this)
        return this.#backing
      }
      set value(next: string) {
        originalSets.push({ target: this, value: next })
        this.#backing = next
      }
    }
    customElements.define("test-live-prop-pre-connect", PreConnectControl)

    // First instance installs the prototype accessor.
    const first = new PreConnectControl()
    let firstLive = "first-live"
    installLiveProperty(first, "value", {
      get: () => firstLive,
      set(next) {
        firstLive = String(next)
      },
    })
    expect(first.value).toBe("first-live")

    // Second instance has not installed live access yet: must fall back to original descriptor.
    const second = new PreConnectControl()
    expect(second.value).toBe("default")
    second.value = "configured-before-connect"
    expect(second.value).toBe("configured-before-connect")
    expect(originalGets).toEqual([second, second])
    expect(originalSets).toEqual([{ target: second, value: "configured-before-connect" }])

    // Once registered, reads and writes switch to the live accessor.
    let secondLive = second.value
    installLiveProperty(second, "value", {
      get: () => secondLive,
      set(next) {
        secondLive = String(next)
      },
    })
    expect(second.value).toBe("configured-before-connect")
    second.value = "live-after-connect"
    expect(second.value).toBe("live-after-connect")
    expect(first.value).toBe("first-live")
    expect(originalSets).toHaveLength(1)
  })

  it.each(overlayTags)(
    "%s keeps .open written before it connects, once the prototype accessor exists",
    async (tag) => {
      // The first instance installs the accessor; the second is configured before it connects.
      const first = await mount(tag, { attrs: overlayAttrs(tag) })
      const element = document.createElement(tag) as Overlay
      for (const [name, value] of Object.entries(overlayAttrs(tag))) {
        element.setAttribute(name, value)
      }
      expect(element.open).toBe(false)
      element.open = true
      expect(element.open).toBe(true)

      const component = await mount(element)
      expect(Object.hasOwn(element, "open")).toBe(false)
      expect(element.open).toBe(true)
      expect(component.queryPart("trigger")?.getAttribute("aria-expanded") ?? "true").toBe("true")
      expect((first.element as Overlay).open).toBe(false)
      component.unmount()
      first.unmount()
    },
  )

  it("adopts pre-upgrade own properties and removes the shadowing own property", () => {
    class UpgradeControl extends HTMLElement {
      #backing = "proto-default"
      get value() {
        return this.#backing
      }
      set value(next: string) {
        this.#backing = next
      }
    }
    customElements.define("test-live-prop-upgrade", UpgradeControl)

    const el = new UpgradeControl()
    // Simulate a property set before customElements.define().
    Object.defineProperty(el, "value", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: "pre-upgrade-value",
    })
    expect(Object.hasOwn(el, "value")).toBe(true)

    let live = ""
    const writes: unknown[] = []
    installLiveProperty(el, "value", {
      get: () => live,
      set(next) {
        writes.push(next)
        live = String(next)
      },
    })

    expect(Object.hasOwn(el, "value")).toBe(false)
    expect(writes).toEqual(["pre-upgrade-value"])
    expect(el.value).toBe("pre-upgrade-value")
  })

  it.each(overlayTags)("%s coerces .open to a boolean", async (tag) => {
    const component = await mount(tag, { attrs: overlayAttrs(tag) })
    const element = component.element as Overlay
    element.open = "yes" as unknown as boolean
    await flush()
    expect(element.open).toBe(true)
    element.open = 0 as unknown as boolean
    await flush()
    expect(element.open).toBe(false)
    component.unmount()
  })

  it("keeps the first registered accessor across repeated installLiveProperty calls (reconnect)", () => {
    class ReconnectControl extends HTMLElement {}
    customElements.define("test-live-prop-reconnect", ReconnectControl)

    const el = new ReconnectControl() as HTMLElement & { open: boolean }
    let firstState = true
    let secondState = false

    installLiveProperty(el, "open", {
      get: () => firstState,
      set(next) {
        firstState = Boolean(next)
      },
    })
    installLiveProperty(el, "open", {
      get: () => secondState,
      set(next) {
        secondState = Boolean(next)
      },
    })

    expect(el.open).toBe(true)
    el.open = false
    expect(firstState).toBe(false)
    expect(secondState).toBe(false)
    el.open = true
    expect(firstState).toBe(true)
    expect(secondState).toBe(false)
  })

  it.each(overlayTags)(
    "%s keeps live state across writes and a reconnect, without touching the attribute",
    async (tag) => {
      const component = await mount(tag, { attrs: overlayAttrs(tag) })
      const element = component.element as Overlay
      element.open = true
      await flush()
      expect(element.open).toBe(true)
      expect(element.hasAttribute("open")).toBe(false)
      expect(Object.hasOwn(element, "open")).toBe(false)

      await move(element)
      expect(element.open).toBe(true)
      element.open = false
      await flush()
      expect(element.open).toBe(false)
      component.unmount()
    },
  )

  it("tells the runtime about the live names of each class", () => {
    class LiveBase extends HTMLElement {}
    class LiveSub extends LiveBase {}
    customElements.define("test-live-prop-base-names", LiveBase)
    customElements.define("test-live-prop-sub-names", LiveSub)
    const names = (type: typeof HTMLElement) =>
      (type.prototype as unknown as Record<symbol, Set<string>>)[Symbol.for("naos.live")]
    const access = { get: () => undefined, set: () => {} }

    expect(names(LiveBase)).toBeUndefined()
    installLiveProperty(new LiveBase(), "open", access)
    installLiveProperty(new LiveSub(), "value", access)

    expect([...names(LiveBase)!]).toEqual(["open"])
    expect([...names(LiveSub)!]).toEqual(["value"])
  })

  it("delegates to inherited prototype descriptors on subclasses before connect", () => {
    class BaseControl extends HTMLElement {
      #backing = "base-default"
      get value() {
        return this.#backing
      }
      set value(next: string) {
        this.#backing = next
      }
    }
    class SubControl extends BaseControl {}
    customElements.define("test-live-prop-sub", SubControl)

    const first = new SubControl()
    let firstLive = "sub-live"
    installLiveProperty(first, "value", {
      get: () => firstLive,
      set(next) {
        firstLive = String(next)
      },
    })

    const second = new SubControl()
    expect(second.value).toBe("base-default")
    second.value = "sub-pre-connect"
    expect(second.value).toBe("sub-pre-connect")
    expect(Object.hasOwn(second, "value")).toBe(false)

    let secondLive = second.value
    installLiveProperty(second, "value", {
      get: () => secondLive,
      set(next) {
        secondLive = String(next)
      },
    })
    expect(second.value).toBe("sub-pre-connect")
    expect(first.value).toBe("sub-live")
  })
})
