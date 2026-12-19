// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import "../dist/accordion.mjs"
import "../dist/accordion-item.mjs"
import "../dist/collapsible.mjs"
import "../dist/combobox.mjs"
import "../dist/combobox-item.mjs"
import "../dist/context-menu.mjs"
import "../dist/dropdown.mjs"
import "../dist/editable.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/pin-input.mjs"
import "../dist/radio.mjs"
import "../dist/radio-group.mjs"
import "../dist/rating-group.mjs"
import "../dist/segmented-control.mjs"
import "../dist/segmented-item.mjs"
import "../dist/select.mjs"
import "../dist/select-item.mjs"
import "../dist/tab.mjs"
import "../dist/tab-panel.mjs"
import "../dist/tabs.mjs"
import "../dist/tooltip.mjs"

type Flags = Partial<Record<keyof ValidityState, boolean>>

// happy-dom has no ElementInternals. This one records the validity a control
// reports, which is all the form tests below need.
beforeAll(() => {
  HTMLElement.prototype.attachInternals = function attachInternals() {
    let flags: Flags = {}
    let message = ""
    const internals = {
      form: null,
      labels: [] as unknown as NodeList,
      shadowRoot: null,
      states: new Set(),
      get validationMessage() {
        return message
      },
      get validity() {
        const valid = !Object.values(flags).some(Boolean)
        return { ...flags, valid } as ValidityState
      },
      willValidate: true,
      checkValidity: () => internals.validity.valid,
      reportValidity: () => internals.validity.valid,
      setFormValue: () => {},
      setValidity(next: Flags = {}, nextMessage = "") {
        flags = { ...next }
        message = Object.values(next).some(Boolean) ? nextMessage : ""
      },
    }
    return internals as unknown as ElementInternals
  }
})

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

describe("naos-accordion item ids (#299)", () => {
  it("keeps author ids and never repeats generated ones across accordions", async () => {
    const first = document.createElement("naos-accordion")
    first.innerHTML = `<naos-accordion-item id="shipping" value="one" label="One">A</naos-accordion-item>
      <naos-accordion-item value="two" label="Two">B</naos-accordion-item>`
    const second = document.createElement("naos-accordion")
    second.innerHTML = `<naos-accordion-item value="one" label="One">C</naos-accordion-item>
      <naos-accordion-item value="two" label="Two">D</naos-accordion-item>`
    const a = await mount(first)
    const b = await mount(second)
    await flush()

    expect(document.getElementById("shipping")).toBe(first.querySelector("naos-accordion-item"))
    const ids = Array.from(document.querySelectorAll("naos-accordion-item"), (item) => item.id)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)

    // The trigger still controls its own region inside the item's shadow root.
    const item = second.querySelector("naos-accordion-item")!
    const trigger = item.shadowRoot!.querySelector('[part~="trigger"]')!
    const content = item.shadowRoot!.querySelector('[part~="content"]')!
    expect(item.shadowRoot!.getElementById(trigger.getAttribute("aria-controls")!)).toBe(content)
    expect(item.shadowRoot!.getElementById(content.getAttribute("aria-labelledby")!)).toBe(trigger)
    a.unmount()
    b.unmount()
  })
})

describe("naos-accordion generated ids skip ids already taken (#299)", () => {
  it("suffixes a generated id an author already uses", async () => {
    const accordion = document.createElement("naos-accordion")
    accordion.innerHTML = `<naos-accordion-item value="one" label="One">A</naos-accordion-item>`
    const component = await mount(accordion)
    await flush()
    const item = accordion.querySelector("naos-accordion-item")!
    const prefix = item.id.replace(/-item-one$/, "")
    const taken = document.createElement("div")
    taken.id = `${prefix}-item-two`
    document.body.append(taken)

    item.setAttribute("value", "two")
    await flush()

    expect(item.id).toBe(`${prefix}-item-two-2`)
    expect(document.getElementById(taken.id)).toBe(taken)
    component.unmount()
  })
})

describe("live .value and .open (#301)", () => {
  it("naos-select follows the picked option and applies later writes", async () => {
    const select = document.createElement("naos-select") as HTMLElement & { value: string }
    select.setAttribute("value", "one")
    select.innerHTML = `<naos-select-item value="one" label="One"></naos-select-item>
      <naos-select-item value="two" label="Two"></naos-select-item>
      <naos-select-item value="three" label="Three"></naos-select-item>`
    const component = await mount(select)
    const changes = component.capture<{ value: string }>("naos-change")
    component.queryPart<HTMLElement>("trigger")?.click()
    await flush()
    select.querySelector<HTMLElement>('naos-select-item[value="two"]')!.click()
    await flush()
    expect(select.value).toBe("two")

    select.value = "three"
    await flush()
    expect(select.value).toBe("three")
    expect(component.queryPart("value")?.textContent).toBe("Three")
    // Like a native control, a script write doesn't report a change.
    expect(changes.details).toEqual([{ value: "two" }])
    // The attribute still holds the reset default.
    expect(select.getAttribute("value")).toBe("one")
    component.unmount()
  })

  it.each([
    {
      tag: "naos-radio-group",
      items: `<naos-radio value="one" label="One"></naos-radio>
        <naos-radio value="two" label="Two"></naos-radio>`,
      item: "naos-radio",
    },
    {
      tag: "naos-segmented-control",
      items: `<naos-segmented-item value="one" label="One"></naos-segmented-item>
        <naos-segmented-item value="two" label="Two"></naos-segmented-item>`,
      item: "naos-segmented-item",
    },
  ])("$tag follows the selected item and applies later writes", async ({ tag, items, item }) => {
    const group = document.createElement(tag) as HTMLElement & { value: string }
    group.innerHTML = items
    const component = await mount(group)
    const changes = component.capture<{ value: string }>("naos-change")
    const second = group.querySelector<HTMLElement>(`${item}[value="two"]`)!
    ;(second.shadowRoot?.querySelector<HTMLElement>('[part~="trigger"]') ?? second).click()
    await flush()
    expect(group.value).toBe("two")

    group.value = "one"
    await flush()
    expect(group.value).toBe("one")
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("one")
    expect(changes.details).toEqual([{ value: "two" }])
    component.unmount()
  })

  it("naos-rating-group follows the rating and applies later writes", async () => {
    const component = await mount("naos-rating-group")
    const element = component.element as HTMLElement & { value: number }
    component.queryAll<HTMLElement>('[part~="item"]')[2]?.click()
    await flush()
    expect(element.value).toBe(3)

    element.value = 5
    await flush()
    expect(element.value).toBe(5)
    expect(component.queryPart("root")?.getAttribute("data-value")).toBe("5")
    component.unmount()
  })

  it("naos-rating-group syncs the form when a listener writes the reported value", async () => {
    const component = await mount("naos-rating-group", { attrs: { required: "" } })
    const element = component.element as HTMLElement & {
      value: number
      checkValidity(): boolean
    }
    const seen: boolean[] = []
    element.addEventListener("naos-change", (event) => {
      element.value = (event as CustomEvent<{ value: number }>).detail.value
      seen.push(element.checkValidity())
    })
    component.queryAll<HTMLElement>('[part~="item"]')[1]?.click()
    expect(seen).toEqual([true])
    component.unmount()
  })

  it("naos-collapsible applies an .open veto from its own open-change listener", async () => {
    const component = await mount("naos-collapsible")
    const element = component.element as HTMLElement & { open: boolean }
    const veto = (event: Event) => {
      if ((event as CustomEvent<{ open: boolean }>).detail.open) element.open = false
    }
    element.addEventListener("naos-open-change", veto)
    const trigger = component.queryPart<HTMLButtonElement>("trigger")!
    trigger.click()
    await flush()
    expect(element.open).toBe(false)
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("closed")

    element.removeEventListener("naos-open-change", veto)
    trigger.click()
    await flush()
    expect(element.open).toBe(true)
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("open")
    component.unmount()
  })

  it("naos-rating-group clamps writes to the current count", async () => {
    const component = await mount("naos-rating-group")
    const element = component.element as HTMLElement & { value: number; count: number }
    await component.setProps({ count: 3 })
    element.value = 5
    await flush()
    expect(element.value).toBe(3)
    component.unmount()
  })

  it("naos-editable follows typed text and applies later writes", async () => {
    const component = await mount("naos-editable")
    const element = component.element as HTMLElement & { value: string }
    const input = component.queryPart<HTMLInputElement>("input")!
    input.value = "typed"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await flush()
    expect(element.value).toBe("typed")

    element.value = "set"
    await flush()
    expect(component.queryPart("preview")?.textContent).toBe("set")
    component.unmount()
  })

  it.each(["naos-collapsible", "naos-dropdown"])(
    "%s follows the trigger and applies later writes to .open",
    async (tag) => {
      const component = await mount(tag)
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
    },
  )
})

describe("live .value and .open on the remaining primitives (#301)", () => {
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

  it("naos-combobox follows the picked option and applies later writes", async () => {
    const combobox = document.createElement("naos-combobox") as HTMLElement & { value: string }
    combobox.setAttribute("value", "one")
    combobox.innerHTML = `<naos-combobox-item value="one" label="One"></naos-combobox-item>
      <naos-combobox-item value="two" label="Two"></naos-combobox-item>
      <naos-combobox-item value="three" label="Three"></naos-combobox-item>`
    const component = await mount(combobox)
    const changes = component.capture<{ value: string }>("naos-change")
    component.queryPart<HTMLElement>("trigger")?.click()
    await flush()
    combobox.querySelector<HTMLElement>('naos-combobox-item[value="two"]')!.click()
    await flush()
    expect(combobox.value).toBe("two")

    combobox.value = "three"
    await flush()
    expect(combobox.value).toBe("three")
    expect(component.queryPart<HTMLInputElement>("input")?.value).toBe("Three")
    expect(changes.details).toEqual([{ value: "two" }])
    expect(combobox.getAttribute("value")).toBe("one")
    component.unmount()
  })

  it("naos-pin-input applies writes through its pattern, without a change", async () => {
    const component = await mount("naos-pin-input")
    const element = component.element as HTMLElement & { value: string }
    const changes = component.capture("naos-change")
    const completes = component.capture("naos-complete")
    element.value = "1a23"
    await flush()
    expect(element.value).toBe("123")
    const inputs = component.queryAll<HTMLInputElement>('[part~="input"]')
    expect(inputs.map((input) => input.value)).toEqual(["1", "2", "3", ""])
    element.value = "1234"
    await flush()
    expect(element.value).toBe("1234")
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("complete")
    expect(changes.details).toEqual([])
    expect(completes.details).toEqual([])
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

  it("naos-pin-input filters a value written while disconnected", async () => {
    const component = await mount("naos-pin-input")
    const element = component.element as HTMLElement & { value: string }
    element.remove()
    element.value = "1a2345"
    document.body.append(element)
    await flush()
    expect(element.value).toBe("1234")
    element.value = "12"
    await flush()
    expect(element.value).toBe("12")
    component.unmount()
  })
})

describe("required blocks submit (#302)", () => {
  it.each([
    {
      tag: "naos-editable",
      fill: (element: HTMLElement) => ((element as never as { value: string }).value = "x"),
    },
    {
      tag: "naos-rating-group",
      fill: (element: HTMLElement) => ((element as never as { value: number }).value = 2),
    },
  ])("$tag reports valueMissing until it has a value", async ({ tag, fill }) => {
    const component = await mount(tag, { attrs: { required: "", name: "field" } })
    const element = component.element as HTMLElement & {
      checkValidity(): boolean
      validity: ValidityState
    }
    await flush()
    expect(element.checkValidity()).toBe(false)
    expect(element.validity.valueMissing).toBe(true)

    // A script write updates validity at once, so an immediate submit sees it.
    fill(element)
    expect(element.checkValidity()).toBe(true)
    component.unmount()
  })

  // naos-date-picker needs a real browser: see form-submission.spec.ts.
  it.each(["naos-editable", "naos-rating-group"])(
    "%s stays valid without required",
    async (tag) => {
      const component = await mount(tag, { attrs: { name: "field" } })
      await flush()
      expect(
        (component.element as HTMLElement & { checkValidity(): boolean }).checkValidity(),
      ).toBe(true)
      component.unmount()
    },
  )
})

describe("custom-mode naos-tabs links tabs and panels (#303)", () => {
  it("sets aria-controls and aria-labelledby, keeping author ids", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="a" id="tab-a">A</naos-tab>
      <naos-tab value="b">B</naos-tab>
      <naos-tab-panel value="a">Panel A</naos-tab-panel>
      <naos-tab-panel value="b" id="panel-b">Panel B</naos-tab-panel>`
    const other = document.createElement("naos-tabs")
    other.innerHTML = `
      <naos-tab value="a">A</naos-tab>
      <naos-tab-panel value="a">Panel A</naos-tab-panel>`
    const a = await mount(tabs)
    const b = await mount(other)
    await flush()

    for (const host of [tabs, other]) {
      for (const tab of host.querySelectorAll("naos-tab")) {
        const value = tab.getAttribute("value")
        const panel = host.querySelector(`naos-tab-panel[value="${value}"]`)!
        expect(tab.id).not.toBe("")
        expect(panel.id).not.toBe("")
        expect(tab.getAttribute("aria-controls")).toBe(panel.id)
        expect(panel.getAttribute("aria-labelledby")).toBe(tab.id)
      }
    }
    expect(tabs.querySelector('naos-tab[value="a"]')!.id).toBe("tab-a")
    expect(tabs.querySelector('naos-tab-panel[value="b"]')!.id).toBe("panel-b")
    const ids = Array.from(document.querySelectorAll("naos-tab, naos-tab-panel"), (el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
    a.unmount()
    b.unmount()
  })

  it("unlinks a tab whose value was removed", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="a">A</naos-tab>
      <naos-tab value="b">B</naos-tab>
      <naos-tab-panel value="a">Panel A</naos-tab-panel>
      <naos-tab-panel value="b">Panel B</naos-tab-panel>`
    const component = await mount(tabs)
    await flush()
    const [first, second] = Array.from(tabs.querySelectorAll("naos-tab"))
    const panelA = tabs.querySelector('naos-tab-panel[value="a"]')!
    first!.removeAttribute("value")
    second!.setAttribute("value", "a")
    await flush()

    expect(first!.hasAttribute("aria-controls")).toBe(false)
    expect(second!.getAttribute("aria-controls")).toBe(panelA.id)
    expect(panelA.getAttribute("aria-labelledby")).toBe(second!.id)
    component.unmount()
  })

  it("unlinks a selected tab and its panel that both lost their value", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="a">A</naos-tab>
      <naos-tab value="b">B</naos-tab>
      <naos-tab-panel value="a">Panel A</naos-tab-panel>
      <naos-tab-panel value="b">Panel B</naos-tab-panel>`
    const component = await mount(tabs)
    await flush()
    const tab = tabs.querySelector<HTMLElement>('naos-tab[value="a"]')!
    const panel = tabs.querySelector<HTMLElement>('naos-tab-panel[value="a"]')!
    expect(panel.getAttribute("aria-labelledby")).toBe(tab.id)
    tab.removeAttribute("value")
    panel.removeAttribute("value")
    await flush()

    expect(tab.hasAttribute("aria-controls")).toBe(false)
    expect(panel.hasAttribute("aria-labelledby")).toBe(false)
    component.unmount()
  })

  it("follows an author id set after mount", async () => {
    const tabs = document.createElement("naos-tabs")
    tabs.innerHTML = `
      <naos-tab value="a">A</naos-tab>
      <naos-tab-panel value="a">Panel A</naos-tab-panel>`
    const component = await mount(tabs)
    await flush()
    const tab = tabs.querySelector("naos-tab")!
    const panel = tabs.querySelector("naos-tab-panel")!
    panel.id = "late-panel"
    await flush()
    expect(tab.getAttribute("aria-controls")).toBe("late-panel")
    expect(panel.getAttribute("aria-labelledby")).toBe(tab.id)
    component.unmount()
  })
})
