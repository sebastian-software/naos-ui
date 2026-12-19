// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// Parses prerendered Declarative Shadow DOM with parse5, a spec-compliant HTML
// parser, and hydrates the compiled component on top of the parsed tree. The
// server markup has to survive the HTML parsing rules for void, RCDATA,
// raw-text and SVG elements and line up with the client's hydration markers.

type ParsedNode = DefaultTreeAdapterMap["childNode"]
type ParsedParent = DefaultTreeAdapterMap["parentNode"]
type ParsedElement = DefaultTreeAdapterMap["element"]

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")
const SVG_NAMESPACE = "http://www.w3.org/2000/svg"

const source = `
import { type ComponentOptions } from "@naos-ui/core"

export const options = {
  styles: [".card > p { color: red } .card { &:hover { color: blue } } /* </style> */"],
} satisfies ComponentOptions

export function Parsing({ label = "Hi" }: { label?: string } = {}) {
  return (
    <div class="card">
      one<br />two<img src="a.png" alt="" />
      <textarea>{label}</textarea>
      <title>Hello {label}!</title>
      <svg viewBox="0 0 10 10">
        <text x="1" y="5">{label}</text>
        <circle r="1" />
      </svg>
      <p>Write &#123;label&#125; {label}</p>
    </div>
  )
}
`

let directory = ""
let tagName = ""

const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function elements(node: ParsedParent): ParsedElement[] {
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

function textOf(node: ParsedParent): string {
  return node.childNodes
    .map((child) => ("value" in child ? child.value : "childNodes" in child ? textOf(child) : ""))
    .join("")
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

function render(props: Record<string, unknown>) {
  return renderDeclarativeShadowDom({
    filename: join(sourceDirectory, "parsing.wc.tsx"),
    packageJsonPath,
    props,
    source,
  })
}

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "dsd-parsing-"))
  const result = transformComponent({
    filename: join(sourceDirectory, "parsing.wc.tsx"),
    packageJsonPath,
    source,
  })
  tagName = result.tagName
  writeFileSync(
    join(directory, "parsing.gen.js"),
    result.code.replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
  )
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

describe("declarative shadow DOM under HTML parsing rules", () => {
  it("parses into the same tree the client builds", () => {
    const { content } = shadowContent(render({ label: "<b>a & b</b>" }).html)
    const all = elements(content)
    const byTag = (tag: string) => all.filter((element) => element.tagName === tag)

    // Void elements: one <br>, no stray end tags turned into extra elements.
    expect(byTag("br")).toHaveLength(1)
    expect(byTag("img")).toHaveLength(1)

    // <style> keeps raw CSS; the closing tag inside the comment is neutralized.
    const [style] = byTag("style")
    expect(textOf(style!)).toBe(
      ".card > p { color: red } .card { &:hover { color: blue } } /* <\\/style> */",
    )

    // RCDATA holds one plain text node with the decoded value.
    for (const [tag, text] of [
      ["textarea", "<b>a & b</b>"],
      ["title", "Hello <b>a & b</b>!"],
    ] as const) {
      const [element] = byTag(tag)
      expect(element!.childNodes).toHaveLength(1)
      expect(textOf(element!)).toBe(text)
    }

    // SVG text stays inside the <svg>, and so does the following <circle>.
    const [svg] = byTag("svg")
    const svgChildren = svg!.childNodes.filter((node): node is ParsedElement => "tagName" in node)
    expect(svgChildren.map((node) => node.tagName)).toEqual(["text", "circle"])
    expect(svgChildren.every((node) => node.namespaceURI === SVG_NAMESPACE)).toBe(true)
    expect(textOf(svgChildren[0]!)).toBe("<b>a & b</b>")

    // Entity-escaped braces are literal text, never evaluated.
    expect(textOf(byTag("p")[0]!)).toBe("Write {label} <b>a & b</b>")
  })

  it("hydrates the parsed tree without remounting", async () => {
    const { host: parsedHost, content } = shadowContent(render({ label: "Hi" }).html)
    const host = document.createElement(tagName)
    for (const attribute of parsedHost.attrs) host.setAttribute(attribute.name, attribute.value)
    const root = host.attachShadow({ mode: "open" })
    for (const child of content.childNodes) root.append(materialize(child))
    document.body.append(host)

    const textarea = root.querySelector("textarea")!
    const textareaText = textarea.firstChild
    const svgText = root.querySelector("text")!
    const circle = root.querySelector("circle")!

    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
    window.addEventListener("error", onError)
    await import(/* @vite-ignore */ fileUrl(join(directory, "parsing.gen.js")))
    await tick()
    window.removeEventListener("error", onError)
    expect(errors).toEqual([])

    // Hydration adopted the server nodes instead of rebuilding the root.
    expect(root.querySelector("textarea")).toBe(textarea)
    expect(textarea.firstChild).toBe(textareaText)
    expect(root.querySelector("text")).toBe(svgText)

    host.setAttribute("label", "Bye")
    await tick()
    expect(textarea.childNodes).toHaveLength(1)
    expect(textarea.textContent).toBe("Bye")
    expect(root.querySelector("title")!.textContent).toBe("Hello Bye!")
    expect(svgText.textContent).toBe("Bye")
    expect(circle.parentElement?.localName).toBe("svg")
    expect(root.querySelector("p")!.textContent).toBe("Write {label} Bye")

    // A fresh client mount renders the same text.
    const fresh = document.createElement(tagName)
    fresh.setAttribute("label", "Bye")
    document.body.append(fresh)
    await tick()
    expect(fresh.shadowRoot!.querySelector("textarea")!.textContent).toBe("Bye")
    expect(fresh.shadowRoot!.querySelector("p")!.textContent).toBe("Write {label} Bye")
  })
})

describe("raw text in contexts the serializer cannot track precisely", () => {
  const component = (markup: string) => `
export function Probe({ label = "" }: { label?: string } = {}) {
  return ${markup}
}
`
  const renderProbe = (markup: string, label: string) =>
    renderDeclarativeShadowDom({
      filename: join(sourceDirectory, "probe.wc.tsx"),
      packageJsonPath,
      props: { label },
      source: component(markup),
    }).html

  it.each([
    "<math><mi><image><mglyph><style>{label}</style></mglyph></image></mi></math>",
    "<math><mi><p><hr /><mglyph><style>{label}</style></mglyph></p></mi></math>",
    "<table><math><mi><form><mglyph><style>{label}</style></mglyph></form></mi></math></table>",
    "<select><template><textarea>{label}</textarea></template></select>",
  ])("keeps the value as text in %s", (markup) => {
    const { content } = shadowContent(renderProbe(markup, "<b>hello</b><option>x</option>"))
    const all = elements(content)
    const tags = all.map((element) => element.tagName)
    expect(tags).not.toContain("b")
    expect(tags).not.toContain("option")
    expect(all.some((element) => textOf(element).includes("<b>hello</b>"))).toBe(true)
  })

  it.each([
    "<table><svg><desc><col /></desc><title><style>{label}</style></title></svg></table>",
    "<template><tbody /><svg><desc><col /></desc><title><style>{label}</style></title></svg></template>",
    "<select><svg><input /><title><script>{label}</script></title></svg></select>",
    "<select><svg><input /><title><template><style>{label}</style></template></title></svg></select>",
    "<select><svg><textarea><desc><script>{label}</script></desc></textarea></svg></select>",
  ])("cannot close an element the parser reads differently in %s", (markup) => {
    const { content } = shadowContent(
      renderProbe(markup, "</title></textarea><b>hello</b><option>x</option>"),
    )
    const tags = elements(content).map((element) => element.tagName)
    expect(tags).not.toContain("b")
    expect(tags).not.toContain("option")
  })

  it.each([
    "<table><svg><desc><col /></desc><script><desc><style>{label}</style></desc></script></svg></table>",
    "<template><tbody /><svg><desc><col /></desc><script><desc><xmp>{label}</xmp></desc></script></svg></template>",
  ])("cannot swallow the rest of the page in %s", (markup) => {
    const fragment = parseFragment(`${renderProbe(markup, "<!--<script>")}<p id="after">after</p>`)
    const after = fragment.childNodes.find(
      (node): node is ParsedElement => "tagName" in node && node.tagName === "p",
    )
    expect(after && textOf(after)).toBe("after")
  })

  it.each([
    "<select><template><math><template><div /></template></math><style>{label}</style></template></select>",
    "<select><template><col /><style>{label}</style></template></select>",
    // HTML breakout tags make the parser leave the SVG (and a <math> inside it).
    "<math><svg><mi><head><mglyph><desc><style>{label}</style></desc></mglyph></head></mi></svg></math>",
    "<svg><div><select><desc><style>{label}</style></desc></select></div></svg>",
    "<svg><math><div /></math><select><desc><style>{label}</style></desc></select></svg>",
    // Parsers that match these names regardless of namespace when resetting
    // the insertion mode could switch into their mode.
    "<math><mi><head><mglyph><style>{label}</style></mglyph></head></mi></math>",
    "<div><svg><colgroup><desc><template /></desc></colgroup></svg><style>{label}</style></div>",
    "<div><svg><select><desc><template /></desc></select></svg><style>{label}</style></div>",
  ])("rejects %s", (markup) => {
    expect(() => renderProbe(markup, "<option>x</option>")).toThrow()
  })
})

describe("control flow inside SVG", () => {
  const svgSource = `
import { Match, Show, Switch, state } from "@naos-ui/core"

export function Plot({ on = false, label = "" }: { on?: boolean; label?: string } = {}) {
  const pts = state([{ id: 1, x: 2 }, { id: 2, x: 5 }])
  return (
    <div>
      <svg viewBox="0 0 10 10">
        <Show when={on} fallback={<circle r="2" />}><rect width="1" height="1" /></Show>
        {pts().map((p) => <line key={p.id} x1={p.x} y1="0" x2="1" y2="1" />)}
        <Switch><Match when={on}><circle r="1" /></Match><Match><g /></Match></Switch>
        <text x="1" y="5">A<Show when={on}>{label}</Show></text>
        <style>{label}</style>
      </svg>
      <p>{label}</p>
    </div>
  )
}
`
  const filename = join(sourceDirectory, "plot.wc.tsx")
  const renderPlot = (props: Record<string, unknown>) =>
    renderDeclarativeShadowDom({ filename, packageJsonPath, props, source: svgSource }).html

  it("keeps placeholders and bound values inside the SVG as SVG content", () => {
    const label = "</style></svg><b>x</b><option>y</option>"
    const { content } = shadowContent(renderPlot({ on: false, label }))
    const all = elements(content)
    const tags = all.map((element) => element.tagName)
    expect(tags).not.toContain("b")
    expect(tags).not.toContain("option")
    const [svg] = all.filter((element) => element.tagName === "svg")
    const inSvg = elements(svg!)
    expect(inSvg.every((element) => element.namespaceURI === SVG_NAMESPACE)).toBe(true)
    const controls = inSvg.filter((element) =>
      element.attrs.some((attribute) => attribute.name === "data-naos-control"),
    )
    expect(controls.map((element) => element.tagName)).toEqual(["g", "g", "g", "tspan"])
    // The <p> after the SVG is HTML again and holds the value as text.
    const [p] = all.filter((element) => element.tagName === "p")
    expect(p!.namespaceURI).toBe("http://www.w3.org/1999/xhtml")
    expect(textOf(p!)).toBe(label)
    const [style] = inSvg.filter((element) => element.tagName === "style")
    expect(textOf(style!)).toBe(label)
  })

  it("hydrates the parsed SVG placeholders without remounting", async () => {
    const result = transformComponent({ filename, packageJsonPath, source: svgSource })
    writeFileSync(
      join(directory, "plot.gen.js"),
      result.code.replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
    )
    const { host: parsedHost, content } = shadowContent(renderPlot({ on: false, label: "Hi" }))
    const host = document.createElement(result.tagName)
    for (const attribute of parsedHost.attrs) host.setAttribute(attribute.name, attribute.value)
    const root = host.attachShadow({ mode: "open" })
    for (const child of content.childNodes) root.append(materialize(child))
    document.body.append(host)
    const rect = root.querySelector("rect")!

    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
    window.addEventListener("error", onError)
    await import(/* @vite-ignore */ fileUrl(join(directory, "plot.gen.js")))
    await tick()
    window.removeEventListener("error", onError)
    expect(errors).toEqual([])

    expect(root.querySelector("rect")).toBe(rect)
    const branch = rect.parentElement as unknown as SVGElement
    expect(branch.namespaceURI).toBe(SVG_NAMESPACE)
    expect(branch.style.display).toBe("none")
    const lines = [...root.querySelectorAll("line")]
    expect(lines.map((line) => line.getAttribute("x1"))).toEqual(["2", "5"])
    expect(lines.every((line) => line.namespaceURI === SVG_NAMESPACE)).toBe(true)

    host.setAttribute("on", "")
    await tick()
    expect(branch.style.display).toBe("")
    host.setAttribute("label", "Bye")
    await tick()
    expect(root.querySelector("text")!.textContent).toBe("ABye")
    expect(root.querySelector("rect")).toBe(rect)
  })
})
