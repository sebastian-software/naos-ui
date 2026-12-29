// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// Compiles real components and runs them against the runtime source, both
// mounted on the client and hydrated from the DSD prerender: module-scope
// code (#221), live `checked`/`selected` (#222), and JSX text whitespace
// (#223).

type ParsedNode = DefaultTreeAdapterMap["childNode"]
type ParsedElement = DefaultTreeAdapterMap["element"]

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const moduleCodeSource = `
import { state } from "@naos-ui/core"

let nextId = 1
const PREFIX: string = "Item"
function label(n: number) {
  return \`\${PREFIX} \${n}\`
}

export function ModuleHelper({ start = nextId }: { start?: number } = {}) {
  const items = state<number[]>([])
  return (
    <button data-start={start} onClick={() => items.set([...items(), nextId++])}>
      {label(items().length)}
    </button>
  )
}
`

const checkedSource = (initial: boolean) => `
import { For, state } from "@naos-ui/core"

export function CheckedBinding() {
  const done = state(${initial})
  const pick = state("b")
  const rows = state([{ id: "r1", done: false }])
  return (
    <div>
      <input class="box" type="checkbox" checked={done()} onChange={() => done.set(!done())} />
      <button class="reset" onClick={() => done.set(false)}>reset</button>
      <select class="pick">
        <option value="a" selected={pick() === "a"}>A</option>
        <option value="b" selected={pick() === "b"}>B</option>
      </select>
      <button class="pick-a" onClick={() => pick.set("a")}>a</button>
      <ul>
        <For each={rows()}>
          {(row) => <li key={row.id}><input class="row" type="checkbox" checked={row.done} /></li>}
        </For>
      </ul>
      <button class="rows" onClick={() => rows.set([{ id: "r1", done: false }])}>rows</button>
    </div>
  )
}
`

const whitespaceSource = `
import { state } from "@naos-ui/core"

export function JsxWhitespace() {
  const count = state(3)
  const noun = state("items")
  return (
    <div>
      <p class="left">
        <strong>{count()}</strong> {noun()} left
      </p>
      <button class="create" onClick={() => count.set(count() + 1)}>
        Create 1,000 rows
      </button>
    </div>
  )
}
`

let directory = ""
let nextTag = 0
const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function compile(source: string, name: string) {
  const filename = join(sourceDirectory, `${name}.wc.tsx`)
  const result = transformComponent({ filename, packageJsonPath, source })
  const html = renderDeclarativeShadowDom({ filename, packageJsonPath, source }).html
  return { code: result.code, html, tagName: result.tagName }
}

/** Builds the parse5 tree as live DOM, the way a browser would after parsing. */
function materialize(node: ParsedNode): Node {
  if (node.nodeName === "#text") return document.createTextNode((node as { value: string }).value)
  if (node.nodeName === "#comment") return document.createComment((node as { data: string }).data)
  const element = node as ParsedElement
  const created = document.createElementNS(element.namespaceURI, element.tagName)
  for (const attribute of element.attrs) created.setAttribute(attribute.name, attribute.value)
  for (const child of element.childNodes) created.append(materialize(child))
  return created
}

/** Loads the compiled module under a fresh tag name; happy-dom can't redefine one. */
async function load(code: string, tagName: string, uniqueTag: string) {
  const file = join(directory, `${uniqueTag}.gen.js`)
  writeFileSync(
    file,
    code
      .replaceAll(`"${tagName}"`, JSON.stringify(uniqueTag))
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
  )
  const errors: unknown[] = []
  const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
  window.addEventListener("error", onError)
  await import(/* @vite-ignore */ fileUrl(file)).catch((error: unknown) => errors.push(error))
  await tick()
  window.removeEventListener("error", onError)
  return errors
}

async function mount(code: string, tagName: string) {
  const uniqueTag = `${tagName}-${nextTag++}`
  const errors = await load(code, tagName, uniqueTag)
  const host = document.createElement(uniqueTag)
  document.body.append(host)
  await tick()
  return { errors, root: host.shadowRoot! }
}

async function hydrate(code: string, html: string, tagName: string) {
  const uniqueTag = `${tagName}-${nextTag++}`
  const fragment = parseFragment(html.replaceAll(tagName, uniqueTag))
  const parsedHost = fragment.childNodes.find((node): node is ParsedElement => "tagName" in node)!
  const template = parsedHost.childNodes.find(
    (node): node is DefaultTreeAdapterMap["template"] =>
      "tagName" in node && node.tagName === "template",
  )!
  const host = document.createElement(uniqueTag)
  for (const attribute of parsedHost.attrs) host.setAttribute(attribute.name, attribute.value)
  const root = host.attachShadow({ mode: "open" })
  for (const child of template.content.childNodes) root.append(materialize(child))
  document.body.append(host)
  const errors = await load(code, tagName, uniqueTag)
  return { errors, root }
}

function query<T extends Element>(root: ShadowRoot, selector: string) {
  return root.querySelector(selector) as T
}

beforeAll(() => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-authoring-semantics-"))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
})

describe("module-scope code in .wc.tsx (#221)", () => {
  it("keeps helpers and shared module state", async () => {
    const { code, tagName } = compile(moduleCodeSource, "module-helper")
    expect(code).toContain("let nextId = 1;")
    const first = await mount(code, tagName)
    expect(first.errors).toEqual([])
    const button = query<HTMLButtonElement>(first.root, "button")
    expect(button.textContent).toBe("Item 0")
    expect(button.getAttribute("data-start")).toBe("1")
    button.click()
    button.click()
    await tick()
    expect(button.textContent).toBe("Item 2")

    // Module state is shared, like in any ES module: a second instance
    // continues the counter instead of starting over.
    const uniqueTag = first.root.host.localName
    const second = document.createElement(uniqueTag)
    document.body.append(second)
    await tick()
    expect(second.shadowRoot!.querySelector("button")!.getAttribute("data-start")).toBe("3")
  })
})

describe("names, defaults and scopes that generated code must not disturb", () => {
  it("evaluates a non-literal default once per module and once per instance", async () => {
    const source = `
let next = 0
const host = () => next
export function Counted({ foo = ++next, bar = host() }: { foo?: number; bar?: number } = {}) {
  return <p title={bar}>{foo}</p>
}
`
    const { code, tagName } = compile(source, "counted")
    const { errors, root } = await mount(code, tagName)
    expect(errors).toEqual([])
    const element = root.host as HTMLElement & { foo: number | null }
    // 1 is the module's default, 2 the instance's.
    expect(element.foo).toBe(2)
    element.foo = null
    expect(element.foo).toBe(1)
    // A removed attribute evaluates the default again.
    element.setAttribute("foo", "9")
    element.removeAttribute("foo")
    expect(element.foo).toBe(3)
  })

  it("creates custom elements one by one in document order", async () => {
    const log: string[] = []
    const earlier: HTMLElement[] = []
    // What a constructor or reaction can see of the elements before it.
    const siblings = () => earlier.map((element) => element.parentNode?.childNodes.length ?? 0)
    for (const name of ["order-outer", "order-middle", "order-inner", "order-last"]) {
      customElements.define(
        name,
        class extends HTMLElement {
          static observedAttributes = ["mark"]
          constructor() {
            super()
            log.push(`new ${name} ${siblings()}`)
            earlier.push(this)
          }
          attributeChangedCallback(_name: string, _previous: string | null, next: string | null) {
            log.push(`${name} ${next} ${siblings()}`)
          }
        },
      )
    }
    const source = `
export function Ordered() {
  return (
    <section>
      <order-outer mark="1">
        <p>
          <order-middle mark="2">
            <template><order-inner mark="3" /></template>
          </order-middle>
        </p>
        text
        <order-inner mark="4" />
      </order-outer>
      <i>
        <order-last mark="5" />
      </i>
      <template>
        <order-last mark="6" />
        <order-last mark="7" />
      </template>
    </section>
  )
}
`
    const { code, tagName } = compile(source, "ordered")
    const { errors } = await mount(code, tagName)
    expect(errors).toEqual([])
    expect(log).toEqual([
      "new order-outer ",
      "order-outer 1 0",
      "new order-middle 0",
      "order-middle 2 0,0",
      "new order-inner 0,0",
      "order-inner 3 0,0,0",
      "new order-inner 0,1,1",
      "order-inner 4 0,1,1,0",
      "new order-last 1,1,1,3",
      "order-last 5 1,1,1,3,0",
      "new order-last 2,1,1,3,1",
      "order-last 6 2,1,1,3,1,0",
      "new order-last 2,1,1,3,1,1",
      "order-last 7 2,1,1,3,1,1,0",
    ])
  })

  it("writes authored values to new rows, whatever they are called", async () => {
    const source = `
import { For, state } from "@naos-ui/core"
const dirty = "pending"
const dirtyOverflow = "more"
export function DirtyRows() {
  const rows = state([1, 2])
  const suffix = state("!")
  return (
    <div>
      <button onClick={() => rows.set([2, 3])}>swap</button>
      <b onClick={() => suffix.set("?")}>suffix</b>
      <ul>
        <For each={rows()}>
          {(row) => <li key={row} data-x={dirty} title={dirtyOverflow + suffix()}>{row}</li>}
        </For>
      </ul>
    </div>
  )
}
`
    const { code, tagName } = compile(source, "dirty-rows")
    const { errors, root } = await mount(code, tagName)
    const rows = () => [...root.querySelectorAll("li")].map((row) => row.outerHTML)
    const row = (value: number, suffix: string) =>
      `<li data-x="pending" title="more${suffix}">${value}</li>`
    expect(rows()).toEqual([row(1, "!"), row(2, "!")])
    query<HTMLElement>(root, "button").click()
    await tick()
    expect(rows()).toEqual([row(2, "!"), row(3, "!")])
    query<HTMLElement>(root, "b").click()
    await tick()
    expect(rows()).toEqual([row(2, "?"), row(3, "?")])
    expect(errors).toEqual([])
  })

  it("reserves the dirty names of a component with more than 31 sources too", async () => {
    const states = Array.from({ length: 33 }, (_, index) => `s${index}`)
    const source = `
import { For, state } from "@naos-ui/core"
const dirtyOverflow = "authored"
export function ManySources() {
  ${states.map((name) => `const ${name} = state("${name}")`).join("\n  ")}
  const rows = state([1])
  return (
    <div>
      <button onClick={() => s32.set("new")}>change</button>
      <p>{${states.map((name) => `${name}()`).join(" + ")}}</p>
      <ul>
        <For each={rows()}>
          {(row) => <li key={row} title={dirtyOverflow}>{s32()}{row}</li>}
        </For>
      </ul>
    </div>
  )
}
`
    const { code, tagName } = compile(source, "many-sources")
    expect(code).toContain("__naosDirtyOverflow")
    const { errors, root } = await mount(code, tagName)
    expect(query(root, "li").outerHTML).toBe('<li title="authored">s321</li>')
    query<HTMLElement>(root, "button").click()
    await tick()
    expect(query(root, "li").outerHTML).toBe('<li title="authored">new1</li>')
    expect(errors).toEqual([])
  })

  it("updates a child that gets the accessor of an <Index> row", async () => {
    const child = compile(
      `
export function IndexReader({ read }: { read?: () => string } = {}) {
  return <p>{read ? read() : ""}</p>
}
`,
      "index-reader",
    )
    const reader = `${child.tagName}-${nextTag++}`
    expect(await load(child.code, child.tagName, reader)).toEqual([])
    const source = `
import { Index, state } from "@naos-ui/core"
export function IndexParent() {
  const names = state(["Ana"])
  return (
    <div>
      <button onClick={() => names.set([names()[0] === "Ana" ? "Bob" : "Cy"])}>next</button>
      <Index each={names()}>
        {(name) => <li title={name()}><${reader} read={name} /></li>}
      </Index>
    </div>
  )
}
`
    const { code, tagName } = compile(source, "index-parent")
    const { errors, root } = await mount(code, tagName)
    for (const expected of ["Ana", "Bob", "Cy"]) {
      expect(query<HTMLElement>(root, "li").title).toBe(expected)
      expect(query(query(root, reader).shadowRoot!, "p").textContent).toBe(expected)
      query<HTMLElement>(root, "button").click()
      await tick()
      await tick()
    }
    expect(errors).toEqual([])
  })

  it("writes every binding of a row branch when it is first shown", async () => {
    const source = `
import { For, Show, state } from "@naos-ui/core"
export function RowBranch() {
  const open = state(false)
  const rows = state([{ id: 1, tabIndex: null, label: "" }])
  return (
    <div>
      <button onClick={() => open.set(true)}>open</button>
      <ul>
        <For each={rows()}>
          {(row) => (
            <li
              key={row.id}
              ref={(item) => {
                const link = item?.querySelector("a")
                if (!link || open()) return
                link.setAttribute("tabindex", "-1")
                link.firstChild.data = "waiting"
              }}
            >
              <Show when={open()}>
                <a href="/detail" tabindex={row.tabIndex}>{row.label}</a>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`
    const { code, tagName } = compile(source, "row-branch")
    const { errors, root } = await mount(code, tagName)
    expect(query(root, "a").outerHTML).toBe('<a href="/detail" tabindex="-1">waiting</a>')
    query<HTMLElement>(root, "button").click()
    await tick()
    expect(query(root, "a").outerHTML).toBe('<a href="/detail"></a>')
    expect(errors).toEqual([])
  })

  it("evaluates a comma expression to its last value", async () => {
    // OXC 0.164 matches TypeScript and rejects unparenthesized comma operators
    // inside JSX expression containers, so the sequence expression is parenthesized.
    const source = `
import { For, state } from "@naos-ui/core"
const tap = () => 0
export function Commas() {
  const rows = state(["a", "b"])
  return (
    <ul title={(tap(), rows().length)}>
      <For each={(tap(), rows())}>
        {(row) => <li key={row} class={(tap(), row)}>{(tap(), row)}</li>}
      </For>
    </ul>
  )
}
`
    const { code, tagName } = compile(source, "commas")
    const { errors, root } = await mount(code, tagName)
    expect(errors).toEqual([])
    expect(query(root, "ul").getAttribute("title")).toBe("2")
    expect([...root.querySelectorAll("li")].map((row) => row.outerHTML)).toEqual([
      '<li class="a">a</li>',
      '<li class="b">b</li>',
    ])
  })

  it("keeps the row in scope of handlers that name it indirectly", async () => {
    const source = `
import { For, state } from "@naos-ui/core"
export function Indirect() {
  const rows = state([{ id: 1, name: "a" }])
  const seen = state("")
  return (
    <div>
      <output>{seen()}</output>
      <ul>
        <For each={rows()}>
          {(row) => (
            <li key={row.id}>
              <b onClick={() => seen.set("escape " + r\\u006fw.name)}>1</b>
              <i onClick={() => seen.set("eval " + eval("ro" + "w.name"))}>2</i>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`
    const { code, tagName } = compile(source, "indirect")
    const { errors, root } = await mount(code, tagName)
    expect(errors).toEqual([])
    query<HTMLElement>(root, "b").click()
    await tick()
    expect(query(root, "output").textContent).toBe("escape a")
    query<HTMLElement>(root, "i").click()
    await tick()
    expect(query(root, "output").textContent).toBe("eval a")
  })
})

describe("live checked and selected (#222)", () => {
  it("keeps controlling a checkbox and options after user input", async () => {
    const { code, tagName } = compile(checkedSource(false), "checked-binding")
    const { errors, root } = await mount(code, tagName)
    expect(errors).toEqual([])
    const box = query<HTMLInputElement>(root, ".box")
    expect(box.checked).toBe(false)
    box.click()
    await tick()
    expect(box.checked).toBe(true)
    query<HTMLButtonElement>(root, ".reset").click()
    await tick()
    expect(box.hasAttribute("checked")).toBe(false)
    expect(box.checked).toBe(false)

    const select = query<HTMLSelectElement>(root, ".pick")
    expect(select.value).toBe("b")
    select.value = "a"
    select.value = "b"
    query<HTMLButtonElement>(root, ".pick-a").click()
    await tick()
    expect(select.value).toBe("a")

    const row = query<HTMLInputElement>(root, ".row")
    row.click()
    expect(row.checked).toBe(true)
    query<HTMLButtonElement>(root, ".rows").click()
    await tick()
    expect(query<HTMLInputElement>(root, ".row").checked).toBe(false)
  })

  it("hydrates the prerendered state and still controls it afterwards", async () => {
    const { code, html, tagName } = compile(checkedSource(true), "checked-binding-dsd")
    expect(html).toContain('type="checkbox" checked>')
    const { errors, root } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    const box = query<HTMLInputElement>(root, ".box")
    expect(box.checked).toBe(true)
    query<HTMLButtonElement>(root, ".reset").click()
    await tick()
    expect(box.checked).toBe(false)
    box.click()
    await tick()
    expect(box.checked).toBe(true)
    query<HTMLButtonElement>(root, ".reset").click()
    await tick()
    expect(box.checked).toBe(false)
  })
})

describe("JSX text whitespace (#223)", () => {
  it("renders standard JSX whitespace on mount", async () => {
    const { code, tagName } = compile(whitespaceSource, "jsx-whitespace")
    const { errors, root } = await mount(code, tagName)
    expect(errors).toEqual([])
    expect(query(root, ".left").textContent).toBe("3 items left")
    expect(query(root, ".create").textContent).toBe("Create 1,000 rows")
  })

  it("prerenders the same text and hydrates it", async () => {
    const { code, html, tagName } = compile(whitespaceSource, "jsx-whitespace-dsd")
    const { errors, root } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    expect(query(root, ".left").textContent).toBe("3 items left")
    expect(query(root, ".create").textContent).toBe("Create 1,000 rows")
    query<HTMLButtonElement>(root, ".create").click()
    await tick()
    expect(query(root, ".left").textContent).toBe("4 items left")
  })
})
