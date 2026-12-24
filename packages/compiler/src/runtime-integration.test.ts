// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { transformComponent } from "./index.js"

// Compiles real components with the native compiler and runs them against the
// runtime source. Covers the places where the kernel, update-path, keyed-list
// and child-prop optimizations meet: a keyed list of Naos child components with
// several dirty sources per row, row listeners with and without an invocation
// signal, and moved or removed child rows whose effects must clean up.

// happy-dom replaces the global URL, so resolve paths from the module path string.
const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const logModule = `
export const log = []
export const signals = []
export function record(entry) { log.push(entry) }
export function keepSignal(signal) { signals.push(signal) }
export function cancel() { log.push("cancel") }
export function save() { log.push("save") }
`

const cardSource = `
import { effect } from "@naos-ui/core"
import { record } from "./log.js"

export type CardProps = { label?: string; count?: number }

export function Card({ label = "", count = 0 }: CardProps = {}) {
  effect(() => {
    const entry = label + ":" + count
    record("effect " + entry)
    return () => record("cleanup " + entry)
  })

  return <span class="card">{label}:{count}</span>
}
`

const boardSource = `
import { For, state } from "@naos-ui/core"
import { Card } from "./card.wc.tsx"
import { keepSignal, record } from "./log.js"

export function Board() {
  const rows = state([
    { id: 1, label: "a", n: 1 },
    { id: 2, label: "b", n: 2 },
    { id: 3, label: "c", n: 3 },
  ])
  const offset = state(0)
  const selected = state(0)

  return (
    <section>
      <button
        class="rename"
        onClick={() => rows.set(rows().map((row) => (row.id === 1 ? { id: 1, label: "A", n: 5 } : row)))}
      >
        rename
      </button>
      <button
        class="bump"
        onClick={() => {
          offset.set(offset() + 10)
          rows.set(rows().map((row) => (row.id === 2 ? { id: 2, label: "B", n: row.n } : row)))
        }}
      >
        bump
      </button>
      <button class="swap" onClick={() => rows.set([...rows()].reverse())}>
        swap
      </button>
      <button class="remove" onClick={() => rows.set(rows().filter((row) => row.id !== 2))}>
        remove
      </button>
      <ul>
        <For each={rows()}>
          {(row) => (
            <li
              key={row.id}
              data-id={row.id}
              title={row.label + "+" + offset()}
              class={selected() === row.id ? "selected" : ""}
            >
              <Card label={row.label} count={row.n + offset()} />
              <button
                class="plain"
                onClick={() => {
                  record("plain " + row.id)
                  selected.set(row.id)
                }}
              >
                select
              </button>
              <button class="signal" onClick={(event, signal) => keepSignal(signal)}>
                signal
              </button>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
`

// Callback and handler shapes from #309, #310, #311, and #325: a conditional
// handler, several lifecycle callbacks with expression bodies and colliding
// locals, an async callback, and a whitespace-sensitive template literal.
const callbacksSource = `
import { effect, onConnected, onDisconnected, state } from "@naos-ui/core"
import { cancel, record, save } from "./log.js"

export function Callbacks() {
  const busy = state(false)
  const text = state("")

  effect(() => {
    text.set(\`line1
    indented

end\`)
  })
  onConnected(async () => {
    await Promise.resolve()
    record("connected async")
  })
  onConnected(() => record("connected first"))
  onConnected(() => {
    const entry = "connected second"
    if (busy()) return
    record(entry)
  })
  onConnected(() => {
    const entry = "connected third"
    record(entry)
  })
  onDisconnected(() => record("disconnected first"))
  onDisconnected(() => record("disconnected second"))

  return (
    <section>
      <button class="go" onClick={busy() ? cancel : save}>go</button>
      <button class="toggle" onClick={() => busy.set(!busy())}>toggle</button>
      <pre>{text()}</pre>
    </section>
  )
}
`

// A boolean prop that defaults to true and a number prop with a default,
// switched off and cleared from a Naos parent and from HTML (#287).
const lampSource = `
export type LampProps = { lit?: boolean; delay?: number }

export function Lamp({ lit = true, delay = 300 }: LampProps = {}) {
  return <span class="lamp">{String(lit)}:{delay}</span>
}
`

// `value` and `disabled` take the child-property path as well.
const knobSource = `
export function Knob({ value = "on", disabled = true }: { value?: string; disabled?: boolean } = {}) {
  return <i>{value}:{String(disabled)}</i>
}
`

const lampPanelSource = `
import { For, state } from "@naos-ui/core"
import { Knob } from "./knob.wc.tsx"
import { Lamp } from "./lamp.wc.tsx"

export function LampPanel() {
  const lit = state(false)
  const choice = state<boolean | null | undefined>(undefined)
  const knob = state<{ value?: string | null; disabled?: boolean | null }>({})
  const rows = state<Array<{ id: number; lit?: boolean }>>([
    { id: 1, lit: false },
    { id: 2, lit: true },
    { id: 3 },
  ])

  return (
    <section>
      <Lamp lit={false} />
      <Lamp lit={lit()} />
      <Lamp />
      <Lamp lit={choice()} />
      <Knob value={knob().value} disabled={knob().disabled} />
      <button class="knob-set" onClick={() => knob.set({ value: "x", disabled: false })}>set</button>
      <button class="knob-null" onClick={() => knob.set({ value: null, disabled: null })}>null</button>
      <button class="knob-clear" onClick={() => knob.set({})}>clear</button>
      <button class="toggle" onClick={() => lit.set(!lit())}>toggle</button>
      <button class="choose-true" onClick={() => choice.set(true)}>true</button>
      <button class="choose-false" onClick={() => choice.set(false)}>false</button>
      <button class="choose-null" onClick={() => choice.set(null)}>null</button>
      <button class="choose-undefined" onClick={() => choice.set(undefined)}>undefined</button>
      <ul>
        <For each={rows()}>
          {(row) => <li key={row.id}><Lamp lit={row.lit} /></li>}
        </For>
      </ul>
      <button class="flip" onClick={() => rows.set(rows().map((row) => ({ ...row, lit: !row.lit })))}>
        flip
      </button>
      <button class="clear" onClick={() => rows.set(rows().map((row) => ({ id: row.id })))}>
        clear
      </button>
    </section>
  )
}
`

// Registered by hand after its parent renders, like a library subclass.
const lateLampSource = `
import type { ComponentOptions } from "@naos-ui/core"

export const options = { define: false } satisfies ComponentOptions

export function LateLamp({ lit = true }: { lit?: boolean } = {}) {
  return <span>{String(lit)}</span>
}
`

const lateLampPanelSource = `
import { LateLamp } from "./late-lamp.wc.tsx"

export function LateLampPanel() {
  return (
    <section>
      <LateLamp lit={false} />
    </section>
  )
}
`

type LogModule = { log: string[]; signals: AbortSignal[] }

let directory = ""
let boardCode = ""
let boardTag = ""
let cardTag = ""
let callbacksTag = ""
let lampTag = ""
let knobTag = ""
let lampPanelTag = ""
let lateLampTag = ""
let lateLampPanelTag = ""
let logs: LogModule

const fileUrl = (path: string) => pathToFileURL(path).href

function compile(name: string, source: string): { code: string; tagName: string } {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  const code = result.code
    .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
    .replaceAll('"./card.wc.tsx"', JSON.stringify(fileUrl(join(directory, "card.gen.js"))))
    .replaceAll('"./lamp.wc.tsx"', JSON.stringify(fileUrl(join(directory, "lamp.gen.js"))))
    .replaceAll('"./knob.wc.tsx"', JSON.stringify(fileUrl(join(directory, "knob.gen.js"))))
    .replaceAll(
      '"./late-lamp.wc.tsx"',
      JSON.stringify(fileUrl(join(directory, "late-lamp.gen.js"))),
    )
    .replaceAll('"./log.js"', JSON.stringify(fileUrl(join(directory, "log.js"))))
  writeFileSync(join(directory, `${name}.gen.js`), code)
  return { code: result.code, tagName: result.tagName }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeAll(async () => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-integration-"))
  writeFileSync(join(directory, "log.js"), logModule)
  cardTag = compile("card", cardSource).tagName
  const board = compile("board", boardSource)
  boardCode = board.code
  boardTag = board.tagName
  callbacksTag = compile("callbacks", callbacksSource).tagName
  lampTag = compile("lamp", lampSource).tagName
  knobTag = compile("knob", knobSource).tagName
  lampPanelTag = compile("lamp-panel", lampPanelSource).tagName
  lateLampTag = compile("late-lamp", lateLampSource).tagName
  lateLampPanelTag = compile("late-lamp-panel", lateLampPanelSource).tagName
  logs = (await import(/* @vite-ignore */ fileUrl(join(directory, "log.js")))) as LogModule
  await import(/* @vite-ignore */ fileUrl(join(directory, "card.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "board.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "callbacks.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "lamp.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "knob.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "lamp-panel.gen.js")))
  await import(/* @vite-ignore */ fileUrl(join(directory, "late-lamp-panel.gen.js")))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
  logs.log.length = 0
  logs.signals.length = 0
})

async function mountBoard() {
  const board = document.createElement(boardTag)
  document.body.append(board)
  await tick()
  const root = board.shadowRoot!
  const rows = () => [...root.querySelectorAll("li")]
  const cards = () => rows().map((row) => row.querySelector(cardTag)!)
  const cardText = () => cards().map((card) => card.shadowRoot!.textContent)
  const click = async (selector: string, row?: HTMLElement) => {
    ;(row ?? root).querySelector<HTMLElement>(selector)!.click()
    await tick()
  }
  return { board, root, rows, cards, cardText, click }
}

describe("compiled components on the shared runtime", () => {
  it("keeps a listener per row only for handlers that can read the signal", () => {
    expect(boardCode).toMatch(/__naosDelegateRows\(this\.#\w+, "click", \{/)
    expect(boardCode).not.toMatch(
      /__naosListen\(this\[__naosKernel\], [\w.]+, "click", \(__naosEvent\) => \{/,
    )
    expect(boardCode).toMatch(
      /__naosListen\(this\[__naosKernel\], [\w.]+, "click", \(__naosEvent, __naosEventSignal\) => \{/,
    )
    // Row props of the child component go through the batched child writer.
    expect(boardCode).toContain("__naosSetChildAttr(node")
    expect(boardCode).not.toMatch(/Record\.\w+\.setAttribute\("(label|count)"/)
  })

  it("renders a keyed list of child components and flushes each changed child once", async () => {
    const view = await mountBoard()
    expect(view.rows().map((row) => row.dataset.id)).toEqual(["1", "2", "3"])
    expect(view.cardText()).toEqual(["a:1", "b:2", "c:3"])
    expect(logs.log).toEqual(["effect a:1", "effect b:2", "effect c:3"])

    // Two props of one child change in one parent pass: the child renders and
    // runs its effect once, with both new values.
    logs.log.length = 0
    const [firstCard] = view.cards()
    await view.click(".rename")
    expect(view.cards()[0]).toBe(firstCard)
    expect(view.cardText()).toEqual(["A:5", "b:2", "c:3"])
    expect(logs.log).toEqual(["cleanup a:1", "effect A:5"])
  })

  it("patches rows that depend on more than one dirty source", async () => {
    const view = await mountBoard()
    logs.log.length = 0
    const before = view.rows()

    // `offset` and `rows` change in the same flush.
    await view.click(".bump")
    expect(view.rows()).toEqual(before)
    expect(view.rows().map((row) => row.title)).toEqual(["a+10", "B+10", "c+10"])
    expect(view.cardText()).toEqual(["a:11", "B:12", "c:13"])
    expect(logs.log).toEqual([
      "cleanup a:1",
      "effect a:11",
      "cleanup b:2",
      "effect B:12",
      "cleanup c:3",
      "effect c:13",
    ])
  })

  it("runs row handlers with and without an invocation signal", async () => {
    const view = await mountBoard()
    const [, second, third] = view.rows()

    await view.click(".plain", second)
    expect(logs.log.at(-1)).toBe("plain 2")
    expect(view.rows().map((row) => row.className)).toEqual(["", "selected", ""])

    // The second click aborts the first invocation's signal.
    await view.click(".signal", third)
    await view.click(".signal", third)
    expect(logs.signals).toHaveLength(2)
    expect(logs.signals.map((signal) => signal.aborted)).toEqual([true, false])

    // A row listener keeps reading the current item after its row was patched.
    await view.click(".bump")
    await view.click(".plain", view.rows()[0])
    expect(logs.log.at(-1)).toBe("plain 1")
    expect(view.rows().map((row) => row.className)).toEqual(["selected", "", ""])
  })

  it("moves and removes child component rows and cleans up their effects", async () => {
    const view = await mountBoard()
    const cards = view.cards()
    const pending = view.rows()[1]!
    await view.click(".signal", pending)
    logs.log.length = 0

    await view.click(".swap")
    expect(view.rows().map((row) => row.dataset.id)).toEqual(["3", "2", "1"])
    expect(view.cards()).toEqual([cards[2], cards[1], cards[0]])
    expect(view.cardText()).toEqual(["c:3", "b:2", "a:1"])
    // A moved child with effects is disconnected and reconnected (or moved
    // with `moveBefore()` and reconnected by the browser); either way every
    // cleanup runs before its effect re-runs, and no prop changed.
    for (const entry of ["a:1", "c:3"]) {
      const cleanup = logs.log.indexOf(`cleanup ${entry}`)
      if (cleanup >= 0) expect(logs.log.indexOf(`effect ${entry}`)).toBeGreaterThan(cleanup)
    }
    expect(logs.log.filter((entry) => entry.startsWith("effect")).length).toBe(
      logs.log.filter((entry) => entry.startsWith("cleanup")).length,
    )

    logs.log.length = 0
    await view.click(".remove")
    expect(view.rows().map((row) => row.dataset.id)).toEqual(["3", "1"])
    expect(view.cards()).toEqual([cards[2], cards[0]])
    expect(cards[1]!.isConnected).toBe(false)
    expect(logs.log).toEqual(["cleanup b:2"])
    // Removing the row released its listener and aborted the in-flight signal.
    expect(logs.signals.map((signal) => signal.aborted)).toEqual([true])

    // The removed row stays inert; the remaining rows still update.
    await view.click(".bump")
    expect(view.cardText()).toEqual(["c:13", "a:11"])
  })
})

describe("compiled callbacks and handlers", () => {
  it("runs every lifecycle callback, an async callback, and a conditional handler", async () => {
    const element = document.createElement(callbacksTag)
    document.body.append(element)
    await tick()
    const root = element.shadowRoot!
    // The async callback keeps `async`; its awaited work lands last.
    expect(logs.log).toEqual([
      "connected first",
      "connected second",
      "connected third",
      "connected async",
    ])
    // The effect kept the template literal verbatim.
    expect(root.querySelector("pre")!.textContent).toBe("line1\n    indented\n\nend")

    logs.log.length = 0
    root.querySelector<HTMLElement>(".go")!.click()
    await tick()
    root.querySelector<HTMLElement>(".toggle")!.click()
    await tick()
    root.querySelector<HTMLElement>(".go")!.click()
    await tick()
    expect(logs.log).toEqual(["save", "cancel"])

    logs.log.length = 0
    element.remove()
    await tick()
    expect(logs.log).toEqual(["disconnected first", "disconnected second"])
  })
})

describe("compiled primitive props", () => {
  const lampText = (lamp: Element) => lamp.shadowRoot!.textContent

  it("passes false from a Naos parent to a boolean prop that defaults to true", async () => {
    const panel = document.createElement(lampPanelTag)
    document.body.append(panel)
    await tick()
    const root = panel.shadowRoot!
    const lamps = () => [...root.querySelectorAll(`section > ${lampTag}`)].map(lampText)
    const rowLamps = () => [...root.querySelectorAll(`li > ${lampTag}`)].map(lampText)
    const click = async (selector: string) => {
      root.querySelector<HTMLElement>(selector)!.click()
      await tick()
    }

    // `undefined` keeps the declared default, like a missing attribute.
    expect(lamps()).toEqual(["false:300", "false:300", "true:300", "true:300"])
    // List rows pass false to a new child as well.
    expect(rowLamps()).toEqual(["false:300", "true:300", "true:300"])

    await click(".toggle")
    expect(lamps().slice(0, 3)).toEqual(["false:300", "true:300", "true:300"])
    await click(".toggle")
    expect(lamps().slice(0, 3)).toEqual(["false:300", "false:300", "true:300"])

    // Later updates: only `false` turns it off; `null` and `undefined`
    // restore the default.
    const chosen = async (selector: string) => {
      await click(selector)
      return lamps()[3]
    }
    expect(await chosen(".choose-false")).toBe("false:300")
    expect(await chosen(".choose-undefined")).toBe("true:300")
    expect(await chosen(".choose-false")).toBe("false:300")
    expect(await chosen(".choose-null")).toBe("true:300")
    expect(await chosen(".choose-true")).toBe("true:300")
    expect(await chosen(".choose-undefined")).toBe("true:300")

    // `value` and `disabled` restore their defaults for null and undefined too.
    const knobText = () => root.querySelector(knobTag)!.shadowRoot!.textContent
    expect(knobText()).toBe("on:true")
    await click(".knob-set")
    expect(knobText()).toBe("x:false")
    await click(".knob-clear")
    expect(knobText()).toBe("on:true")
    await click(".knob-set")
    await click(".knob-null")
    expect(knobText()).toBe("on:true")

    await click(".flip")
    expect(rowLamps()).toEqual(["true:300", "false:300", "true:300"])
    await click(".clear")
    expect(rowLamps()).toEqual(["true:300", "true:300", "true:300"])
  })

  it("passes false to a child that is defined after the parent rendered", async () => {
    const panel = document.createElement(lateLampPanelTag)
    document.body.append(panel)
    await tick()
    const lamp = panel.shadowRoot!.querySelector(lateLampTag)!
    expect(lamp.shadowRoot).toBeNull()

    const { LateLamp } = (await import(
      /* @vite-ignore */ fileUrl(join(directory, "late-lamp.gen.js"))
    )) as { LateLamp: CustomElementConstructor }
    customElements.define(lateLampTag, LateLamp)
    await tick()

    expect(lamp.shadowRoot!.textContent).toBe("false")
  })

  it('turns a boolean prop that defaults to true off with ="false" in HTML', async () => {
    document.body.innerHTML = `<${lampTag} lit="false"></${lampTag}><${lampTag} lit></${lampTag}>`
    await tick()
    const [off, on] = [...document.body.querySelectorAll(lampTag)]

    expect(lampText(off!)).toBe("false:300")
    expect(lampText(on!)).toBe("true:300")

    on!.setAttribute("lit", "false")
    await tick()
    expect(lampText(on!)).toBe("false:300")
  })

  it("parses a removed or blank number attribute as the default", async () => {
    document.body.innerHTML = `<${lampTag} delay="50"></${lampTag}>`
    await tick()
    const lamp = document.body.querySelector(lampTag)!
    expect(lampText(lamp)).toBe("true:50")

    lamp.setAttribute("delay", " ")
    await tick()
    expect(lampText(lamp)).toBe("true:300")

    lamp.setAttribute("delay", "70")
    lamp.removeAttribute("delay")
    await tick()
    expect(lampText(lamp)).toBe("true:300")
  })

  it("restores the default without reflecting attributes for a null or undefined property", async () => {
    document.body.innerHTML = `<${lampTag}></${lampTag}>`
    await tick()
    const lamp = document.body.querySelector(lampTag)! as HTMLElement & {
      delay: number | null | undefined
      lit: boolean | null | undefined
    }

    for (const cleared of [null, undefined]) {
      lamp.lit = false
      lamp.delay = 50
      await tick()
      expect(lampText(lamp)).toBe("false:50")
      expect(lamp.hasAttribute("delay")).toBe(false)

      // #345: `null` gave 0 and `false`, unlike a removed attribute.
      lamp.lit = cleared
      lamp.delay = cleared
      await tick()
      expect(lampText(lamp)).toBe("true:300")
      expect([lamp.lit, lamp.delay]).toEqual([true, 300])
      expect(lamp.hasAttribute("delay")).toBe(false)
      expect(lamp.hasAttribute("lit")).toBe(false)
    }
  })
})
