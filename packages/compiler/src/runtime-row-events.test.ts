// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// List row events share one listener on the list container (#224). Every
// scenario runs against two builds of the same component: one with delegated
// listeners, and one where `on(handler, {})` keeps a listener on each row
// element. Both must produce the same trace.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

type Build = "delegated" | "direct"

const listSource = (build: Build, name: string, list: "For" | "Index") => {
  const handler = (body: string) =>
    build === "delegated" ? `(event) => ${body}` : `on((event) => ${body}, {})`
  const row = list === "For" ? "row" : "row()"
  const log = (where: string) =>
    `trace.push([event.type, "${where}", ${row}.label, index, event.currentTarget.className, event.target.className, event.eventPhase].join(" "))`
  return `
import { ${list}, on, state } from "@naos-ui/core"

type Row = { id: number; label: string }
const trace = ((globalThis as any).rowTrace ??= []) as string[]

export function ${name}({ prefix = "p" }: { prefix?: string } = {}) {
  const rows = state<Row[]>([{ id: 1, label: "a" }, { id: 2, label: "b" }, { id: 3, label: "c" }])
  return (
    <section onClick={(event) => trace.push("section " + event.target.className)}>
      <button class="reverse" onClick={() => rows.set([...rows()].reverse())}>reverse</button>
      <button class="relabel" onClick={() => rows.set(rows().map((r) => ({ ...r, label: r.label + "!" })))}>relabel</button>
      <button class="reset" onClick={() => rows.set([{ id: 9, label: "z" }])}>reset</button>
      <button class="clear" onClick={() => rows.set([])}>clear</button>
      <ul class="list">
        <${list} each={rows()}>
          {(row, index) => (
            <li ${list === "For" ? "key={row.id} " : ""}class="row" onClick={${handler(log("row"))}} onKeyDown={${handler(log("row"))}}>
              <div class="wrap" onClick={${handler(log("wrap"))}}>
                <button class="plain" onClick={${handler(log("plain"))}}><b class="icon">x</b></button>
                <button class="stop" onClick={${handler(`{ ${log("stop")}; event.stopPropagation() }`)}}>stop</button>
                <button class="again" onClick={${handler(
                  `{ ${log("again")}; event.currentTarget.previousElementSibling.click() }`,
                )}}>again</button>
                <button class="nested" onClick={${handler(
                  `{ ${log("nested")}; event.currentTarget.parentElement.querySelector(".plain").click() }`,
                )}}>nested</button>
                <button class="deep" onClick={${handler(
                  `{ ${log("deep")}; event.currentTarget.parentElement.querySelector(".nested").click() }`,
                )}}>deep</button>
                <button class="remove" onClick={${handler(
                  `{ ${log("remove")}; rows.set(rows().filter((r) => r.label !== ${row}.label)) }`,
                )}}>remove</button>
                <button class="prop" onClick={${handler(`trace.push(prefix + ${row}.label)`)}}>prop</button>
              </div>
              <input class="field" onInput={${handler(log("field"))}} onChange={${handler(log("field"))}} onKeyDown={${handler(log("field"))}} onFocusIn={${handler(log("field"))}} />
              <i class="silent">{${row}.label}</i>
            </li>
          )}
        </${list}>
      </ul>
    </section>
  )
}
`
}

let directory = ""
const tags: Record<string, string> = {}
const code: Record<string, string> = {}
const trace: string[] = ((globalThis as { rowTrace?: string[] }).rowTrace ??= [])

const tick = () => new Promise((done) => setTimeout(done, 0))

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-row-events-"))
  for (const list of ["For", "Index"] as const) {
    for (const build of ["delegated", "direct"] as const) {
      const id = `${build}${list}`
      const name = id[0]!.toUpperCase() + id.slice(1)
      const result = transformComponent({
        filename: join(sourceDirectory, `${id}.wc.tsx`),
        packageJsonPath,
        source: listSource(build, name, list),
      })
      const path = join(directory, `${id}.gen.js`)
      writeFileSync(
        path,
        result.code.replaceAll(
          '"@naos-ui/runtime/internal"',
          JSON.stringify(pathToFileURL(runtimeEntry).href),
        ),
      )
      code[id] = result.code
      tags[id] = result.tagName
      await import(/* @vite-ignore */ pathToFileURL(path).href)
    }
  }
})

afterAll(() => {
  if (directory) rmSync(directory, { force: true, recursive: true })
})

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

type View = {
  root: ShadowRoot
  /** The element `selector` of the row at `index`. */
  at: (index: number, selector: string) => HTMLElement
  press: (selector: string) => Promise<void>
}

function view(host: HTMLElement): View {
  const root = host.shadowRoot!
  return {
    root,
    at: (index, selector) => {
      const row = root.querySelectorAll<HTMLElement>(".row")[index]!
      return selector === ".row" ? row : row.querySelector<HTMLElement>(selector)!
    },
    press: async (selector) => {
      root.querySelector<HTMLElement>(selector)!.click()
      await tick()
    },
  }
}

async function run(id: string, scenario: (view: View) => unknown): Promise<string[]> {
  const host = document.createElement(tags[id]!)
  document.body.append(host)
  await tick()
  trace.length = 0
  await scenario(view(host))
  await tick()
  host.remove()
  return [...trace]
}

const scenarios: Record<string, (view: View) => unknown> = {
  "a nested target bubbles through every handler of its row": ({ at }) => {
    at(1, ".icon").click()
    at(2, ".row").click()
    at(0, ".silent").click()
  },
  "stopPropagation() ends the event at the same element": ({ at }) => {
    at(1, ".stop").click()
    // The handlers the stopped event never reached must run once, not twice.
    at(1, ".plain").click()
    at(1, ".stop").click()
    at(1, ".wrap").click()
  },
  "events that do not bubble reach only their target": ({ at }) => {
    at(0, ".plain").dispatchEvent(new Event("click"))
    at(0, ".icon").dispatchEvent(new Event("click"))
    at(0, ".field").dispatchEvent(new Event("change"))
  },
  "a nested event that is stopped": ({ at }) => at(2, ".again").click(),
  "a nested event that bubbles through the same ancestors": ({ at }) => {
    at(1, ".nested").click()
    at(1, ".plain").click()
  },
  "events nested three levels deep": ({ at }) => at(1, ".deep").click(),
  "a nested event in another row": ({ at }) => {
    at(0, ".silent").addEventListener("click", () => at(2, ".nested").click())
    at(0, ".silent").click()
  },
  "a nested event dispatched by a listener outside of Naos": ({ at }) => {
    // The first click on each element dispatches another one: at the target
    // and, for `.wrap`, in the capture phase before any row handler has run.
    // (Not `once`: happy-dom removes such a listener only after calling it.)
    for (const [from, to, capture] of [
      [".icon", ".wrap", false],
      [".wrap", ".plain", true],
    ] as const) {
      let nested = false
      at(1, from).addEventListener(
        "click",
        () => {
          if (nested) return
          nested = true
          at(1, to).click()
        },
        capture,
      )
      at(1, ".icon").click()
    }
  },
  "other delegated event types": ({ at }) => {
    const options = { bubbles: true, composed: true }
    for (const type of ["input", "change", "keydown", "focusin", "focusout"]) {
      at(1, ".field").dispatchEvent(new Event(type, options))
    }
  },
  "listeners added to a row element by other code keep their place": ({ at }) => {
    at(1, ".silent").addEventListener("click", () => trace.push("foreign silent"))
    at(1, ".wrap").addEventListener("click", (event) => event.stopPropagation(), true)
    at(1, ".silent").click()
    at(1, ".plain").click()
  },
  "handlers read the current item and index after updates and moves": async ({ at, press }) => {
    const plain = at(0, ".plain")
    await press(".relabel")
    plain.click()
    await press(".reverse")
    plain.click()
    at(0, ".plain").click()
  },
  "a removed row no longer handles events": async ({ at }) => {
    const stopped = at(1, ".stop")
    const plain = at(1, ".plain")
    stopped.click()
    at(1, ".remove").click()
    await tick()
    plain.click()
    stopped.click()
    at(1, ".plain").click()
  },
  "a cleared and refilled list": async ({ at, press }) => {
    const row = at(0, ".row")
    await press(".clear")
    row.click()
    await press(".reset")
    at(0, ".plain").click()
  },
  "props read by a handler": ({ root, at }) => {
    ;(root.host as HTMLElement & { prefix: string }).prefix = "q"
    at(0, ".prop").click()
  },
}

describe("delegated list row events (#224)", () => {
  for (const list of ["For", "Index"]) {
    for (const [name, scenario] of Object.entries(scenarios)) {
      it(`<${list}>: ${name}`, async () => {
        const direct = await run(`direct${list}`, scenario)
        expect(direct.length).toBeGreaterThan(0)
        expect(await run(`delegated${list}`, scenario)).toEqual(direct)
      })
    }
  }

  it("dispatches to the exact handler with its currentTarget and row", async () => {
    expect(await run("delegatedFor", ({ at }) => at(1, ".icon").click())).toEqual([
      "click plain b 1 plain icon 3",
      "click wrap b 1 wrap icon 3",
      "click row b 1 row icon 3",
      "section icon",
    ])
  })

  it("adds no listeners when rows are created or cleared", async () => {
    const host = document.createElement(tags.delegatedFor!)
    document.body.append(host)
    await tick()
    const { press, root } = view(host)
    await press(".clear")
    const reset = root.querySelector<HTMLElement>(".reset")!
    const clear = root.querySelector<HTMLElement>(".clear")!
    const add = vi.spyOn(EventTarget.prototype, "addEventListener")
    const remove = vi.spyOn(EventTarget.prototype, "removeEventListener")
    reset.click()
    await tick()
    expect(root.querySelectorAll(".row")).toHaveLength(1)
    clear.click()
    await tick()
    expect(root.querySelectorAll(".row")).toHaveLength(0)
    expect(add).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(code.delegatedFor).not.toContain("Dispose")
  })

  for (const list of ["For", "Index"]) {
    it(`keeps sibling <${list}> lists in one element apart`, async () => {
      const name = `Sibling${list}`
      const rows = (id: string) => `
      <${list} each={${id}()}>{(row, index) => (
        <p ${list === "For" ? "key={row.id} " : ""}class="row" onClick={() => trace.push("${id} row " + index)}>
          <span class="cell" onClick={() => trace.push("${id} cell " + index)}>x</span>
        </p>
      )}</${list}>`
      const result = transformComponent({
        filename: join(sourceDirectory, `${name}.wc.tsx`),
        packageJsonPath,
        source: `
import { ${list}, state } from "@naos-ui/core"
const trace = (globalThis as any).rowTrace as string[]
export function ${name}() {
  const a = state([{ id: 1 }, { id: 2 }])
  const b = state([{ id: 1 }, { id: 2 }])
  return <div>${rows("a")}${rows("b")}</div>
}
`,
      })
      expect(result.code.match(/__naosDelegateRows\(/g)).toHaveLength(2)
      const path = join(directory, `${name}.gen.js`)
      writeFileSync(
        path,
        result.code.replaceAll(
          '"@naos-ui/runtime/internal"',
          JSON.stringify(pathToFileURL(runtimeEntry).href),
        ),
      )
      await import(/* @vite-ignore */ pathToFileURL(path).href)
      const host = document.createElement(result.tagName)
      document.body.append(host)
      await tick()
      const { at } = view(host)
      trace.length = 0
      at(1, ".cell").click()
      expect(trace.splice(0)).toEqual(["a cell 1", "a row 1"])
      at(2, ".cell").click()
      at(3, ".row").click()
      expect(trace.splice(0)).toEqual(["b cell 0", "b row 0", "b row 1"])
    })
  }

  it("handles row events after hydrating prerendered markup", async () => {
    const request = {
      filename: join(sourceDirectory, "delegatedFor.wc.tsx"),
      packageJsonPath,
      source: listSource("delegated", "DelegatedFor", "For"),
    }
    const { html } = renderDeclarativeShadowDom(request)
    const markup = html.match(/<template[^>]*>([\s\S]*)<\/template>/)![1]!
    const host = document.createElement("x-hydrated-rows")
    const root = host.attachShadow({ mode: "open" })
    root.innerHTML = markup
    const list = root.querySelector(".list")!
    document.body.append(host)

    // Defining the element upgrades the host, which then hydrates its root.
    const path = join(directory, "hydrated.gen.js")
    const generated = readFileSync(join(directory, "delegatedFor.gen.js"), "utf8")
    writeFileSync(path, generated.replaceAll(tags.delegatedFor!, "x-hydrated-rows"))
    await import(/* @vite-ignore */ pathToFileURL(path).href)
    await tick()

    expect(root.querySelector(".list")).toBe(list)
    trace.length = 0
    view(host).at(1, ".stop").click()
    expect(trace).toEqual(["click stop b 1 stop stop 2"])
  })
})
