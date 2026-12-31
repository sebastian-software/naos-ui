// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { transformComponent } from "./index.js"

// Compiles components that use <Show>, <Switch> and lists and runs them on the
// runtime source: branch bindings behind a null guard, control flow inside
// list rows, and control flow inside SVG.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const motionEntry = resolve(sourceDirectory, "../../motion/src/index.ts")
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

const lazySource = `
import { For, Match, Show, Switch, state } from "@naos-ui/core"

export function Lazy() {
  const open = state(false)
  const inner = state(false)
  const step = state(0)
  const label = state("a")
  const clicks = state(0)
  const connects = state(0)
  const items = state([{ id: 1 }, { id: 2 }])
  return (
    <div onReady={() => connects.set(connects() + 1)}>
      <button class="open" onClick={() => open.set(!open())}>open</button>
      <button class="inner" onClick={() => inner.set(!inner())}>inner</button>
      <button class="step" onClick={() => step.set(step() + 1)}>step</button>
      <button class="label" onClick={() => label.set(label() + "b")}>label</button>
      <output>{connects()}</output>
      <form>
        <Show when={open()} fallback={<i title={label()}>closed</i>}>
          <h2>Static <b>heading</b></h2>
          <input name="field" value="x" />
          <button type="button" class="count" title={label()} onClick={() => clicks.set(clicks() + 1)}>{clicks()}</button>
          <x-lazy-child data-label={label()} />
          <ul><For each={items()}>{(item) => <li key={item.id}>{item.id}</li>}</For></ul>
          <Show when={inner()}><em>{label()}</em></Show>
        </Show>
      </form>
      <Switch>
        <Match when={step() === 0}><p>zero</p></Match>
        <Match when={step() === 1}><p>one</p><x-lazy-child /></Match>
        <Match><p>many</p></Match>
      </Switch>
      <svg viewBox="0 0 10 10">
        <Show when={open()}><rect width={label().length} height="1" /></Show>
      </svg>
    </div>
  )
}
`

const siblingsSource = `
import { Show, effect } from "@naos-ui/core"

const log = ((globalThis as { __naosSiblingsLog?: string[] }).__naosSiblingsLog = [] as string[])
const read = (label: string) => {
  log.push("read " + label)
  return label
}

export function Siblings({
  act = "",
  isOpen = false,
  label = "old",
}: { act?: string; isOpen?: boolean; label?: string } = {}) {
  effect(() => {
    log.push("effect " + label)
    return () => log.push("cleanup")
  })
  return (
    <div>
      <output>{read(label)}</output>
      <Show when={isOpen}>
        <x-act data-name="a" data-act={act} />
        <Show when={isOpen}><x-act data-name="b" /></Show>
        <x-act data-name="c">{label}</x-act>
      </Show>
      <Show when={isOpen}><x-act data-name="d">{label}</x-act></Show>
      <Show when={isOpen}><x-act data-name="e">{label}</x-act></Show>
    </div>
  )
}
`

const reentrantSource = `
import { Match, Show, Switch, on, state } from "@naos-ui/core"

const log = ((globalThis as { __naosReentrantLog?: string[] }).__naosReentrantLog = [] as string[])
let failures = 1
const options = () => {
  if (failures-- > 0) throw new Error("no options yet")
  return {}
}
const record = (event: Event) => {
  log.push((event.currentTarget as HTMLElement).className)
}

export function Reentrant({ label = "old", mode = "" }: { label?: string; mode?: string } = {}) {
  const user = state<{ name: string } | null>({ name: "Ada" })
  return (
    <section onReady={() => user.set(null)}>
      <Show when={mode === "guard" && user()} fallback={<i>anon</i>}>
        <x-act data-act="ready" />
        <button onClick={on(record, { once: user()!.name === "Ada" })}>{user()!.name}</button>
      </Show>
      <Switch>
        <Match when={mode === "switch" && user()}>
          <x-act data-act="ready" />
          <b>{user()!.name}</b>
        </Match>
        <Match><u>none</u></Match>
      </Switch>
      <Show when={mode === "prop"}>
        <x-act data-act="prop" />
        <x-act data-label={label}>{label}</x-act>
      </Show>
      <Show when={mode === "move"}>
        <x-act data-act="move" />
        <x-act data-label={label}>{label}</x-act>
      </Show>
      <Show when={mode === "fail"}>
        <x-lazy-child />
        <button class="before" onClick={record} />
        <button class="options" onClick={on(record, options())} />
        <button class="after" onClick={record} />
      </Show>
    </section>
  )
}
`

const earlySource = `
import { Show, effect, host, on } from "@naos-ui/core"

const log = ((globalThis as { __naosEarlyLog?: string[] }).__naosEarlyLog = [] as string[])
const options = (element: HTMLElement) => {
  if (element.dataset.act === "options") element.setAttribute("label", "new")
  return {}
}
const rename = (element: HTMLElement) => {
  if (element.dataset.act === "sibling") element.setAttribute("label", "new")
}

export function Early({ isOpen = false, label = "old" }: { isOpen?: boolean; label?: string } = {}) {
  effect(() => {
    if (label === "new") log.push(host().root.querySelector("input") ? "found" : "missing")
  })
  return (
    <form>
      <Show when={isOpen && label}>
        <button type="button" onClick={on(() => log.push(label), options(host().element))}>
          {label}
        </button>
        <input value={label} />
      </Show>
      <x-notify data-open={isOpen} onReady={() => rename(host().element)} />
    </form>
  )
}
`

const clearedSource = `
import { Match, Show, Switch, effect, host, on } from "@naos-ui/core"

type User = { name: string } | null
const log = ((globalThis as { __naosClearedLog?: string[] }).__naosClearedLog = [] as string[])
const clear = (element: HTMLElement) => {
  ;(element as HTMLElement & { user: User }).user = null
}
const read = (user: User) => {
  log.push("read " + user!.name)
  return user!.name
}

export function Cleared({ user = null, isSwitch = false }: { user?: User; isSwitch?: boolean } = {}) {
  effect(() => {
    log.push("effect " + (user ? user.name : "none"))
  })
  return (
    <div>
      <Show when={!isSwitch && user} fallback={<i>closed</i>}>
        <x-notify data-open={user!.name} onReady={() => clear(host().element)} />
        <b>{read(user)}</b>
      </Show>
      <Switch>
        <Match when={isSwitch && user}>
          <x-notify data-open={user!.name} onReady={() => clear(host().element)} />
          <b>{read(user)}</b>
        </Match>
        <Match><u>none</u></Match>
      </Switch>
    </div>
  )
}
`

const editorSource = `
import { Show, host } from "@naos-ui/core"

export function Editor({ isActive = false }: { isActive?: boolean } = {}) {
  return (
    <div>
      <Show when={isActive}>
        <x-notify
          data-open={isActive}
          onReady={() => host().element.dispatchEvent(new CustomEvent("ready"))}
        />
      </Show>
    </div>
  )
}
`

// Opens its last branch in the middle of an update, from an element of its own
// or from a component that opens a branch, too.
const panelSource = (editor: string) => `
import { Show, host } from "@naos-ui/core"

const open = (element: HTMLElement & { active: string; hasTools: boolean }) => {
  if (element.active) element.hasTools = true
}

export function Panel({ active = "", hasTools = false }: { active?: string; hasTools?: boolean } = {}) {
  return (
    <div>
      <Show when={active}><x-act data-name="a" /></Show>
      <x-notify data-open={active === "element"} onReady={() => open(host().element as never)} />
      <${editor} isActive={active === "component"} onReady={() => open(host().element as never)} />
      <Show when={active}><x-act data-name="b" /></Show>
      <Show when={hasTools}><x-act data-name="c" /></Show>
    </div>
  )
}
`

const cascadeSource = `
import { Show, effect } from "@naos-ui/core"

const log = ((globalThis as { __naosCascadeLog?: string[] }).__naosCascadeLog = [] as string[])

export function Cascade({
  first = false,
  second = false,
  third = false,
}: { first?: boolean; second?: boolean; third?: boolean } = {}) {
  effect(() => {
    log.push("all " + first + " " + second + " " + third)
  })
  effect(() => {
    log.push("third " + third)
  })
  return (
    <div>
      <Show when={first}><x-chain id="a" data-first={first} data-second={second} /></Show>
      <Show when={first}><x-chain id="b" data-first={first} /></Show>
      <Show when={third}><b>done</b></Show>
    </div>
  )
}
`

// Opens a branch whose listener fails, in the middle of an update.
const retrySource = `
import { For, Match, Show, Switch, on, state } from "@naos-ui/core"

let failures = 1
const options = () => {
  if (failures-- > 0) throw new Error("no options yet")
  return {}
}
export const failAgain = () => {
  failures = 1
}

export function Retry({
  first = false,
  kind = "",
  second = false,
}: { first?: boolean; kind?: string; second?: boolean } = {}) {
  const rows = state([1, 2])
  return (
    <div>
      <Show when={first}><x-chain id="a" data-first={first} /></Show>
      <Show when={second && kind === "show"}>
        <button onClick={on(() => {}, options())}>{kind}</button>
        <Show when={first}><i>nested</i></Show>
        <ul><For each={rows()}>{(row) => <li key={row}>{row}</li>}</For></ul>
      </Show>
      <Show
        when={!second || kind !== "fallback"}
        fallback={
          <p>
            <button onClick={on(() => {}, options())}>{kind}</button>
            <Show when={first}><i>nested</i></Show>
            <ul><For each={rows()}>{(row) => <li key={row}>{row}</li>}</For></ul>
          </p>
        }
      >
        <u />
      </Show>
      <Switch>
        <Match when={second && kind === "switch"}>
          <button onClick={on(() => {}, options())}>{kind}</button>
          <Show when={first}><i>nested</i></Show>
          <ul><For each={rows()}>{(row) => <li key={row}>{row}</li>}</For></ul>
        </Match>
      </Switch>
    </div>
  )
}
`

const signOutSource = `
import { Match, Show, Switch, on } from "@naos-ui/core"

const options = () => {
  throw new Error("no session")
}

export function SignOut({ signedOut = "" }: { signedOut?: string } = {}) {
  return (
    <div>
      <Switch>
        <Match when={signedOut === "switch"}><i onClick={on(() => {}, options())}>in</i></Match>
        <Match><button>switch</button></Match>
      </Switch>
      <Show when={signedOut !== "fallback"} fallback={<i onClick={on(() => {}, options())}>in</i>}>
        <button>fallback</button>
      </Show>
      <Show when={signedOut === "show"} fallback={<button>show</button>}>
        <i onClick={on(() => {}, options())}>in</i>
      </Show>
    </div>
  )
}
`

const movedSource = `
import { Show, effect, state } from "@naos-ui/core"

const log = ((globalThis as { __naosMovedLog?: string[] }).__naosMovedLog = [] as string[])

export function Moved({ isActive = false }: { isActive?: boolean } = {}) {
  const ready = state(false)
  effect(() => {
    log.push("ready " + ready())
  })
  effect(() => {
    log.push("active " + isActive)
  })
  return (
    <div>
      <x-chain data-first={isActive} onReady={() => ready.set(true)} />
      <Show when={isActive && ready()}><b>open</b></Show>
    </div>
  )
}
`

const nestedFallbackSource = `
import { Show, host } from "@naos-ui/core"

const read = (value: string) => value
const rename = (element: HTMLElement) => {
  ;(element as HTMLElement & { label: string }).label = "new"
}

export function NestedFallback({
  isDone = false,
  isOpen = false,
  label = "old",
}: { isDone?: boolean; isOpen?: boolean; label?: string } = {}) {
  return (
    <div>
      <Show when={isOpen}>
        <x-notify data-open={isOpen} onReady={() => rename(host().element)} />
        <Show when={isDone} fallback={<i>{read(label)}</i>}><b>{read(label)}</b></Show>
      </Show>
    </div>
  )
}
`

const controlsSource = `
import { Show, state } from "@naos-ui/core"

const log = ((globalThis as { __naosControlsLog?: number[] }).__naosControlsLog = [] as number[])
const read = (value: number) => {
  log.push(value)
  return value
}

export function Controls({ isOpen = false }: { isOpen?: boolean } = {}) {
  const ready = state(0)
  return (
    <div>
      ${`
      <Show when={isOpen}>
        <x-notify data-open={isOpen} onReady={() => ready.set(ready() + 1)} />
        <b>{read(ready())}</b>
      </Show>`.repeat(8)}
    </div>
  )
}
`

const formSource = `
import { Match, Show, Switch } from "@naos-ui/core"

export function FormState({ isOpen = false }: { isOpen?: boolean } = {}) {
  return (
    <form>
      <details name="help" open><summary>Overview</summary></details>
      <Show when={isOpen}>
        <details name="help" open={isOpen}><summary>Advanced</summary></details>
      </Show>
      <select name="show" value={isOpen ? "b" : "a"}>
        <option value="a">A</option>
        <Show when={isOpen}><option value="b">B</option></Show>
      </select>
      <select name="switch" value={isOpen ? "b" : "a"}>
        <Switch>
          <Match when={isOpen}><option value="b">B</option></Match>
          <Match><option value="a">A</option></Match>
        </Switch>
      </select>
      <Show when={isOpen}><input type="radio" name="radio" value="b" checked /></Show>
      <input type="radio" name="radio" value="a" checked={isOpen} />
    </form>
  )
}
`

const hiddenListsSource = `
import { For, Index, Match, Show, Switch, state } from "@naos-ui/core"

export function HiddenLists() {
  const rows = state([{ id: 1, name: "one" }, { id: 2, name: "two" }])
  const open = state(true)
  const unit = state("kg")
  const selected = state(1)
  const isSelected = (id: number) => selected() === id
  return (
    <div>
      <button class="toggle" onClick={() => open.set(!open())}>toggle</button>
      <button
        class="change"
        onClick={() => {
          rows.set(rows().map((row) => ({ ...row, name: row.name.toUpperCase() })))
          unit.set("lb")
          selected.set(2)
        }}
      >
        change
      </button>
      <Show when={open()}>
        <ul>
          <For each={rows()}>{(row) => <li key={row.id} aria-selected={isSelected(row.id)}>{row.name} {unit()}</li>}</For>
        </ul>
        <ol><Index each={rows()}>{(row) => <li>{row().name} {unit()}</li>}</Index></ol>
      </Show>
      <Switch>
        <Match when={open()}>
          <ul><For each={rows()} keepAlive>{(row) => <li key={row.id}>{unit()}</li>}</For></ul>
        </Match>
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

const keepAliveSource = `
import { For, computed, state } from "@naos-ui/core"

type Item = { id: string; label: string; group: "a" | "b"; bind: (node: HTMLLIElement) => () => void }

const refLog: string[] = ((globalThis as { __naosKeepAliveLog?: string[] }).__naosKeepAliveLog = [])
function bindRow(node: HTMLLIElement) {
  const id = node.dataset.id ?? ""
  refLog.push("mount:" + id)
  return () => {
    refLog.push("unmount:" + id)
  }
}

export function KeepAliveList() {
  const items = state<Item[]>([
    { id: "1", label: "One", group: "a", bind: bindRow },
    { id: "2", label: "Two", group: "b", bind: bindRow },
    { id: "3", label: "Three", group: "a", bind: bindRow },
    { id: "4", label: "Four", group: "b", bind: bindRow },
  ])
  const filter = state<"all" | "a" | "b" | "none">("all")
  const theme = state("light")
  const selected = state("1")
  const focused = state("")
  const isSelected = (id: string) => selected() === id
  const visible = computed(() =>
    filter() === "none"
      ? []
      : filter() === "all"
        ? items()
        : items().filter((item) => item.group === filter()),
  )
  return (
    <div>
      <button class="all" onClick={() => filter.set("all")}>all</button>
      <button class="a" onClick={() => filter.set("a")}>a</button>
      <button class="b" onClick={() => filter.set("b")}>b</button>
      <button class="none" onClick={() => filter.set("none")}>none</button>
      <button class="dark" onClick={() => theme.set("dark")}>dark</button>
      <button class="sel2" onClick={() => selected.set("2")}>sel2</button>
      <button class="rename2" onClick={() => items.set(items().map((it) => it.id === "2" ? { ...it, label: "Two!" } : it))}>rename2</button>
      <output class="focused">{focused()}</output>
      <ul>
        <For each={visible()} keepAlive={2}>
          {(item, index) => (
            <li
              key={item.id}
              data-id={item.id}
              data-index={String(index)}
              data-theme={theme()}
              aria-selected={isSelected(item.id) ? "true" : "false"}
              ref={item.bind}
              onFocus={() => focused.set(item.id + ":" + item.label)}
            >
              {item.label}
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`

const keepAliveSignalSource = `
import { For, on, state } from "@naos-ui/core"

const stateLog = ((globalThis as {
  __naosKeepAliveSignalState?: {
    signals: AbortSignal[]
    focusHits: string[]
    onceHits: string[]
    reconnectHost?: () => void
  }
}).__naosKeepAliveSignalState = { signals: [], focusHits: [], onceHits: [] })

export function KeepAliveSignals() {
  const rows = state([{ id: "1", label: "One" }])
  return (
    <div>
      <button class="hide" onClick={() => rows.set([])}>hide</button>
      <button class="show" onClick={() => rows.set([{ id: "1", label: "One-again" }])}>show</button>
      <ul>
        <For each={rows()} keepAlive>
          {(row) => (
            <li
              key={row.id}
              onFocus={(_event, signal) => {
                stateLog.signals.push(signal)
                stateLog.focusHits.push(row.label)
              }}
              onBlur={on(() => {
                stateLog.onceHits.push(row.label)
              }, { once: true })}
            >
              {row.label}
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`

const keepAliveDisconnectSource = `
import { For } from "@naos-ui/core"

export function KeepAliveDisconnect({ items = [] as { id: string; bind: () => () => void }[] }: { items?: { id: string; bind: () => () => void }[] } = {}) {
  return (
    <ul>
      <For each={items} keepAlive>
        {(item) => (
          <li key={item.id} data-id={item.id} ref={item.bind}>
            {item.id}
          </li>
        )}
      </For>
    </ul>
  )
}
`

const keepAliveBulkOnceSource = `
import { For, on, state } from "@naos-ui/core"

const bulkState = ((globalThis as {
  __naosKeepAliveBulkState?: {
    nodeB?: HTMLLIElement
    onceHits: string[]
  }
}).__naosKeepAliveBulkState = { onceHits: [] })

export function KeepAliveBulkOnce() {
  const rows = state(["a", "b"])
  return (
    <div>
      <button class="clear" onClick={() => rows.set([])}>clear</button>
      <button class="restore" onClick={() => rows.set(["a", "b"])}>restore</button>
      <ul>
        <For each={rows()} keepAlive>
          {(id) => (
            <li
              key={id}
              data-id={id}
              ref={(node) => {
                if (id === "b") bulkState.nodeB = node
                return () => {
                  if (id === "a") bulkState.nodeB?.dispatchEvent(new FocusEvent("blur"))
                }
              }}
              onBlur={on(() => {
                bulkState.onceHits.push(id)
              }, { once: true })}
            >
              {id}
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`

const keepAliveChildDisconnectSource = `
import { For, on, state } from "@naos-ui/core"

const childDisconnectState = ((globalThis as {
  __naosKeepAliveChildDisconnectState?: {
    disconnectCalls: number
    onceHits: string[]
  }
}).__naosKeepAliveChildDisconnectState = { disconnectCalls: 0, onceHits: [] })

export function KeepAliveChildDisconnect() {
  const rows = state(["a", "b"])
  return (
    <div>
      <button class="drop-a" onClick={() => rows.set(["b"])}>drop-a</button>
      <button class="restore" onClick={() => rows.set(["a", "b"])}>restore</button>
      <ul>
        <For each={rows()} keepAlive>
          {(id) => (
            <li
              key={id}
              data-id={id}
              onBlur={on(() => {
                childDisconnectState.onceHits.push(id)
              }, { once: true })}
            >
              <x-disconnect-emitter />
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
`

const keepAliveProdDupSource = `
import { For, state } from "@naos-ui/core"

export function KeepAliveProdDup() {
  const rows = state([
    { id: "k", label: "first" },
    { id: "k", label: "second" },
  ])
  return (
    <div>
      <button class="clear" onClick={() => rows.set([])}>clear</button>
      <button class="one" onClick={() => rows.set([{ id: "k", label: "restored" }])}>one</button>
      <button class="ak" onClick={() => rows.set([{ id: "a", label: "A" }, { id: "k", label: "K0" }])}>ak</button>
      <button class="xkk" onClick={() => rows.set([{ id: "x", label: "X" }, { id: "k", label: "K1" }, { id: "k", label: "K2" }])}>xkk</button>
      <ul>
        <For each={rows()} keepAlive>
          {(row) => <li key={row.id}>{row.label}</li>}
        </For>
      </ul>
    </div>
  )
}
`

const keepAliveFlipSource = `
import { For, state } from "@naos-ui/core"

export function KeepAliveFlip() {
  const rows = state([
    { id: "a", label: "A" },
    { id: "b", label: "B" },
  ])
  return (
    <div>
      <button class="drop-b" onClick={() => rows.set([{ id: "a", label: "A" }])}>drop</button>
      <button class="restore-b" onClick={() => rows.set([{ id: "a", label: "A" }, { id: "b", label: "B" }])}>restore</button>
      <ul>
        <For each={rows()} motion="flip" keepAlive>
          {(row) => <li key={row.id} data-id={row.id}>{row.label}</li>}
        </For>
      </ul>
    </div>
  )
}
`

let directory = ""
const tags: Record<string, string> = {}

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function compile(name: string, source: string, mode?: "development" | "production" | "auto") {
  const result = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    mode,
    packageJsonPath,
    source,
  })
  writeFileSync(
    join(directory, `${name}.gen.js`),
    result.code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"@naos-ui/motion"', JSON.stringify(fileUrl(motionEntry))),
  )
  tags[name] = result.tagName
}

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-control-flow-"))
  compile("guard", guardSource)
  compile("lazy", lazySource)
  compile("reentrant", reentrantSource)
  compile("early", earlySource)
  compile("cleared", clearedSource)
  compile("form-state", formSource)
  compile("siblings", siblingsSource)
  compile("editor", editorSource)
  compile("panel", panelSource(tags.editor!))
  compile("cascade", cascadeSource)
  compile("retry", retrySource)
  compile("moved", movedSource)
  compile("sign-out", signOutSource)
  compile("nested-fallback", nestedFallbackSource)
  compile("controls", controlsSource)
  compile("rows", rowsSource)
  compile("hidden-lists", hiddenListsSource)
  compile("chart", chartSource)
  compile("selection", selectionSource)
  compile("keep-alive", keepAliveSource)
  compile("keep-alive-signals", keepAliveSignalSource)
  compile("keep-alive-disconnect", keepAliveDisconnectSource)
  compile("keep-alive-bulk-once", keepAliveBulkOnceSource)
  compile("keep-alive-child-disconnect", keepAliveChildDisconnectSource)
  compile("keep-alive-prod-dup", keepAliveProdDupSource, "production")
  compile("keep-alive-flip", keepAliveFlipSource)
  if (!customElements.get("x-chain")) {
    customElements.define(
      "x-chain",
      class extends HTMLElement {
        static observedAttributes = ["data-first", "data-second"]
        attributeChangedCallback(name: string, before: string | null, value: string | null) {
          if (value === "true" && before !== value) onChain?.(this.id, name)
        }
        connectedCallback() {
          onChain?.(this.id, "connected")
        }
      },
    )
  }
  if (!customElements.get("x-lazy-child")) {
    customElements.define(
      "x-lazy-child",
      class extends HTMLElement {
        connects = 0
        connectedCallback() {
          this.connects += 1
          // Changes the state of the component that is just building it.
          this.dispatchEvent(new CustomEvent("ready", { bubbles: true }))
        }
        disconnectedCallback() {
          this.connects = -1
        }
      },
    )
  }
  if (!customElements.get("x-act")) {
    customElements.define(
      "x-act",
      class extends HTMLElement {
        connectedCallback() {
          const { act, name } = this.dataset
          const { host } = this.getRootNode() as ShadowRoot
          if (name) siblingsLog().push(name)
          if (act === "ready") this.dispatchEvent(new CustomEvent("ready", { bubbles: true }))
          if (act === "prop") (host as HTMLElement & { label: string }).label = "new"
          if (act === "move") {
            delete this.dataset.act
            document.body.append(host)
          }
        }
      },
    )
  }
  if (!customElements.get("x-notify")) {
    customElements.define(
      "x-notify",
      class extends HTMLElement {
        static observedAttributes = ["data-open"]
        constructor() {
          super()
          onNotifyCreated?.()
        }
        attributeChangedCallback() {
          this.dispatchEvent(new CustomEvent("ready"))
        }
      },
    )
  }
  if (!customElements.get("x-disconnect-emitter")) {
    customElements.define(
      "x-disconnect-emitter",
      class extends HTMLElement {
        disconnectedCallback() {
          const state = (
            globalThis as {
              __naosKeepAliveChildDisconnectState?: { disconnectCalls: number; onceHits: string[] }
            }
          ).__naosKeepAliveChildDisconnectState
          if (state) state.disconnectCalls += 1
          this.parentElement?.dispatchEvent(new FocusEvent("blur"))
        }
      },
    )
  }
  for (const name of [
    "guard",
    "lazy",
    "reentrant",
    "early",
    "cleared",
    "form-state",
    "siblings",
    "editor",
    "panel",
    "cascade",
    "retry",
    "moved",
    "sign-out",
    "nested-fallback",
    "controls",
    "rows",
    "hidden-lists",
    "chart",
    "selection",
    "keep-alive",
    "keep-alive-signals",
    "keep-alive-disconnect",
    "keep-alive-bulk-once",
    "keep-alive-child-disconnect",
    "keep-alive-prod-dup",
    "keep-alive-flip",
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
})

/** Runs when an attribute of an `<x-chain>` becomes true, and when it connects. */
let onChain: ((id: string, event: string) => void) | undefined

/** Runs in the constructor of `<x-notify>`. */
let onNotifyCreated: (() => void) | undefined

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
  return { element, root, click, errors, done }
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

describe("branches that were closed so far", () => {
  const child = (root: ShadowRoot) =>
    root.querySelector<HTMLElement & { connects: number }>("form x-lazy-child")

  it("are built once, when they first open, and stay from then on", async () => {
    const { root, click, errors, done } = await mount("lazy")
    const form = root.querySelector("form")!
    expect(form.querySelector("h2, input, ul, x-lazy-child, em")).toBeNull()
    expect(form.querySelector("i")!.title).toBe("a")
    expect([...new FormData(form).keys()]).toEqual([])
    // Changes while it is closed neither build it nor get lost.
    await click(".label")
    expect(form.querySelector("h2")).toBeNull()

    await click(".open")
    const count = form.querySelector<HTMLElement>(".count")!
    expect(form.querySelector("h2")!.outerHTML).toBe("<h2>Static <b>heading</b></h2>")
    expect(count.title).toBe("ab")
    expect(child(root)!.dataset.label).toBe("ab")
    expect([...form.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["1", "2"])
    expect([...new FormData(form).keys()]).toEqual(["field"])
    expect(visibleText(form)).toBe("Static heading012")
    await click(".count")
    expect(count.textContent).toBe("1")

    const nodes = [...form.querySelectorAll("*")]
    await click(".open")
    expect(visibleText(form)).toBe("closed")
    await click(".label")
    expect(count.title).toBe("ab")
    await click(".open")
    expect([...form.querySelectorAll("*")]).toEqual(nodes)
    expect(count.title).toBe("abb")
    expect(child(root)!.connects).toBe(1)
    expect(root.querySelector("output")!.textContent).toBe("1")
    expect(errors).toEqual([])
    done()
  })

  it("wait for every branch around them", async () => {
    const { root, click, errors, done } = await mount("lazy")
    await click(".inner")
    expect(root.querySelector("em")).toBeNull()
    await click(".open")
    expect(root.querySelector("em")!.textContent).toBe("a")
    await click(".inner")
    await click(".label")
    expect(root.querySelector("em")!.textContent).toBe("a")
    await click(".inner")
    expect(root.querySelector("em")!.textContent).toBe("ab")
    expect(errors).toEqual([])
    done()
  })

  it("are built one by one in a Switch", async () => {
    const { root, click, errors, done } = await mount("lazy")
    const texts = () => [...root.querySelectorAll("p")].map((paragraph) => paragraph.textContent)
    expect(texts()).toEqual(["zero"])
    await click(".step")
    expect(texts()).toEqual(["zero", "one"])
    expect(root.querySelector("output")!.textContent).toBe("1")
    await click(".step")
    await click(".step")
    expect(texts()).toEqual(["zero", "one", "many"])
    const control = root.querySelector("p")!.closest('[data-naos-control="switch"]')!
    expect(visibleText(control)).toBe("many")
    expect(errors).toEqual([])
    done()
  })

  it("are built in the SVG namespace inside an svg", async () => {
    const { root, click, done } = await mount("lazy")
    expect(root.querySelector("svg *:not([data-naos-control], g)")).toBeNull()
    await click(".open")
    const rect = root.querySelector("rect")!
    expect(rect.namespaceURI).toBe(SVG_NAMESPACE)
    expect(rect.getAttribute("width")).toBe("1")
    done()
  })
})

function siblingsLog(): string[] {
  return (globalThis as { __naosSiblingsLog?: string[] }).__naosSiblingsLog!
}

describe("a component that changes while children of a new branch connect", () => {
  async function open(mode: string) {
    const view = await mount("reentrant")
    document.body.append(document.createElement("hr"))
    ;(view.element as HTMLElement & { mode: string }).mode = mode
    // Changes of public props render at once.
    const text = visibleText(view.root.querySelector("section")!)
    await tick()
    expect(visibleText(view.root.querySelector("section")!)).toBe(text)
    expect(view.root.querySelectorAll("x-act").length).toBeLessThan(3)
    return { ...view, text }
  }

  it("connects them in document order, and updates once for all branches", async () => {
    const { element, root, errors, done } = await mount("siblings")
    const log = siblingsLog()
    expect(log.splice(0)).toEqual(["read old", "effect old"])
    Object.assign(element, { act: "prop" })
    log.length = 0
    Object.assign(element, { isOpen: true })
    expect(log.splice(0).join(", ")).toBe("read old, a, b, c, d, e, read new, cleanup, effect new")
    expect(visibleText(root.querySelector("div")!)).toBe("newnewnewnew")
    await tick()
    expect(log).toEqual([])
    expect(errors).toEqual([])
    done()
  })

  it("connects them in document order when another one opens in the middle", async () => {
    for (const active of ["element", "component"]) {
      const { element, errors, done } = await mount("panel")
      const log = siblingsLog()
      log.length = 0
      Object.assign(element, { active })
      expect(log.splice(0).join(), active).toBe("a,b,c")
      expect(errors).toEqual([])
      done()
    }
  })

  it("runs its effects once when one change after another opens a branch", async () => {
    const { element, root, errors, done } = await mount("cascade")
    const log = (globalThis as { __naosCascadeLog?: string[] }).__naosCascadeLog!
    log.length = 0
    onChain = (id, event) => {
      if (id !== "a") return
      if (event === "connected") Object.assign(element, { second: true })
      // The branches of the first change are in place, but not its effects.
      if (event === "data-second") Object.assign(element, { third: true })
    }
    Object.assign(element, { first: true })
    expect(errors).toEqual([])
    expect(visibleText(root.querySelector("div")!)).toBe("done")
    expect(log).toEqual(["all true true true", "third true"])
    onChain = undefined
    done()
  })

  it("connects them in document order when the component moves in between", async () => {
    const { element, root, errors, done } = await mount("cascade")
    const connected: string[] = []
    onChain = (id, event) => {
      if (event === "connected")
        connected.push(`${id} of ${root.querySelectorAll("x-chain").length}`)
      if (event !== "data-first") return
      if (id === "a") element.remove()
      else document.body.append(element)
    }
    Object.assign(element, { first: true })
    expect(connected).toEqual(["a of 1", "b of 2"])
    expect(errors).toEqual([])
    onChain = undefined
    done()
  })

  it("keeps the content of a branch whose build failed in between", async () => {
    vi.stubGlobal("reportError", () => {})
    for (const kind of ["show", "fallback", "switch"]) {
      const { element, root, errors, done } = await mount("retry")
      const { failAgain } = (await import(
        /* @vite-ignore */ fileUrl(join(directory, "retry.gen.js"))
      )) as { failAgain: () => void }
      failAgain()
      Object.assign(element, { kind })
      onChain = (_id, event) => {
        if (event === "data-first") Object.assign(element, { second: true })
      }
      Object.assign(element, { first: true })
      expect(errors.map(String), kind).toEqual(["Error: no options yet"])
      expect(visibleText(root.querySelector("div")!), kind).toBe(`${kind}nested12`)
      onChain = undefined
      done()
    }
    vi.unstubAllGlobals()
  })

  it("closes the open branch even if the build of the next one fails", async () => {
    vi.stubGlobal("reportError", () => {})
    const { element, root, errors, done } = await mount("sign-out")
    const text = () => visibleText(root.querySelector("div")!)
    expect(text()).toBe("switchfallbackshow")
    for (const signedOut of ["switch", "fallback", "show"]) {
      Object.assign(element, { signedOut })
      expect(text()).toBe("switchfallbackshow".replace(signedOut, ""))
      expect(errors.splice(0).map(String)).toEqual(["Error: no session"])
      Object.assign(element, { signedOut: "" })
      expect(text()).toBe("switchfallbackshow")
    }
    vi.unstubAllGlobals()
    done()
  })

  it("runs its effects for a change after it moved and before a branch opens", async () => {
    const { element, root, errors, done } = await mount("moved")
    const log = (globalThis as { __naosMovedLog?: string[] }).__naosMovedLog!
    log.length = 0
    onChain = (_id, event) => {
      if (event !== "data-first") return
      document.body.append(element)
      root.querySelector("x-chain")!.dispatchEvent(new CustomEvent("ready"))
    }
    Object.assign(element, { isActive: true })
    await tick()
    expect(visibleText(root.querySelector("div")!)).toBe("open")
    expect(log).toEqual(["ready false", "active true", "ready true"])
    expect(errors).toEqual([])
    onChain = undefined
    done()
  })

  it("updates before a nested branch has evaluated its condition", async () => {
    const { element, root, errors, done } = await mount("nested-fallback")
    Object.assign(element, { isOpen: true })
    expect(errors).toEqual([])
    expect(root.querySelector("i")!.textContent).toBe("new")
    expect(root.querySelector("b")).toBeNull()
    done()
  })

  it("collects the state changes of all branches that open", async () => {
    const { element, root, errors, done } = await mount("controls")
    const log = (globalThis as { __naosControlsLog?: number[] }).__naosControlsLog!
    log.length = 0
    Object.assign(element, { isOpen: true })
    await tick()
    // Once when it opens, and once for all changes.
    expect(log).toHaveLength(16)
    const texts = [...root.querySelectorAll("b")].map((item) => item.textContent)
    expect(texts).toEqual(Array(8).fill(String(log.at(-1))))
    expect(errors).toEqual([])
    done()
  })

  it("runs its effects once when a branch is open from the start", async () => {
    const { element, root, done } = await mount("siblings")
    const log = siblingsLog()
    const open = document.createElement(element.localName)
    Object.assign(open, { act: "prop", isOpen: true })
    log.length = 0
    document.body.append(open)
    await tick()
    expect(log.filter((entry) => entry.startsWith("effect"))).toEqual(["effect new"])
    expect(open.shadowRoot!.querySelector("output")!.textContent).toBe("new")
    open.remove()
    log.length = 0
    // Moves while the first child connects: the effect belongs to the new place.
    Object.assign(element, { act: "move", isOpen: true })
    await tick()
    expect(log.filter((entry) => /^(cleanup|effect)/u.test(entry))).toEqual([
      "cleanup",
      "effect old",
    ])
    expect(root.querySelectorAll("x-act")).toHaveLength(5)
    done()
  })

  it("builds and updates the branch once when the change comes before the children connect", async () => {
    // From the options of a listener in it, and from an element after it.
    for (const act of ["options", "sibling"]) {
      const { element, root, errors, done } = await mount("early")
      const log = (globalThis as { __naosEarlyLog?: string[] }).__naosEarlyLog!
      element.dataset.act = act
      log.length = 0
      Object.assign(element, { isOpen: true })
      expect(log.splice(0), act).toEqual(["found"])
      const buttons = root.querySelectorAll("button")
      expect(buttons, act).toHaveLength(1)
      buttons[0]!.click()
      expect(log.splice(0), act).toEqual(["new"])
      Object.assign(element, { label: "newer" })
      expect(buttons[0]!.textContent, act).toBe("newer")
      expect(root.querySelector("input")!.value, act).toBe("newer")
      expect(errors).toEqual([])
      done()
    }
  })

  it("closes the branch again before the bindings that follow run", async () => {
    const log = (globalThis as { __naosClearedLog?: string[] }).__naosClearedLog!
    for (const isSwitch of [false, true]) {
      for (const from of ["attribute", "constructor"]) {
        const { element, root, errors, done } = await mount("cleared")
        const text = () => visibleText(root.querySelector("div")!)
        const host = Object.assign(element, { isSwitch, user: null as { name: string } | null })
        onNotifyCreated = () => {
          onNotifyCreated = undefined
          if (from === "constructor") host.user = null
        }
        log.length = 0
        host.user = { name: "Ada" }
        expect(log.splice(0).join(), `${from} ${isSwitch}`).toBe("effect none")
        expect(text()).toBe("closednone")
        expect(root.querySelectorAll("b")).toHaveLength(1)
        await tick()
        expect(log).toEqual([])
        expect(errors).toEqual([])
        done()
      }
    }
  })

  it("closes the branch again before its bindings run", async () => {
    for (const mode of ["guard", "switch"]) {
      const { text, errors, done } = await open(mode)
      expect(errors).toEqual([])
      expect(text).toBe("anonnone")
      done()
      document.body.replaceChildren()
    }
  })

  it("renders the change once all children of the branch exist", async () => {
    const { root, text, errors, done } = await open("prop")
    expect(errors).toEqual([])
    expect(text).toBe("anonnonenew")
    expect(root.querySelector<HTMLElement>("x-act:last-child")!.dataset.label).toBe("new")
    done()
  })

  it("can move while a child connects", async () => {
    const { element, text, errors, done } = await open("move")
    expect(errors).toEqual([])
    expect(document.body.lastChild).toBe(element)
    expect(text).toBe("anonnoneold")
    done()
  })

  it("builds the branch again after a failure", async () => {
    vi.stubGlobal("reportError", () => {})
    const { element, root, errors, done } = await open("fail")
    vi.unstubAllGlobals()
    expect(errors.map(String)).toEqual(["Error: no options yet"])
    expect(root.querySelector("button, x-lazy-child")).toBeNull()
    element.remove()
    document.body.append(element)
    await tick()
    const buttons = [...root.querySelectorAll("button")]
    for (const button of buttons) button.click()
    expect((globalThis as { __naosReentrantLog?: string[] }).__naosReentrantLog).toEqual([
      "before",
      "options",
      "after",
    ])
    expect(errors).toHaveLength(1)
    expect(root.querySelector<HTMLElement & { connects: number }>("x-lazy-child")!.connects).toBe(1)
    done()
  })
})

describe("form fields in a branch", () => {
  it("submit the same values after the first opening as after another one", async () => {
    const { element, root, done } = await mount("form-state")
    const values = () => Object.fromEntries(new FormData(root.querySelector("form")!))
    expect(values()).toMatchObject({ show: "a", switch: "a" })
    for (const isOpen of [true, false, true]) {
      Object.assign(element, { isOpen })
      const value = isOpen ? "b" : "a"
      expect(values()).toMatchObject({ show: value, switch: value })
      if (isOpen) expect(values().radio).toBe("a")
    }
    done()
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

describe("lists behind a hidden branch", () => {
  it("catch up with every change when the branch opens again", async () => {
    const view = await mount("hidden-lists")
    const rows = () => [...view.root.querySelectorAll("li")].map((row) => row.textContent)
    expect(rows()).toEqual(["one kg", "two kg", "one kg", "two kg", "kg", "kg"])

    await view.click(".toggle")
    await view.click(".change")
    for (const list of view.root.querySelectorAll("ul, ol")) {
      expect(visibleText(list.parentElement!)).toBe("")
    }
    expect(rows()).toEqual(["one kg", "two kg", "one kg", "two kg", "kg", "kg"])

    await view.click(".toggle")
    expect(view.errors).toEqual([])
    expect(rows()).toEqual(["ONE lb", "TWO lb", "ONE lb", "TWO lb", "lb", "lb"])
    expect(view.root.querySelector("[aria-selected=true]")!.textContent).toBe("TWO lb")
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

describe("<For keepAlive>", () => {
  it("reuses DOM nodes across filter toggles, syncs external/keyed state, enforces cap, and clears on disconnect", async () => {
    const log = (globalThis as { __naosKeepAliveLog?: string[] }).__naosKeepAliveLog!
    log.length = 0
    const view = await mount("keep-alive")
    expect(view.errors).toEqual([])
    expect(log).toEqual(["mount:1", "mount:2", "mount:3", "mount:4"])

    const rowMap = () =>
      new Map(
        [...view.root.querySelectorAll<HTMLLIElement>("li")].map((li) => [li.dataset.id!, li]),
      )

    const initial = rowMap()
    expect([...initial.keys()]).toEqual(["1", "2", "3", "4"])

    // Filter to group "a" (1, 3): rows 2 and 4 are parked in pool (cap = 2) and release row refs.
    log.length = 0
    await view.click(".a")
    expect([...rowMap().keys()]).toEqual(["1", "3"])
    expect(rowMap().get("1")).toBe(initial.get("1"))
    expect(rowMap().get("3")).toBe(initial.get("3"))
    expect(log).toEqual(["unmount:2", "unmount:4"])

    // Mutate external state (`theme`), keyed selector (`selected`), and item data while 2 & 4 are pooled.
    await view.click(".dark")
    await view.click(".sel2")
    await view.click(".rename2")

    // Switch directly to group "b" (2, 4): reuses exact DOM nodes for 2 & 4, re-mounts refs, and syncs bindings.
    log.length = 0
    await view.click(".b")
    const groupB = rowMap()
    expect([...groupB.keys()]).toEqual(["2", "4"])
    expect(groupB.get("2")).toBe(initial.get("2"))
    expect(groupB.get("4")).toBe(initial.get("4"))
    expect(groupB.get("2")!.textContent).toBe("Two!")
    expect(groupB.get("2")!.dataset.index).toBe("0")
    expect(groupB.get("2")!.dataset.theme).toBe("dark")
    expect(groupB.get("2")!.getAttribute("aria-selected")).toBe("true")
    expect(groupB.get("4")!.dataset.theme).toBe("dark")
    expect(groupB.get("4")!.getAttribute("aria-selected")).toBe("false")
    expect(log).toEqual(["unmount:1", "unmount:3", "mount:2", "mount:4"])

    // Non-delegated listener (`onFocus`) survived pooling and sees the updated item.
    groupB.get("2")!.dispatchEvent(new FocusEvent("focus"))
    await tick()
    expect(view.root.querySelector(".focused")!.textContent).toBe("2:Two!")

    // Full clear: parks 2 & 4 on top of pooled [1, 3] -> evicts oldest (1, 3), keeps (2, 4).
    await view.click(".none")
    expect(rowMap().size).toBe(0)

    // Evicted row 1 had its non-delegated listener disposed on eviction.
    initial.get("1")!.dispatchEvent(new FocusEvent("focus"))
    await tick()
    expect(view.root.querySelector(".focused")!.textContent).toBe("2:Two!")

    // Show all: 2 & 4 reuse original nodes; 1 & 3 were evicted so they are freshly built.
    await view.click(".all")
    const afterCap = rowMap()
    expect(afterCap.get("1")).not.toBe(initial.get("1"))
    expect(afterCap.get("3")).not.toBe(initial.get("3"))
    expect(afterCap.get("2")).toBe(initial.get("2"))
    expect(afterCap.get("4")).toBe(initial.get("4"))

    // Park 2 & 4 again, then disconnect the host: pool MUST clear and dispose listeners on disconnect.
    await view.click(".a")
    view.element.remove()
    await tick()
    initial.get("4")!.dispatchEvent(new FocusEvent("focus"))
    await tick()
    expect(view.root.querySelector(".focused")!.textContent).toBe("2:Two!")

    document.body.append(view.element)
    await tick()

    // Re-showing all after reconnect builds fresh nodes for 2 & 4 since disconnect cleared the pool.
    await view.click(".all")
    const afterReconnect = rowMap()
    expect(afterReconnect.get("2")).not.toBe(initial.get("2"))
    expect(afterReconnect.get("4")).not.toBe(initial.get("4"))
    expect(view.errors).toEqual([])
    view.done()
  })

  it("aborts invocation signals on park, suppresses parked events, and preserves once semantics", async () => {
    const stateLog = (
      globalThis as {
        __naosKeepAliveSignalState?: {
          signals: AbortSignal[]
          focusHits: string[]
          onceHits: string[]
        }
      }
    ).__naosKeepAliveSignalState!
    stateLog.signals.length = 0
    stateLog.focusHits.length = 0
    stateLog.onceHits.length = 0

    const view = await mount("keep-alive-signals")
    const li = view.root.querySelector<HTMLLIElement>("li")!
    li.dispatchEvent(new FocusEvent("focus"))
    expect(stateLog.focusHits).toEqual(["One"])
    expect(stateLog.signals).toHaveLength(1)
    expect(stateLog.signals[0]!.aborted).toBe(false)

    // Filtering out parks the row: invocation signal aborts immediately, and
    // detached events are ignored without consuming `{ once: true }`.
    await view.click(".hide")
    expect(stateLog.signals[0]!.aborted).toBe(true)
    li.dispatchEvent(new FocusEvent("focus"))
    li.dispatchEvent(new FocusEvent("blur"))
    expect(stateLog.focusHits).toEqual(["One"])
    expect(stateLog.onceHits).toEqual([])

    // Restoring reuses `li`, re-enables focus with updated item, and fires `once` exactly once.
    await view.click(".show")
    expect(view.root.querySelector("li")).toBe(li)
    li.dispatchEvent(new FocusEvent("focus"))
    li.dispatchEvent(new FocusEvent("blur"))
    li.dispatchEvent(new FocusEvent("blur"))
    expect(stateLog.focusHits).toEqual(["One", "One-again"])
    expect(stateLog.signals[1]!.aborted).toBe(false)
    expect(stateLog.onceHits).toEqual(["One-again"])

    expect(view.errors).toEqual([])
    view.done()
  })

  it("never pools rows when ref cleanup disconnects the host or when updated while disconnected", async () => {
    const control = { mode: "off" as "off" | "remove" | "bounce", bounces: 0 }

    const view = await mount("keep-alive-disconnect")
    const host = view.element as HTMLElement & {
      items: Array<{ id: string; bind: () => () => void }>
    }
    const bind = () => () => {
      if (control.mode === "remove") {
        control.mode = "off"
        host.remove()
      } else if (control.mode === "bounce") {
        control.mode = "off"
        control.bounces += 1
        const parent = host.parentNode
        host.remove()
        parent?.append(host)
      }
    }
    const rowA = { id: "a", bind }
    const rowB = { id: "b", bind }
    host.items = [rowA, rowB]
    await tick()
    const firstA = view.root.querySelector<HTMLLIElement>('li[data-id="a"]')!

    // Arm ref cleanup to remove the host when `a` parks.
    control.mode = "remove"
    host.items = [rowB]
    await tick()
    expect(host.isConnected).toBe(false)

    // Reconnect and restore `a`: must build a fresh node because disconnect cleared retention.
    document.body.append(host)
    await tick()
    host.items = [rowA, rowB]
    await tick()
    const secondA = view.root.querySelector<HTMLLIElement>('li[data-id="a"]')!
    expect(secondA).not.toBe(firstA)

    // Disconnecting first, then updating `items` while disconnected, must not repopulate the pool.
    host.remove()
    await tick()
    host.items = []
    await tick()
    document.body.append(host)
    await tick()
    host.items = [rowA, rowB]
    await tick()
    const thirdA = view.root.querySelector<HTMLLIElement>('li[data-id="a"]')!
    expect(thirdA).not.toBe(secondA)

    // Synchronous disconnect + reconnect inside onPark must not throw removeChild
    // and must not let the departing row enter the pool.
    control.mode = "bounce"
    host.items = [rowB]
    await tick()
    expect(control.bounces).toBe(1)
    expect(host.isConnected).toBe(true)
    expect([...view.root.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["b"])
    host.items = [rowA, rowB]
    await tick()
    expect(view.root.querySelector<HTMLLIElement>('li[data-id="a"]')).not.toBe(thirdA)
    expect(view.errors).toEqual([])
    view.done()
  })

  it("marks all departing rows parked before running ref cleanups so sibling once listeners are preserved", async () => {
    const bulkState = (
      globalThis as {
        __naosKeepAliveBulkState?: { nodeB?: HTMLLIElement; onceHits: string[] }
      }
    ).__naosKeepAliveBulkState!
    bulkState.onceHits.length = 0

    const view = await mount("keep-alive-bulk-once")
    const originalB = view.root.querySelector<HTMLLIElement>('li[data-id="b"]')!

    // Clearing fires A's ref cleanup, which dispatches blur on detached B: must NOT consume B's once listener.
    await view.click(".clear")
    expect(bulkState.onceHits).toEqual([])

    // Restoring reuses B and its once listener fires on the first active blur.
    await view.click(".restore")
    const restoredB = view.root.querySelector<HTMLLIElement>('li[data-id="b"]')!
    expect(restoredB).toBe(originalB)
    restoredB.dispatchEvent(new FocusEvent("blur"))
    restoredB.dispatchEvent(new FocusEvent("blur"))
    expect(bulkState.onceHits).toEqual(["b"])
    expect(view.errors).toEqual([])
    view.done()
  })

  it("marks departing rows parked before DOM removal so child disconnectedCallback cannot consume once listeners", async () => {
    const state = (
      globalThis as {
        __naosKeepAliveChildDisconnectState?: { disconnectCalls: number; onceHits: string[] }
      }
    ).__naosKeepAliveChildDisconnectState!
    state.disconnectCalls = 0
    state.onceHits.length = 0

    const view = await mount("keep-alive-child-disconnect")
    const originalA = view.root.querySelector<HTMLLIElement>('li[data-id="a"]')!

    // Removing row `a` fires `<x-disconnect-emitter>` disconnectedCallback which
    // dispatches `blur` on `li[data-id="a"]`: must NOT consume its `{ once: true }` listener.
    await view.click(".drop-a")
    expect(state.disconnectCalls).toBeGreaterThanOrEqual(1)
    expect(state.onceHits).toEqual([])

    // Restoring reuses `originalA`, and its `{ once: true }` listener still fires once.
    await view.click(".restore")
    const restoredA = view.root.querySelector<HTMLLIElement>('li[data-id="a"]')!
    expect(restoredA).toBe(originalA)
    restoredA.dispatchEvent(new FocusEvent("blur"))
    restoredA.dispatchEvent(new FocusEvent("blur"))
    expect(state.onceHits).toEqual(["a"])
    expect(view.errors).toEqual([])
    view.done()
  })

  it("restores the first occurrence for duplicate keys in production mode including suffix transitions", async () => {
    const view = await mount("keep-alive-prod-dup")
    const [firstNode, secondNode] = [...view.root.querySelectorAll("li")]
    expect(firstNode!.textContent).toBe("first")
    expect(secondNode!.textContent).toBe("second")

    await view.click(".clear")
    await view.click(".one")
    const restored = view.root.querySelector("li")!
    expect(restored).toBe(firstNode)
    expect(restored.textContent).toBe("restored")

    // `[a, k] -> [x, k, k] -> [] -> [k]` must keep primary ownership on index 1 and restore it.
    await view.click(".ak")
    const primaryK = [...view.root.querySelectorAll("li")][1]!
    await view.click(".xkk")
    const xkkRows = [...view.root.querySelectorAll("li")]
    expect(xkkRows[1]).toBe(primaryK)
    expect(xkkRows[2]).not.toBe(primaryK)
    await view.click(".clear")
    await view.click(".one")
    expect(view.root.querySelector("li")).toBe(primaryK)

    expect(view.errors).toEqual([])
    view.done()
  })

  it("does not FLIP-animate parked rows toward the detached origin on remove/restore", async () => {
    const view = await mount("keep-alive-flip")
    const rowB = view.root.querySelector<HTMLLIElement>('li[data-id="b"]')!
    const animateCalls: unknown[] = []
    rowB.animate = ((...args: unknown[]) => {
      animateCalls.push(args)
      return { playState: "running", cancel: () => undefined }
    }) as unknown as Element["animate"]
    rowB.getBoundingClientRect = (() =>
      rowB.isConnected
        ? { left: 0, top: 150, right: 100, bottom: 180, width: 100, height: 30 }
        : {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            width: 0,
            height: 0,
          }) as Element["getBoundingClientRect"]

    await view.click(".drop-b")
    expect(rowB.isConnected).toBe(false)
    expect(animateCalls).toEqual([])

    await view.click(".restore-b")
    expect(view.root.querySelector('li[data-id="b"]')).toBe(rowB)
    expect(animateCalls).toEqual([])
    expect(view.errors).toEqual([])
    view.done()
  })
})
