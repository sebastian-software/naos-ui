// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// Rich props (arrays, objects) from a Naos parent reach a Naos child as
// properties (#230), lowercase custom element tags take the batched child
// writer (#231), and a child component works as a keyed row root with
// `key`, `data-*` and `on*` (#239).

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const logModule = `
export const log = []
export function record(entry) { log.push(entry) }
`

const tagListSource = `
import { effect, event } from "@naos-ui/core"
import { record } from "./log.js"

export type TagListProps = {
  tagItems?: string[]
  options?: { dense?: boolean }
  label?: string
  count?: number
}

export function TagList({ tagItems = [], options = {}, label = "", count = 0 }: TagListProps = {}) {
  const select = event<string>("row-select")
  effect(() => {
    record("render " + label + ":" + tagItems.join("|") + ":" + count)
  })
  return (
    <button onClick={() => select.emit(label)}>
      {label}:{tagItems.join("|")}:{options.dense ? "dense" : "loose"}:{count}
    </button>
  )
}
`

// A rich prop named `value`, which the child writer also writes as a live property.
const pickerSource = `
export function Picker({ value = ["none"] }: { value?: string[] } = {}) {
  return <i>{value.join("|")}</i>
}
`

const lateTagListSource = `
import type { ComponentOptions } from "@naos-ui/core"

export const options = { define: false } satisfies ComponentOptions

export function LateTagList({ tagItems = [] }: { tagItems?: string[] } = {}) {
  return <i>{tagItems.join("|")}</i>
}
`

const parentSource = (tag: string) => `
import { For, state } from "@naos-ui/core"
import { TagList } from "./tag-list.wc.tsx"
import { LateTagList } from "./late-tag-list.wc.tsx"
import { Picker } from "./picker.wc.tsx"
import { record } from "./log.js"

export function RichParent() {
  const tags = state(["a", "b"])
  const dense = state(true)
  const label = state("x")
  const count = state(1)
  const picked = state<string[] | null>(["p", "q"])
  const rows = state([
    { id: 1, tags: ["r1"] },
    { id: 2, tags: ["r2"] },
  ])

  return (
    <section>
      <TagList class="static" tagItems={tags()} options={{ dense: dense() }} label="static" />
      <${tag} class="lower" label={label()} count={count()} tagItems={tags()} />
      <LateTagList class="late" tagItems={tags()} />
      <Picker class="picker" value={picked()} />
      <button class="unpick" onClick={() => picked.set(null)}>unpick</button>
      <button class="add" onClick={() => tags.set([...tags(), "c"])}>add</button>
      <button class="loose" onClick={() => dense.set(false)}>loose</button>
      <button class="both" onClick={() => { label.set("y"); count.set(2) }}>both</button>
      <button
        class="retag"
        onClick={() => rows.set(rows().map((row) => (row.id === 2 ? { id: 2, tags: ["r2", "more"] } : row)))}
      >
        retag
      </button>
      <button
        class="dupe"
        onClick={() => rows.set([...rows(), { id: 1, tags: ["d1", "d2"] }])}
      >
        dupe
      </button>
      <ul>
        <For each={rows()}>
          {(row) => (
            <TagList
              key={row.id}
              data-id={row.id}
              tagItems={row.tags}
              label={"row" + row.id}
              onRowSelect={(event) => record("selected " + event.detail)}
            />
          )}
        </For>
      </ul>
    </section>
  )
}
`

const hydratedSource = `
import { TagList } from "./tag-list.wc.tsx"

export function HydratedParent({ tags = ["h1", "h2"] }: { tags?: string[] } = {}) {
  return (
    <section>
      <TagList tagItems={tags} options={{ dense: true }} label="hydrated" />
    </section>
  )
}
`

type LogModule = { log: string[] }

let directory = ""
let tagListTag = ""
let lateTagListTag = ""
let parentTag = ""
let hydratedTag = ""
let parentCode = ""
let logs: LogModule

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function compile(name: string, source: string): { code: string; tagName: string } {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  const code = result.code
    .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
    .replaceAll('"./tag-list.wc.tsx"', JSON.stringify(fileUrl(join(directory, "tag-list.gen.js"))))
    .replaceAll(
      '"./late-tag-list.wc.tsx"',
      JSON.stringify(fileUrl(join(directory, "late-tag-list.gen.js"))),
    )
    .replaceAll('"./picker.wc.tsx"', JSON.stringify(fileUrl(join(directory, "picker.gen.js"))))
    .replaceAll('"./log.js"', JSON.stringify(fileUrl(join(directory, "log.js"))))
  writeFileSync(join(directory, `${name}.gen.js`), code)
  return { code: result.code, tagName: result.tagName }
}

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-child-rich-props-"))
  writeFileSync(join(directory, "log.js"), logModule)
  tagListTag = compile("tag-list", tagListSource).tagName
  lateTagListTag = compile("late-tag-list", lateTagListSource).tagName
  compile("picker", pickerSource)
  const parent = compile("rich-parent", parentSource(tagListTag))
  parentCode = parent.code
  parentTag = parent.tagName
  hydratedTag = compile("hydrated-parent", hydratedSource).tagName
  logs = (await import(/* @vite-ignore */ fileUrl(join(directory, "log.js")))) as LogModule
  await import(/* @vite-ignore */ fileUrl(join(directory, "tag-list.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "picker.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "rich-parent.gen.js")))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
  logs.log.length = 0
})

async function mountParent() {
  const parent = document.createElement(parentTag)
  document.body.append(parent)
  await tick()
  const root = parent.shadowRoot!
  const child = (selector: string) => root.querySelector<HTMLElement>(selector)!
  const text = (selector: string) => child(selector).shadowRoot!.textContent
  const rows = () => [...root.querySelectorAll<HTMLElement>(`ul > ${tagListTag}`)]
  const click = async (selector: string) => {
    child(selector).click()
    await tick()
  }
  return { root, child, text, rows, click }
}

describe("rich props from a Naos parent", () => {
  it("routes lowercase custom element tags through the child writer", () => {
    expect(parentCode).toContain(`__naosSetChildAttr(this.#node2, "label", node2_label_value);`)
    expect(parentCode).toContain(
      `__naosSetChildAttr(this.#node1, "tag-items", node1_tag_items_value, true, "tagItems");`,
    )
  })

  it("assigns arrays and objects as properties on first render and on updates", async () => {
    const view = await mountParent()
    expect(view.text(".static")).toBe("static:a|b:dense:0")
    expect(view.child(".static").hasAttribute("tag-items")).toBe(false)
    expect(view.child(".static").hasAttribute("options")).toBe(false)

    await view.click(".add")
    expect(view.text(".static")).toBe("static:a|b|c:dense:0")
    await view.click(".loose")
    expect(view.text(".static")).toBe("static:a|b|c:loose:0")
  })

  it("re-renders on every assignment, also of the same mutated array", async () => {
    const view = await mountParent()
    const element = view.child(".static") as HTMLElement & { tagItems: string[] }
    const list = ["m"]
    element.tagItems = list
    expect(view.text(".static")).toBe("static:m:dense:0")
    list.push("n")
    element.tagItems = list
    expect(view.text(".static")).toBe("static:m|n:dense:0")
  })

  it("delivers rich props to a lowercase custom element tag and batches its writes", async () => {
    const view = await mountParent()
    expect(view.text(".lower")).toBe("x:a|b:loose:1")
    logs.log.length = 0

    // Two props change in one parent pass: the child renders once.
    await view.click(".both")
    expect(view.text(".lower")).toBe("y:a|b:loose:2")
    expect(logs.log).toEqual(["render y:a|b:2"])
  })

  it("passes rich props, data-* and on* handlers to keyed child component rows", async () => {
    const view = await mountParent()
    const [first, second] = view.rows()
    expect(view.rows().map((row) => row.dataset.id)).toEqual(["1", "2"])
    expect(view.rows().map((row) => row.shadowRoot!.textContent)).toEqual([
      "row1:r1:loose:0",
      "row2:r2:loose:0",
    ])

    await view.click(".retag")
    expect(view.rows()).toEqual([first, second])
    expect(second!.shadowRoot!.textContent).toBe("row2:r2|more:loose:0")

    second!.shadowRoot!.querySelector("button")!.click()
    expect(logs.log.at(-1)).toBe("selected row2")
  })

  it("passes rich props to a row whose key repeats", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const view = await mountParent()
      await view.click(".dupe")
      const texts = () => view.rows().map((row) => row.shadowRoot!.textContent)
      expect(texts()).toEqual(["row1:r1:loose:0", "row2:r2:loose:0", "row1:d1|d2:loose:0"])
      const duplicate = view.rows()[2]!
      expect(duplicate.hasAttribute("tag-items")).toBe(false)

      // The next update rebuilds the duplicate row; it gets its props again.
      await view.click(".retag")
      expect(texts()).toEqual(["row1:r1:loose:0", "row2:r2|more:loose:0", "row1:d1|d2:loose:0"])
      const rebuilt = view.rows()[2]!
      expect(rebuilt).not.toBe(duplicate)
      expect(duplicate.isConnected).toBe(false)
      expect(rebuilt.hasAttribute("tag-items")).toBe(false)

      // The released row's listener is gone; the rebuilt row has its own.
      logs.log.length = 0
      duplicate.shadowRoot!.querySelector("button")!.click()
      expect(logs.log).not.toContain("selected row1")
      rebuilt.shadowRoot!.querySelector("button")!.click()
      expect(logs.log.at(-1)).toBe("selected row1")
    } finally {
      warn.mockRestore()
    }
  })

  it("keeps a rich `value` prop instead of writing it as a string", async () => {
    const view = await mountParent()
    const picker = view.child(".picker") as HTMLElement & { value: unknown }
    expect(picker.value).toEqual(["p", "q"])
    expect(view.text(".picker")).toBe("p|q")

    await view.click(".unpick")
    expect(picker.value).toEqual(["none"])
    expect(view.text(".picker")).toBe("none")
  })

  it("keeps a rich value for a child that upgrades later", async () => {
    const view = await mountParent()
    const late = view.child(".late") as HTMLElement & { tagItems?: string[] }
    expect(late.hasAttribute("tag-items")).toBe(false)

    const module = (await import(
      /* @vite-ignore */ fileUrl(join(directory, "late-tag-list.gen.js"))
    )) as { default: CustomElementConstructor }
    customElements.define(lateTagListTag, module.default)
    await tick()
    expect(late.shadowRoot!.textContent).toBe("a|b")
    expect(late.tagItems).toEqual(["a", "b"])
  })
})

describe("rich props across declarative shadow DOM", () => {
  it("leaves rich props out of the markup and assigns them on hydration", async () => {
    const { html } = renderDeclarativeShadowDom({
      filename: join(sourceDirectory, "hydrated-parent.wc.tsx"),
      packageJsonPath,
      props: {},
      source: hydratedSource,
    })
    expect(html).toContain(`<${tagListTag} `)
    expect(html).not.toContain("tag-items=")
    expect(html).not.toContain("options=")

    const template = document.createElement("template")
    template.innerHTML = html.replace(
      /^<[^>]+><template shadowrootmode="open">|<\/template><\/[^>]+>$/g,
      "",
    )
    const host = document.createElement(hydratedTag)
    const shadow = host.attachShadow({ mode: "open" })
    shadow.append(document.importNode(template.content, true))
    const serverChild = shadow.querySelector(tagListTag)!
    document.body.append(host)

    await import(/* @vite-ignore */ fileUrl(join(directory, "hydrated-parent.gen.js")))
    await tick()

    // Hydration adopted the server child and then assigned its rich props.
    expect(shadow.querySelector(tagListTag)).toBe(serverChild)
    expect(serverChild.shadowRoot!.textContent).toBe("hydrated:h1|h2:dense:0")
  })
})
