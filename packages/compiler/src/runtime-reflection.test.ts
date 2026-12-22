// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { NaosCompilerError, transformComponent } from "./index.js"

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const defaultCardSource = `
export type DefaultCardProps = {
  active?: boolean
  count?: number
  label?: string
  items?: readonly string[]
}

export function DefaultCard({
  active = false,
  count = 1,
  label = "Initial",
  items = [],
}: DefaultCardProps = {}) {
  return <p>{label}:{count}:{String(active)}:{items.length}</p>
}
`

const explicitFalseCardSource = `
import type { ComponentOptions } from "@naos-ui/core"

export type ExplicitFalseCardProps = {
  active?: boolean
  label?: string
}

export const options = { reflect: false } satisfies ComponentOptions

export function ExplicitFalseCard({ active = false, label = "Off" }: ExplicitFalseCardProps = {}) {
  return <p>{label}:{String(active)}</p>
}
`

const selectiveCardSource = `
import type { ComponentOptions } from "@naos-ui/core"

export type SelectiveCardProps = {
  active?: boolean
  count?: number
  label?: string
}

export const options = { reflect: ["active", "label"] } satisfies ComponentOptions

export function SelectiveCard({
  active = false,
  count = 0,
  label = "Default",
}: SelectiveCardProps = {}) {
  return <p>{label}:{count}:{String(active)}</p>
}
`

const reflectAllCardSource = `
import type { ComponentOptions } from "@naos-ui/core"

export type ReflectAllCardProps = {
  active?: boolean
  count?: number
  label?: string
  items?: readonly string[]
}

export const options = { reflect: true } satisfies ComponentOptions

export function ReflectAllCard({
  active = false,
  count = 0,
  label = "All",
  items = [],
}: ReflectAllCardProps = {}) {
  return <p>{label}:{count}:{String(active)}:{items.length}</p>
}
`

const parentHostSource = `
import { state } from "@naos-ui/core"
import { DefaultCard } from "./default-card.wc.tsx"
import { SelectiveCard } from "./selective-card.wc.tsx"

export function ReflectionHost() {
  const active = state(false)
  const count = state(1)
  const label = state("Alpha")

  return (
    <section>
      <DefaultCard class="default-child" active={active()} count={count()} label={label()} />
      <SelectiveCard class="selective-child" active={active()} count={count()} label={label()} />
      <button
        class="update"
        onClick={() => {
          active.set(!active())
          count.set(count() + 1)
          label.set(label() === "Alpha" ? "Beta" : "Alpha")
        }}
      >
        update
      </button>
    </section>
  )
}
`

let directory = ""
let defaultCardTag = ""
let explicitFalseCardTag = ""
let selectiveCardTag = ""
let reflectAllCardTag = ""
let parentHostTag = ""

const fileUrl = (path: string) => pathToFileURL(path).href

function compileToDisk(name: string, source: string, replacements: Record<string, string> = {}) {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  let code = result.code.replaceAll(
    '"@naos-ui/runtime/internal"',
    JSON.stringify(fileUrl(runtimeEntry)),
  )
  for (const [from, to] of Object.entries(replacements)) {
    code = code.replaceAll(from, JSON.stringify(to))
  }
  const outputPath = join(directory, `${name}.gen.js`)
  writeFileSync(outputPath, code)
  return { outputPath, tagName: result.tagName }
}

const tick = () => Promise.resolve().then(() => Promise.resolve())

beforeAll(async () => {
  directory = mkdtempSync(join(sourceDirectory, ".tmp-runtime-reflection-"))
  mkdirSync(directory, { recursive: true })

  const defaultCard = compileToDisk("default-card", defaultCardSource)
  const explicitFalseCard = compileToDisk("explicit-false-card", explicitFalseCardSource)
  const selectiveCard = compileToDisk("selective-card", selectiveCardSource)
  const reflectAllCard = compileToDisk("reflect-all-card", reflectAllCardSource)
  const parentHost = compileToDisk("reflection-host", parentHostSource, {
    '"./default-card.wc.tsx"': fileUrl(defaultCard.outputPath),
    '"./selective-card.wc.tsx"': fileUrl(selectiveCard.outputPath),
  })

  defaultCardTag = defaultCard.tagName
  explicitFalseCardTag = explicitFalseCard.tagName
  selectiveCardTag = selectiveCard.tagName
  reflectAllCardTag = reflectAllCard.tagName
  parentHostTag = parentHost.tagName

  await import(fileUrl(defaultCard.outputPath))
  await import(fileUrl(explicitFalseCard.outputPath))
  await import(fileUrl(selectiveCard.outputPath))
  await import(fileUrl(reflectAllCard.outputPath))
  await import(fileUrl(parentHost.outputPath))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
})

describe("explicit options.reflect prop-to-attribute reflection (#532)", () => {
  it("does not reflect primitive props by default while keeping inbound HTML attributes", async () => {
    document.body.innerHTML = `<${defaultCardTag} label="Hi" count="3" active></${defaultCardTag}>`
    await tick()

    const card = document.body.querySelector(defaultCardTag)! as HTMLElement & {
      active: boolean | null | undefined
      count: number | null | undefined
      label: string | null | undefined
    }
    expect(card.shadowRoot!.textContent).toBe("Hi:3:true:0")

    const setAttrSpy = vi.spyOn(card, "setAttribute")
    const removeAttrSpy = vi.spyOn(card, "removeAttribute")

    // JS prop writes update state & DOM without mutating host attributes.
    card.label = "Updated"
    card.count = 9
    card.active = false
    await tick()
    expect(card.shadowRoot!.textContent).toBe("Updated:9:false:0")
    expect(setAttrSpy).not.toHaveBeenCalled()
    expect(removeAttrSpy).not.toHaveBeenCalled()

    // Clearing with null / undefined restores defaults without touching attributes.
    card.label = null
    card.count = undefined
    card.active = null
    await tick()
    expect(card.shadowRoot!.textContent).toBe("Initial:1:false:0")
    expect([card.label, card.count, card.active]).toEqual(["Initial", 1, false])
    expect(setAttrSpy).not.toHaveBeenCalled()
    expect(removeAttrSpy).not.toHaveBeenCalled()

    setAttrSpy.mockRestore()
    removeAttrSpy.mockRestore()

    // Inbound HTML setAttribute / removeAttribute still updates the props.
    card.setAttribute("label", "Attr")
    card.setAttribute("count", "42")
    card.removeAttribute("active")
    card.setAttribute("active", "")
    await tick()
    expect(card.shadowRoot!.textContent).toBe("Attr:42:true:0")

    card.removeAttribute("active")
    card.removeAttribute("count")
    await tick()
    expect(card.shadowRoot!.textContent).toBe("Attr:1:false:0")
  })

  it("restores a prop when its attribute is set to the same value again (#575)", async () => {
    const card = document.createElement(defaultCardTag) as HTMLElement & { label: string }
    document.body.append(card)
    card.setAttribute("label", "A")
    card.label = "B"
    expect(card.getAttribute("label")).toBe("A")
    card.setAttribute("label", "A")
    await tick()
    expect(card.label).toBe("A")
    expect(card.shadowRoot!.textContent).toBe("A:1:false:0")
  })

  it("performs zero setAttribute calls on non-reflected child hosts during parent updates", async () => {
    const host = document.createElement(parentHostTag)
    document.body.append(host)
    await tick()

    const defaultChild = host.shadowRoot!.querySelector(".default-child")!
    const selectiveChild = host.shadowRoot!.querySelector(".selective-child")!
    expect(defaultChild.shadowRoot!.textContent).toBe("Alpha:1:false:0")
    expect(selectiveChild.shadowRoot!.textContent).toBe("Alpha:1:false")

    const defaultSetSpy = vi.spyOn(defaultChild, "setAttribute")
    const defaultRemoveSpy = vi.spyOn(defaultChild, "removeAttribute")
    const selectiveSetSpy = vi.spyOn(selectiveChild, "setAttribute")

    host.shadowRoot!.querySelector<HTMLButtonElement>(".update")!.click()
    await tick()

    expect(defaultChild.shadowRoot!.textContent).toBe("Beta:2:true:0")
    expect(defaultSetSpy).not.toHaveBeenCalled()
    expect(defaultRemoveSpy).not.toHaveBeenCalled()

    // Selective child reflects ONLY `active` and `label`, never `count`.
    expect(selectiveChild.shadowRoot!.textContent).toBe("Beta:2:true")
    expect(selectiveChild.getAttribute("label")).toBe("Beta")
    expect(selectiveChild.hasAttribute("active")).toBe(true)
    expect(selectiveChild.hasAttribute("count")).toBe(false)
    expect(selectiveSetSpy.mock.calls.map(([name]) => name).sort()).toEqual(["active", "label"])
  })

  it("reflects only listed props when options.reflect is an array", async () => {
    const card = document.createElement(selectiveCardTag) as HTMLElement & {
      active: boolean | null
      count: number
      label: string | null
    }
    document.body.append(card)
    await tick()

    const setAttrSpy = vi.spyOn(card, "setAttribute")
    card.active = true
    card.label = "Pinned"
    card.count = 12
    await tick()

    expect(card.shadowRoot!.textContent).toBe("Pinned:12:true")
    expect(card.hasAttribute("active")).toBe(true)
    expect(card.getAttribute("label")).toBe("Pinned")
    expect(card.hasAttribute("count")).toBe(false)
    expect(setAttrSpy.mock.calls.map(([name]) => name).sort()).toEqual(["active", "label"])

    card.active = false
    card.label = null
    await tick()
    expect(card.hasAttribute("active")).toBe(false)
    expect(card.hasAttribute("label")).toBe(false)
    expect(card.label).toBe("Default")
  })

  it("reflects all primitive props and never rich props when options.reflect is true", async () => {
    const card = document.createElement(reflectAllCardTag) as HTMLElement & {
      active: boolean
      count: number
      label: string
      items: string[]
    }
    document.body.append(card)
    await tick()

    card.active = true
    card.count = 7
    card.label = "Full"
    card.items = ["a", "b"]
    await tick()

    expect(card.shadowRoot!.textContent).toBe("Full:7:true:2")
    expect(card.hasAttribute("active")).toBe(true)
    expect(card.getAttribute("count")).toBe("7")
    expect(card.getAttribute("label")).toBe("Full")
    expect(card.hasAttribute("items")).toBe(false)
  })

  it("reflects nothing when options.reflect is explicitly false", async () => {
    const card = document.createElement(explicitFalseCardTag) as HTMLElement & {
      active: boolean
      label: string
    }
    document.body.append(card)
    await tick()

    const setAttrSpy = vi.spyOn(card, "setAttribute")
    card.active = true
    card.label = "Quiet"
    await tick()

    expect(card.shadowRoot!.textContent).toBe("Quiet:true")
    expect(setAttrSpy).not.toHaveBeenCalled()
    expect(card.hasAttribute("active")).toBe(false)
    expect(card.hasAttribute("label")).toBe(false)
  })

  it("rejects non-static, unknown, and rich options.reflect entries with spanned diagnostics", () => {
    const expectDiagnostic = (source: string, code: string, snippet: string) => {
      try {
        transformComponent({
          filename: join(sourceDirectory, "bad-reflect.wc.tsx"),
          packageJsonPath,
          source,
        })
        expect.fail(`Expected ${code}`)
      } catch (error) {
        expect(error).toBeInstanceOf(NaosCompilerError)
        const diagnostic = (error as NaosCompilerError).diagnostics[0]!
        expect(diagnostic.code).toBe(code)
        expect(diagnostic.span).not.toBeNull()
        expect(source.slice(diagnostic.span!.start, diagnostic.span!.end)).toBe(snippet)
      }
    }

    expectDiagnostic(
      `
const flag = true
export const options = { reflect: flag }
export function Bad({ active = false }) { return <div data-active={active} /> }
`,
      "NAOS_UNSUPPORTED_COMPONENT_OPTIONS",
      "flag",
    )

    expectDiagnostic(
      `
export const options = { reflect: ["missing"] }
export function Bad({ active = false }) { return <div data-active={active} /> }
`,
      "NAOS_INVALID_REFLECT_PROP",
      '"missing"',
    )

    expectDiagnostic(
      `
export const options = { reflect: ["items"] }
export function Bad({ items = [] }: { items?: string[] } = {}) { return <div>{items.length}</div> }
`,
      "NAOS_INVALID_REFLECT_PROP",
      '"items"',
    )
  })
})
