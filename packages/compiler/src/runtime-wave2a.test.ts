// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { transformComponent } from "./index.js"

// End-to-end runtime verification for Wave 2A (#531, #532, #533):
// - >31 source bitmask overflow fallback
// - Per-computed dependency-masked memoization (unrelated source changes skip recompute)
// - Sparse bit-dispatch switch for >= 8 single-bit bindings
// - AST lowering shadowing, destructuring, `function` self-rebinding, and escaping accessors
// - In-place `<For>` row mutation still patches
// - `externalDirty` gating in `#patchRecord`
// - List-level keyed selector registration (zero per-row closures)

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

const trackerModule = `
export const counts = {
  remaining: 0,
  visible: 0,
  rowLabel: 0,
  rowTheme: 0,
  selectedPatch: 0,
  escapedEvents: [],
}
export function trackRemaining(todos) {
  counts.remaining += 1
  return todos.filter((t) => !t.done).length
}
export function trackVisible(todos, filter) {
  counts.visible += 1
  return filter === "done" ? todos.filter((t) => t.done).length : todos.length
}
export function formatLabel(label) {
  counts.rowLabel += 1
  return "[" + label + "]"
}
export function formatTheme(theme) {
  counts.rowTheme += 1
  return "theme-" + theme
}
export function trackSelected(flag) {
  counts.selectedPatch += 1
  return flag ? "yes" : "no"
}
export function bumpViaAccessor(accessor, emitter) {
  accessor.set(accessor() + 10)
  emitter.emit(accessor())
}
export function recordEscaped(detail) {
  counts.escapedEvents.push(detail)
}
`

const overflowSource = (() => {
  const decls = Array.from({ length: 34 }, (_, i) => `  const s${i} = state(${i})`).join("\n")
  const spans = Array.from(
    { length: 34 },
    (_, i) => `      <span class="s${i}">{s${i}()}</span>`,
  ).join("\n")
  return `
import { state } from "@naos-ui/core"

export function OverflowStates() {
${decls}
  return (
    <section>
      <button class="b0" onClick={() => s0.set(s0() + 100)}>b0</button>
      <button class="b30" onClick={() => s30.set(s30() + 100)}>b30</button>
      <button class="b31" onClick={() => s31.set(s31() + 100)}>b31</button>
      <button class="b33" onClick={() => s33.set(s33() + 100)}>b33</button>
      <button class="both" onClick={() => { s0.set(7); s32.set(77) }}>both</button>
${spans}
    </section>
  )
}
`
})()

const computedMemoSource = `
import { computed, state } from "@naos-ui/core"
import * as tracker from "./tracker.js"

export function ComputedMemoProbe() {
  const todos = state([
    { id: 1, done: false },
    { id: 2, done: true },
  ])
  const filter = state("all")
  const remaining = computed(() => tracker.trackRemaining(todos()))
  const visible = computed(() => tracker.trackVisible(todos(), filter()))

  return (
    <section>
      <span class="rem">{remaining()}</span>
      <span class="vis">{visible()}</span>
      <button class="filter" onClick={() => filter.set(filter() === "all" ? "done" : "all")}>filter</button>
      <button class="add" onClick={() => todos.update((list) => [...list, { id: list.length + 1, done: false }])}>add</button>
    </section>
  )
}
`

const loweringEdgeCasesSource = `
import { event, state } from "@naos-ui/core"
import { bumpViaAccessor } from "./tracker.js"

export function LoweringEdgeCases({ label = "init" }: { label?: string } = {}) {
  const count = state(1)
  const changed = event<number>("changed")
  const out = state("")

  return (
    <section>
      <span class="out">{out()}</span>
      <span class="count">{count()}</span>
      <button
        class="run"
        onClick={() => {
          const obj = { count: 40, x: 50, label: "obj" }
          const a = { count: 1, label }
          const { count: shadowed } = { count: 9 }
          let sum = obj.count + a.count + shadowed
          {
            const { count } = obj
            sum += count
          }
          function readViaThisRebind() {
            return count() + (a.label === "init" ? 1 : 0)
          }
          out.set(String(sum + readViaThisRebind()))
        }}
      >
        run
      </button>
      <button class="escape" onClick={() => bumpViaAccessor(count, changed)}>escape</button>
    </section>
  )
}
`

const sparseSwitchSource = (() => {
  const decls = Array.from({ length: 10 }, (_, i) => `  const f${i} = state(${i})`).join("\n")
  const spans = Array.from(
    { length: 10 },
    (_, i) => `      <span class="f${i}">{f${i}()}</span>`,
  ).join("\n")
  return `
import { state } from "@naos-ui/core"

export function SparseSwitchProbe() {
${decls}
  return (
    <section>
      <button class="one" onClick={() => f4.set(44)}>one</button>
      <button class="multi" onClick={() => { f0.set(10); f9.set(99) }}>multi</button>
${spans}
    </section>
  )
}
`
})()

const listProbeSource = `
import { For, state } from "@naos-ui/core"
import * as tracker from "./tracker.js"

export function Wave2AListProbe() {
  const rows = state([
    { id: "a", group: "g1", label: "Alpha" },
    { id: "b", group: "g1", label: "Beta" },
    { id: "c", group: "g2", label: "Gamma" },
  ])
  const selected = state("a")
  const activeGroup = state("g1")
  const theme = state("light")
  const isSelected = (id: string) => selected() === id
  const isGroup = (group: string) => activeGroup() === group

  return (
    <section>
      <button
        class="mutate"
        onClick={() => {
          const list = rows()
          list[1].label = "Beta-Mutated"
          rows.set([...list])
        }}
      >
        mutate
      </button>
      <button class="theme" onClick={() => theme.set(theme() === "light" ? "dark" : "light")}>theme</button>
      <button class="select" onClick={() => selected.set(selected() === "a" ? "c" : "a")}>select</button>
      <button class="group" onClick={() => activeGroup.set(activeGroup() === "g1" ? "g2" : "g1")}>group</button>
      <ul>
        <For each={rows()}>
          {(row) => (
            <li
              key={row.id}
              data-id={row.id}
              data-theme={tracker.formatTheme(theme())}
              data-selected={tracker.trackSelected(isSelected(row.id))}
              data-group={isGroup(row.group)}
            >
              {tracker.formatLabel(row.label)}
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
`

type Tracker = {
  counts: {
    remaining: number
    visible: number
    rowLabel: number
    rowTheme: number
    selectedPatch: number
    escapedEvents: number[]
  }
}

let directory = ""
let tracker: Tracker
let kernelSymbol: symbol
const tags: Record<string, string> = {}

function compile(name: string, source: string) {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    packageJsonPath,
    source,
  })
  const code = result.code
    .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
    .replaceAll('"./tracker.js"', JSON.stringify(fileUrl(join(directory, "tracker.js"))))
  writeFileSync(join(directory, `${name}.gen.js`), code)
  return result
}

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "wave2a-"))
  writeFileSync(join(directory, "tracker.js"), trackerModule)

  const runtime = (await import(fileUrl(runtimeEntry))) as { K: symbol }
  kernelSymbol = runtime.K
  tracker = (await import(fileUrl(join(directory, "tracker.js")))) as Tracker

  const specs = [
    ["overflow", overflowSource],
    ["memo", computedMemoSource],
    ["lowering", loweringEdgeCasesSource],
    ["sparse", sparseSwitchSource],
    ["list", listProbeSource],
  ] as const

  for (const [key, source] of specs) {
    const result = compile(`wave2a-${key}`, source)
    tags[key] = result.tagName
    await import(fileUrl(join(directory, `wave2a-${key}.gen.js`)))
  }
})

afterEach(() => {
  document.body.innerHTML = ""
  tracker.counts.remaining = 0
  tracker.counts.visible = 0
  tracker.counts.rowLabel = 0
  tracker.counts.rowTheme = 0
  tracker.counts.selectedPatch = 0
  tracker.counts.escapedEvents.length = 0
})

afterAll(() => {
  if (directory) rmSync(directory, { force: true, recursive: true })
})

describe("Wave 2A compiled runtime behavior (#531, #533)", () => {
  it("handles >31 reactive sources with SMI bits plus overflow fallback (#531)", async () => {
    const el = document.createElement(tags.overflow!)
    document.body.append(el)
    const root = el.shadowRoot!
    expect(root.querySelector(".s0")!.textContent).toBe("0")
    expect(root.querySelector(".s30")!.textContent).toBe("30")
    expect(root.querySelector(".s31")!.textContent).toBe("31")
    expect(root.querySelector(".s33")!.textContent).toBe("33")

    ;(root.querySelector(".b0") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".s0")!.textContent).toBe("100")
    expect(root.querySelector(".s31")!.textContent).toBe("31")

    ;(root.querySelector(".b30") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".s30")!.textContent).toBe("130")

    ;(root.querySelector(".b31") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".s31")!.textContent).toBe("131")

    ;(root.querySelector(".b33") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".s33")!.textContent).toBe("133")

    // Mixed SMI + overflow in the same batch.
    ;(root.querySelector(".both") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".s0")!.textContent).toBe("7")
    expect(root.querySelector(".s32")!.textContent).toBe("77")
  })

  it("does not recompute unrelated computeds when toggling filter (#531)", async () => {
    const el = document.createElement(tags.memo!)
    document.body.append(el)
    const root = el.shadowRoot!
    expect(root.querySelector(".rem")!.textContent).toBe("1")
    expect(root.querySelector(".vis")!.textContent).toBe("2")
    expect(tracker.counts.remaining).toBe(1)
    expect(tracker.counts.visible).toBe(1)

    // Toggling filter must recompute `visible` ONLY — `remaining` stays cached!
    ;(root.querySelector(".filter") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".vis")!.textContent).toBe("1")
    expect(tracker.counts.remaining).toBe(1)
    expect(tracker.counts.visible).toBe(2)

    // Updating todos recomputes both `remaining` and `visible`.
    ;(root.querySelector(".add") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".rem")!.textContent).toBe("2")
    expect(tracker.counts.remaining).toBe(2)
    expect(tracker.counts.visible).toBe(3)
  })

  it("preserves lexical shadowing, receiver rebinding, and escaping accessors (#531)", async () => {
    const el = document.createElement(tags.lowering!)
    const received: number[] = []
    el.addEventListener("changed", (e) => received.push((e as CustomEvent<number>).detail))
    document.body.append(el)
    const root = el.shadowRoot!

    ;(root.querySelector(".run") as HTMLButtonElement).click()
    await tick()
    // obj.count(40) + a.count(1) + shadowed(9) + destructured count(40) + count()(1) + (a.label==="init" ? 1 : 0) = 92
    expect(root.querySelector(".out")!.textContent).toBe("92")

    ;(root.querySelector(".escape") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".count")!.textContent).toBe("11")
    expect(received).toEqual([11])
  })

  it("updates single and batched sparse bit-dispatch bindings accurately (#531)", async () => {
    const el = document.createElement(tags.sparse!)
    document.body.append(el)
    const root = el.shadowRoot!
    expect(root.querySelector(".f4")!.textContent).toBe("4")

    ;(root.querySelector(".one") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".f4")!.textContent).toBe("44")
    expect(root.querySelector(".f0")!.textContent).toBe("0")

    ;(root.querySelector(".multi") as HTMLButtonElement).click()
    await tick()
    expect(root.querySelector(".f0")!.textContent).toBe("10")
    expect(root.querySelector(".f9")!.textContent).toBe("99")
  })

  it("patches in-place row mutations, gates externalDirty in #patchRecord, and uses list-level keyed selectors (#533)", async () => {
    const el = document.createElement(tags.list!)
    document.body.append(el)
    const root = el.shadowRoot!
    const kernel = (
      el as unknown as Record<
        symbol,
        { cold: { keyedBindings: unknown; keyedLists: Map<string, unknown[]> | null } | null }
      >
    )[kernelSymbol]!

    // Zero per-row closures in keyedBindings; 2 list-level entries in keyedLists.
    expect(kernel.cold?.keyedBindings).toBeUndefined()
    expect(kernel.cold?.keyedLists?.size).toBe(2)

    const items = () => [...root.querySelectorAll("li")]
    expect(items().map((li) => li.textContent)).toEqual(["[Alpha]", "[Beta]", "[Gamma]"])
    expect(items().map((li) => li.getAttribute("data-selected"))).toEqual(["yes", "no", "no"])
    expect(items().map((li) => li.getAttribute("data-theme"))).toEqual([
      "theme-light",
      "theme-light",
      "theme-light",
    ])

    // Reset counters after initial mount.
    tracker.counts.rowLabel = 0
    tracker.counts.rowTheme = 0
    tracker.counts.selectedPatch = 0

    // 1. Outer state change (`theme`) must patch ONLY `data-theme`, NOT re-evaluate `formatLabel(row.label)`.
    ;(root.querySelector(".theme") as HTMLButtonElement).click()
    await tick()
    expect(items().map((li) => li.getAttribute("data-theme"))).toEqual([
      "theme-dark",
      "theme-dark",
      "theme-dark",
    ])
    expect(tracker.counts.rowTheme).toBe(3)
    expect(tracker.counts.rowLabel).toBe(0)

    // 2. In-place row mutation (`list[1].label = "Beta-Mutated"; rows.set([...list])`) MUST still patch
    //    row text even though `record.value === item`, while skipping `formatTheme(theme())`!
    tracker.counts.rowTheme = 0
    tracker.counts.rowLabel = 0
    ;(root.querySelector(".mutate") as HTMLButtonElement).click()
    await tick()
    expect(items().map((li) => li.textContent)).toEqual(["[Alpha]", "[Beta-Mutated]", "[Gamma]"])
    expect(tracker.counts.rowLabel).toBe(3)
    expect(tracker.counts.rowTheme).toBe(0)

    // 3. Keyed selector toggle (`selected` a -> c) must patch ONLY the 2 affected rows (a and c), not all 3!
    tracker.counts.selectedPatch = 0
    ;(root.querySelector(".select") as HTMLButtonElement).click()
    await tick()
    expect(items().map((li) => li.getAttribute("data-selected"))).toEqual(["no", "no", "yes"])
    expect(tracker.counts.selectedPatch).toBe(2)

    // 4. Non-row-key selector (`isGroup(row.group)`) toggles group attributes accurately.
    ;(root.querySelector(".group") as HTMLButtonElement).click()
    await tick()
    expect(items().map((li) => li.hasAttribute("data-group"))).toEqual([false, false, true])
  })
})
