// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { transformComponent } from "./index.js"

// Compiles real components with the native compiler and runs them against the
// runtime source: nullish and boolean child text (#320), `<select value>` with
// list options (#237), a parent's `value` write to a child component (#238),
// and MathML elements (#372).

// happy-dom replaces the global URL, so resolve paths from the module path string.
const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const logModule = `
export const log = []
export function record(entry) { log.push(entry) }
`

const textSource = `
import { For, state } from "@naos-ui/core"

export function NullishText({ maybe }: { maybe?: string } = {}) {
  const user = state<{ name: string } | null>(null)
  const ok = state(false)
  const rows = state<Array<{ id: number; note: string | null }>>([{ id: 1, note: null }])

  return (
    <p>
      <i>{user()?.name}</i>
      <b>{maybe}</b>
      <u>{ok() && "yes"}</u>
      <s>{0}</s>
      <ul><For each={rows()}>{(row) => <li key={row.id}>{row.note}</li>}</For></ul>
      <button
        onClick={() => {
          user.set({ name: "Ada" })
          ok.set(true)
          rows.set([{ id: 1, note: "noted" }])
        }}
      >
        fill
      </button>
    </p>
  )
}
`

const selectSource = `
import { For, state } from "@naos-ui/core"

export function ListSelect() {
  const options = state(["a", "b", "c"])
  const choice = state("b")
  const grouped = state(["x", "y"])

  return (
    <div>
      <select class="flat" value={choice()} onChange={(event) => choice.set(event.currentTarget.value)}>
        {options().map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
      <select class="grouped" value={grouped()[1]}>
        <optgroup label="Letters">
          <For each={grouped()}>{(option) => <option key={option} value={option}>{option}</option>}</For>
        </optgroup>
      </select>
      <button class="later" onClick={() => options.set(["c", "d"])}>later</button>
      <button class="pick" onClick={() => choice.set("d")}>pick</button>
    </div>
  )
}
`

const amountSource = `
export function Amount({ value = 0 }: { value?: number } = {}) {
  return <span>{typeof value}:{value}</span>
}
`

const fieldSource = `
import { formControl } from "@naos-ui/core"
import { record } from "./log.js"

export function ModelField() {
  const form = formControl({ model: "value", value: () => null })
  void form
  return <span>{record("field render")}</span>
}
`

const parentSource = `
import { state } from "@naos-ui/core"
import { Amount } from "./amount.wc.tsx"
import { ModelField } from "./model-field.wc.tsx"

export function ValueParent() {
  const n = state(5)

  return (
    <div>
      <Amount value={n()} />
      <ModelField value={String(n())} />
      <button onClick={() => n.set(n() + 1)}>next</button>
    </div>
  )
}
`

const mathSource = `
export function Formula({ x = "1" }: { x?: string } = {}) {
  return (
    <math>
      <mrow>
        <mi>{x}</mi>
        <mo>+</mo>
        <mtext><b>one</b></mtext>
      </mrow>
    </math>
  )
}
`

type LogModule = { log: string[] }

let directory = ""
let textTag = ""
let selectTag = ""
let amountTag = ""
let fieldTag = ""
let parentTag = ""
let mathTag = ""
let logs: LogModule

const fileUrl = (path: string) => pathToFileURL(path).href

function compile(name: string, source: string): string {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  const code = result.code
    .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
    .replaceAll('"./amount.wc.tsx"', JSON.stringify(fileUrl(join(directory, "amount.gen.js"))))
    .replaceAll(
      '"./model-field.wc.tsx"',
      JSON.stringify(fileUrl(join(directory, "model-field.gen.js"))),
    )
    .replaceAll('"./log.js"', JSON.stringify(fileUrl(join(directory, "log.js"))))
  writeFileSync(join(directory, `${name}.gen.js`), code)
  return result.tagName
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function mount(tag: string): Promise<ShadowRoot> {
  const element = document.createElement(tag)
  document.body.append(element)
  await tick()
  return element.shadowRoot!
}

beforeAll(async () => {
  if (typeof HTMLElement.prototype.attachInternals !== "function") {
    HTMLElement.prototype.attachInternals = function attachInternals() {
      return {
        form: null,
        labels: [] as unknown as NodeList,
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
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-children-select-"))
  writeFileSync(join(directory, "log.js"), logModule)
  textTag = compile("nullish-text", textSource)
  selectTag = compile("list-select", selectSource)
  amountTag = compile("amount", amountSource)
  fieldTag = compile("model-field", fieldSource)
  parentTag = compile("value-parent", parentSource)
  mathTag = compile("formula", mathSource)
  logs = (await import(/* @vite-ignore */ fileUrl(join(directory, "log.js")))) as LogModule
  for (const name of [
    "nullish-text",
    "list-select",
    "amount",
    "model-field",
    "value-parent",
    "formula",
  ]) {
    await import(/* @vite-ignore */ fileUrl(join(directory, `${name}.gen.js`)))
  }
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
  logs.log.length = 0
})

describe("child expression text (#320)", () => {
  it("renders null, undefined and false as nothing, and numbers as text", async () => {
    const root = await mount(textTag)
    const text = (selector: string) => root.querySelector(selector)!.textContent

    expect([text("i"), text("b"), text("u"), text("s"), text("li")]).toEqual(["", "", "", "0", ""])

    root.querySelector("button")!.click()
    await tick()
    expect([text("i"), text("u"), text("li")]).toEqual(["Ada", "yes", "noted"])
  })
})

describe("<select value> with list options (#237)", () => {
  it("selects the bound value once the options render, and again when they change", async () => {
    const root = await mount(selectTag)
    const flat = root.querySelector<HTMLSelectElement>("select.flat")!
    const grouped = root.querySelector<HTMLSelectElement>("select.grouped")!
    expect(flat.value).toBe("b")

    // The bound value arrives before its option.
    root.querySelector<HTMLElement>(".pick")!.click()
    await tick()
    root.querySelector<HTMLElement>(".later")!.click()
    await tick()
    expect(flat.value).toBe("d")
    expect(grouped.value).toBe("y")
  })
})

describe("a parent's value write to a child component (#238)", () => {
  it("keeps a number prop a number and flushes a form-model child once per update", async () => {
    const root = await mount(parentTag)
    // The first render, then one batched flush for the parent's first
    // `value` write. The attribute and the property each flushed it
    // synchronously before.
    expect(logs.log).toEqual(["field render", "field render"])
    const amount = root.querySelector(amountTag)!
    const field = root.querySelector(fieldTag) as HTMLElement & { value: string }
    expect(amount.shadowRoot!.textContent).toBe("number:5")
    expect(field.value).toBe("5")

    logs.log.length = 0
    root.querySelector("button")!.click()
    await tick()
    expect(amount.shadowRoot!.textContent).toBe("number:6")
    expect(field.value).toBe("6")
    expect(logs.log).toEqual(["field render"])
  })
})

describe("MathML (#372)", () => {
  it("creates <math> and its descendants in the MathML namespace", async () => {
    const root = await mount(mathTag)
    const mathml = "http://www.w3.org/1998/Math/MathML"
    for (const tag of ["math", "mrow", "mi", "mo", "mtext"]) {
      expect(root.querySelector(tag)!.namespaceURI, tag).toBe(mathml)
    }
    // Token elements hold HTML.
    expect(root.querySelector("b")!.namespaceURI).toBe("http://www.w3.org/1999/xhtml")
    expect(root.querySelector("mi")!.textContent).toBe("1")
  })
})
