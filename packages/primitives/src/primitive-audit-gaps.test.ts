// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import "../dist/accordion.mjs"
import "../dist/accordion-item.mjs"
import "../dist/button-group.mjs"
import "../dist/context-menu.mjs"
import "../dist/field.mjs"
import "../dist/file-upload.mjs"
import "../dist/listbox.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/progress.mjs"
import "../dist/tags-input.mjs"
import { touchesItems } from "./internal/behavior/item-mutations.js"
import { logicalArrowKey, selectionArrowStep } from "./internal/ui-sdk/selection-key.js"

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
  document.body.replaceChildren()
})

function element<T extends HTMLElement = HTMLElement>(tag: string, html = ""): T {
  const created = document.createElement(tag) as T
  created.innerHTML = html
  return created
}

describe("arrow keys (#347)", () => {
  it("moves a radio group on all four arrows when asked to", () => {
    const item = document.createElement("div")
    document.body.append(item)
    expect(selectionArrowStep("ArrowDown", "horizontal", item)).toBe(0)
    expect(selectionArrowStep("ArrowDown", "horizontal", item, { crossAxis: true })).toBe(1)
    expect(selectionArrowStep("ArrowUp", "horizontal", item, { crossAxis: true })).toBe(-1)
    expect(selectionArrowStep("ArrowRight", "vertical", item)).toBe(0)
    expect(selectionArrowStep("ArrowRight", "vertical", item, { crossAxis: true })).toBe(1)
    expect(selectionArrowStep("ArrowLeft", "vertical", item, { crossAxis: true })).toBe(-1)
  })

  it("mirrors horizontal arrows in RTL", () => {
    const ltr = document.createElement("div")
    const rtl = document.createElement("div")
    rtl.style.direction = "rtl"
    document.body.append(ltr, rtl)
    expect(logicalArrowKey("ArrowLeft", ltr)).toBe("ArrowLeft")
    expect(logicalArrowKey("ArrowLeft", rtl)).toBe("ArrowRight")
    expect(logicalArrowKey("ArrowRight", rtl)).toBe("ArrowLeft")
    expect(logicalArrowKey("ArrowDown", rtl)).toBe("ArrowDown")
    expect(selectionArrowStep("ArrowLeft", "vertical", rtl, { crossAxis: true })).toBe(1)
  })
})

describe("naos-accordion-item heading (#347)", () => {
  it("wraps the trigger in a heading with a configurable level", async () => {
    const accordion = element(
      "naos-accordion",
      `<naos-accordion-item value="one" label="One">A</naos-accordion-item>`,
    )
    await mount(accordion)
    const item = accordion.querySelector("naos-accordion-item")!
    const heading = item.shadowRoot!.querySelector('[role="heading"]')!
    expect(heading.getAttribute("aria-level")).toBe("3")
    expect(heading.querySelector('[part~="trigger"]')).not.toBeNull()

    item.setAttribute("heading-level", "2")
    await flush()
    expect(heading.getAttribute("aria-level")).toBe("2")
  })
})

describe("naos-progress (#347)", () => {
  it("keeps a stable name, exposes the value as text and doesn't announce every tick", async () => {
    const progress = await mount("naos-progress", { props: { label: "Upload", value: 40 } })
    const track = progress.queryPart<HTMLElement>("track")!
    const label = progress.queryPart<HTMLElement>("label")!
    expect(track.getAttribute("aria-labelledby")).toBe(label.id)
    expect(track.hasAttribute("aria-label")).toBe(false)
    expect(track.getAttribute("aria-valuetext")).toBe("40%")
    expect(progress.queryPart("value")!.hasAttribute("aria-live")).toBe(false)
    expect(progress.queryPart("root")!.getAttribute("data-state")).toBe("loading")

    await progress.setProps({ value: 100 })
    expect(progress.queryPart("root")!.getAttribute("data-state")).toBe("complete")
  })
})

describe("naos-field (#347)", () => {
  it("links the hint and error and reflects invalid and disabled onto the control", async () => {
    const field = element(
      "naos-field",
      `<input id="email" aria-describedby="other" />
       <span slot="hint" id="email-hint">We never share it.</span>
       <span slot="error">Enter an email.</span>`,
    )
    const mounted = await mount(field)
    const input = field.querySelector("input")!
    const error = field.querySelector<HTMLElement>('[slot="error"]')!
    expect(input.getAttribute("aria-describedby")).toBe("other email-hint")
    expect(input.hasAttribute("aria-invalid")).toBe(false)

    await mounted.setAttrs({ invalid: "" })
    expect(error.id).not.toBe("")
    expect(input.getAttribute("aria-describedby")).toBe(`other ${error.id}`)
    expect(input.getAttribute("aria-invalid")).toBe("true")

    await mounted.setAttrs({ invalid: null, disabled: "" })
    expect(input.getAttribute("aria-describedby")).toBe("other email-hint")
    expect(input.getAttribute("aria-invalid")).toBe("false")
    expect(input.disabled).toBe(true)

    await mounted.setAttrs({ disabled: null })
    expect(input.disabled).toBe(false)
  })

  it("keeps the author's own aria-invalid and drops notes that were removed", async () => {
    const field = element(
      "naos-field",
      `<input aria-invalid="true" /><span slot="error" id="old-error">Old</span>`,
    )
    const mounted = await mount(field)
    const input = field.querySelector("input")!
    await mounted.setAttrs({ invalid: "" })
    expect(input.getAttribute("aria-describedby")).toBe("old-error")
    await mounted.setAttrs({ invalid: null })
    expect(input.getAttribute("aria-invalid")).toBe("true")

    await mounted.setAttrs({ invalid: "" })
    field.querySelector("#old-error")!.remove()
    const replacement = document.createElement("span")
    replacement.slot = "error"
    replacement.id = "new-error"
    field.append(replacement)
    await flush()
    expect(input.getAttribute("aria-describedby")).toBe("new-error")
  })

  it("reaches form-associated custom elements inside a wrapper", async () => {
    class FieldProbe extends HTMLElement {
      static formAssociated = true
    }
    if (!customElements.get("field-probe")) customElements.define("field-probe", FieldProbe)
    const field = element("naos-field", `<div><field-probe></field-probe></div>`)
    const mounted = await mount(field)
    await mounted.setAttrs({ invalid: "" })
    expect(field.querySelector("field-probe")!.getAttribute("aria-invalid")).toBe("true")
  })

  it("leaves a control the author disabled alone", async () => {
    const field = element("naos-field", `<input disabled />`)
    const mounted = await mount(field)
    await mounted.setAttrs({ disabled: "" })
    await mounted.setAttrs({ disabled: null })
    expect(field.querySelector("input")!.disabled).toBe(true)
  })
})

describe("roles ARIA doesn't allow (#347)", () => {
  it("naos-context-menu's generic trigger carries no popup attributes", async () => {
    const menu = await mount("naos-context-menu")
    const trigger = menu.queryPart<HTMLElement>("trigger")!
    expect(trigger.hasAttribute("aria-haspopup")).toBe(false)
    expect(trigger.hasAttribute("aria-expanded")).toBe(false)
    expect(trigger.hasAttribute("aria-controls")).toBe(false)
  })

  it("naos-menu's button trigger keeps them", async () => {
    const menu = await mount("naos-menu")
    const trigger = menu.queryPart<HTMLElement>("trigger")!
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu")
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
  })

  it("naos-button-group has no aria-orientation on its group", async () => {
    const group = await mount("naos-button-group", { attrs: { orientation: "vertical" } })
    const root = group.queryPart<HTMLElement>("root")!
    expect(root.getAttribute("role")).toBe("group")
    expect(root.hasAttribute("aria-orientation")).toBe(false)
  })

  it("naos-file-upload has one tab stop, not a button inside a button", async () => {
    const upload = await mount("naos-file-upload")
    const dropzone = upload.queryPart<HTMLElement>("dropzone")!
    expect(dropzone.getAttribute("role")).toBe("group")
    expect(dropzone.hasAttribute("tabindex")).toBe(false)
    expect(dropzone.querySelector("button")).not.toBeNull()
  })
})

describe("stylesheets honor reduced motion (#347)", () => {
  const sourceDir = import.meta.dirname
  const animated = readdirSync(sourceDir)
    .filter((name) => name.endsWith(".wc.css"))
    .filter((name) =>
      /\b(animation|transition)\s*:/.test(readFileSync(join(sourceDir, name), "utf8")),
    )

  it("finds the animated stylesheets", () => {
    expect(animated).toEqual(expect.arrayContaining(["progress.wc.css", "switch.wc.css"]))
  })

  it.each(animated)("%s has a prefers-reduced-motion rule", (name) => {
    expect(readFileSync(join(sourceDir, name), "utf8")).toContain("prefers-reduced-motion")
  })
})

describe("naos-tags-input (#347)", () => {
  it("announces the highlighted tag and its deletion, and keeps the draft on blur", async () => {
    const tags = await mount("naos-tags-input", { props: { value: ["docs", "preview"] } })
    const input = tags.queryPart<HTMLInputElement>("input")!
    const live = tags.queryPart<HTMLElement>("live")!
    expect(live.getAttribute("role")).toBe("status")

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))
    expect(live.textContent).toContain("preview")
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }))
    expect(live.textContent).toBe("Tag preview deleted.")

    // The same message again still changes the region, so it is announced.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))
    expect(live.textContent).toContain("docs")
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(live.textContent).toBe("")
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))
    expect(live.textContent).toContain("docs")

    input.value = "draft"
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }))
    await flush()
    expect(input.value).toBe("draft")
  })
})

describe("naos-menu items without a value (#348)", () => {
  it("navigates them and reports their label as the value", async () => {
    const menu = element(
      "naos-menu",
      `<naos-menu-item>Copy</naos-menu-item><naos-menu-item label="Paste">P</naos-menu-item>`,
    )
    const mounted = await mount(menu)
    const selected = mounted.capture<{ value: string }>("naos-select")
    const [copy, paste] = Array.from(menu.querySelectorAll<HTMLElement>("naos-menu-item"))
    expect(copy!.getAttribute("role")).toBe("menuitem")
    expect(paste!.getAttribute("role")).toBe("menuitem")

    paste!.click()
    expect(selected.last?.detail.value).toBe("Paste")
  })

  it("only rewrites the items a highlight move changes", async () => {
    const menu = element(
      "naos-menu",
      Array.from(
        { length: 50 },
        (_, i) => `<naos-menu-item value="v${i}">Item ${i}</naos-menu-item>`,
      ).join(""),
    )
    const mounted = await mount(menu)
    const trigger = mounted.queryPart<HTMLElement>("trigger")!
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await flush()

    const records: MutationRecord[] = []
    const observer = new MutationObserver((changes) => records.push(...changes))
    observer.observe(menu, { attributes: true, subtree: true })
    const content = mounted.queryPart<HTMLElement>("content")!
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await flush()
    records.push(...observer.takeRecords())
    observer.disconnect()

    const touched = new Set(records.map((record) => record.target))
    expect(menu.querySelector("[data-highlighted]")?.getAttribute("value")).toBe("v1")
    expect(touched.size).toBeLessThanOrEqual(2)
  })
})

describe("collection observers skip edits inside item content (#348)", () => {
  it("only reports records that add, remove or change an item", async () => {
    const host = document.createElement("div")
    host.innerHTML = `<naos-tab value="a"></naos-tab><naos-tab-panel value="a"><p>Text</p></naos-tab-panel>`
    document.body.append(host)
    const collected: MutationRecord[][] = []
    const observer = new MutationObserver((records) => collected.push(records))
    observer.observe(host, {
      attributes: true,
      attributeFilter: ["value"],
      childList: true,
      subtree: true,
    })
    const take = async () => {
      await Promise.resolve()
      const records = [...collected.flat(), ...observer.takeRecords()]
      collected.length = 0
      return records
    }

    host.querySelector("p")!.textContent = "Changed"
    expect(touchesItems(await take(), "naos-tab, naos-tab-panel")).toBe(false)
    host.querySelector("p")!.setAttribute("value", "x")
    expect(touchesItems(await take(), "naos-tab, naos-tab-panel")).toBe(false)

    host.querySelector("naos-tab")!.setAttribute("value", "b")
    expect(touchesItems(await take(), "naos-tab, naos-tab-panel")).toBe(true)
    const wrapper = document.createElement("div")
    wrapper.innerHTML = `<naos-tab value="c"></naos-tab>`
    host.append(wrapper)
    expect(touchesItems(await take(), "naos-tab, naos-tab-panel")).toBe(true)
    wrapper.remove()
    expect(touchesItems(await take(), "naos-tab, naos-tab-panel")).toBe(true)
    observer.disconnect()
  })
})

describe("data-backed option lists load @naos-ui/virtual on demand (#455)", () => {
  it("applies a scroll and highlight requested while the driver was loading", async () => {
    const listbox = await mount("naos-listbox", {
      props: {
        items: Array.from({ length: 1000 }, (_, i) => ({ value: `v${i}`, label: `Item ${i}` })),
        virtual: { size: 36, overscan: 2 },
      },
    })
    const content = listbox.queryPart<HTMLElement>("content")!
    Object.defineProperty(content, "clientHeight", { configurable: true, value: 180 })
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))
    await expect.poll(() => content.querySelector('[data-value="v999"]')).not.toBeNull()
    const last = content.querySelector<HTMLElement>('[data-value="v999"]')!
    expect(last.hasAttribute("data-highlighted")).toBe(true)
    expect(content.getAttribute("aria-activedescendant")).toBe(last.id)
  })

  it("renders a virtual window once the driver has loaded", async () => {
    const listbox = await mount("naos-listbox", {
      props: {
        items: Array.from({ length: 1000 }, (_, i) => ({ value: `v${i}`, label: `Item ${i}` })),
        virtual: { size: 36, overscan: 2 },
      },
    })
    const list = listbox.queryPart<HTMLElement>("content")!
    await expect.poll(() => list.querySelectorAll('[role="option"]').length).toBeGreaterThan(0)
    expect(list.querySelectorAll('[role="option"]').length).toBeLessThan(50)
    expect(list.hasAttribute("data-virtual")).toBe(true)
  })
})
