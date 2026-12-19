// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { transformComponent } from "./index.js"

// Compiles components that use <Show>, <Switch> and lists and runs them on the
// runtime source: branch bindings behind a null guard, control flow inside
// list rows, and control flow inside SVG.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const SVG_NAMESPACE = "http://www.w3.org/2000/svg"

const guardSource = `
import { Match, Show, Switch, state } from "@naos-ui/core"

export function Guard() {
  const user = state<{ name: string } | null>(null)
  return (
    <div>
      <button class="login" onClick={() => user.set({ name: "Ada" })}>login</button>
      <button class="logout" onClick={() => user.set(null)}>logout</button>
      <p><Show when={user()} fallback="anon"><b title={user().name}>{user().name}</b></Show></p>
      <Switch>
        <Match when={user() === null}><i>nobody</i></Match>
        <Match when={user().name === "Ada"}><i>{user().name.toUpperCase()}</i></Match>
      </Switch>
    </div>
  )
}
`

const rowsSource = `
import { For, Match, Show, Switch, state } from "@naos-ui/core"

type Row = { id: number; ok: boolean; user: { name: string } | null }

export function Rows() {
  const rows = state<Row[]>([
    { id: 1, ok: true, user: null },
    { id: 2, ok: false, user: { name: "b" } },
  ])
  return (
    <div>
      <button
        class="flip"
        onClick={() => rows.set(rows().map((row) => ({ ...row, ok: !row.ok, user: row.user ? null : { name: "n" + row.id } })))}
      >
        flip
      </button>
      <ul>
        <For each={rows()}>{(row) => (
          <li key={row.id}>
            <Show when={row.ok} fallback="no">yes</Show>|<Show when={row.user} fallback={<i>none</i>}><b>{row.user.name}</b></Show>|<Switch>
              <Match when={row.user === null}>anon</Match>
              <Match when={row.user.name.length > 0}>{row.user.name.toUpperCase()}</Match>
            </Switch>
          </li>
        )}</For>
      </ul>
    </div>
  )
}
`

const chartSource = `
import { Show, state } from "@naos-ui/core"

export function Chart() {
  const on = state(true)
  const pts = state([{ id: 1, x: 2 }, { id: 2, x: 5 }])
  return (
    <div>
      <button class="toggle" onClick={() => on.set(!on())}>toggle</button>
      <svg viewBox="0 0 10 10">
        <Show when={on()}><rect width="1" height="1" /></Show>
        {pts().map((p) => <line key={p.id} x1={p.x} y1="0" x2="1" y2="1" />)}
      </svg>
    </div>
  )
}
`

const selectionSource = `
import { For, Show, state } from "@naos-ui/core"

type Row = { id: number; user: { name: string } | null }

export function Selection() {
  const owner = state<{ on: string; items: { id: number }[] } | null>({ on: "on", items: [{ id: 1 }] })
  const selected = state(0)
  const isSelected = (id: number) => selected() === id
  const rows = state<Row[]>([{ id: 1, user: null }])
  const refs: string[] = []
  return (
    <div>
      <button class="hide" onClick={() => owner.set(null)}>hide</button>
      <button class="select" onClick={() => selected.set(1)}>select</button>
      <button class="name" onClick={() => rows.set([{ id: 1, user: { name: "n" } }])}>name</button>
      <Show when={owner()}>
        <ul>
          <For each={owner().items}>{(item) => (
            <li key={item.id} class={isSelected(item.id) ? owner().on : ""}>{item.id}</li>
          )}</For>
        </ul>
      </Show>
      <ol>
        <For each={rows()}>{(row) => (
          <li key={row.id}>
            <Show when={row.user}><span ref={(element) => { element.dataset.ref = row.user.name }}>x</span></Show>
          </li>
        )}</For>
      </ol>
    </div>
  )
}
`

let directory = ""
const tags: Record<string, string> = {}

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function compile(name: string, source: string) {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  writeFileSync(
    join(directory, `${name}.gen.js`),
    result.code.replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
  )
  tags[name] = result.tagName
}

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-control-flow-"))
  compile("guard", guardSource)
  compile("rows", rowsSource)
  compile("chart", chartSource)
  compile("selection", selectionSource)
  for (const name of ["guard", "rows", "chart", "selection"]) {
    await import(/* @vite-ignore */ fileUrl(join(directory, `${name}.gen.js`)))
  }
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
})

async function mount(name: string) {
  const errors: unknown[] = []
  const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
  window.addEventListener("error", onError)
  const element = document.createElement(tags[name]!)
  // Update errors are reported through `naos-error` and `reportError()`.
  element.addEventListener("naos-error", (event) =>
    errors.push((event as CustomEvent<{ error: unknown }>).detail?.error ?? event),
  )
  document.body.append(element)
  await tick()
  const root = element.shadowRoot!
  const click = async (selector: string) => {
    root.querySelector<HTMLElement>(selector)!.click()
    await tick()
  }
  const done = () => window.removeEventListener("error", onError)
  return { root, click, errors, done }
}

/** Text of the visible parts of a subtree, skipping hidden branches. */
function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ""
  if (node instanceof Element && (node as HTMLElement).style?.display === "none") return ""
  return [...node.childNodes].map(visibleText).join("")
}

describe("Show and Switch branches", () => {
  it("do not evaluate bindings of an inactive branch", async () => {
    const view = await mount("guard")
    expect(view.errors).toEqual([])
    expect(visibleText(view.root.querySelector("p")!)).toBe("anon")
    expect(visibleText(view.root.querySelector("div")!)).toContain("nobody")

    await view.click(".login")
    expect(view.errors).toEqual([])
    expect(visibleText(view.root.querySelector("p")!)).toBe("Ada")
    expect(view.root.querySelector("b")!.title).toBe("Ada")
    expect(visibleText(view.root.querySelector("div")!)).toContain("ADA")

    await view.click(".logout")
    expect(view.errors).toEqual([])
    expect(visibleText(view.root.querySelector("p")!)).toBe("anon")
    view.done()
  })
})

describe("bindings behind a hidden branch outside #update", () => {
  it("skip keyed row bindings and row refs while their branch is inactive", async () => {
    const view = await mount("selection")
    expect(view.errors).toEqual([])
    expect(view.root.querySelector("[data-ref]")).toBeNull()

    await view.click(".hide")
    await view.click(".select")
    expect(view.errors).toEqual([])

    await view.click(".name")
    expect(view.errors).toEqual([])
    expect(view.root.querySelector<HTMLElement>("[data-ref]")!.dataset.ref).toBe("n")
    view.done()
  })
})

describe("control flow inside list rows", () => {
  it("renders Show and Switch per row and guards each row's branches", async () => {
    const view = await mount("rows")
    expect(view.errors).toEqual([])
    expect(view.root.querySelector("[is], x-show, x-switch, x-match")).toBeNull()
    const rows = () => [...view.root.querySelectorAll("li")].map((row) => visibleText(row).trim())
    expect(rows()).toEqual(["yes|none|anon", "no|b|B"])

    const before = [...view.root.querySelectorAll("li")]
    await view.click(".flip")
    expect(view.errors).toEqual([])
    expect([...view.root.querySelectorAll("li")]).toEqual(before)
    expect(rows()).toEqual(["no|n1|N1", "yes|none|anon"])
    view.done()
  })
})

describe("control flow inside SVG", () => {
  it("keeps Show and list containers in the SVG namespace", async () => {
    const view = await mount("chart")
    expect(view.errors).toEqual([])
    const svg = view.root.querySelector("svg")!
    const controls = [...svg.querySelectorAll("[data-naos-control]")]
    expect(controls.map((control) => control.localName)).toEqual(["g", "g"])
    expect(controls.every((control) => control.namespaceURI === SVG_NAMESPACE)).toBe(true)
    const rect = svg.querySelector("rect")!
    const lines = [...svg.querySelectorAll("line")]
    expect(rect.namespaceURI).toBe(SVG_NAMESPACE)
    expect(lines.map((line) => line.getAttribute("x1"))).toEqual(["2", "5"])
    expect(lines.every((line) => line.parentElement?.localName === "g")).toBe(true)

    await view.click(".toggle")
    expect((rect.parentElement as unknown as SVGElement).style.display).toBe("none")
    await view.click(".toggle")
    expect((rect.parentElement as unknown as SVGElement).style.display).toBe("")
    view.done()
  })
})
