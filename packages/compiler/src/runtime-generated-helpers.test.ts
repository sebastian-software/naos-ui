// @vitest-environment happy-dom
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { beforeAll, describe, expect, it } from "vitest"

// The runtime helpers that generated code calls instead of spelling the same
// steps out in every component. They run from source, against a real DOM.

type Runtime = typeof import("@naos-ui/runtime/internal")

let runtime: Runtime

beforeAll(async () => {
  const entry = resolve(dirname(fileURLToPath(import.meta.url)), "../../runtime/src/internal.ts")
  runtime = (await import(/* @vite-ignore */ pathToFileURL(entry).href)) as Runtime
})

describe("lifecycle reactions", () => {
  it("are methods like those of a class: writable, not enumerable", () => {
    class Host extends HTMLElement {}
    runtime.setupLifecycle(Host, runtime.connectedMove)
    runtime.defineProps(Host, { attrs: {}, props: {} } as never)
    const names = [
      "connectedCallback",
      "disconnectedCallback",
      "connectedMoveCallback",
      "attributeChangedCallback",
    ]
    for (const name of names) {
      expect(Object.getOwnPropertyDescriptor(Host.prototype, name)).toMatchObject({
        configurable: true,
        enumerable: false,
        writable: true,
      })
    }
  })
})

describe("element builders", () => {
  it("builds nested HTML with one text node per string", () => {
    const { el, text } = runtime
    const bound = text()
    const paragraph = el("p", ["class", "lead", "hidden", ""], "Hi ", bound, "", el("b", 0, "!"))
    expect(paragraph.outerHTML).toBe('<p class="lead" hidden="">Hi <b>!</b></p>')
    // The empty strings are placeholders that bindings fill later.
    expect([...paragraph.childNodes].map((node) => node.nodeType)).toEqual([3, 3, 3, 1])
    expect(paragraph.childNodes[1]).toBe(bound)
    expect(el("br").attributes).toHaveLength(0)
  })

  it("creates SVG and MathML elements in their namespaces", () => {
    const { mathEl, svgEl } = runtime
    const svg = svgEl("svg", ["viewBox", "0 0 1 1"], svgEl("foreignObject"))
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(svg.getAttribute("viewBox")).toBe("0 0 1 1")
    expect(svg.firstElementChild!.localName).toBe("foreignObject")
    expect(mathEl("mi", 0, "x").namespaceURI).toBe("http://www.w3.org/1998/Math/MathML")
  })

  it("builds list row prototypes in the inert document", () => {
    const row = runtime.inertEl("x-row", ["part", "row"], "a")
    expect(row.ownerDocument).not.toBe(document)
    expect(row.ownerDocument.defaultView).toBeNull()
    expect(document.importNode(row, true).getAttribute("part")).toBe("row")
  })

  it("wraps control flow in display: contents", () => {
    const { control, el } = runtime
    const branch = control(0, el("b"))
    const show = control("show", branch)
    expect(show.style.display).toBe("contents")
    expect(show.getAttribute("data-naos-control")).toBe("show")
    expect(branch.hasAttribute("data-naos-control")).toBe(false)
  })
})

describe("builders for elements that must exist before their children", () => {
  it("fills an element and a template's content", () => {
    const { el, fill, fillContent } = runtime
    const card = el("x-card", ["part", "card"])
    expect(fill(card, "a", el("b"), "")).toBe(card)
    expect(card.outerHTML).toBe('<x-card part="card">a<b></b></x-card>')
    expect(card.childNodes).toHaveLength(3)
    const template = el("template") as HTMLTemplateElement
    expect(fillContent(template, el("i"), "x")).toBe(template)
    expect(template.childNodes).toHaveLength(0)
    expect(template.content.childNodes).toHaveLength(2)
  })

  it("creates a child given as a function when its turn comes", () => {
    const { el, fill } = runtime
    const seen: number[] = []
    const parent = el("div")
    const lazy = (tag: string) => () => {
      seen.push(parent.childNodes.length)
      return el(tag)
    }
    fill(parent, lazy("a"), "text", lazy("b"))
    expect(seen).toEqual([0, 2])
    expect(parent.innerHTML).toBe("<a></a>text<b></b>")
  })

  it("sets static namespaced attributes", () => {
    const { setAttrsNS, svgEl } = runtime
    const xlink = "http://www.w3.org/1999/xlink"
    const xml = "http://www.w3.org/XML/1998/namespace"
    const use = setAttrsNS(
      svgEl("use"),
      ...([xlink, "xlink:href", "#a", 0, "id", "i", xml, "xml:lang", "en"] as const),
    )
    expect(use.getAttributeNames()).toEqual(["xlink:href", "id", "xml:lang"])
    expect(use.getAttributeNS(xlink, "href")).toBe("#a")
    expect(use.getAttributeNS(xml, "lang")).toBe("en")
  })
})

describe("binding writers", () => {
  it("maps nullish and false to a removed attribute", () => {
    const { attrValue } = runtime
    expect([null, undefined, false, true, 0, ""].map((value) => attrValue(value))).toEqual([
      null,
      null,
      null,
      "true",
      "0",
      "",
    ])
    // aria-* and data-* keep "false".
    expect(attrValue(false, false)).toBe("false")
  })

  it("maps booleans to the keywords of enumerated attributes only", () => {
    const { attrKeyword } = runtime
    expect(attrKeyword(true, "on", "off")).toBe("on")
    expect(attrKeyword(false, "on", "off")).toBe("off")
    expect(attrKeyword("words", "on", "off")).toBe("words")
    expect(attrKeyword(null, "on", "off")).toBeNull()
  })

  it("writes an attribute only when its DOM value differs", async () => {
    const element = document.createElement("p")
    const records: MutationRecord[] = []
    const observer = new MutationObserver((list) => records.push(...list))
    observer.observe(element, { attributes: true })
    runtime.diffAttr(element, "title", 1)
    runtime.diffAttr(element, "title", "1")
    runtime.diffAttr(element, "lang", null)
    await new Promise((done) => setTimeout(done))
    observer.disconnect()
    expect(element.getAttribute("title")).toBe("1")
    expect(records).toHaveLength(1)
    runtime.diffAttr(element, "title", false)
    expect(element.hasAttribute("title")).toBe(false)
  })

  it("writes boolean attributes and values together with the live property", () => {
    const box = document.createElement("input")
    box.type = "checkbox"
    runtime.setBoolean(box, "checked", 1)
    expect([box.checked, box.hasAttribute("checked")]).toEqual([true, true])
    runtime.setBoolean(box, "checked", undefined)
    expect([box.checked, box.hasAttribute("checked")]).toEqual([false, false])

    const field = document.createElement("input")
    field.value = "typed"
    runtime.setValue(field, 5)
    expect([field.value, field.getAttribute("value")]).toEqual(["5", "5"])
    runtime.setValue(field, null)
    expect([field.value, field.hasAttribute("value")]).toEqual(["", false])
  })

  it("toggles branches through hidden and display", () => {
    const branch = runtime.control()
    runtime.showBranch(branch, false)
    expect([branch.hidden, branch.style.display]).toEqual([true, "none"])
    runtime.showBranch(branch, true)
    expect([branch.hidden, branch.style.display]).toEqual([false, "contents"])

    const group = runtime.svgEl("g") as SVGElement
    runtime.showSvgBranch(group, false)
    expect(group.style.display).toBe("none")
    runtime.showSvgBranch(group, true)
    expect(group.style.display).toBe("")
  })

  it("accepts nullish and iterable list sources", () => {
    const rows = ["a"]
    expect(runtime.listItems(rows)).toBe(rows)
    expect(runtime.listItems(null)).toEqual([])
    expect(runtime.listItems(new Set([1, 2]))).toEqual([1, 2])
  })
})

describe("propsSpec", () => {
  it("derives names, bits and attributes, and takes what differs", () => {
    const { booleanProp, propsSpec, richProp, stringProp } = runtime
    const spec = propsSpec(
      { defaults: { openDelay: "1", heading: "", items: undefined, flag: false } },
      [stringProp, stringProp, richProp, booleanProp],
      { heading: { name: "label", attribute: "label", reflect: true, cMask: 4 } },
    )
    expect(Object.keys(spec.props!)).toEqual(["openDelay", "label", "items", "flag"])
    expect(spec.props!["openDelay"]).toMatchObject({
      attribute: "open-delay",
      bit: 1,
      source: "openDelay",
    })
    expect(spec.props!["label"]).toMatchObject({
      attribute: "label",
      bit: 2,
      cMask: 4,
      reflect: true,
      source: "heading",
    })
    // A rich prop is property-only.
    expect(Object.keys(spec.attrs!)).toEqual(["open-delay", "label", "flag"])
    expect(spec.attrs!["label"]!.prop).toBe("heading")
  })

  it("marks props past the 31 bits by name", () => {
    const { propsSpec, stringProp } = runtime
    const names = Array.from({ length: 33 }, (_, index) => `p${index}`)
    const spec = propsSpec(
      { defaults: Object.fromEntries(names.map((name) => [name, ""])) },
      names.map(() => stringProp),
    )
    expect(spec.props!["p30"]!.bit).toBe(2 ** 30)
    expect(spec.props!["p31"]!.bit).toBe(0)
    expect(spec.props!["p32"]!.bit).toBe(0)
  })

  it("coerces properties and parses attributes per kind", () => {
    const { booleanProp, numberProp, richProp, stringProp } = runtime
    const [toText, parseText] = stringProp(() => "default")
    expect([toText(null), toText(3)]).toEqual(["", "3"])
    expect([parseText!(null), parseText!("")]).toEqual(["default", ""])

    const [toFlag, parseFlag] = booleanProp(() => true)
    expect([toFlag("x"), toFlag(0)]).toEqual([true, false])
    expect([parseFlag!(null), parseFlag!(""), parseFlag!("false")]).toEqual([false, true, false])

    const [toNumber, parseNumber] = numberProp(() => 300)
    expect([toNumber("4"), toNumber("x"), toNumber(0)]).toEqual([4, 300, 0])
    expect([null, "", " ", "x", "0", "7.5"].map((value) => parseNumber!(value))).toEqual([
      300, 300, 300, 300, 0, 7.5,
    ])

    const list = [1]
    const [toRich, parseRich] = richProp(() => undefined)
    expect(toRich(list)).toBe(list)
    expect(parseRich).toBeUndefined()
  })

  it("invalidates only the computed values that read a prop", () => {
    const { propsSpec, stringProp } = runtime
    const spec = propsSpec({ defaults: { used: "", unused: "" } }, [stringProp, stringProp], {
      used: { cMask: 1 },
    })
    // An absent mask would mean all of them.
    expect([spec.props!["used"]!.cMask, spec.props!["unused"]!.cMask]).toEqual([1, 0])
    expect(spec.attrs!["unused"]!.cMask).toBe(0)
  })
})

describe("defineProps and setupLifecycle", () => {
  it("leaves reactions that a class brings itself alone", () => {
    const { defineProps, propsSpec, setupLifecycle, stringProp, connectedMove } = runtime
    const spec = propsSpec({ defaults: { label: "" } }, [stringProp])
    class Plain extends HTMLElement {}
    defineProps(Plain, spec)
    const observed = () => (Plain as { observedAttributes?: string[] }).observedAttributes!
    // A subclass may change the array it reads from `super`.
    expect(observed().splice(0)).toEqual(["label"])
    expect(observed()).toEqual(["label"])
    expect(Plain.prototype).toHaveProperty("attributeChangedCallback")

    class Own extends HTMLElement {
      static get observedAttributes() {
        return ["label", "value"]
      }
      attributeChangedCallback() {}
    }
    const own = Own.prototype.attributeChangedCallback
    defineProps(Own, spec)
    expect(Own.observedAttributes).toEqual(["label", "value"])
    expect(Own.prototype.attributeChangedCallback).toBe(own)

    setupLifecycle(Plain)
    expect(Plain.prototype).toHaveProperty("connectedCallback")
    expect(Plain.prototype).toHaveProperty("disconnectedCallback")
    expect(Plain.prototype).not.toHaveProperty("connectedMoveCallback")
    setupLifecycle(Own, connectedMove)
    expect(Own.prototype).toHaveProperty("connectedMoveCallback")
  })
})

describe("hydrationNodes", () => {
  const prerendered = (html: string) => {
    const root = document.createElement("div")
    root.innerHTML = html
    return root
  }

  it("resolves elements, marked texts and the text of text-only elements", () => {
    const root = prerendered(
      '<textarea data-naos-node="node2">a</textarea><p data-naos-node="node4"><!--naos:text1-->b<!--/--></p>',
    )
    const [area, paragraph, first, second] = runtime.hydrationNodes(
      root,
      "2 4 >0 text1",
      runtime.hydrationChildText,
    )
    expect([area, paragraph]).toEqual([...root.children])
    expect(first).toBe(area!.firstChild)
    expect((second as Text).data).toBe("b")
    expect(paragraph!.childNodes).toHaveLength(1)
  })

  it("notices stale markup in a text-only element before it adopts later texts", () => {
    const html =
      '<span data-naos-node="node1"><!--naos:text1-->old<!--/--></span><p data-naos-node="node2"></p>'
    const root = prerendered(html)
    expect(() => runtime.hydrationNodes(root, "1 >0 text1", runtime.hydrationChildText)).toThrow(
      "hydration mismatch",
    )
    expect(root.innerHTML).toBe(html)
  })
})
