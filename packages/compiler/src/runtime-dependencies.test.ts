// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Compiles components with the native compiler and runs them against the
// runtime source to check which reads the generated updates and effects
// depend on: accessors passed uncalled (#321) and reads inside callbacks that
// run later (#441).

// happy-dom replaces the global URL, so resolve paths from the module path string.
const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const helperModule = `
export const log = []
export function record(entry) { log.push(entry) }
export const show = (accessor) => "v" + accessor()
export const sum = (from, ...values) => { log.push(from); return values.reduce((a, b) => a + b, 0) }
`

const sources = {
  uncalled: `
import { state } from "@naos-ui/core"
import * as fmt from "./helpers.js"

export function Uncalled() {
  const a = state(1)
  const b = state(2)
  return (
    <div>
      <button onClick={() => { a.set(11); b.set(12) }}>go</button>
      <i>{[a, b].map((s) => s()).join(",")}</i>
      <u>{fmt.show(a)}</u>
    </div>
  )
}
`,
  listeners: `
import { effect, host, state } from "@naos-ui/core"
import { record } from "./helpers.js"

export function Listeners() {
  const open = state(false)
  effect(() => {
    document.addEventListener("probe-read", () => {
      if (open()) record("open")
    }, { signal: host().signal })
  })
  effect(() => {
    document.addEventListener("probe-helper", () => record("helper"), { signal: host().signal })
  })
  effect(() => {
    const onNamed = () => record("named " + open())
    document.addEventListener("probe-named", onNamed, { signal: host().signal })
  })
  effect(() => {
    const timer = setTimeout(() => record("timer " + open()), 1000)
    return () => clearTimeout(timer)
  })
  return <button onClick={() => open.set(!open())}>{String(open())}</button>
}
`,
  props: `
import { effect } from "@naos-ui/core"
import { record } from "./helpers.js"

export type PropsProps = { label?: string }

export function Props({ label = "a" }: PropsProps = {}) {
  effect(() => {
    const onLabel = () => record("label " + label)
    document.addEventListener("probe-label", onLabel)
    return () => document.removeEventListener("probe-label", onLabel)
  })
  return <p>{label}</p>
}
`,
  pure: `
import { computed, effect, For, Show, state } from "@naos-ui/core"
import { sum } from "./helpers.js"

export function Pure() {
  const a = state(1)
  const b = state(2)
  const c = state(3)
  const total = computed(() => /* @__PURE__ */ sum("computed", a(), b()))
  effect(() => { /* #__PURE__ */ sum("effect", a()) })
  return (
    <div title={/* @__PURE__ */ sum("attribute", a(), b())}>
      <button class="a" onClick={() => a.set(a() + 10)}>a</button>
      <button class="b" onClick={() => b.set(b() + 10)}>b</button>
      <button class="c" onClick={() => c.set(c() + 10)}>c</button>
      <i>{/* @__PURE__ */ sum("text", a(), b())}</i>
      <u>{total()}</u>
      <Show when={/* @__PURE__ */ sum("when", b()) > 0}><s>shown</s></Show>
      <For each={[/* @__PURE__ */ sum("each", b())]}>{(row) => <b key={row}>{row}</b>}</For>
      <em>{sum("unmarked", a())}</em>
      <q>{/* @__PURE__ */ sum("both", a())}</q><q>{sum("both", a())}</q>
      <small>{c()}</small>
    </div>
  )
}
`,
} as const

type Name = keyof typeof sources

let directory = ""
let log: string[]
const tags = {} as Record<Name, string>

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeAll(async () => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-dependencies-"))
  const helpersPath = join(directory, "helpers.js")
  writeFileSync(helpersPath, helperModule)
  for (const name of Object.keys(sources) as Name[]) {
    const result = transformComponent({
      filename: join(sourceDirectory, `${name}.wc.tsx`),
      packageJsonPath,
      source: sources[name],
    })
    const code = result.code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"./helpers.js"', JSON.stringify(fileUrl(helpersPath)))
    writeFileSync(join(directory, `${name}.gen.js`), code)
    tags[name] = result.tagName
  }
  log = ((await import(/* @vite-ignore */ fileUrl(helpersPath))) as { log: string[] }).log
  await Promise.all(
    (Object.keys(sources) as Name[]).map(
      (name) => import(/* @vite-ignore */ fileUrl(join(directory, `${name}.gen.js`))),
    ),
  )
})

afterAll(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
  log.length = 0
})

function mount(name: Name) {
  const element = document.createElement(tags[name])
  document.body.append(element)
  const click = async (selector: string) => {
    element.shadowRoot!.querySelector<HTMLElement>(selector)!.click()
    await tick()
  }
  return { element, click }
}

describe("compiled reactive dependencies", () => {
  it("updates bindings that pass an accessor uncalled (#321)", async () => {
    const view = mount("uncalled")
    const root = view.element.shadowRoot!
    expect(root.querySelector("i")!.textContent).toBe("1,2")
    expect(root.querySelector("u")!.textContent).toBe("v1")

    await view.click("button")
    expect(root.querySelector("i")!.textContent).toBe("11,12")
    expect(root.querySelector("u")!.textContent).toBe("v11")
  })

  it("re-runs calls annotated as pure only when an argument changes (#232)", async () => {
    const view = mount("pure")
    const root = view.element.shadowRoot!
    const ran = () => [...new Set(log.splice(0) as unknown as string[])].sort()
    await tick()
    ran()

    await view.click(".c")
    expect(root.querySelector("small")!.textContent).toBe("13")
    // The same expression without the annotation is not covered by it.
    expect(ran()).toEqual(["both", "unmarked"])

    await view.click(".b")
    expect(ran()).toEqual(["attribute", "both", "computed", "each", "text", "unmarked", "when"])
    expect(root.querySelector("i")!.textContent).toBe("13")
    expect(root.querySelector("u")!.textContent).toBe("13")
    expect(root.querySelector("b")!.textContent).toBe("12")
    expect(root.querySelector("div")!.title).toBe("13")

    await view.click(".a")
    expect(ran()).toEqual(["attribute", "both", "computed", "effect", "text", "unmarked"])
    expect(root.querySelector("i")!.textContent).toBe("23")
  })

  it("does not re-run effects for reads inside listeners and timers (#441)", async () => {
    const added = vi.spyOn(document, "addEventListener")
    const timers = vi.spyOn(globalThis, "setTimeout")
    const view = mount("listeners")
    const probes = () =>
      added.mock.calls.filter(([type]) => String(type).startsWith("probe-")).map(([type]) => type)
    const probeTimers = () => timers.mock.calls.filter(([, delay]) => delay === 1000).length
    expect(probes()).toEqual(["probe-read", "probe-helper", "probe-named"])
    expect(probeTimers()).toBe(1)

    for (let toggle = 0; toggle < 10; toggle += 1) await view.click("button")
    expect(view.element.shadowRoot!.textContent).toContain("false")
    expect(probes()).toEqual(["probe-read", "probe-helper", "probe-named"])
    expect(probeTimers()).toBe(1)

    // The listeners still read the current state when they run.
    await view.click("button")
    document.dispatchEvent(new Event("probe-read"))
    document.dispatchEvent(new Event("probe-named"))
    expect(log).toEqual(["open", "named true"])

    added.mockRestore()
    timers.mockRestore()
  })

  it("re-registers listeners that read a prop when the prop changes", async () => {
    const view = mount("props")
    const element = view.element as HTMLElement & { label: string }
    element.label = "b"
    await tick()
    expect(element.shadowRoot!.textContent).toBe("b")

    // The listener keeps the prop value of the effect run that created it.
    document.dispatchEvent(new Event("probe-label"))
    expect(log).toEqual(["label b"])
  })
})
