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
