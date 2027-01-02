import { describe, expect, it } from "vitest"

import { renderNaosElementDeclaration } from "./element-declaration.js"
import { HTML_ELEMENT_MEMBER_PRIMITIVES } from "./html-element-members.js"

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

  it("leaves the tag map to whoever registers an element with `define: false`", () => {
    const component = { className: "AcmeCardElement", exportName: "AcmeCard", tagName: "acme-card" }
    const registered = renderNaosElementDeclaration({ ...component, define: true })
    const unregistered = renderNaosElementDeclaration({ ...component, define: false })

    expect(registered).toBe(renderNaosElementDeclaration(component))
    expect(unregistered).not.toContain("declare global")
    expect(unregistered).toBe(registered.slice(0, registered.indexOf("\ndeclare global")))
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

  it("types props that conflict with HTMLElement members as never", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeIdElement",
      tagName: "acme-id",
      props: [
        { propName: "id", attributeName: "id", kind: "number", defaultValue: "0" },
        { propName: "style", attributeName: "style", kind: "string", defaultValue: '""' },
        { propName: "title", attributeName: "title", kind: "string", defaultValue: '""' },
        { propName: "hidden", attributeName: "hidden", kind: "boolean", defaultValue: "false" },
      ],
    })

    expect(declaration).toContain("  id: never;")
    expect(declaration).toContain("  style: never;")
    expect(declaration).toContain("  title: string;")
    expect(declaration).toContain("  hidden: boolean;")
  })

  it("lists HTMLElement's members as the installed lib.dom declares them", async () => {
    const { API, SymbolFlags } = await import("typescript/sync")
    const { createFileSystemWithLib } = await import("typescript/fs")
    const probe = "/probe.ts"
    const api = new API()
    try {
      const snapshot = api.createSnapshot({
        fileSystem: createFileSystemWithLib([[probe, "export {}\n"]]),
        createPrograms: [
          {
            rootFiles: [probe],
            compilerOptions: { lib: ["lib.es2023.d.ts", "lib.dom.d.ts"], noEmit: true, types: [] },
          },
        ],
      })
      const checker = snapshot.operation.createdPrograms[0].getProject().checker
      const symbol = checker.resolveName("HTMLElement", SymbolFlags.Type)
      if (!symbol) throw new Error("lib.dom has no HTMLElement")
      const members = Object.fromEntries(
        checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol)).map((member) => {
          const type =
            member.flags & SymbolFlags.Method
              ? []
              : checker.typeToString(checker.getTypeOfSymbol(member)).split(" | ")
          const kinds = ["boolean", "number", "string"].filter((kind) => type.includes(kind))
          return [member.name, kinds.join(" ")]
        }),
      )

      expect(HTML_ELEMENT_MEMBER_PRIMITIVES).toEqual(members)
    } finally {
      api.close()
    }
  }, 60_000)

  it("matches the compiler's own HTMLElement member table", async () => {
    const { readFile } = await import("node:fs/promises")
    const rust = await readFile(
      new URL("../../../crates/naos-core/src/dom_members.rs", import.meta.url),
      "utf8",
    )
    const flags: Record<string, string> = { BOOLEAN: "boolean", NUMBER: "number", STRING: "string" }
    const rustMembers = Object.fromEntries(
      [...rust.matchAll(/^ {4}\("([^"]+)", ([A-Z |]+)\),$/gm)].map(([, name, kinds]) => [
        name,
        (kinds ?? "")
          .split(" | ")
          .flatMap((kind) => flags[kind] ?? [])
          .join(" "),
      ]),
    )

    expect(rustMembers).toEqual(HTML_ELEMENT_MEMBER_PRIMITIVES)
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

  it("emits preamble declarations and concrete prop type overrides", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeListElement",
      exportName: "AcmeList",
      tagName: "acme-list",
      preamble: "type AcmeItem = { readonly value: string; readonly label: string }",
      props: [
        { propName: "items", attributeName: "items", kind: "rich", defaultValue: "undefined" },
        { propName: "label", attributeName: "label", kind: "string", defaultValue: '""' },
      ],
      propTypes: {
        items: "readonly AcmeItem[] | undefined",
      },
    })

    expect(declaration).toContain(
      "type AcmeItem = { readonly value: string; readonly label: string }\n\ndeclare class AcmeListElement",
    )
    expect(declaration).toContain("  items: readonly AcmeItem[] | undefined;")
    expect(declaration).toContain("  label: string;")
  })

  it("keeps the plain type of props that HTMLElement declares too", () => {
    const declaration = renderNaosElementDeclaration({
      className: "AcmeNoteElement",
      tagName: "acme-note",
      props: [
        { propName: "title", attributeName: "title", kind: "string", defaultValue: '""' },
        { propName: "tone", attributeName: "tone", kind: "string", defaultValue: '"calm"' },
      ],
      propTypes: { title: 'NoteProps["title"]', tone: 'NoteProps["tone"]' },
    })

    expect(declaration).toContain("  title: string;")
    expect(declaration).toContain('  tone: NoteProps["tone"];')
  })
})

describe("renderNaosElementDeclaration output", () => {
  // Checking against lib.dom takes a few seconds on a busy machine.
  it("type-checks against its consumers", async () => {
    const { API, ModuleKind, ModuleResolutionKind, flattenDiagnosticMessage } =
      await import("typescript/sync")
    const { createFileSystemWithLib } = await import("typescript/fs")
    const files: Array<[string, string]> = [
      [
        "/project/card.d.ts",
        renderNaosElementDeclaration({
          className: "AcmeCardElement",
          exportName: "AcmeCard",
          tagName: "acme-card",
          props: [
            { propName: "label", attributeName: "label", kind: "string", defaultValue: '""' },
            { propName: "id", attributeName: "id", kind: "number", defaultValue: "0" },
            { propName: "style", attributeName: "style", kind: "string", defaultValue: '""' },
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
        "/project/field.d.ts",
        renderNaosElementDeclaration({
          className: "AcmeFieldElement",
          define: false,
          exportName: "AcmeField",
          tagName: "acme-field",
          props: [
            { propName: "label", attributeName: "label", kind: "string", defaultValue: '""' },
          ],
        }),
      ],
      [
        // A library registers its subclass under the component's own tag.
        "/project/fancy-field.ts",
        [
          'import { AcmeField } from "./field.js"',
          "export class FancyField extends AcmeField {",
          "  clear(): void {",
          '    this.label = ""',
          "  }",
          "}",
          'customElements.define("acme-field", FancyField)',
          "declare global {",
          "  interface HTMLElementTagNameMap {",
          '    "acme-field": FancyField',
          "  }",
          "}",
        ].join("\n"),
      ],
      [
        "/project/consumer.ts",
        [
          'import "./fancy-field.js"',
          'document.createElement("acme-field").clear()',
          'import type { AcmeCardElement } from "./card.js"',
          'import { AcmeCard } from "./card.js"',
          'const card: AcmeCardElement = document.createElement("acme-card")',
          "const label: string = card.label",
          "// @ts-expect-error the numeric id prop conflicts with HTMLElement.id",
          "card.id.toUpperCase()",
          'card.addEventListener("click", (event) => { const detail: number | string = event.detail })',
          'card.addEventListener("move", (event) => { const x: number = event.detail.x })',
          "const created = new AcmeCard()",
          "export { created, label }",
        ].join("\n"),
      ],
    ]
    const api = new API()
    try {
      const snapshot = api.createSnapshot({
        fileSystem: createFileSystemWithLib(files),
        createPrograms: [
          {
            rootFiles: ["/project/consumer.ts"],
            compilerOptions: {
              lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
              module: ModuleKind.ESNext,
              moduleResolution: ModuleResolutionKind.Bundler,
              noEmit: true,
              skipLibCheck: false,
              strict: true,
              types: [],
            },
          },
        ],
      })
      const program = snapshot.operation.createdPrograms[0]
      const diagnostics = [
        ...program.getProgramDiagnostics(),
        ...program.getSyntacticDiagnostics(),
        ...program.getBindDiagnostics(),
        ...program.getSemanticDiagnostics(),
        ...program.getGlobalDiagnostics(),
      ]
      const messages = diagnostics.map((diagnostic) => flattenDiagnosticMessage(diagnostic, "\n"))

      expect(messages).toEqual([])
    } finally {
      api.close()
    }
  }, 60_000)

  it("does not offer the class name as a runtime export", async () => {
    const { API } = await import("typescript/sync")
    const { SyntaxKind, isClassDeclaration, isExportDeclaration, isNamedExports } =
      await import("typescript/ast")
    const declaration = renderNaosElementDeclaration({
      className: "AcmeCardElement",
      exportName: "AcmeCard",
      tagName: "acme-card",
    })
    const api = new API()
    try {
      const retained = api.createSourceFile("/card.d.ts", declaration)
      const source = retained.sourceFile
      const valueExports = source.statements.flatMap((statement) => {
        if (isClassDeclaration(statement)) {
          const exported = statement
            .getModifiers()
            ?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword)
          return exported && statement.name ? [statement.name.text] : []
        }
        if (!isExportDeclaration(statement) || statement.isTypeOnly) return []
        return statement.exportClause && isNamedExports(statement.exportClause)
          ? statement.exportClause.elements.map((element) => element.name.text)
          : []
      })

      expect(valueExports).toEqual(["AcmeCard"])
    } finally {
      api.close()
    }
  })
})
