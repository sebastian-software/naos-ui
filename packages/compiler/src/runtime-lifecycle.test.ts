// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Compiles real components with the native compiler and runs them against the
// runtime source to cover lifecycle edge cases: props assigned before the
// element upgrades, throwing effects, cleanups and lifecycle callbacks, and a
// host removed in the middle of an effect pass. Also `event()` dispatch flags
// and `eventName`.

// happy-dom replaces the global URL, so resolve paths from the module path string.
const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const logModule = `
export const log = []
export function record(entry) { log.push(entry) }
`

const sources = {
  lazy: `
import type { ComponentOptions } from "@naos-ui/core"
import { record } from "./log.js"

export type LazyProps = { items?: string[]; label?: string }

export const options = { reflect: ["label"] } satisfies ComponentOptions

export function Lazy({ items = [], label: text = "none" }: LazyProps = {}) {
  return <p>{text}:{items.length}</p>
}
`,
  isolated: `
import { effect, state } from "@naos-ui/core"
import { record } from "./log.js"

export function Isolated() {
  const n = state(0)
  const other = state(0)
  effect(() => {
    if (n() === 1) throw new Error("boom")
    record("A " + n())
  })
  effect(() => {
    record("B " + other())
  })
  return (
    <section>
      <button class="other" onClick={() => other.set(other() + 1)}>other</button>
      <button class="fail" onClick={() => n.set(1)}>fail</button>
    </section>
  )
}
`,
  teardown: `
import { effect, host, onConnected, onDisconnected } from "@naos-ui/core"
import { record } from "./log.js"

export function Teardown() {
  effect(() => {
    return () => {
      throw new Error("cleanup boom")
    }
  })
  effect(() => {
    return () => record("cleanup B")
  })
  onConnected(() => {
    record("connected " + host().signal.aborted)
    throw new Error("connected boom")
  })
  onConnected(() => record("connected second"))
  onConnected(() => record("connected third"))
  onDisconnected(() => {
    throw new Error("disconnected boom")
  })
  onDisconnected(() => record("disconnected second"))
  return <p>rendered</p>
}
`,
  signal: `
import { effect, host, onConnected, onDisconnected } from "@naos-ui/core"
import { record } from "./log.js"

const seen = new Set()

export function Signal() {
  effect(() => () => {
    seen.add(host().signal)
    record("signals " + seen.size)
  })
  onConnected(() => {
    host().element.title = "ready"
  })
  onDisconnected(() => {
    const signal = host().signal
    record("disconnected " + signal.aborted)
    signal.addEventListener("abort", () => record("abort"))
  })
  return <p>rendered</p>
}
`,
  removal: `
import { effect, event, state } from "@naos-ui/core"
import { record } from "./log.js"

export function Removal() {
  const done = event<void>("removal-done")
  const n = state(0)
  effect(() => {
    if (n() === 1) done.emit()
  })
  effect(() => {
    record("B run " + n())
    return () => record("B cleanup " + n())
  })
  return <button onClick={() => n.set(1)}>x</button>
}
`,
  emits: `
import { event } from "@naos-ui/core"
import { record } from "./log.js"

export function Emits() {
  const shared = event<number>("emits-shared")
  const local = event<number>("emits-local", { bubbles: false, cancelable: true, composed: false })
  return (
    <button
      onClick={() => {
        record(shared.eventName + " " + local.eventName)
        shared.emit(1)
        local.emit(2)
      }}
    >
      emit
    </button>
  )
}
`,
} as const

type Name = keyof typeof sources

let directory = ""
let log: string[]
const tags = {} as Record<Name, string>
const reporter = vi.fn()

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const load = (name: Name) => import(/* @vite-ignore */ fileUrl(join(directory, `${name}.gen.js`)))

beforeAll(async () => {
  // Removing a throwing fixture between tests reports again; keep the stub for the file.
  vi.stubGlobal("reportError", reporter)
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-lifecycle-"))
  writeFileSync(join(directory, "log.js"), logModule)
  for (const name of Object.keys(sources) as Name[]) {
    const result = transformComponent({
      filename: join(sourceDirectory, `${name}.wc.tsx`),
      packageJsonPath,
      source: sources[name],
    })
    const code = result.code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"./log.js"', JSON.stringify(fileUrl(join(directory, "log.js"))))
    writeFileSync(join(directory, `${name}.gen.js`), code)
    tags[name] = result.tagName
  }
  log = ((await import(/* @vite-ignore */ fileUrl(join(directory, "log.js")))) as { log: string[] })
    .log
  // `lazy` stays undefined until its test defines it.
  await Promise.all((["isolated", "teardown", "signal", "removal", "emits"] as const).map(load))
})

afterAll(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
  log.length = 0
  reporter.mockClear()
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

describe("compiled component lifecycle edge cases", () => {
  it("keeps props assigned before the element upgrades", async () => {
    const element = document.createElement(tags.lazy) as HTMLElement & {
      items: string[]
      label: string
    }
    // The markup attribute is older than the property write, which wins.
    element.setAttribute("label", "markup")
    document.body.append(element)
    element.items = ["a", "b"]
    element.label = "early"

    await load("lazy")
    expect(customElements.get(tags.lazy)).toBeDefined()
    expect(Object.keys(element)).toEqual([])
    expect(element.shadowRoot!.textContent).toBe("early:2")
    expect(element.label).toBe("early")
    expect(element.getAttribute("label")).toBe("early")

    element.items = ["a", "b", "c"]
    element.label = "late"
    expect(element.shadowRoot!.textContent).toBe("late:3")
    expect(element.label).toBe("late")
  })

  it("aborts the host signal after the disconnect callback, also when that reads it first", () => {
    const { element } = mount("signal")
    expect(element.title).toBe("ready")
    element.remove()
    expect(log).toEqual(["disconnected false", "abort", "signals 1"])
    document.body.append(element)
    element.remove()
    expect(log.at(-1)).toBe("signals 2")
  })

  it("keeps running later effects when an earlier effect throws", async () => {
    const view = mount("isolated")
    expect(log).toEqual(["A 0", "B 0"])

    // The compiler cannot narrow these effects' sources, so both run on every
    // pass: A throws each time, and B still runs after it.
    await view.click(".fail")
    await view.click(".other")
    await view.click(".other")
    expect(log).toEqual(["A 0", "B 0", "B 0", "B 1", "B 2"])
    expect(reporter).toHaveBeenCalledTimes(3)
  })

  it("finishes connecting and disconnecting when callbacks and cleanups throw", () => {
    const view = mount("teardown")
    expect(view.element.shadowRoot!.textContent).toBe("rendered")

    // A throwing callback does not skip the next callback of the same kind.
    // An expression-bodied callback does not end the generated method either.
    expect(log).toEqual(["connected false", "connected second", "connected third"])
    view.element.remove()
    expect(log.slice(3)).toEqual(["disconnected second", "cleanup B"])

    document.body.append(view.element)
    expect(log.slice(5)).toEqual(["connected false", "connected second", "connected third"])
    // connected, cleanup, disconnected, connected
    expect(reporter).toHaveBeenCalledTimes(4)
  })

  it("skips effects after the host is removed in the middle of an effect pass", async () => {
    const view = mount("removal")
    view.element.addEventListener("removal-done", () => view.element.remove())

    await view.click("button")
    expect(view.element.isConnected).toBe(false)
    // The disconnect cleaned up B's first run; B did not run again for a removed host.
    expect(log).toEqual(["B run 0", "B cleanup 1"])
  })
})

describe("compiled event() emitters", () => {
  it("dispatches with the static options and exposes eventName", async () => {
    const element = document.createElement(tags.emits)
    document.body.append(element)
    await tick()
    const events: CustomEvent[] = []
    for (const name of ["emits-shared", "emits-local"]) {
      element.addEventListener(name, (event) => events.push(event as CustomEvent))
    }
    let bubbled = 0
    document.body.addEventListener("emits-local", () => (bubbled += 1))

    element.shadowRoot!.querySelector("button")!.click()

    expect(log).toContain("emits-shared emits-local")
    const [shared, local] = events
    expect(shared).toMatchObject({ bubbles: true, cancelable: false, composed: true, detail: 1 })
    expect(local).toMatchObject({ bubbles: false, cancelable: true, composed: false, detail: 2 })
    expect(bubbled).toBe(0)
  })
})
