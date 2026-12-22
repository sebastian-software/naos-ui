// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Compiles real components with the native compiler and runs them against the
// runtime source: dynamic spreads with untrusted keys (#294) and removed keys
// (#293), and template-backend output under a verifying Trusted Types policy
// (#440).

// happy-dom replaces the global URL, so resolve paths from the module path string.
const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeInternalEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const runtimeTemplateEntry = resolve(sourceDirectory, "../../runtime/src/template.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const spreadSource = `
import { state } from "@naos-ui/core"

export function SpreadLink() {
  const attrs = state<Record<string, unknown>>({ title: "Tip", href: "/docs", id: "docs" })
  const field = state<Record<string, unknown>>({ value: "typed", placeholder: "Name" })
  const box = state<Record<string, unknown>>({ value: "yes", checked: true })
  const option = state<Record<string, unknown>>({ value: "custom" })
  const select = state<Record<string, unknown>>({ selectedIndex: 1 })
  const probe = state<Record<string, unknown>>({ items: ["a", "b"], title: "Probe" })
  const amount = state<Record<string, unknown>>({ valueAsNumber: 42 })

  return (
    <div>
      <a class="link" {...attrs()}>link</a>
      <input class="field" {...field()} />
      <input class="box" type="checkbox" {...box()} />
      <input class="amount" type="number" {...amount()} />
      <x-spread-probe class="probe" {...probe()} />
      <select class="pick" {...select()}>
        <option class="first" {...option()}>Label</option>
        <option>Second</option>
      </select>
      <button
        class="clear"
        onClick={() => {
          attrs.set({})
          field.set({})
          box.set({})
          option.set({})
          probe.set({})
        }}
      >
        clear
      </button>
      <button
        class="inject"
        onClick={() => attrs.set(JSON.parse(document.body.dataset.payload ?? "{}"))}
      >
        inject
      </button>
    </div>
  )
}
`

// A compiled Naos element as a spread target: a rich prop, a camel-case
// reflected prop, and a prop named like an inherited DOM property.
const cardSource = `
import type { ComponentOptions } from "@naos-ui/core"

export type SpreadCardProps = {
  items?: readonly string[]
  displayName?: string
  tags?: readonly string[]
}

export const options = { reflect: ["displayName"] } satisfies ComponentOptions

export function SpreadCard({ items = [], displayName = "Guest", tags = [] }: SpreadCardProps = {}) {
  return <span>{displayName}:{items.length}:{tags.length}</span>
}
`

const templateSource = `
import { state } from "@naos-ui/core"

export function TemplateNote() {
  const count = state(0)

  return (
    <section class="note" title="a\`b \${c} \\d">
      <h2>Note</h2>
      <button onClick={() => count.set(count() + 1)}>Count: {count()}</button>
    </section>
  )
}
`

let directory = ""
let spreadTag = ""
let templateTag = ""
let templateCode = ""
let cardTag = ""
type SpreadCache = {
  names: Set<string>
  listeners: Map<string, EventListener>
  raw: boolean
  styles: Set<string>
}
type InternalModule = {
  applySpreadAttributes(target: Element, cache: SpreadCache, values: unknown): void
}
let internal: InternalModule
type TemplateModule = {
  configureTemplateHtmlPolicy(policy: { createHTML(source: string): unknown } | undefined): void
  verifyTemplateHtml(html: string): string
}
let template: TemplateModule

const fileUrl = (path: string) => pathToFileURL(path).href

function compile(
  name: string,
  source: string,
  domBackend?: "template",
): { code: string; tagName: string } {
  const result = transformComponent({
    domBackend,
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  const code = result.code.replaceAll(
    '"@naos-ui/runtime/internal"',
    JSON.stringify(fileUrl(runtimeInternalEntry)),
  )
  writeFileSync(join(directory, `${name}.gen.js`), code)
  return { code: result.code, tagName: result.tagName }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

// A plain custom element with its own rich property, standing in for any
// third-party element a spread targets.
class SpreadProbe extends HTMLElement {
  items: unknown = "unset"
}

beforeAll(async () => {
  customElements.define("x-spread-probe", SpreadProbe)
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-spread-template-"))
  spreadTag = compile("spread-link", spreadSource).tagName
  cardTag = compile("spread-card", cardSource).tagName
  const note = compile("template-note", templateSource, "template")
  templateTag = note.tagName
  templateCode = note.code
  template = (await import(/* @vite-ignore */ fileUrl(runtimeTemplateEntry))) as TemplateModule
  await import(/* @vite-ignore */ fileUrl(join(directory, "spread-link.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "template-note.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "spread-card.gen.js")))
  internal = (await import(/* @vite-ignore */ fileUrl(runtimeInternalEntry))) as InternalModule
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
  delete document.body.dataset.payload
})

async function mount(tagName: string) {
  const host = document.createElement(tagName)
  document.body.append(host)
  await tick()
  const root = host.shadowRoot!
  const click = async (selector: string) => {
    root.querySelector<HTMLElement>(selector)!.click()
    await tick()
  }
  return { host, root, click }
}

describe("dynamic spreads on the shared runtime", () => {
  it("removes cleared keys instead of writing false into reflected attributes", async () => {
    const view = await mount(spreadTag)
    const link = view.root.querySelector<HTMLAnchorElement>(".link")!
    const field = view.root.querySelector<HTMLInputElement>(".field")!
    expect(link.getAttribute("title")).toBe("Tip")
    expect(link.getAttribute("href")).toBe("/docs")
    expect(link.id).toBe("docs")
    expect(field.value).toBe("typed")
    const box = view.root.querySelector<HTMLInputElement>(".box")!
    const first = view.root.querySelector<HTMLOptionElement>(".first")!
    const pick = view.root.querySelector<HTMLSelectElement>(".pick")!
    expect(box.checked).toBe(true)
    expect(box.value).toBe("yes")
    expect(first.value).toBe("custom")
    // Live state without an attribute still reaches the element.
    expect(pick.selectedIndex).toBe(1)
    expect(view.root.querySelector<HTMLInputElement>(".amount")!.value).toBe("42")
    const probe = view.root.querySelector<SpreadProbe>(".probe")!
    // A custom element's own property gets the raw value; `title` stays an attribute.
    expect(probe.items).toEqual(["a", "b"])
    expect(probe.getAttribute("title")).toBe("Probe")

    await view.click(".clear")
    expect(box.checked).toBe(false)
    // Reflected `value` properties fall back to their defaults, not to "".
    expect(box.hasAttribute("value")).toBe(false)
    expect(box.value).toBe("on")
    expect(first.hasAttribute("value")).toBe(false)
    expect(first.value).toBe("Label")
    expect(probe.items).toBeUndefined()
    expect(probe.hasAttribute("items")).toBe(false)
    expect(probe.hasAttribute("title")).toBe(false)
    expect(link.hasAttribute("title")).toBe(false)
    expect(link.hasAttribute("href")).toBe(false)
    expect(link.hasAttribute("id")).toBe(false)
    expect(field.hasAttribute("placeholder")).toBe(false)
    expect(field.value).toBe("")
  })

  it("never turns untrusted spread keys into handlers, markup or prototypes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    // Literal JSON: an object literal's `__proto__` would set its prototype
    // instead of creating the key.
    document.body.dataset.payload =
      '{"onclick":"window.__naosSpreadXss = true","innerHTML":"<img class=injected src=x>",' +
      '"__proto__":{"polluted":true},"title":"kept"}'
    const view = await mount(spreadTag)
    const link = view.root.querySelector<HTMLAnchorElement>(".link")!
    const prototype = Object.getPrototypeOf(link) as object

    await view.click(".inject")
    expect(link.getAttribute("title")).toBe("kept")
    expect(link.hasAttribute("onclick")).toBe(false)
    expect(link.querySelector(".injected")).toBeNull()
    expect(link.textContent).toBe("link")
    expect(Object.getPrototypeOf(link)).toBe(prototype)
    expect((link as unknown as { polluted?: boolean }).polluted).toBeUndefined()
    link.click()
    expect((window as unknown as { __naosSpreadXss?: boolean }).__naosSpreadXss).toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe("dynamic spreads onto a compiled Naos element", () => {
  it("passes rich props intact and restores declared defaults on removal", async () => {
    const card = document.createElement(cardTag)
    document.body.append(card)
    await tick()
    const text = () => card.shadowRoot!.textContent
    const cache: SpreadCache = {
      names: new Set(),
      listeners: new Map(),
      raw: false,
      styles: new Set(),
    }
    const errors: unknown[] = []
    card.addEventListener("naos-error", (event) => errors.push(event))
    const apply = async (values: unknown) => {
      internal.applySpreadAttributes(card, cache, values)
      await tick()
    }

    await apply({ items: ["a"], displayName: "Ada", tags: ["one", "two"] })
    expect(text()).toBe("Ada:1:2")
    expect(card.getAttribute("display-name")).toBe("Ada")
    expect(card.hasAttribute("displayname")).toBe(false)

    // `null` and removal both restore the declared defaults.
    await apply({ items: ["a"], displayName: null, tags: ["one", "two"] })
    expect(text()).toBe("Guest:1:2")
    await apply({})
    expect(text()).toBe("Guest:0:0")
    expect(card.getAttribute("display-name")).toBe("Guest")
    expect(errors).toEqual([])
  })

  it("restores a separate default array for each instance", async () => {
    const cards = [document.createElement(cardTag), document.createElement(cardTag)]
    document.body.append(...cards)
    await tick()
    for (const card of cards) {
      const cache: SpreadCache = {
        names: new Set(),
        listeners: new Map(),
        raw: false,
        styles: new Set(),
      }
      internal.applySpreadAttributes(card, cache, { items: ["a"] })
      internal.applySpreadAttributes(card, cache, {})
    }
    const [first, second] = cards.map((card) => (card as unknown as { items: string[] }).items)
    expect(first).toEqual([])
    expect(first).not.toBe(second)
  })

  it("never assigns a spread value over a lifecycle method", async () => {
    const card = document.createElement(cardTag)
    const connected = (card as unknown as { connectedCallback: unknown }).connectedCallback
    internal.applySpreadAttributes(
      card,
      { names: new Set(), listeners: new Map(), raw: false, styles: new Set() },
      JSON.parse('{"connectedCallback":"x","disconnectedCallback":"y"}'),
    )
    expect((card as unknown as { connectedCallback: unknown }).connectedCallback).toBe(connected)
    document.body.append(card)
    await tick()
    expect(card.shadowRoot!.textContent).toBe("Guest:0:0")
  })
})

describe("template-backend output", () => {
  it("passes its static HTML as a tagged template literal without resolveTemplateHoles or childNodes (#536)", () => {
    expect(templateCode).toContain("__naosCreateTemplate`<section")
    expect(templateCode).not.toContain("__naosCreateTemplate(")
    expect(templateCode).not.toContain("resolveTemplateHoles")
    expect(templateCode).not.toContain("childNodes")
  })

  it("initializes through a policy that accepts only the HTML Naos is creating", async () => {
    const createHTML = vi.fn(template.verifyTemplateHtml)
    template.configureTemplateHtmlPolicy({ createHTML })
    try {
      const view = await mount(templateTag)
      const section = view.root.querySelector("section")!
      expect(section.getAttribute("title")).toBe("a`b ${c} \\d")
      expect(createHTML).toHaveBeenCalledOnce()
      expect(createHTML.mock.calls[0]?.[0]).toContain('<section class="note"')
      await view.click("button")
      expect(view.root.querySelector("button")!.textContent).toBe("Count: 1")
      expect(() => createHTML("<img src=x onerror=alert(1)>")).toThrow(TypeError)
    } finally {
      template.configureTemplateHtmlPolicy(undefined)
    }
  })

  it("clones adjacent text holes and wide sibling runs independently across mounts (#536)", async () => {
    const wideAdjacentSource = `
import { state } from "@naos-ui/core"

export function WideAdjacent() {
  const first = state("A")
  const second = state("B")
  return (
    <section>
      <div>0</div>
      <div>1</div>
      <div>2</div>
      <div>3</div>
      <div>4</div>
      <div>5</div>
      <div class="pair">{first()}{second()}</div>
      <button class="flip" onClick={() => { first.set(first() + "!"); second.set(second() + "?") }}>Flip</button>
    </section>
  )
}
`
    const compiled = compile("wide-adjacent", wideAdjacentSource, "template")
    expect(compiled.code).not.toContain("resolveTemplateHoles")
    expect(compiled.code).not.toContain("childNodes")
    expect(compiled.code).toContain("for (let i = 0; i < 6; i++)")
    await import(/* @vite-ignore */ fileUrl(join(directory, "wide-adjacent.gen.js")))

    const firstView = await mount(compiled.tagName)
    const secondView = await mount(compiled.tagName)
    expect(firstView.root.querySelector(".pair")!.textContent).toBe("AB")
    expect(secondView.root.querySelector(".pair")!.textContent).toBe("AB")
    // Both clones have two separate Text nodes (not merged, not Comment placeholders).
    const pairNodes = [...firstView.root.querySelector(".pair")!.childNodes]
    expect(pairNodes).toHaveLength(2)
    expect(pairNodes.every((node) => node.nodeType === 3)).toBe(true)

    await firstView.click(".flip")
    expect(firstView.root.querySelector(".pair")!.textContent).toBe("A!B?")
    expect(secondView.root.querySelector(".pair")!.textContent).toBe("AB")
  })

  it("flushes compiled parent before child once, keeps external prop writes sync, and keeps leaf cold === null (#534, #535)", async () => {
    const childRenderLog: string[] = []
    ;(globalThis as unknown as { __naosWave3aLog?: string[] }).__naosWave3aLog = childRenderLog
    try {
      const leafSource = `
import { computed, state } from "@naos-ui/core"

function recordLeaf(text: string): string {
  ;(globalThis as { __naosWave3aLog?: string[] }).__naosWave3aLog?.push(text)
  return text
}

export function WaveLeaf({ label = "init" }: { label?: string } = {}) {
  const local = state(0)
  const out = computed(() => recordLeaf(\`\${label}:\${local()}\`))
  return (
    <div class="leaf">
      <span class="out">{out()}</span>
      <button class="inc" onClick={() => local.set(local() + 1)}>+</button>
    </div>
  )
}
`
      const leaf = compile("wave-leaf", leafSource, "template")
      const parentSource = `
import { state } from "@naos-ui/core"

export function WaveParent() {
  const label = state("p0")
  return (
    <section>
      <${leaf.tagName} class="child" label={label()} />
      <button class="rename" onClick={() => label.set("p1")}>Rename</button>
    </section>
  )
}
`
      const parent = compile("wave-parent", parentSource)
      await import(/* @vite-ignore */ fileUrl(join(directory, "wave-leaf.gen.js")))
      await import(/* @vite-ignore */ fileUrl(join(directory, "wave-parent.gen.js")))

      const { K } = (await import(/* @vite-ignore */ fileUrl(runtimeInternalEntry))) as {
        K: symbol
      }
      const host = document.createElement(parent.tagName)
      document.body.append(host)
      await tick()

      const childEl = host.shadowRoot!.querySelector<HTMLElement & { label: string }>(leaf.tagName)!
      const parentKernel = (host as unknown as Record<symbol, { depth: number; cold: unknown }>)[K]!
      const childKernel = (childEl as unknown as Record<symbol, { depth: number; cold: unknown }>)[
        K
      ]!
      expect(parentKernel.depth).toBe(0)
      expect(childKernel.depth).toBe(1)
      // Simple leaf component without effects/host()/keyed selectors keeps cold === null.
      expect(childKernel.cold).toBeNull()

      // Dirty child FIRST, then parent in the same synchronous turn.
      childRenderLog.length = 0
      childEl.shadowRoot!.querySelector<HTMLButtonElement>("button.inc")!.click()
      host.shadowRoot!.querySelector<HTMLButtonElement>("button.rename")!.click()
      await Promise.resolve()

      // Child flushed ONCE with both the parent's final prop "p1" and its own state 1.
      expect(childRenderLog).toEqual(["p1:1"])
      expect(childEl.shadowRoot!.querySelector(".out")!.textContent).toBe("p1:1")

      // External imperative prop write flushes synchronously.
      childEl.label = "sync"
      expect(childEl.shadowRoot!.querySelector(".out")!.textContent).toBe("sync:1")
    } finally {
      delete (globalThis as unknown as { __naosWave3aLog?: string[] }).__naosWave3aLog
    }
  })
})
