// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

// `accordion-item` is left out on purpose: the accordion tests define it later.
import "../dist/accordion.mjs"
import "../dist/context-menu.mjs"
import "../dist/dialog.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/popover.mjs"
import "../dist/segmented-control.mjs"
import "../dist/segmented-item.mjs"
import "../dist/select.mjs"
import "../dist/tab.mjs"
import "../dist/tab-panel.mjs"
import "../dist/tabs.mjs"
import "../dist/toggle-group.mjs"
import "../dist/toggle-item.mjs"
import "../dist/tooltip.mjs"
import { isItemDisabled } from "./internal/behavior/collection-host.js"
import { getNaosOverlayStateAttributes, type NaosOverlayKind } from "./internal/behavior/overlay.js"

beforeAll(() => {
  if (typeof HTMLElement.prototype.attachInternals === "function") return
  HTMLElement.prototype.attachInternals = () =>
    ({ setFormValue() {}, setValidity() {}, states: new Set() }) as unknown as ElementInternals
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

async function mountHtml(tag: string, html: string) {
  const host = document.createElement(tag)
  host.innerHTML = html
  await mount(host)
  await flush()
  return host
}

/**
 * happy-dom upgrades elements without reporting their existing attributes, which
 * the HTML upgrade steps require. Replay them, without touching the DOM.
 */
function replayAttributesOnUpgrade() {
  const define = customElements.define.bind(customElements)
  vi.spyOn(customElements, "define").mockImplementation((name, elementClass, options) => {
    const { prototype, observedAttributes = [] } = elementClass as typeof HTMLElement & {
      observedAttributes?: string[]
    }
    const element = prototype as HTMLElement & {
      connectedCallback(): void
      attributeChangedCallback(name: string, previous: string | null, next: string | null): void
    }
    const connected = element.connectedCallback
    element.connectedCallback = function (this: typeof element) {
      for (const attribute of observedAttributes) {
        const value = this.getAttribute(attribute)
        if (value !== null) this.attributeChangedCallback(attribute, null, value)
      }
      connected.call(this)
    }
    define(name, elementClass, options)
  })
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Lets the collection's MutationObserver deliver, then flushes. */
async function settle() {
  await nextTask()
  await flush()
}

// Keep this block first: it needs `naos-accordion-item` to be undefined.
describe("naos-accordion waits for naos-accordion-item (#581)", () => {
  const items = `<naos-accordion-item value="one" label="One">A</naos-accordion-item>
    <naos-accordion-item value="two" label="Two" disabled="false">B</naos-accordion-item>
    <naos-accordion-item value="three" label="Three" disabled>C</naos-accordion-item>`

  it("schedules no timers while the item is undefined, and syncs once it is defined", async () => {
    expect(customElements.get("naos-accordion-item")).toBeUndefined()
    const whenDefined = vi.spyOn(customElements, "whenDefined")
    const timeout = vi.spyOn(globalThis, "setTimeout")
    const host = await mountHtml("naos-accordion", items)
    const removed = await mountHtml("naos-accordion", items)
    removed.remove()
    await flush()
    // Changes to the items must not start a wait each either.
    host.append(document.createElement("naos-accordion-item"))
    await flush()
    const zeroDelay = () => timeout.mock.calls.filter(([, delay]) => !delay).length
    const before = zeroDelay()
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    expect(zeroDelay()).toBe(before)
    expect(before).toBe(0)
    expect(whenDefined).toHaveBeenCalledTimes(1)
    timeout.mockRestore()

    replayAttributesOnUpgrade()
    await import("../dist/accordion-item.mjs")
    await settle()

    const parts = Array.from(host.querySelectorAll("naos-accordion-item[value]"), (item) =>
      item.shadowRoot!.querySelector<HTMLButtonElement>('[part~="trigger"]')!,
    )
    expect(parts.map((trigger) => trigger.getAttribute("aria-expanded"))).toEqual([
      "false",
      "false",
      "false",
    ])
    expect(parts.map((trigger) => trigger.disabled)).toEqual([false, false, true])
    parts[1]!.click()
    await flush()
    expect(parts[1]!.getAttribute("aria-expanded")).toBe("true")

    // The accordion that left before the definition stays untouched.
    expect(removed.querySelector("naos-accordion-item")!.id).toBe("")
  })

  it("syncs items that upgrade after the accordion, without retrying forever", async () => {
    const host = await mountHtml("naos-accordion", items)
    await settle()
    const item = host.querySelector("naos-accordion-item")!
    expect(item.getAttribute("data-state")).toBe("closed")

    // An item that never renders its parts gets one retry, not an endless loop.
    const broken = document.createElement("naos-accordion-item")
    broken.setAttribute("value", "broken")
    host.append(broken)
    await settle()
    broken.shadowRoot!.replaceChildren()
    const query = vi.spyOn(host, "querySelectorAll")
    broken.setAttribute("label", "Broken")
    for (let turn = 0; turn < 10; turn++) await nextTask()
    expect(query.mock.calls.length).toBeGreaterThan(0)
    expect(query.mock.calls.length).toBeLessThanOrEqual(2)
  })
})

describe('collection items parse disabled="false" as enabled (#581)', () => {
  it("prefers the property and falls back to the raw attribute", () => {
    const element = document.createElement("div") as HTMLElement & { disabled?: boolean }
    expect(isItemDisabled(element)).toBe(false)
    for (const [value, disabled] of [
      ["", true],
      ["true", true],
      ["disabled", true],
      ["false", false],
    ] as const) {
      element.setAttribute("disabled", value)
      expect(isItemDisabled(element), `disabled="${value}"`).toBe(disabled)
    }
    element.disabled = true
    expect(isItemDisabled(element)).toBe(true)
    element.setAttribute("disabled", "")
    element.disabled = false
    expect(isItemDisabled(element)).toBe(false)
  })

  it.each([
    ["naos-tabs", "naos-tab"],
    ["naos-segmented-control", "naos-segmented-item"],
    ["naos-toggle-group", "naos-toggle-item"],
  ])("%s", async (hostTag, itemTag) => {
    const host = await mountHtml(
      hostTag,
      ["", 'disabled="false"', "disabled", 'disabled=""', 'disabled="true"']
        .map((attribute, index) => `<${itemTag} value="v${index}" ${attribute}></${itemTag}>`)
        .join(""),
    )
    const items = Array.from(host.querySelectorAll<HTMLElement>(itemTag))
    expect(items.map((item) => item.getAttribute("aria-disabled"))).toEqual([
      null,
      null,
      "true",
      "true",
      "true",
    ])
    items[1]!.click()
    await flush()
    expect(items[1]!.getAttribute("data-state")).toMatch(/^(selected|on)$/)
    expect(items[1]!.tabIndex).toBe(0)
  })
})

describe("naos-tabs always keeps a keyboard tab stop (#581)", () => {
  const html = `<naos-tab value="one" disabled>One</naos-tab>
    <naos-tab value="two">Two</naos-tab>
    <naos-tab value="three">Three</naos-tab>`
  const stops = (host: HTMLElement) =>
    Array.from(host.querySelectorAll<HTMLElement>("naos-tab"))
      .filter((tab) => tab.tabIndex === 0)
      .map((tab) => tab.getAttribute("value"))

  async function mountWithThreeSelected() {
    const host = await mountHtml("naos-tabs", html)
    const three = host.querySelector<HTMLElement>('naos-tab[value="three"]')!
    three.click()
    await flush()
    expect(stops(host)).toEqual(["three"])
    return { host, three }
  }

  it("moves to the first enabled tab when the selected tab is removed", async () => {
    const { host, three } = await mountWithThreeSelected()
    three.remove()
    await settle()
    expect(stops(host)).toEqual(["two"])
  })

  it("moves while the selected tab is disabled, and back once it is enabled", async () => {
    const { host, three } = await mountWithThreeSelected()
    three.setAttribute("disabled", "")
    await settle()
    expect(stops(host)).toEqual(["two"])
    expect(three.getAttribute("aria-selected")).toBe("true")
    three.removeAttribute("disabled")
    await settle()
    expect(stops(host)).toEqual(["three"])
  })

  it("has no tab stop when every tab is disabled", async () => {
    const host = await mountHtml("naos-tabs", `<naos-tab value="one" disabled>One</naos-tab>`)
    expect(stops(host)).toEqual([])
  })
})

describe("overlays render the shared state attributes directly (#581)", () => {
  type Overlay = HTMLElement & { open: boolean }
  const kinds: NaosOverlayKind[] = [
    "context-menu",
    "dialog",
    "hover-card",
    "menu",
    "popover",
    "select",
    "tooltip",
  ]

  it.each(kinds)("%s", async (kind) => {
    const modalKind = kind === "dialog" || kind === "popover"
    for (const modal of modalKind ? [true, false] : [false]) {
      const host = document.createElement(`naos-${kind}`) as Overlay
      if (modalKind) host.setAttribute("modal", String(modal))
      await mount(host)
      // The popover content may be portaled to the document.
      const parts = [host.shadowRoot!, document].flatMap((root) =>
        Array.from(root.querySelectorAll<HTMLElement>("[data-naos-overlay]")),
      )
      expect(parts).toHaveLength(kind === "dialog" ? 4 : 3)

      const expectState = (open: boolean) => {
        const expected = getNaosOverlayStateAttributes({ kind, modal, open })
        for (const part of parts) {
          for (const name of ["data-naos-overlay", "data-modal", "data-state", "data-layer"]) {
            expect(part.getAttribute(name), `${part.getAttribute("part")} ${name}`).toBe(
              expected[name] ?? null,
            )
          }
        }
      }
      expectState(false)
      for (const open of [true, false]) {
        if (kind === "select") {
          host.shadowRoot!.querySelector<HTMLElement>('[part~="trigger"]')!.click()
        } else {
          host.open = open
        }
        await flush()
        // While the presence phase is still "entering" or "closing" …
        expectState(open)
        await new Promise((resolve) => setTimeout(resolve, 50))
        await flush()
        // … and once it has settled.
        expectState(open)
      }
      host.remove()
    }
  })
})
