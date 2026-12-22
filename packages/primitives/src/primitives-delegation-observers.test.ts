// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/accordion.mjs"
import "../dist/accordion-item.mjs"
import "../dist/checkbox.mjs"
import "../dist/combobox.mjs"
import "../dist/combobox-item.mjs"
import "../dist/dropdown.mjs"
import "../dist/listbox.mjs"
import "../dist/listbox-item.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/radio.mjs"
import "../dist/radio-group.mjs"
import "../dist/segmented-control.mjs"
import "../dist/segmented-item.mjs"
import "../dist/select.mjs"
import "../dist/select-item.mjs"
import "../dist/slider.mjs"
import "../dist/switch.mjs"
import "../dist/tab.mjs"
import "../dist/tab-panel.mjs"
import "../dist/tabs.mjs"
import "../dist/toggle.mjs"
import "../dist/toggle-group.mjs"
import "../dist/toggle-item.mjs"
import { decorateCalendar } from "./internal/ui-sdk/date-picker.js"
import { exposeSliderThumb } from "./internal/ui-sdk/slider.js"

beforeAll(() => {
  if (typeof HTMLElement.prototype.attachInternals === "function") return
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
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function trackMutationObservers() {
  const NativeObserver = globalThis.MutationObserver
  const counts = { constructed: 0, observed: 0, disconnected: 0 }
  const observedTargets: Node[] = []
  const observations: Array<{ target: Node; options?: MutationObserverInit }> = []
  globalThis.MutationObserver = class extends NativeObserver {
    constructor(callback: MutationCallback) {
      super(callback)
      counts.constructed += 1
    }
    override observe(target: Node, options?: MutationObserverInit) {
      counts.observed += 1
      observedTargets.push(target)
      observations.push({ target, options })
      super.observe(target, options)
    }
    override disconnect() {
      counts.disconnected += 1
      super.disconnect()
    }
  } as typeof MutationObserver
  return {
    counts,
    observedTargets,
    observations,
    restore() {
      globalThis.MutationObserver = NativeObserver
    },
  }
}

describe("compound collections delegate events and keep persistent observers (#542)", () => {
  it.each([
    {
      tag: "naos-accordion",
      itemTag: "naos-accordion-item",
      html: `<naos-accordion-item value="one" label="One">Body 1</naos-accordion-item>
             <naos-accordion-item value="two" label="Two">Body 2</naos-accordion-item>
             <naos-accordion-item value="three" label="Three">Body 3</naos-accordion-item>`,
      clickTarget: (item: HTMLElement) =>
        item.shadowRoot!.querySelector<HTMLElement>('[part~="trigger"]')!,
      expectedState: "two",
    },
    {
      tag: "naos-tabs",
      itemTag: "naos-tab",
      html: `<naos-tab value="one">One</naos-tab>
             <naos-tab value="two">Two</naos-tab>
             <naos-tab value="three">Three</naos-tab>
             <naos-tab-panel value="one">Panel 1</naos-tab-panel>
             <naos-tab-panel value="two">Panel 2</naos-tab-panel>
             <naos-tab-panel value="three">Panel 3</naos-tab-panel>`,
      clickTarget: (item: HTMLElement) => item,
      expectedState: "two",
    },
    {
      tag: "naos-segmented-control",
      itemTag: "naos-segmented-item",
      html: `<naos-segmented-item value="one" label="One"></naos-segmented-item>
             <naos-segmented-item value="two" label="Two"></naos-segmented-item>
             <naos-segmented-item value="three" label="Three"></naos-segmented-item>`,
      clickTarget: (item: HTMLElement) => item,
      expectedState: "two",
    },
    {
      tag: "naos-toggle-group",
      itemTag: "naos-toggle-item",
      html: `<naos-toggle-item value="one" label="One"></naos-toggle-item>
             <naos-toggle-item value="two" label="Two"></naos-toggle-item>
             <naos-toggle-item value="three" label="Three"></naos-toggle-item>`,
      clickTarget: (item: HTMLElement) => item,
      expectedState: "two",
    },
  ])(
    "$tag does not recreate MutationObservers or re-attach listeners on selection changes",
    async ({ tag, itemTag, html, clickTarget, expectedState }) => {
      const tracker = trackMutationObservers()
      try {
        const host = document.createElement(tag)
        host.innerHTML = html
        const component = await mount(host)
        await flush()

        // Exactly one persistent MutationObserver per collection host (including naos-tabs).
        expect(tracker.observedTargets.filter((target) => target === host)).toHaveLength(1)

        const items = Array.from(host.querySelectorAll<HTMLElement>(itemTag))
        const targets = items.map(clickTarget)
        const addSpies = [
          vi.spyOn(host, "addEventListener"),
          ...items.map((item) => vi.spyOn(item, "addEventListener")),
          ...targets
            .filter((target, index) => target !== items[index])
            .map((target) => vi.spyOn(target, "addEventListener")),
        ]
        const removeSpies = [
          vi.spyOn(host, "removeEventListener"),
          ...items.map((item) => vi.spyOn(item, "removeEventListener")),
          ...targets
            .filter((target, index) => target !== items[index])
            .map((target) => vi.spyOn(target, "removeEventListener")),
        ]
        const beforeObserved = tracker.counts.observed
        const beforeDisconnected = tracker.counts.disconnected

        // Click across items multiple times.
        targets[1]!.click()
        await flush()
        expect(component.queryPart("root")?.getAttribute("data-state")).toBe(expectedState)

        targets[2]!.click()
        await flush()
        targets[0]!.click()
        await flush()

        // Zero observer churn and zero listener churn on selection changes.
        expect(tracker.counts.observed).toBe(beforeObserved)
        expect(tracker.counts.disconnected).toBe(beforeDisconnected)
        for (const spy of addSpies) expect(spy).not.toHaveBeenCalled()
        for (const spy of removeSpies) expect(spy).not.toHaveBeenCalled()

        component.unmount()
        expect(tracker.counts.disconnected).toBe(beforeDisconnected + 1)
      } finally {
        tracker.restore()
      }
    },
  )

  it("naos-accordion delegates focusin/focusout and arrow navigation without per-trigger listeners", async () => {
    const host = document.createElement("naos-accordion")
    host.innerHTML = `
      <naos-accordion-item value="a" label="A">Body A</naos-accordion-item>
      <naos-accordion-item value="b" label="B" disabled>Body B</naos-accordion-item>
      <naos-accordion-item value="c" label="C">Body C</naos-accordion-item>`
    const component = await mount(host)
    await flush()

    const items = Array.from(host.querySelectorAll<HTMLElement>("naos-accordion-item"))
    const triggerA = items[0]!.shadowRoot!.querySelector<HTMLButtonElement>('[part~="trigger"]')!
    const triggerC = items[2]!.shadowRoot!.querySelector<HTMLButtonElement>('[part~="trigger"]')!

    triggerA.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }))
    expect(items[0]!.hasAttribute("data-focus")).toBe(true)
    expect(triggerA.hasAttribute("data-focus")).toBe(true)

    triggerA.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }))
    expect(items[0]!.hasAttribute("data-focus")).toBe(false)

    triggerA.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, composed: true }),
    )
    expect(items[2]!.shadowRoot!.activeElement).toBe(triggerC)
    component.unmount()
  })
})

describe("naos-radio-group coalesces bulk connect/disconnect and delegates events (#542)", () => {
  it("avoids O(N^3) compareDocumentPosition cascades and per-item listeners while keeping sync behavior", async () => {
    const count = 25
    const group = document.createElement("naos-radio-group")
    group.setAttribute("value", "r10")
    const radios: HTMLElement[] = []
    for (let i = 0; i < count; i += 1) {
      const radio = document.createElement("naos-radio")
      radio.setAttribute("value", `r${i}`)
      radio.setAttribute("label", `Radio ${i}`)
      radios.push(radio)
      group.append(radio)
    }

    const radioAddSpies = radios.map((radio) => vi.spyOn(radio, "addEventListener"))
    const compareSpy = vi.spyOn(Node.prototype, "compareDocumentPosition")

    const component = await mount(group)
    // Immediate sync state should already be initialized before extra microtasks.
    expect(radios[10]!.getAttribute("role")).toBe("radio")
    expect(radios[10]!.getAttribute("aria-checked")).toBe("true")
    expect(radios[10]!.tabIndex).toBe(0)
    expect(radios[0]!.getAttribute("aria-checked")).toBe("false")

    await flush()
    const mountComparisons = compareSpy.mock.calls.length
    // One O(N log N) sort for 25 items takes ~70-120 comparisons; O(N^2 log N) would be >1000.
    expect(mountComparisons).toBeLessThan(300)

    // Zero click/keydown listeners attached to individual radios (delegated on host).
    for (const spy of radioAddSpies) {
      const delegatedTypes = spy.mock.calls.filter(
        ([type]) => type === "click" || type === "keydown",
      )
      expect(delegatedTypes).toHaveLength(0)
    }

    // Clicking a radio selects it and reuses the cached order with zero re-sorting.
    compareSpy.mockClear()
    radios[15]!.click()
    await flush()
    expect(radios[15]!.getAttribute("aria-checked")).toBe("true")
    expect(radios[15]!.tabIndex).toBe(0)
    expect(radios[10]!.getAttribute("aria-checked")).toBe("false")
    expect(radios[10]!.tabIndex).toBe(-1)
    expect(compareSpy).not.toHaveBeenCalled()

    // Bulk disconnect runs zero comparisons once the group is destroyed.
    component.unmount()
    await flush()
    expect(compareSpy).not.toHaveBeenCalled()
  })
})

describe("menu and option-list observers ignore unrelated descendant mutations (#542)", () => {
  it("naos-menu ignores descendant badge updates without rebuilding item bindings", async () => {
    const menu = document.createElement("naos-menu")
    menu.innerHTML = `
      <button slot="trigger">Inbox <span id="trigger-badge">1</span></button>
      <naos-menu-item value="one">One <span id="item-badge">1</span></naos-menu-item>
      <naos-menu-item value="two">Two</naos-menu-item>`
    const component = await mount(menu)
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

  it.each([
    { tag: "naos-select", itemTag: "naos-select-item" },
    { tag: "naos-combobox", itemTag: "naos-combobox-item" },
    { tag: "naos-listbox", itemTag: "naos-listbox-item" },
  ])("$tag ignores unrelated descendant edits in light DOM", async ({ tag, itemTag }) => {
    const host = document.createElement(tag)
    host.innerHTML = `
      <${itemTag} value="alpha">Alpha <span class="badge">1</span></${itemTag}>
      <${itemTag} value="beta">Beta</${itemTag}>`
    const component = await mount(host)
    await flush()

    const querySpy = vi.spyOn(host, "querySelectorAll")
    const badge = host.querySelector(".badge")!
    badge.textContent = "42"
    const dot = document.createElement("i")
    badge.append(dot)
    await flush()

    expect(querySpy).not.toHaveBeenCalled()

    // Adding an actual option item still triggers refreshLightDom.
    const gamma = document.createElement(itemTag)
    gamma.setAttribute("value", "gamma")
    gamma.textContent = "Gamma"
    host.append(gamma)
    await flush()

    expect(querySpy).toHaveBeenCalled()
    expect(gamma.getAttribute("role")).toBe("option")
    component.unmount()
  })

  it("naos-select updates selected trigger label when rich option text changes without re-querying", async () => {
    const select = document.createElement("naos-select")
    select.setAttribute("value", "ie")
    select.innerHTML = `<naos-select-item value="ie"><strong>Ireland</strong></naos-select-item>`
    const component = await mount(select)
    await flush()

    const trigger = component.queryPart("trigger")!
    expect(trigger.textContent).toContain("Ireland")

    const querySpy = vi.spyOn(select, "querySelectorAll")
    select.querySelector("strong")!.textContent = "Éire"
    await flush()

    expect(querySpy).not.toHaveBeenCalled()
    expect(trigger.textContent).toContain("Éire")
    component.unmount()
  })
})

describe("controls sync attributes without per-instance MutationObservers (#542)", () => {
  it("naos-checkbox reflects checked and indeterminate attributes without a MutationObserver", async () => {
    const tracker = trackMutationObservers()
    try {
      const box = document.createElement("naos-checkbox") as HTMLElement & {
        checked: boolean
        indeterminate: boolean
      }
      const component = await mount(box)
      const control = component.queryPart<HTMLButtonElement>("control")!
      expect(tracker.counts.constructed).toBe(0)

      box.setAttribute("checked", "")
      await flush()
      expect(box.checked).toBe(true)
      expect(control.getAttribute("aria-checked")).toBe("true")

      box.removeAttribute("checked")
      await flush()
      expect(box.checked).toBe(false)
      expect(control.getAttribute("aria-checked")).toBe("false")

      box.setAttribute("indeterminate", "")
      await flush()
      expect(box.indeterminate).toBe(true)
      expect(control.getAttribute("aria-checked")).toBe("mixed")

      // Live property write marks dirty so attribute changes no longer overwrite live checkedness.
      box.checked = true
      box.removeAttribute("indeterminate")
      box.removeAttribute("checked")
      await flush()
      expect(box.checked).toBe(true)
      expect(box.indeterminate).toBe(false)
      expect(control.getAttribute("aria-checked")).toBe("true")

      component.unmount()
    } finally {
      tracker.restore()
    }
  })

  it.each([
    { tag: "naos-switch", prop: "checked", part: "track", on: "checked", off: "unchecked" },
    { tag: "naos-toggle", prop: "pressed", part: "control", on: "on", off: "off" },
  ] as const)(
    "$tag reflects $prop attribute changes without a MutationObserver",
    async ({ tag, prop, part, on, off }) => {
      const tracker = trackMutationObservers()
      try {
        const element = document.createElement(tag) as unknown as HTMLElement &
          Record<string, boolean>
        const component = await mount(element)
        const control = component.queryPart<HTMLElement>(part)!
        expect(tracker.counts.constructed).toBe(0)

        element.setAttribute(prop, "")
        await flush()
        expect(element[prop]).toBe(true)
        expect(control.getAttribute("data-state")).toBe(on)

        element.removeAttribute(prop)
        await flush()
        expect(element[prop]).toBe(false)
        expect(control.getAttribute("data-state")).toBe(off)

        // Once dirtied via live property, attribute changes keep the reset default separate.
        element[prop] = true
        element.removeAttribute(prop)
        await flush()
        expect(element[prop]).toBe(true)
        expect(control.getAttribute("data-state")).toBe(on)

        component.unmount()
      } finally {
        tracker.restore()
      }
    },
  )

  it("naos-slider keeps thumb visible without a MutationObserver and restores style on disconnect", async () => {
    const tracker = trackMutationObservers()
    try {
      const standalone = document.createElement("input")
      standalone.style.setProperty("opacity", "0")
      const release = exposeSliderThumb(standalone)
      expect(tracker.counts.constructed).toBe(0)
      expect(standalone.style.opacity).toBe("")
      standalone.style.setProperty("opacity", "0")
      expect(standalone.style.opacity).toBe("")
      release()
      standalone.style.setProperty("opacity", "0")
      expect(standalone.style.opacity).toBe("0")

      const component = await mount("naos-slider", { attrs: { value: "40", min: "0", max: "100" } })
      await flush()

      const thumb = component.queryPart<HTMLInputElement>("thumb")!
      // Neither naos-slider's host nor exposeSliderThumb attaches a style observer to host or thumb.
      expect(tracker.observedTargets).not.toContain(component.element)
      expect(
        tracker.observations.filter(
          (entry) =>
            entry.target === thumb &&
            entry.options?.attributeFilter?.length === 1 &&
            entry.options.attributeFilter[0] === "style",
        ),
      ).toHaveLength(0)

      thumb.style.setProperty("opacity", "0")
      thumb.style.setProperty("clip-path", "inset(50%)")
      thumb.style.setProperty("position", "absolute")
      expect(thumb.style.opacity).toBe("")
      expect(thumb.style.getPropertyValue("clip-path")).toBe("")
      expect(thumb.style.position).toBe("absolute")

      component.unmount()
      thumb.style.setProperty("opacity", "0")
      expect(thumb.style.opacity).toBe("0")
    } finally {
      tracker.restore()
    }
  })
})

describe("date-picker decorateCalendar memoizes formatter and filters mutations (#542)", () => {
  it("memoizes Intl.DateTimeFormat per locale and skips unrelated shadow mutations", async () => {
    const root = document.createElement("div")
    root.innerHTML = `
      <ui-date-picker locale="en-GB">
        <button part="trigger"></button>
        <ui-calendar-weekdays><ui-calendar-weekday></ui-calendar-weekday></ui-calendar-weekdays>
        <ui-calendar-weeks>
          <template></template>
          <ui-calendar-week>
            <ui-calendar-day value="2026-06-05"><span part="cell-trigger"></span></ui-calendar-day>
            <ui-calendar-day value="2026-06-06"><span part="cell-trigger"></span></ui-calendar-day>
          </ui-calendar-week>
        </ui-calendar-weeks>
        <span id="heading">June 2026</span>
      </ui-date-picker>`
    document.body.append(root)

    const NativeDateTimeFormat = Intl.DateTimeFormat
    let constructedFormatters = 0
    function TrackedDateTimeFormat(
      locales?: Intl.LocalesArgument,
      options?: Intl.DateTimeFormatOptions,
    ) {
      constructedFormatters += 1
      return new NativeDateTimeFormat(locales, options)
    }
    TrackedDateTimeFormat.prototype = NativeDateTimeFormat.prototype
    Intl.DateTimeFormat = TrackedDateTimeFormat as unknown as typeof Intl.DateTimeFormat

    let stop: (() => void) | undefined
    try {
      stop = decorateCalendar(root)

      const triggers = Array.from(root.querySelectorAll<HTMLElement>("[part~='cell-trigger']"))
      expect(triggers.map((el) => el.textContent)).toEqual(["5", "6"])
      expect(constructedFormatters).toBeLessThanOrEqual(2)

      // Unrelated shadow mutations do not re-query calendar parts or construct formatters.
      const querySpy = vi.spyOn(root, "querySelectorAll")
      constructedFormatters = 0
      root.querySelector("#heading")!.textContent = "July 2026"
      await flush()
      expect(querySpy).not.toHaveBeenCalled()
      expect(constructedFormatters).toBe(0)

      // Trigger attribute updates only repair trigger attributes without scanning days.
      const trigger = root.querySelector('[part~="trigger"]')!
      trigger.setAttribute("aria-haspopup", "dialog")
      await flush()
      expect(trigger.getAttribute("aria-haspopup")).toBe("grid")
      expect(querySpy).not.toHaveBeenCalled()

      // Adding a new day cell formats only that day using the cached locale formatter.
      const week = root.querySelector("ui-calendar-week")!
      const day = document.createElement("ui-calendar-day")
      day.setAttribute("value", "2026-06-07")
      day.innerHTML = `<span part="cell-trigger"></span>`
      week.append(day)
      await flush()
      expect(day.getAttribute("data-value")).toBe("2026-06-07")
      expect(day.querySelector("[part~='cell-trigger']")?.textContent).toBe("7")
      expect(constructedFormatters).toBe(0)
      expect(querySpy).not.toHaveBeenCalled()

      // Changing locale reformats days and caches the new locale.
      root.querySelector("ui-date-picker")!.setAttribute("locale", "ja-JP")
      await flush()
      expect(day.querySelector("[part~='cell-trigger']")?.textContent).toBe("7日")
      expect(constructedFormatters).toBeGreaterThanOrEqual(1)
    } finally {
      stop?.()
      Intl.DateTimeFormat = NativeDateTimeFormat
    }
  })
})
