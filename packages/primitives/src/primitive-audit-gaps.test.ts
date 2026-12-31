// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import { touchesItems } from "./internal/behavior/item-mutations.js"

afterEach(() => {
  document.body.replaceChildren()
})

function element<T extends HTMLElement = HTMLElement>(tag: string, html = ""): T {
  const created = document.createElement(tag) as T
  created.innerHTML = html
  return created
}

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
})

describe("stylesheets honor reduced motion (#347)", () => {
  const sourceDir = import.meta.dirname
  const animated = readdirSync(sourceDir)
    .filter((name) => name.endsWith(".wc.css"))
    .filter((name) =>
      /\b(animation|transition)\s*:/.test(readFileSync(join(sourceDir, name), "utf8")),
    )

  it("finds the animated stylesheets", () => {
    expect(animated).toEqual(expect.arrayContaining(["dialog.wc.css", "popover.wc.css"]))
  })

  it.each(animated)("%s has a prefers-reduced-motion rule", (name) => {
    expect(readFileSync(join(sourceDir, name), "utf8")).toContain("prefers-reduced-motion")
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
    mounted.queryPart<HTMLElement>("trigger")!.click()
    expect(copy!.getAttribute("role")).toBe("menuitem")
    expect(paste!.getAttribute("role")).toBe("menuitem")

    paste!.click()
    expect(selected.last?.detail.value).toBe("Paste")
  })

  it.each(["naos-menu", "naos-context-menu"])(
    "%s leaves its items alone until it opens or one is clicked",
    async (tag) => {
      const html = `
        <naos-menu-item type="radio" value="small" checked>Small</naos-menu-item>
        <naos-menu-item type="radio" value="large" checked>Large</naos-menu-item>
        <naos-menu-item value="copy">Copy</naos-menu-item>`
      for (const isClicked of [false, true]) {
        const menu = element(tag, html) as HTMLElement & { open: boolean }
        const mounted = await mount(menu)
        const selected = mounted.capture<{ value: string }>("naos-select")
        const [small, large, copy] = Array.from(menu.querySelectorAll("naos-menu-item"))
        const checked = () => [small, large].map((item) => item!.hasAttribute("checked"))
        // Only one of a group is checked, also while nobody sees them.
        expect(checked()).toEqual([true, false])
        large!.setAttribute("checked", "")
        await flush()
        expect(checked()).toEqual([false, true])
        for (const item of [small, large, copy]) {
          expect(item!.hasAttribute("role")).toBe(false)
          expect(item!.hasAttribute("id")).toBe(false)
        }

        if (isClicked) {
          ;(copy as HTMLElement).click()
          expect(selected.last?.detail.value).toBe("copy")
        } else {
          menu.open = true
        }
        expect(small!.getAttribute("aria-checked")).toBe("false")
        expect(large!.getAttribute("aria-checked")).toBe("true")
        for (const item of [small, large, copy]) expect(item!.slot).toBe("item")
        mounted.unmount()
      }
    },
  )

  it.each(["naos-menu", "naos-context-menu"])(
    "%s keeps a radio that was checked right before the first opening",
    async (tag) => {
      const html = `
        <naos-menu-item type="radio" value="small" checked>Small</naos-menu-item>
        <naos-menu-item type="radio" value="large">Large</naos-menu-item>
        <naos-menu-item value="copy" disabled>Copy</naos-menu-item>`
      for (const isClicked of [false, true]) {
        const menu = element(tag, html) as HTMLElement & { open: boolean }
        const mounted = await mount(menu)
        const [small, large, copy] = Array.from(menu.querySelectorAll("naos-menu-item"))
        large!.setAttribute("checked", "")
        menu.setAttribute("label", "Sizes")
        if (isClicked) (copy as HTMLElement).click()
        else menu.open = true
        await flush()
        expect(small!.hasAttribute("checked")).toBe(false)
        expect(small!.getAttribute("aria-checked")).toBe("false")
        expect(large!.getAttribute("aria-checked")).toBe("true")
        expect(mounted.queryPart("content")!.getAttribute("aria-label")).toBe("Sizes")
        mounted.unmount()
      }
    },
  )

  it("ignores clicks on items of a menu inside", async () => {
    const outer = element(
      "naos-context-menu",
      `<naos-menu slot="trigger"><naos-menu-item value="inner">Inner</naos-menu-item></naos-menu>
       <naos-menu-item value="outer">Outer</naos-menu-item>`,
    )
    const mounted = await mount(outer)
    outer.querySelector<HTMLElement>("naos-menu-item[value=inner]")!.click()
    expect(outer.querySelector("naos-menu-item[value=inner]")!.hasAttribute("role")).toBe(true)
    expect(outer.querySelector("naos-menu-item[value=outer]")!.hasAttribute("role")).toBe(false)
    mounted.unmount()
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

describe("menu observers skip edits inside item content (#348)", () => {
  it("only reports records that add, remove or change an item", async () => {
    const host = document.createElement("div")
    host.innerHTML = `<naos-menu-item value="a"><p>Text</p></naos-menu-item>`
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
    expect(touchesItems(await take(), "naos-menu-item")).toBe(false)
    host.querySelector("p")!.setAttribute("value", "x")
    expect(touchesItems(await take(), "naos-menu-item")).toBe(false)

    host.querySelector("naos-menu-item")!.setAttribute("value", "b")
    expect(touchesItems(await take(), "naos-menu-item")).toBe(true)
    const wrapper = document.createElement("div")
    wrapper.innerHTML = `<naos-menu-item value="c"></naos-menu-item>`
    host.append(wrapper)
    expect(touchesItems(await take(), "naos-menu-item")).toBe(true)
    wrapper.remove()
    expect(touchesItems(await take(), "naos-menu-item")).toBe(true)
    observer.disconnect()
  })
})
