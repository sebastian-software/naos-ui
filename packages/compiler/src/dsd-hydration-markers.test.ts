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

function compile(source: string, name: string, domBackend?: DomBackend) {
  const filename = join(sourceDirectory, `${name}.wc.tsx`)
  const result = transformComponent({ domBackend, filename, packageJsonPath, source })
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
  const errors: unknown[] = []
  const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
  window.addEventListener("error", onError)
  // A development hydration mismatch throws out of the upgrade in define().
  await import(/* @vite-ignore */ fileUrl(file)).catch((error: unknown) => errors.push(error))
  await tick()
  window.removeEventListener("error", onError)
  const walks = { querySelector: querySelector.mock.calls, all: querySelectorAll.mock.calls }
  querySelector.mockRestore()
  querySelectorAll.mockRestore()
  return { errors, host, root, uniqueTag, walks }
}

const count = (text: string, pattern: string) => text.split(pattern).length - 1

beforeAll(() => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "dsd-hydration-markers-"))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

describe("hydration markers for components with static rows (#452)", () => {
  it("marks and looks up only the nodes read after mount", () => {
    const { code, html } = compile(boardSource, "board")

    // p (title), button (listener), input (ref), the two Show branches, the
    // list container and the bound textarea. The list field reuses its
    // container's.
    expect(count(code, "__naosHydrationElement(markers,")).toBe(7)
    // {label} in the paragraph, {count()} in the button and in <strong>.
    expect(count(code, '__naosHydrationText(markers, "')).toBe(3)
    // The bound textarea's text, through its parent element.
    expect(count(code, "__naosHydrationText(markers, this.#")).toBe(1)
    expect(count(code, "__naosHydrationMarkers(this.#root")).toBe(1)
    // One private field per looked-up node or text, none for the static rows.
    expect(code.match(/^ {2}#(?:node|text)\d+\w*;$/gm)).toHaveLength(12)
    // The static heading text (text0) is created in #mount and never stored.
    expect(code).toContain('document.createTextNode("Static heading")')
    expect(code).not.toContain("#text0")
    expect(code).not.toContain("data !== ")

    // The prerender carries markers for the same nodes and texts only, plus
    // the Show anchor, which keeps its control-flow marker.
    expect(count(html, "data-naos-node=")).toBe(8)
    expect(count(html, 'data-naos-control="show" data-naos-node=')).toBe(1)
    expect(count(html, "data-naos-text=")).toBe(3)
    expect(html).toContain('<li class="row">Row 0 <b>static</b> text</li>')
    expect(html).toContain("<h2>Static heading</h2>")
    expect(html).toContain("<textarea>static</textarea>")
  })

  it("keeps marker and lookup counts independent of the number of static rows", () => {
    const short = compile(boardSource.replace(staticRows, '<li class="row">one</li>'), "board")
    const long = compile(boardSource, "board")
    expect(count(long.html, "data-naos-")).toBe(count(short.html, "data-naos-"))
    expect(count(long.code, "__naosHydration")).toBe(count(short.code, "__naosHydration"))
  })

  it("hydrates the dynamic parts on the server nodes in one tree walk", async () => {
    const { code, html, tagName } = compile(boardSource, "board")
    const { errors, host, root, walks } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    // One querySelectorAll for the markers; no per-node querySelector.
    expect(walks.querySelector).toHaveLength(0)
    expect(walks.all).toHaveLength(1)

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

    button.click()
    await tick()
    host.setAttribute("label", "Bye")
    await tick()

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

    // Static rows hydrate to the same markup a client mount builds.
    const fresh = document.createElement(host.localName)
    document.body.append(fresh)
    await tick()
    expect(rows.outerHTML).toBe(fresh.shadowRoot!.querySelector("ul.rows")!.outerHTML)
    expect(rows.querySelector("[data-naos-node], [data-naos-text]")).toBeNull()
  })

  it("reports a missing marker for a node that is read after mount", async () => {
    const { code, html, tagName } = compile(boardSource, "board")
    const broken = html.replace(/<button data-naos-node="node\d+"/, "<button")
    expect(broken).not.toBe(html)
    const { errors } = await hydrate(code, broken, tagName)
    expect(String(errors[0])).toMatch(
      /Naos hydration mismatch for <.+>: missing \[data-naos-node="node\d+"\]/,
    )
  })

  it("hydrates prerendered markup with the template backend", async () => {
    const { code, html, tagName } = compile(panelSource, "panel", "template")
    expect(code).toContain("__naosCreateTemplate`")
    expect(count(code, "__naosHydrationElement(markers,")).toBe(1)
    expect(count(code, "__naosHydrationText(markers,")).toBe(1)
    expect(count(html, "data-naos-node=")).toBe(1)
    expect(count(html, "data-naos-text=")).toBe(1)

    const { errors, root, walks } = await hydrate(code, html, tagName)
    expect(errors).toEqual([])
    expect(walks.all).toHaveLength(1)
    const button = root.querySelector("button")!
    button.click()
    await tick()
    expect(root.querySelector("button")).toBe(button)
    expect(button.getAttribute("data-count")).toBe("1")
    expect(button.textContent).toBe("Count: 1")
  })
})
