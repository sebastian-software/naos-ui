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
})
