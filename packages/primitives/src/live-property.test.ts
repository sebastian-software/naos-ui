// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/checkbox.mjs"
import "../dist/combobox.mjs"
import "../dist/combobox-item.mjs"
import "../dist/dialog.mjs"
import "../dist/select.mjs"
import "../dist/select-item.mjs"
import "../dist/slider.mjs"
import "../dist/switch.mjs"
import "../dist/toggle.mjs"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { createBinaryControlBinding } from "./internal/ui-sdk/binary-control.js"
import { createCheckboxBinding } from "./internal/ui-sdk/checkbox.js"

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

async function move(element: HTMLElement) {
  const container = document.createElement("div")
  document.body.append(container)
  container.append(element)
  await flush()
}

const representativePrimitives: ReadonlyArray<{
  tag: string
  props: readonly string[]
  markup?: string
}> = [
  { tag: "naos-checkbox", props: ["checked", "indeterminate"] },
  { tag: "naos-switch", props: ["checked"] },
  { tag: "naos-toggle", props: ["pressed"] },
  { tag: "naos-dialog", props: ["open"] },
  {
    tag: "naos-select",
    props: ["value"],
    markup: `<naos-select-item value="one" label="One"></naos-select-item>
      <naos-select-item value="two" label="Two"></naos-select-item>`,
  },
  {
    tag: "naos-combobox",
    props: ["value"],
    markup: `<naos-combobox-item value="one" label="One"></naos-combobox-item>
      <naos-combobox-item value="two" label="Two"></naos-combobox-item>`,
  },
  { tag: "naos-slider", props: ["value"] },
]

describe("prototype-backed live host properties (#542)", () => {
  it.each(representativePrimitives)(
    "$tag defines $props on its class prototype once and never on instances",
    async ({ tag, props, markup }) => {
      const defineSpy = vi.spyOn(Object, "defineProperty")
      const definePropsSpy = vi.spyOn(Object, "defineProperties")
      const elements: HTMLElement[] = []

      for (let index = 0; index < 10; index += 1) {
        const element = document.createElement(tag)
        if (markup) element.innerHTML = markup
        document.body.append(element)
        elements.push(element)
      }
      await flush()

      const proto = Object.getPrototypeOf(elements[0]!) as object
      const instanceSet = new Set<object>(elements)

      for (const name of props) {
        for (const element of elements) {
          expect(Object.hasOwn(element, name)).toBe(false)
        }
        const protoDescriptor = Object.getOwnPropertyDescriptor(proto, name)
        expect(protoDescriptor?.get).toBeTypeOf("function")
        expect(protoDescriptor?.set).toBeTypeOf("function")

        const protoCalls = defineSpy.mock.calls.filter(
          ([target, key]) => target === proto && key === name,
        )
        expect(protoCalls).toHaveLength(1)
      }

      const instanceDefineCalls = defineSpy.mock.calls.filter(([target]) =>
        instanceSet.has(target as object),
      )
      const instanceDefinePropsCalls = definePropsSpy.mock.calls.filter(([target]) =>
        instanceSet.has(target as object),
      )
      expect(instanceDefineCalls).toHaveLength(0)
      expect(instanceDefinePropsCalls).toHaveLength(0)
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

  it("preserves pre-connect reads and writes on real primitives after prototype installation", async () => {
    // Checkbox: mount one so prototype is patched, then configure a second before connect.
    const firstCheckbox = await mount("naos-checkbox")
    const cb = document.createElement("naos-checkbox") as HTMLElement & {
      checked: boolean
      indeterminate: boolean
    }
    expect(cb.checked).toBe(false)
    expect(cb.indeterminate).toBe(false)
    cb.checked = true
    cb.indeterminate = true
    expect(cb.checked).toBe(true)
    expect(cb.indeterminate).toBe(true)

    const mountedCb = await mount(cb)
    expect(Object.hasOwn(cb, "checked")).toBe(false)
    expect(Object.hasOwn(cb, "indeterminate")).toBe(false)
    expect(cb.checked).toBe(true)
    expect(cb.indeterminate).toBe(true)
    firstCheckbox.unmount()
    mountedCb.unmount()

    // Select: configure .value before connect, then verify live updates after connect.
    const firstSelect = await mount("naos-select")
    const select = document.createElement("naos-select") as HTMLElement & { value: string }
    select.innerHTML = `<naos-select-item value="one" label="One"></naos-select-item>
      <naos-select-item value="two" label="Two"></naos-select-item>`
    expect(select.value).toBe("")
    select.value = "two"
    expect(select.value).toBe("two")

    const mountedSelect = await mount(select)
    expect(Object.hasOwn(select, "value")).toBe(false)
    expect(select.value).toBe("two")
    expect(mountedSelect.queryPart("value")?.textContent).toBe("Two")
    firstSelect.unmount()
    mountedSelect.unmount()

    // Dialog: configure .open before connect, then verify live reads/writes after connect.
    const firstDialog = await mount("naos-dialog")
    const dialog = document.createElement("naos-dialog") as HTMLElement & { open: boolean }
    expect(dialog.open).toBe(false)
    dialog.open = true
    expect(dialog.open).toBe(true)

    const mountedDialog = await mount(dialog)
    expect(Object.hasOwn(dialog, "open")).toBe(false)
    expect(dialog.open).toBe(true)
    firstDialog.unmount()
    mountedDialog.unmount()
  })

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

  it("adopts pre-upgrade own properties with Boolean coercion in checkbox and binary-control bindings", () => {
    class FakeCheckboxHost extends HTMLElement {}
    customElements.define("test-live-prop-checkbox-host", FakeCheckboxHost)

    const cbHost = new FakeCheckboxHost() as HTMLElement & {
      checked: boolean
      indeterminate: boolean
    }
    Object.defineProperty(cbHost, "checked", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: "truthy-string",
    })
    Object.defineProperty(cbHost, "indeterminate", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: 1,
    })

    let selectedValue = false
    let mixedValue = false
    const selected = Object.assign(() => selectedValue, {
      set(next: boolean) {
        selectedValue = next
      },
    })
    const mixed = Object.assign(() => mixedValue, {
      set(next: boolean) {
        mixedValue = next
      },
    })
    const cbBinding = createCheckboxBinding({
      element: cbHost,
      selected,
      mixed,
      flush() {},
      onChange() {},
    })
    cbBinding.connect()

    expect(Object.hasOwn(cbHost, "checked")).toBe(false)
    expect(Object.hasOwn(cbHost, "indeterminate")).toBe(false)
    expect(cbHost.checked).toBe(true)
    expect(cbHost.indeterminate).toBe(true)

    cbHost.checked = 0 as unknown as boolean
    cbHost.indeterminate = "" as unknown as boolean
    expect(cbHost.checked).toBe(false)
    expect(cbHost.indeterminate).toBe(false)
    cbBinding.disconnect()

    class FakeToggleHost extends HTMLElement {}
    customElements.define("test-live-prop-toggle-host", FakeToggleHost)

    const toggleHost = new FakeToggleHost() as HTMLElement & { pressed: boolean }
    Object.defineProperty(toggleHost, "pressed", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: "yes",
    })

    let activeValue = false
    const active = Object.assign(() => activeValue, {
      set(next: boolean) {
        activeValue = next
      },
    })
    const toggleBinding = createBinaryControlBinding({
      element: toggleHost,
      property: "pressed",
      active,
      flush() {},
      onChange() {},
      create() {
        return {
          set() {
            return true
          },
          destroy() {},
        }
      },
    })
    toggleBinding.connect()

    expect(Object.hasOwn(toggleHost, "pressed")).toBe(false)
    expect(toggleHost.pressed).toBe(true)
    toggleHost.pressed = 0 as unknown as boolean
    expect(toggleHost.pressed).toBe(false)
    toggleBinding.disconnect()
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

  it("preserves live state across live writes and disconnect/reconnect on real primitives", async () => {
    // Checkbox
    const cbComp = await mount("naos-checkbox")
    const cb = cbComp.element as HTMLElement & { checked: boolean; indeterminate: boolean }
    cb.checked = true
    cb.indeterminate = true
    await flush()
    expect(cb.checked).toBe(true)
    expect(cb.indeterminate).toBe(true)
    expect(cb.hasAttribute("checked")).toBe(false)
    expect(Object.hasOwn(cb, "checked")).toBe(false)
    expect(Object.hasOwn(cb, "indeterminate")).toBe(false)

    await move(cb)
    expect(cb.checked).toBe(true)
    expect(cb.indeterminate).toBe(true)
    cbComp.unmount()

    // Switch
    const swComp = await mount("naos-switch")
    const sw = swComp.element as HTMLElement & { checked: boolean }
    sw.checked = true
    await flush()
    expect(sw.checked).toBe(true)
    expect(sw.hasAttribute("checked")).toBe(false)
    expect(Object.hasOwn(sw, "checked")).toBe(false)

    await move(sw)
    expect(sw.checked).toBe(true)
    swComp.unmount()

    // Toggle
    const toggleComp = await mount("naos-toggle")
    const toggle = toggleComp.element as HTMLElement & { pressed: boolean }
    toggle.pressed = true
    await flush()
    expect(toggle.pressed).toBe(true)
    expect(toggle.hasAttribute("pressed")).toBe(false)
    expect(Object.hasOwn(toggle, "pressed")).toBe(false)

    await move(toggle)
    expect(toggle.pressed).toBe(true)
    toggleComp.unmount()

    // Dialog (non-modal so happy-dom doesn't fire a synchronous close during :modal reopen)
    const dialogComp = await mount("naos-dialog", { attrs: { modal: "false" } })
    const dialog = dialogComp.element as HTMLElement & { open: boolean }
    dialog.open = true
    await flush()
    expect(dialog.open).toBe(true)
    expect(dialog.hasAttribute("open")).toBe(false)
    expect(Object.hasOwn(dialog, "open")).toBe(false)

    await move(dialog)
    expect(dialog.open).toBe(true)
    dialog.open = false
    await flush()
    expect(dialog.open).toBe(false)
    dialogComp.unmount()

    // Select
    const select = document.createElement("naos-select") as HTMLElement & { value: string }
    select.innerHTML = `<naos-select-item value="one" label="One"></naos-select-item>
      <naos-select-item value="two" label="Two"></naos-select-item>`
    const selectComp = await mount(select)
    select.value = "two"
    await flush()
    expect(select.value).toBe("two")
    expect(select.hasAttribute("value")).toBe(false)
    expect(Object.hasOwn(select, "value")).toBe(false)

    await move(select)
    expect(select.value).toBe("two")
    selectComp.unmount()

    // Combobox
    const combobox = document.createElement("naos-combobox") as HTMLElement & { value: string }
    combobox.innerHTML = `<naos-combobox-item value="one" label="One"></naos-combobox-item>
      <naos-combobox-item value="two" label="Two"></naos-combobox-item>`
    const comboboxComp = await mount(combobox)
    combobox.value = "two"
    await flush()
    expect(combobox.value).toBe("two")
    expect(combobox.hasAttribute("value")).toBe(false)
    expect(Object.hasOwn(combobox, "value")).toBe(false)

    await move(combobox)
    expect(combobox.value).toBe("two")
    comboboxComp.unmount()

    // Slider
    const sliderComp = await mount("naos-slider")
    const slider = sliderComp.element as HTMLElement & { value: number }
    slider.value = 75
    await flush()
    expect(slider.value).toBe(75)
    expect(slider.hasAttribute("value")).toBe(false)
    expect(Object.hasOwn(slider, "value")).toBe(false)

    await move(slider)
    expect(slider.value).toBe(75)
    sliderComp.unmount()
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
