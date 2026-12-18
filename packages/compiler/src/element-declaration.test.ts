import { describe, expect, it } from "vitest"

import { renderNaosElementDeclaration } from "./element-declaration.js"

describe("renderNaosElementDeclaration", () => {
  it("renders typed props, event overloads, and the global tag map", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeCardElement",
      exportName: "AcmeCard",
      tagName: "acme-card",
      props: [
        { propName: "title", attributeName: "title", kind: "string", defaultValue: '""' },
        { propName: "count", attributeName: "count", kind: "number", defaultValue: "0" },
        { propName: "open", attributeName: "open", kind: "boolean", defaultValue: "false" },
        { propName: "items", attributeName: "items", kind: "rich", defaultValue: "undefined" },
      ],
      events: [{ eventName: "card-change", detailType: "{ open: boolean }" }],
    })

    expect(declaration).toContain("declare class AcmeCardElement extends HTMLElement {")
    // The generated JavaScript exports the class only as AcmeCard and default.
    expect(declaration).toContain("export type { AcmeCardElement };")
    expect(declaration).toContain("  title: string;")
    expect(declaration).toContain("  count: number;")
    expect(declaration).toContain("  open: boolean;")
    expect(declaration).toContain("  items: unknown;")
    expect(declaration).toContain("addEventListener<Type extends keyof AcmeCardElementEventMap>")
    expect(declaration).toContain("removeEventListener<Type extends keyof AcmeCardElementEventMap>")
    expect(declaration).toContain(
      'export interface AcmeCardElementEventMap extends Omit<HTMLElementEventMap, "card-change"> {',
    )
    expect(declaration).toContain('"card-change": CustomEvent<{ open: boolean }>;')
    expect(declaration).toContain("export { AcmeCardElement as AcmeCard };")
    expect(declaration).toContain("export default AcmeCardElement;")
    expect(declaration).toContain('"acme-card": AcmeCardElement;')
  })

  it.each([
    ["value", "defaultValue", "string"],
    ["checked", "defaultChecked", "boolean"],
  ])("exposes both accessors for the %s form model", (live, reflected, type) => {
    const declaration = renderNaosElementDeclaration({
      className: "FieldElement",
      tagName: "demo-field",
      formAssociated: true,
      formModel: live,
    })
    for (const name of [live, reflected]) {
      expect(declaration).toContain(`get ${name}(): ${type};`)
      expect(declaration).toContain(`set ${name}(value: ${type});`)
    }
  })

  it("omits event plumbing for components without typed events", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmePlainElement",
      exportName: "AcmePlain",
      tagName: "acme-plain",
      props: [],
      events: [],
    })

    expect(declaration).toContain("declare class AcmePlainElement extends HTMLElement {\n}")
    expect(declaration).not.toContain("addEventListener")
    expect(declaration).not.toContain("EventMap")
  })

  it("falls back to unknown for untyped event details", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmePingElement",
      tagName: "acme-ping",
      events: [{ eventName: "ping" }],
    })

    expect(declaration).toContain('"ping": CustomEvent<unknown>;')
    expect(declaration).not.toContain("export {  as")
  })

  it.each([
    ["{ value: string; items?: string[] }", true],
    ['{ status: "error" | "loaded"; at: Date | null }', true],
    ["Record<string, number>", true],
    ["{ [key: string]: readonly number[] }", true],
    ["Payload", false],
    ["{ item: Item }", false],
    ['import("./types").Payload', false],
    ["T extends string ? A : B", false],
    ["`id-${Suffix}`", false],
    ["数据", false],
    ["{ 值: string }", true],
  ])("keeps the detail type %s only when it is self-contained", (detailType, kept) => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmePingElement",
      tagName: "acme-ping",
      events: [{ eventName: "ping", detailType }],
    })

    expect(declaration).toContain(`"ping": CustomEvent<${kept ? detailType : "unknown"}>;`)
  })

  it("keeps a declared DOM event name from clashing with the DOM's own type", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeTapElement",
      tagName: "acme-tap",
      events: [
        { eventName: "click", detailType: "number" },
        { eventName: "tap", detailType: "number" },
      ],
    })

    expect(declaration).toContain(
      'export interface AcmeTapElementEventMap extends Omit<HTMLElementEventMap, "click" | "tap"> {',
    )
  })

  it("merges repeated event names into one entry", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeTwiceElement",
      tagName: "acme-twice",
      events: [
        { eventName: "change", detailType: "number" },
        { eventName: "change", detailType: "string" },
        { eventName: "done", detailType: "number" },
        { eventName: "done", detailType: "number" },
      ],
    })

    expect(declaration).toContain('"change": CustomEvent<(number) | (string)>;')
    expect(declaration).toContain('"done": CustomEvent<number>;')
    expect(declaration.match(/"change": CustomEvent/g)).toHaveLength(1)
    expect(declaration).toContain('Omit<HTMLElementEventMap, "change" | "done">')
  })

  it("keeps the DOM type for props that collide with HTMLElement members", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeIdElement",
      tagName: "acme-id",
      props: [
        { propName: "id", attributeName: "id", kind: "number", defaultValue: "0" },
        { propName: "title", attributeName: "title", kind: "string", defaultValue: '""' },
        { propName: "hidden", attributeName: "hidden", kind: "rich", defaultValue: "undefined" },
      ],
    })

    expect(declaration).not.toMatch(/^ {2}id:/m)
    expect(declaration).not.toMatch(/^ {2}hidden:/m)
    expect(declaration).toContain("  title: string;")
  })

  it("exports the class by name when the export name matches it", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeSameElement",
      exportName: "AcmeSameElement",
      tagName: "acme-same",
    })

    expect(declaration).toContain("export { AcmeSameElement };")
    expect(declaration).not.toContain("export type { AcmeSameElement };")
  })
})

describe("renderNaosElementDeclaration output", () => {
  // Checking against lib.dom takes a few seconds on a busy machine.
  it("type-checks against its consumers", async () => {
    const ts = (await import("typescript")).default
    const files = new Map<string, string>([
      [
        "/project/card.d.ts",
        renderNaosElementDeclaration({
          className: "AcmeCardElement",
          exportName: "AcmeCard",
          tagName: "acme-card",
          props: [
            { propName: "label", attributeName: "label", kind: "string", defaultValue: '""' },
            { propName: "id", attributeName: "id", kind: "number", defaultValue: "0" },
          ],
          events: [
            { eventName: "click", detailType: "number" },
            { eventName: "click", detailType: "string" },
            { eventName: "named", detailType: "数据" },
            { eventName: "pick", detailType: "Payload" },
            { eventName: "move", detailType: "{ x: number; y: number }" },
          ],
        }),
      ],
      [
        "/project/consumer.ts",
        [
          'import type { AcmeCardElement } from "./card.js"',
          'import { AcmeCard } from "./card.js"',
          'const card: AcmeCardElement = document.createElement("acme-card")',
          "const label: string = card.label",
          'card.addEventListener("click", (event) => { const detail: number | string = event.detail })',
          'card.addEventListener("move", (event) => { const x: number = event.detail.x })',
          "const created = new AcmeCard()",
          "export { created, label }",
        ].join("\n"),
      ],
    ])
    const options = {
      lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: false,
      strict: true,
      types: [],
    }
    const host = ts.createCompilerHost(options)
    const { directoryExists, fileExists, getSourceFile, readFile } = host
    host.directoryExists = (name) =>
      name === "/project" || (directoryExists?.call(host, name) ?? false)
    host.fileExists = (name) => files.has(name) || fileExists.call(host, name)
    host.readFile = (name) => files.get(name) ?? readFile.call(host, name)
    host.getSourceFile = (name, languageVersion, ...rest) => {
      const text = files.get(name)
      return text === undefined
        ? getSourceFile.call(host, name, languageVersion, ...rest)
        : ts.createSourceFile(name, text, languageVersion)
    }
    const program = ts.createProgram(["/project/consumer.ts"], options, host)
    const messages = ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"))

    expect(messages).toEqual([])
  }, 60_000)

  it("does not offer the class name as a runtime export", async () => {
    const ts = (await import("typescript")).default
    const declaration = renderNaosElementDeclaration({
      className: "AcmeCardElement",
      exportName: "AcmeCard",
      tagName: "acme-card",
    })
    const source = ts.createSourceFile("card.d.ts", declaration, ts.ScriptTarget.Latest)
    const valueExports = source.statements.flatMap((statement) => {
      if (ts.isClassDeclaration(statement)) {
        const exported = ts
          .getModifiers(statement)
          ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
        return exported && statement.name ? [statement.name.text] : []
      }
      if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) return []
      return statement.exportClause && ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map((element) => element.name.text)
        : []
    })

    expect(valueExports).toEqual(["AcmeCard"])
  })
})
