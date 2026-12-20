// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"

import { canonicalLocale, fillText, hostLocale } from "./internal/behavior/i18n.js"
import { bindOptions } from "./internal/ui-sdk/options.js"

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe("primitive locale helpers (#307)", () => {
  it("reads the nearest lang across shadow roots", () => {
    const outer = document.createElement("div")
    outer.lang = "de-DE"
    const host = document.createElement("div")
    outer.append(host)
    document.body.append(outer)
    const inner = document.createElement("span")
    host.attachShadow({ mode: "open" }).append(inner)
    expect(hostLocale(inner)).toBe("de-DE")
  })

  it("falls back to en-US without a valid lang or a navigator", () => {
    const element = document.createElement("div")
    element.lang = "not a tag!"
    document.body.append(element)
    vi.stubGlobal("navigator", undefined)
    expect(hostLocale(element)).toBe("en-US")
  })

  it("canonicalizes or drops locale tags", () => {
    expect(canonicalLocale("de_de")).toBe("de-DE")
    expect(canonicalLocale(" ")).toBeUndefined()
    expect(canonicalLocale("not a tag!")).toBeUndefined()
  })

  it("keeps $ patterns in a filled value literal", () => {
    expect(fillText("Remove {file}", "$&.txt")).toBe("Remove $&.txt")
  })
})

describe("option list status text (#307)", () => {
  it("shows the i18n loading text from the first render", () => {
    const element = document.createElement("div")
    const root = element.attachShadow({ mode: "open" })
    root.innerHTML = `<span part="label">Obst</span><div part="content" role="listbox"></div>`
    document.body.append(element)
    const binding = bindOptions({
      element,
      root,
      kind: "listbox",
      value: [],
      items: [{ value: "a", label: "Apfel" }],
      loading: true,
      i18n: { loading: "Lädt …" },
      onValue: () => {},
    })
    expect(root.querySelector("[part~='status']")?.textContent).toBe("Lädt …")
    binding.destroy()
  })
})
