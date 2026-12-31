// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { type DomBackend, renderDeclarativeShadowDom, transformComponent } from "./index.js"

// #452: the prerender marks, and hydration looks up, only the nodes the
// component reads after mount. A component with many static rows keeps a
// constant number of markers and lookups, resolves them in one tree walk, and
// still binds its dynamic parts to the server nodes.

type ParsedNode = DefaultTreeAdapterMap["childNode"]
type ParsedElement = DefaultTreeAdapterMap["element"]

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const ROWS = 60
const staticRows = Array.from(
  { length: ROWS },
  (_, index) => `<li class="row">Row ${index} <b>static</b> text</li>`,
).join("\n        ")

const boardSource = `
import { Show, onConnected, state } from "@naos-ui/core"

export function Board({ label = "Hi" }: { label?: string } = {}) {
  const count = state(0)
  let input: HTMLInputElement | null = null
  onConnected(() => {
    input?.setAttribute("data-connected", "true")
  })
  return (
    <section class="board">
      <h2>Static heading</h2>
      <ul class="rows">
        ${staticRows}
      </ul>
      <p title={label}>Label: {label}</p>
      <button onClick={() => count.set(count() + 1)}>Clicks {count()}</button>
      <input ref={input} value="x" />
      <Show when={count() > 0} fallback={<em>none</em>}>
        <strong>{count()}</strong>
      </Show>
      <ol>{[label, "b"].map((item) => <li key={item}>{item}</li>)}</ol>
      <textarea>{label}</textarea>
      <textarea>static</textarea>
      <slot />
    </section>
  )
}
`

// Template-backend safe: no slot, <p>, list or form control.
const panelSource = `
import { state } from "@naos-ui/core"

export function Panel() {
  const count = state(0)
  return (
    <section class="panel">
      <h2>Status</h2>
      ${Array.from({ length: ROWS }, (_, index) => `<div class="row">Row ${index}</div>`).join("\n      ")}
      <button data-count={count()} onClick={() => count.set(count() + 1)}>Count: {count()}</button>
    </section>
  )
}
`

let directory = ""
const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let nextTag = 0

function compile(
  source: string,
  name: string,
  options?: { domBackend?: DomBackend; mode?: "production" },
) {
  const filename = join(sourceDirectory, `${name}.wc.tsx`)
  const result = transformComponent({ ...options, filename, packageJsonPath, source })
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

/**
 * Loads the compiled module under a fresh tag name (happy-dom cannot redefine
 * one), after attaching the parsed shadow tree to a host as the parser would.
 */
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

  const file = join(directory, `${uniqueTag}.gen.js`)
  writeFileSync(
    file,
    code
      .replaceAll(`"${tagName}"`, JSON.stringify(uniqueTag))
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
  )
  const querySelector = vi.spyOn(root, "querySelector")
  const querySelectorAll = vi.spyOn(root, "querySelectorAll")
  const createTreeWalker = vi.spyOn(document, "createTreeWalker")
  const errors: unknown[] = []
  const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
  window.addEventListener("error", onError)
  // A development hydration mismatch throws out of the upgrade in define().
  await import(/* @vite-ignore */ fileUrl(file)).catch((error: unknown) => errors.push(error))
  await tick()
  window.removeEventListener("error", onError)
  const walks = {
    querySelector: querySelector.mock.calls,
    all: querySelectorAll.mock.calls,
    walkers: createTreeWalker.mock.calls,
  }
  querySelector.mockRestore()
  querySelectorAll.mockRestore()
  createTreeWalker.mockRestore()
  return { errors, host, root, uniqueTag, walks }
}

/**
 * Normalizes a DOM subtree for structural comparison between a hydrated shadow
 * root and a fresh client-mounted shadow root (ignoring compiler-only
 * `data-naos-node` / `data-naos-root` hydration attributes). The content of
 * closed branches is left out: the prerendered HTML has it from the start, a
 * client mount builds it when the branch first opens.
 */
function describeStructure(node: Node): unknown {
  if (node.nodeType === 3) return { text: node.nodeValue }
  if (node.nodeType === 8) return { comment: node.nodeValue }
  if (node.nodeType === 1) {
    const element = node as Element
    const children = element.hasAttribute("hidden") ? [] : [...element.childNodes]
    const attrs = [...element.attributes]
      .filter((attr) => attr.name !== "data-naos-node" && attr.name !== "data-naos-root")
      .map(
        (attr) =>
          [attr.name, attr.name === "style" ? attr.value.replace(/;$/, "") : attr.value] as const,
      )
      .sort(([a], [b]) => a.localeCompare(b))
    return {
      tag: element.localName,
      ns: element.namespaceURI,
      attrs,
      children: children.map(describeStructure),
    }
  }
  return {
    type: node.nodeType,
    children: [...node.childNodes].map(describeStructure),
  }
}

const count = (text: string, pattern: string) => text.split(pattern).length - 1

beforeAll(() => {
  if (typeof HTMLElement.prototype.attachInternals !== "function") {
    HTMLElement.prototype.attachInternals = function attachInternals() {
      return {
        form: null,
        labels: [] as unknown as NodeList,
        validationMessage: "",
        validity: { valid: true } as ValidityState,
        willValidate: false,
        checkValidity: () => true,
        reportValidity: () => true,
        setFormValue: () => {},
        setValidity: () => {},
      } as unknown as ElementInternals
    }
  }
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "dsd-hydration-markers-"))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

/** What a component hydrates, in the notation of `hydrationNodes()`. */
function hydrationLookups(code: string): string[] {
  const names = code.match(/__naosHydrationNodes\(__naosInstance\.root, "([^"]*)"/)?.[1]
  expect(names).toBeDefined()
  return names!.split(" ")
}

describe("hydration markers for components with static rows (#452)", () => {
  it("marks and looks up only the nodes read after mount", () => {
    const { code, html } = compile(boardSource, "board")

    const lookups = hydrationLookups(code)
    // p (title), button (listener), input (ref), the two Show branches, the
    // list container and the bound textarea. The list field reuses its
    // container's.
    expect(lookups.filter((name) => /^\d/.test(name))).toHaveLength(7)
    // {label} in the paragraph, {count()} in the button and in <strong>.
    expect(lookups.filter((name) => name.startsWith("text"))).toHaveLength(3)
    // The bound textarea's text, through its parent element.
    expect(lookups.filter((name) => name.startsWith(">"))).toHaveLength(1)
    // One private field per looked-up node or text, none for the static rows.
    expect(code.match(/^ {2}#(?:node|text)\d+\w*;$/gm)).toHaveLength(12)
    // The static heading text (text0) is never stored as a private field, and
    // the static heading + 60 static rows are hoisted into one shared template (#453).
    expect(code).not.toContain("#text0")
    expect(code).not.toContain("data !== ")
    expect(code).toContain("__naosCreateTemplate`<h2>Static heading</h2>")
    const mountBody = code.split("    mount(__naosInstance) {")[1]?.split("    hydrate(")[0]
    expect(mountBody).toBeDefined()
    expect(mountBody).not.toContain('__naosEl("li"')
    expect(mountBody).not.toContain('__naosEl("ul"')

    // The prerender carries markers for the exact looked-up nodes and texts
    // only, with zero wrapper spans (Show anchor drops its unused node marker).
    expect(count(html, "data-naos-node=")).toBe(7)
    expect(count(html, 'data-naos-control="show">')).toBe(1)
    expect(count(html, "data-naos-text=")).toBe(0)
    expect(count(html, "<!--naos:text")).toBe(3)
    expect(html).toContain('<li class="row">Row 0 <b>static</b> text</li>')
    expect(html).toContain("<h2>Static heading</h2>")
    expect(html).toContain("<textarea>static</textarea>")
  })

  it("keeps marker and lookup counts independent of the number of static rows", () => {
    const short = compile(boardSource.replace(staticRows, '<li class="row">one</li>'), "board")
    const long = compile(boardSource, "board")
    expect(count(long.html, "data-naos-")).toBe(count(short.html, "data-naos-"))
    expect(count(long.html, "<!--naos:")).toBe(count(short.html, "<!--naos:"))
    expect(hydrationLookups(long.code)).toHaveLength(hydrationLookups(short.code).length)
  })

  it("hydrates the dynamic parts on the server nodes in one tree walk with exact structural equivalence", async () => {
    const { code, html, tagName } = compile(boardSource, "board")
    const { errors, host, root, walks } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    // One TreeWalker pass for all markers; zero querySelector / querySelectorAll walks.
    expect(walks.querySelector).toHaveLength(0)
    expect(walks.all).toHaveLength(0)
    expect(walks.walkers).toHaveLength(1)

    const rows = root.querySelector("ul.rows")!
    const button = root.querySelector("button")!
    const paragraph = root.querySelector("p")!
    const [bound, fixed] = root.querySelectorAll("textarea")
    // The ref points at the server input, so the connected callback marked it.
    expect(root.querySelector("input")!.getAttribute("data-connected")).toBe("true")
    expect(root.querySelector("em")!.textContent).toBe("none")
    expect([...root.querySelectorAll("ol > li")].map((item) => item.textContent)).toEqual([
      "Hi",
      "b",
    ])

    // Hydrated tree matches a fresh client mount structurally: zero wrapper
    // spans and zero leftover comment nodes.
    const fresh = document.createElement(host.localName)
    document.body.append(fresh)
    await tick()
    expect(describeStructure(root)).toEqual(describeStructure(fresh.shadowRoot!))
    expect(rows.outerHTML).toBe(fresh.shadowRoot!.querySelector("ul.rows")!.outerHTML)
    expect(rows.querySelector("[data-naos-node], [data-naos-text]")).toBeNull()

    const freshButton = fresh.shadowRoot!.querySelector("button")!
    for (const [target, trigger] of [
      [host, button],
      [fresh, freshButton],
    ] as const) {
      trigger.click()
      await tick()
      target.setAttribute("label", "Bye")
      await tick()
    }
    // The branch that just opened was prerendered in one and built in the other.
    expect(describeStructure(root)).toEqual(describeStructure(fresh.shadowRoot!))

    // Same server nodes, now updated.
    expect(root.querySelector("ul.rows")).toBe(rows)
    expect(root.querySelector("button")).toBe(button)
    expect(button.textContent).toBe("Clicks 1")
    expect(root.querySelector("strong")!.textContent).toBe("1")
    expect(paragraph.getAttribute("title")).toBe("Bye")
    expect(paragraph.textContent).toBe("Label: Bye")
    expect(bound!.textContent).toBe("Bye")
    expect(fixed!.textContent).toBe("static")
    expect([...root.querySelectorAll("ol > li")].map((item) => item.textContent)).toEqual([
      "Bye",
      "b",
    ])
  })

  it("uses the prerendered content of a closed branch when it first opens", async () => {
    const source = `
      import { Match, Show, Switch, state } from "@naos-ui/core"
      export function Panels() {
        const open = state(false)
        const count = state(0)
        return (
          <div>
            <button class="open" onClick={() => open.set(true)}>open</button>
            <Show when={open()} fallback={<i>closed</i>}>
              <button class="count" onClick={() => count.set(count() + 1)}>{count()}</button>
              <Show when={count() > 0}><b>{count()}</b></Show>
            </Show>
            <Switch>
              <Match when={open()}><p>opened</p></Match>
              <Match><p>waiting</p></Match>
            </Switch>
          </div>
        )
      }
    `
    const { code, html, tagName } = compile(source, "panels")
    const { errors, root } = await hydrate(code, html, tagName)
    const nodes = [...root.querySelectorAll("*")]
    const button = root.querySelector<HTMLElement>(".count")!
    root.querySelector<HTMLElement>(".open")!.click()
    await tick()
    button.click()
    await tick()
    expect(button.textContent).toBe("1")
    expect(root.querySelector("b")!.textContent).toBe("1")
    expect([...root.querySelectorAll("*")]).toEqual(nodes)
    expect(errors).toEqual([])
  })

  it("attaches listeners of a branch after the refs, and builds it when hydration fails", async () => {
    const source = `
      import { Show, on, state } from "@naos-ui/core"
      const check = (element: HTMLElement) => {
        if (element.title === "fail" && element.hasAttribute("data-naos-node")) throw new Error("bad prerender")
      }
      export function Wired({ title = "" }: { title?: string }) {
        const count = state(0)
        let box: HTMLInputElement | null = null
        return (
          <div>
            <input type="checkbox" checked ref={box} />
            <p title={title} ref={(element) => check(element)} />
            <Show when={true}>
              <button onClick={on(() => count.set(count() + 1), { once: !!box?.checked })}>{count()}</button>
            </Show>
          </div>
        )
      }
    `
    const { code, html, tagName } = compile(source, "wired", { mode: "production" })
    for (const title of ["", "fail"]) {
      const page = title ? html.replace("<p ", `<p title="${title}" `) : html
      const { errors, root } = await hydrate(code, page, tagName)
      const button = root.querySelector("button")!
      button.click()
      await tick()
      button.click()
      await tick()
      expect(button.textContent).toBe("1")
      expect(root.querySelectorAll("button")).toHaveLength(1)
      expect(errors).toEqual([])
    }
  })

  it("handles adjacent, empty, mixed, and SVG dynamic text without wrapper elements", async () => {
    const edgeSource = `
      import { state } from "@naos-ui/core"

      export function TextEdges({ first = "", second = "World" }: { first?: string; second?: string } = {}) {
        const count = state(0)
        return (
          <div class="edges">
            <p class="adjacent">{first}{second}</p>
            <p class="empty">{first}</p>
            <p class="mixed">Hello {first} and {second} ({count()})!</p>
            <svg viewBox="0 0 100 20">
              <text x="0" y="10">{second}: {count()}</text>
            </svg>
            <button onClick={() => count.set(count() + 1)}>Bump</button>
          </div>
        )
      }
    `
    const { code, html, tagName } = compile(edgeSource, "text-edges")
    expect(html).not.toContain("data-naos-text")
    expect(html).not.toContain("<tspan")
    expect(html).toContain(
      '<p class="adjacent"><!--naos:text0--><!--/--><!--naos:text1-->World<!--/--></p>',
    )
    expect(html).toContain('<p class="empty"><!--naos:text2--><!--/--></p>')
    expect(html).toContain(
      '<text x="0" y="10"><!--naos:text10-->World<!--/-->: <!--naos:text12-->0<!--/--></text>',
    )

    const { errors, host, root } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])

    // Exact structural equivalence with a fresh client mount before updates.
    const fresh = document.createElement(host.localName)
    document.body.append(fresh)
    await tick()
    expect(describeStructure(root)).toEqual(describeStructure(fresh.shadowRoot!))

    // Adjacent and empty dynamic text nodes exist as independent Text nodes.
    const adjacent = root.querySelector("p.adjacent")!
    const empty = root.querySelector("p.empty")!
    const svgText = root.querySelector("svg text")!
    expect(adjacent.childNodes).toHaveLength(2)
    expect(empty.childNodes).toHaveLength(1)
    expect(empty.firstChild?.nodeType).toBe(3)
    expect(svgText.querySelector("tspan")).toBeNull()

    // Reactive updates mutate those exact text nodes in place.
    host.setAttribute("first", "Hello")
    host.setAttribute("second", "Naos")
    root.querySelector("button")!.click()
    await tick()

    expect(adjacent.textContent).toBe("HelloNaos")
    expect(empty.textContent).toBe("Hello")
    expect(root.querySelector("p.mixed")!.textContent).toBe("Hello Hello and Naos (1)!")
    expect(svgText.textContent).toBe("Naos: 1")
    expect(svgText.querySelector("tspan")).toBeNull()
  })

  it("reports a missing marker for a node or dynamic text read after mount", async () => {
    const { code, html, tagName } = compile(boardSource, "board")
    const brokenNode = html.replace(/<button data-naos-node="node\d+"/, "<button")
    expect(brokenNode).not.toBe(html)
    const nodeResult = await hydrate(code, brokenNode, tagName)
    expect(String(nodeResult.errors[0])).toMatch(
      /Naos hydration mismatch for <.+>: missing \[data-naos-node="node\d+"\]/,
    )

    const brokenText = html.replace(/<!--naos:text\d+-->/, "")
    expect(brokenText).not.toBe(html)
    const textResult = await hydrate(code, brokenText, tagName)
    expect(String(textResult.errors[0])).toMatch(
      /Naos hydration mismatch for <.+>: missing <!--naos:text\d+-->/,
    )

    const brokenEnd = html.replace(/<!--\/-->/, "")
    expect(brokenEnd).not.toBe(html)
    const endResult = await hydrate(code, brokenEnd, tagName)
    expect(String(endResult.errors[0])).toMatch(
      /Naos hydration mismatch for <.+>: expected text for <!--naos:text\d+-->/,
    )
  })

  it("mounts anew after a mismatch in production", async () => {
    const { code, html, tagName } = compile(boardSource, "board")
    const production = code.replace("remount: !(import.meta.env?.DEV ?? true)", "remount: true")
    expect(production).not.toBe(code)
    const broken = html.replace(/<button data-naos-node="node\d+"/, "<button")
    const { errors, root } = await hydrate(production, broken, tagName)
    expect(errors).toEqual([])
    // One fresh tree replaces the prerendered one, and its bindings work.
    expect(root.querySelectorAll("section.board")).toHaveLength(1)
    expect(root.querySelector("[data-naos-node]")).toBeNull()
    const button = root.querySelector("button")!
    expect(button.textContent).toBe("Clicks 0")
    button.click()
    await tick()
    expect(button.textContent).toBe("Clicks 1")
    expect(root.querySelector("input")!.getAttribute("data-connected")).toBe("true")
  })

  it("hydrates prerendered markup with the template backend", async () => {
    const { code, html, tagName } = compile(panelSource, "panel", { domBackend: "template" })
    expect(code).toContain("__naosCreateTemplate`")
    expect(hydrationLookups(code)).toHaveLength(2)
    expect(count(html, "data-naos-node=")).toBe(1)
    expect(count(html, "data-naos-text=")).toBe(0)
    expect(count(html, "<!--naos:text")).toBe(1)

    const { errors, host, root, walks } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    expect(walks.all).toHaveLength(0)
    expect(walks.walkers).toHaveLength(1)

    const fresh = document.createElement(host.localName)
    document.body.append(fresh)
    await tick()
    expect(describeStructure(root)).toEqual(describeStructure(fresh.shadowRoot!))

    const button = root.querySelector("button")!
    button.click()
    await tick()
    expect(root.querySelector("button")).toBe(button)
    expect(button.getAttribute("data-count")).toBe("1")
    expect(button.textContent).toBe("Count: 1")
  })

  it("mounts and hydrates template-backend components with widened tags, forms, and list islands (#453)", async () => {
    const richSource = `
      import { For, Index, formControl, state } from "@naos-ui/core"

      export function RichTemplate({ label = "Items" }: { label?: string } = {}) {
        const rows = state([{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }])
        const tags = state(["one", "two"])
        const value = state("init")
        const control = formControl({ value: () => value() })
        return (
          <form class="shell">
            <label>
              <p><span>{label}</span></p>
              <input value={value()} onInput={(e) => value.set((e.target as HTMLInputElement).value)} />
            </label>
            <a href="/docs">Docs</a>
            <slot name="hint" />
            <x-custom-badge data-label={label}><slot /></x-custom-badge>
            <table>
              <thead><tr><th>Name</th></tr></thead>
              <tbody>
                <For each={rows()}>{(row) => <tr key={row.id}><td>{row.name}</td></tr>}</For>
              </tbody>
            </table>
            <div class="tags">
              <Index each={tags()}>{(tag) => <span class="tag">{tag()}</span>}</Index>
              <span class="tail">end</span>
            </div>
            <button
              type="button"
              class="add"
              onClick={() => {
                rows.set([...rows(), { id: 3, name: "Gamma" }])
                tags.set([...tags(), "three"])
                value.set("updated")
              }}
            >
              Add
            </button>
          </form>
        )
      }
    `
    const { code, html, tagName } = compile(richSource, "rich-template", { domBackend: "template" })
    expect(code).toContain("__naosCreateTemplate`")
    expect(code).toContain("__naosDefineForm(this, {")
    expect(code).toContain("__naosReconcileKeyedList")
    expect(html).not.toContain("data-naos-text")

    const { errors, host, root, walks } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    expect(walks.walkers).toHaveLength(1)

    const fresh = document.createElement(host.localName)
    document.body.append(fresh)
    await tick()
    expect(describeStructure(root)).toEqual(describeStructure(fresh.shadowRoot!))

    // Initial state from both hydrated and freshly mounted trees.
    for (const shadow of [root, fresh.shadowRoot!]) {
      expect([...shadow.querySelectorAll("tbody > tr > td")].map((td) => td.textContent)).toEqual([
        "Alpha",
        "Beta",
      ])
      expect([...shadow.querySelectorAll(".tag")].map((el) => el.textContent)).toEqual([
        "one",
        "two",
      ])
      expect(shadow.querySelector("input")!.value).toBe("init")
      expect(shadow.querySelector("x-custom-badge")!.getAttribute("data-label")).toBe("Items")
    }

    // Reactive updates work on both the hydrated and freshly mounted instances.
    root.querySelector<HTMLButtonElement>("button.add")!.click()
    host.setAttribute("label", "Updated")
    await tick()

    expect([...root.querySelectorAll("tbody > tr > td")].map((td) => td.textContent)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ])
    expect([...root.querySelectorAll(".tag")].map((el) => el.textContent)).toEqual([
      "one",
      "two",
      "three",
    ])
    expect(root.querySelector("input")!.value).toBe("updated")
    expect(root.querySelector("p")!.textContent).toBe("Updated")
    expect(root.querySelector("x-custom-badge")!.getAttribute("data-label")).toBe("Updated")
  })

  it("keeps an authored element that carries data-naos-style (#579)", async () => {
    const { code, html, tagName } = compile(
      `
      export const options = { styles: [":host { display: block; }"] }

      export function MarkedCard({ label = "Marked" }: { label?: string } = {}) {
        return <section data-naos-style="card">{label}</section>
      }
    `,
      "marked-dsd",
    )
    expect(html).toContain("<style data-naos-style>")

    const { errors, root } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    expect(root.querySelector("style")).toBeNull()
    const section = root.querySelector("section")
    expect(section?.getAttribute("data-naos-style")).toBe("card")
    expect(section?.textContent).toBe("Marked")
  })

  it("tags prerendered DSD styles with data-naos-style and removes them after adopting constructable sheets (#536)", async () => {
    const styledSource = `
      import { state } from "@naos-ui/core"

      export const options = {
        styles: [":host { display: block; color: teal; }"],
      }

      export function StyledCard() {
        const count = state(0)
        return (
          <section class="card">
            <style>{".authored { font-weight: bold; }"}</style>
            <button onClick={() => count.set(count() + 1)}>Count: {count()}</button>
          </section>
        )
      }
    `
    const { code, html, tagName } = compile(styledSource, "styled-dsd")
    expect(html).toContain("<style data-naos-style>:host { display: block; color: teal; }</style>")
    expect(html).not.toContain("<style data-naos-style>.authored")

    const { errors, host, root } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    // Constructable stylesheet is adopted and prerendered `<style data-naos-style>` is removed.
    expect(root.adoptedStyleSheets).toHaveLength(1)
    expect(root.querySelectorAll("style[data-naos-style]")).toHaveLength(0)
    // Authored `<style>` inside the JSX tree is preserved.
    expect(root.querySelectorAll("style")).toHaveLength(1)
    expect(root.querySelector("style")!.textContent).toContain(".authored")

    // Mounting a second instance reuses the cached stylesheet array safely in happy-dom.
    const second = document.createElement(host.localName)
    document.body.append(second)
    await tick()
    expect(second.shadowRoot!.adoptedStyleSheets).toHaveLength(1)
    expect(second.shadowRoot!.adoptedStyleSheets[0]).toBe(root.adoptedStyleSheets[0])

    root.querySelector<HTMLButtonElement>("button")!.click()
    await tick()
    expect(root.querySelector("button")!.textContent).toBe("Count: 1")
  })
})
