import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { configureTemplateHtmlPolicy, createTemplate, verifyTemplateHtml } from "./template.js"

type FakeTemplate = { innerHTML: unknown }

describe("template HTML", () => {
  let created: FakeTemplate[]

  beforeEach(() => {
    created = []
    vi.stubGlobal("document", {
      createElement: () => {
        const template: FakeTemplate = { innerHTML: "" }
        created.push(template)
        return template
      },
    })
  })

  afterEach(() => {
    configureTemplateHtmlPolicy(undefined)
    vi.unstubAllGlobals()
  })

  it("accepts a tagged template literal without substitutions", () => {
    const template = createTemplate`<p class="note">Note</p>`
    expect((template as unknown as FakeTemplate).innerHTML).toBe('<p class="note">Note</p>')
  })

  it("rejects strings, substitutions and arrays built from data", () => {
    const untrusted = "<img src=x onerror=alert(1)>"
    const unsafe = createTemplate as unknown as (value: unknown, ...rest: unknown[]) => unknown
    const forged = Object.assign([untrusted], { raw: [untrusted] })
    const frozenForged = Object.freeze(
      Object.assign([untrusted], { raw: Object.freeze([untrusted]) }),
    )

    expect(() => unsafe(untrusted)).toThrow(TypeError)
    expect(() => unsafe`<p>${untrusted}</p>`).toThrow(TypeError)
    expect(() => unsafe(forged)).toThrow(TypeError)
    expect(() => unsafe(frozenForged)).toThrow(TypeError)
    expect(() => unsafe([untrusted])).toThrow(TypeError)
    expect(created.every((template) => template.innerHTML === "")).toBe(true)
  })

  it("lets a verifying policy convert only the HTML Naos is initializing", () => {
    const createHTML = vi.fn(verifyTemplateHtml)
    const policy = { createHTML }
    configureTemplateHtmlPolicy(policy)

    const template = createTemplate`<p>Note</p>`
    expect((template as unknown as FakeTemplate).innerHTML).toBe("<p>Note</p>")
    expect(createHTML).toHaveBeenCalledWith("<p>Note</p>")

    // The same policy is useless to other code: outside createTemplate() it
    // throws for any input, also for HTML Naos initialized before.
    expect(() => policy.createHTML("<img src=x onerror=alert(1)>")).toThrow(TypeError)
    expect(() => policy.createHTML("<p>Note</p>")).toThrow(TypeError)
  })

  it("rejects other HTML passed to the verifier during initialization", () => {
    configureTemplateHtmlPolicy({
      createHTML: () => verifyTemplateHtml("<img src=x onerror=alert(1)>"),
    })
    expect(() => createTemplate`<p>Note</p>`).toThrow(/could not initialize a template/)
    // A failed initialization does not leave the verifier open.
    expect(() => verifyTemplateHtml("<p>Note</p>")).toThrow(TypeError)
  })

  it("normalizes comment hole placeholders to Text nodes once without merging adjacent holes (#536)", () => {
    type MiniNode = {
      nodeType: number
      data?: string
      parentNode: MiniNode | null
      childNodes: MiniNode[]
      firstChild: MiniNode | null
      nextSibling: MiniNode | null
      replaceWith(next: MiniNode): void
      cloneNode(deep?: boolean): MiniNode
    }
    const relink = (parent: MiniNode) => {
      for (let i = 0; i < parent.childNodes.length; i += 1) {
        const child = parent.childNodes[i]!
        child.parentNode = parent
        child.nextSibling = parent.childNodes[i + 1] ?? null
      }
      parent.firstChild = parent.childNodes[0] ?? null
    }
    const makeNode = (nodeType: number, data?: string, children: MiniNode[] = []): MiniNode => {
      const node: MiniNode = {
        nodeType,
        data,
        parentNode: null,
        childNodes: [...children],
        firstChild: null,
        nextSibling: null,
        replaceWith(next: MiniNode) {
          const parent = this.parentNode!
          parent.childNodes[parent.childNodes.indexOf(this)] = next
          relink(parent)
        },
        cloneNode(deep?: boolean) {
          return makeNode(
            this.nodeType,
            this.data,
            deep ? this.childNodes.map((child) => child.cloneNode(true)) : [],
          )
        },
      }
      relink(node)
      return node
    }

    let textNodesCreated = 0
    vi.stubGlobal("document", {
      createTextNode: (text: string) => {
        textNodesCreated += 1
        return makeNode(3, text)
      },
      createElement: () => {
        const content = Object.assign(makeNode(11), {
          ownerDocument: {
            createTreeWalker: (root: MiniNode, whatToShow: number) => {
              expect(whatToShow).toBe(128)
              const comments = (node: MiniNode): MiniNode[] =>
                node.nodeType === 8 ? [node] : node.childNodes.flatMap(comments)
              const found = comments(root)
              return { nextNode: () => found.shift() ?? null }
            },
          },
        })
        return {
          content,
          set innerHTML(html: string) {
            // Build `<div>prefix<!--naos-hole--><!--naos-hole--><span><!--naos-hole--></span></div>`
            expect(html).toContain("<!--naos-hole-->")
            const span = makeNode(1, undefined, [makeNode(8, "naos-hole")])
            const div = makeNode(1, undefined, [
              makeNode(3, "prefix"),
              makeNode(8, "naos-hole"),
              makeNode(8, "naos-hole"),
              span,
            ])
            content.childNodes = [div]
            relink(content)
          },
        }
      },
    })

    const tpl = createTemplate`<div>prefix<!--naos-hole--><!--naos-hole--><span><!--naos-hole--></span></div>`
    // Replaced once on template creation: 3 comment placeholders -> 3 Text nodes.
    expect(textNodesCreated).toBe(3)

    // Adjacent text holes remain distinct Text nodes across repeated clones with 0 extra createTextNode calls.
    const cloneA = tpl.content.cloneNode(true)
    const cloneB = tpl.content.cloneNode(true)
    expect(textNodesCreated).toBe(3)

    const divA = cloneA.firstChild!
    const divB = cloneB.firstChild!
    const staticTextA = divA.firstChild as Text
    const hole1A = staticTextA.nextSibling as Text
    const hole2A = hole1A.nextSibling as Text
    const spanA = hole2A.nextSibling as Element
    const hole3A = spanA.firstChild as Text

    expect(staticTextA.nodeType).toBe(3)
    expect(hole1A.nodeType).toBe(3)
    expect(hole2A.nodeType).toBe(3)
    expect(hole3A.nodeType).toBe(3)
    expect(hole1A).not.toBe(hole2A)

    hole1A.data = "A1"
    hole2A.data = "A2"
    hole3A.data = "A3"

    const hole1B = divB.firstChild!.nextSibling as Text
    expect(hole1B).not.toBe(hole1A)
    expect(hole1B.data).toBe("")
  })
})
