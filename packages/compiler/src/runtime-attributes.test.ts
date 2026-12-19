// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// Compiles a real component and runs it against the runtime source: bound
// enumerated attributes (#324), namespaced attribute names (#234), and
// prerendered style objects and string concatenation (#235, #327) that must
// match what the client writes, and namespaced SVG attributes (#508).

type ParsedNode = DefaultTreeAdapterMap["childNode"]
type ParsedElement = DefaultTreeAdapterMap["element"]

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const filename = join(sourceDirectory, "attrs.wc.tsx")

const source = `
import { state } from "@naos-ui/core"

export function Attrs({ label = "Ada" }: { label?: string } = {}) {
  const on = state(false)
  const href = state<string | null>("#a")
  const width = state("10px")
  const rows = state([{ id: 1, check: false }])
  const extra = state<Record<string, unknown>>({ spellcheck: false, translate: false, title: false })
  return (
    <div>
      <textarea
        class="field"
        spellcheck={on()}
        draggable={on()}
        contenteditable={on()}
        translate={on()}
        autocorrect={on()}
        writingsuggestions={on()}
        title={on()}
      ></textarea>
      <p
        class="concat"
        title={"Hi " + label + "!"}
        data-tag={'a' + 'b'}
        style={{ width: width(), marginTop: width(), "--gap": width(), color: label }}
      >{"Total: " + label + " items"}</p>
      <svg><use class="use" xlink:href={href()} xml:lang={label} xlink:title="icon" /></svg>
      <ul>{rows().map((row) => <li key={row.id} spellcheck={row.check}>{row.id}</li>)}</ul>
      <span class="spread" {...extra()}></span>
      <button class="toggle" onClick={() => on.set(!on())}>toggle</button>
      <button class="relink" onClick={() => href.set(href() === "#a" ? "#b" : null)}>relink</button>
    </div>
  )
}
`

let directory = ""
let tagName = ""

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function render(label: string) {
  return renderDeclarativeShadowDom({ filename, packageJsonPath, props: { label }, source }).html
}

function elements(node: DefaultTreeAdapterMap["parentNode"]): ParsedElement[] {
  const found: ParsedElement[] = []
  for (const child of node.childNodes) {
    if (!("tagName" in child)) continue
    found.push(child, ...elements(child))
    if ("content" in child) found.push(...elements(child.content))
  }
  return found
}

function shadowContent(html: string) {
  const fragment = parseFragment(html)
  const host = fragment.childNodes.find((node): node is ParsedElement => "tagName" in node)!
  const template = host.childNodes.find(
    (node): node is DefaultTreeAdapterMap["template"] =>
      "tagName" in node && node.tagName === "template",
  )!
  return { host, content: template.content }
}

function attribute(element: ParsedElement | undefined, name: string) {
  return element?.attrs.find((entry) => entry.name === name)?.value ?? null
}

function byClass(content: DefaultTreeAdapterMap["parentNode"], className: string) {
  return elements(content).find((element) => attribute(element, "class") === className)
}

/** Builds the parse5 tree as live DOM, the way a browser would after parsing. */
function materialize(node: ParsedNode): Node {
  if (node.nodeName === "#text") return document.createTextNode((node as { value: string }).value)
  if (node.nodeName === "#comment") return document.createComment((node as { data: string }).data)
  const element = node as ParsedElement
  const created = document.createElementNS(element.namespaceURI, element.tagName)
  for (const entry of element.attrs) {
    const name = entry.prefix ? `${entry.prefix}:${entry.name}` : entry.name
    if (entry.namespace) created.setAttributeNS(entry.namespace, name, entry.value)
    else created.setAttribute(name, entry.value)
  }
  for (const child of element.childNodes) created.append(materialize(child))
  return created
}

beforeAll(async () => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated module goes to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-attributes-"))
  const result = transformComponent({ filename, packageJsonPath, source })
  tagName = result.tagName
  writeFileSync(
    join(directory, "attrs.gen.js"),
    result.code.replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
  )
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

beforeEach(() => {
  document.body.replaceChildren()
})

const OFF = {
  spellcheck: "false",
  draggable: "false",
  contenteditable: "false",
  translate: "no",
  autocorrect: "off",
  writingsuggestions: "false",
}
const ON = {
  spellcheck: "true",
  draggable: "true",
  contenteditable: "true",
  translate: "yes",
  autocorrect: "on",
  writingsuggestions: "true",
}

describe("prerendered attribute values", () => {
  it("evaluates concatenation and style objects the way the client writes them", () => {
    const { content } = shadowContent(render("Ada"))
    const field = byClass(content, "field")
    for (const [name, value] of Object.entries(OFF)) expect(attribute(field, name)).toBe(value)
    expect(attribute(field, "title")).toBeNull()

    const concat = byClass(content, "concat")!
    expect(attribute(concat, "title")).toBe("Hi Ada!")
    expect(attribute(concat, "data-tag")).toBe("ab")
    expect(attribute(concat, "style")).toBe(
      "width: 10px; margin-top: 10px; --gap: 10px; color: Ada",
    )
    const text = elements(concat)
      .flatMap((element) => element.childNodes)
      .map((node) => ("value" in node ? node.value : ""))
      .join("")
    expect(text).toBe("Total: Ada items")
  })

  it.each([
    `"><b>x</b>`,
    "red; background: url(https://example.com/x)",
    "red /* comment",
    "url(https://example.com/x",
    'red" onclick="alert(1)',
    "red !important",
    "</p><b>x</b>",
  ])("keeps a bound value inert: %s", (label) => {
    const { content } = shadowContent(render(label))
    const all = elements(content)
    expect(all.map((element) => element.tagName)).not.toContain("b")
    const concat = byClass(content, "concat")!
    expect(concat.attrs.map((entry) => entry.name).sort()).toEqual([
      "class",
      "data-naos-node",
      "data-tag",
      "style",
      "title",
    ])
    // The value cannot add declarations or comments; it stays in the title as text.
    const style = attribute(concat, "style")!
    expect(style.startsWith("width: 10px; margin-top: 10px; --gap: 10px")).toBe(true)
    for (const fragment of ["background", "/*", "!important", "url("]) {
      expect(style).not.toContain(fragment)
    }
    expect(attribute(concat, "title")).toBe(`Hi ${label}!`)
  })

  // Runs before any test defines the element, so the host keeps its parsed
  // shadow root and hydrates it.
  it("hydrates the prerendered attributes without changing them", async () => {
    const { host: parsedHost, content } = shadowContent(render("Ada"))
    const host = document.createElement(tagName)
    for (const entry of parsedHost.attrs) host.setAttribute(entry.name, entry.value)
    const root = host.attachShadow({ mode: "open" })
    for (const child of content.childNodes) root.append(materialize(child))
    const field = root.querySelector("textarea")!
    const concat = root.querySelector<HTMLElement>(".concat")!
    const serverField = Object.fromEntries(Object.keys(OFF).map((n) => [n, field.getAttribute(n)]))
    const serverTitle = concat.getAttribute("title")

    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
    window.addEventListener("error", onError)
    document.body.append(host)
    await import(/* @vite-ignore */ fileUrl(join(directory, "attrs.gen.js")))
    await tick()
    window.removeEventListener("error", onError)
    expect(errors).toEqual([])

    // Hydration adopted the server nodes, and their values already matched.
    expect(root.querySelector("textarea")).toBe(field)
    expect(Object.fromEntries(Object.keys(OFF).map((n) => [n, field.getAttribute(n)]))).toEqual(
      serverField,
    )
    expect(concat.getAttribute("title")).toBe(serverTitle)
    expect(concat.style.width).toBe("10px")
    expect(concat.style.marginTop).toBe("10px")
    expect(concat.textContent).toBe("Total: Ada items")

    // The hydrated SVG node keeps its parsed namespaced attribute, and an
    // update replaces that attribute instead of adding a second one (#508).
    const use = root.querySelector(".use")!
    expect(use.getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#a")
    root.querySelector<HTMLButtonElement>(".relink")!.click()
    await tick()
    expect(use.getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#b")
    expect([...use.attributes].filter((entry) => entry.localName === "href")).toHaveLength(1)
  })
})

describe("bound attributes on the client", () => {
  it("writes enumerated keywords for booleans instead of removing the attribute", async () => {
    // Importing the module also proves `xlink:href` compiles to valid JavaScript.
    await import(/* @vite-ignore */ fileUrl(join(directory, "attrs.gen.js")))
    const host = document.createElement(tagName)
    document.body.append(host)
    await tick()
    const root = host.shadowRoot!
    const field = root.querySelector("textarea")!
    for (const [name, value] of Object.entries(OFF)) expect(field.getAttribute(name)).toBe(value)
    // A plain attribute keeps the boolean semantics.
    expect(field.hasAttribute("title")).toBe(false)

    root.querySelector<HTMLButtonElement>(".toggle")!.click()
    await tick()
    for (const [name, value] of Object.entries(ON)) expect(field.getAttribute(name)).toBe(value)
    expect(field.getAttribute("title")).toBe("true")

    // Keyed list rows and spreads follow the same rule.
    expect(root.querySelector("li")!.getAttribute("spellcheck")).toBe("false")
    const spread = root.querySelector(".spread")!
    expect(spread.getAttribute("spellcheck")).toBe("false")
    expect(spread.getAttribute("translate")).toBe("no")
    expect(spread.hasAttribute("title")).toBe(false)

    expect(root.querySelector(".use")!.getAttribute("xlink:href")).toBe("#a")
    expect(root.querySelector(".use")!.getAttribute("xml:lang")).toBe("Ada")
  })
})

describe("namespaced attributes on client-built SVG", () => {
  const XLINK = "http://www.w3.org/1999/xlink"
  const XML = "http://www.w3.org/XML/1998/namespace"

  it("writes xlink:* and xml:* in their namespaces on first render and updates", async () => {
    await import(/* @vite-ignore */ fileUrl(join(directory, "attrs.gen.js")))
    const host = document.createElement(tagName)
    document.body.append(host)
    await tick()
    const root = host.shadowRoot!
    const use = root.querySelector(".use")!

    // The HTML parser gives these attributes their namespaces, so the client
    // must too (#508).
    expect(use.getAttributeNS(XLINK, "href")).toBe("#a")
    expect(use.getAttributeNS(XLINK, "title")).toBe("icon")
    expect(use.getAttributeNS(XML, "lang")).toBe("Ada")
    expect(use.getAttributeNode("xlink:href")!.namespaceURI).toBe(XLINK)
    expect(use.getAttributeNode("xlink:href")!.prefix).toBe("xlink")

    root.querySelector<HTMLButtonElement>(".relink")!.click()
    await tick()
    expect(use.getAttributeNS(XLINK, "href")).toBe("#b")
    expect([...use.attributes].filter((entry) => entry.localName === "href")).toHaveLength(1)

    root.querySelector<HTMLButtonElement>(".relink")!.click()
    await tick()
    expect(use.hasAttributeNS(XLINK, "href")).toBe(false)
    expect(use.hasAttribute("xlink:href")).toBe(false)
  })
})
