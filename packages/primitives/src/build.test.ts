import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { createFileSystemLayer } from "typescript/fs"
import { API, ScriptTarget, flattenDiagnosticMessage } from "typescript/sync"
import { describe, expect, it } from "vitest"

const distRoot = join(import.meta.dirname, "..", "dist")
const { version: packageVersion } = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
) as { version: string }

describe("@naos-ui/primitives build output", () => {
  it("ships compiled component modules without Vite-only CSS imports", () => {
    const dropdown = readFileSync(join(distRoot, "dropdown.mjs"), "utf8")

    expect(dropdown).toContain('__naosDefineComponent("naos-dropdown"')
    expect(dropdown).toContain("const css =")
    expect(dropdown).not.toContain("?inline")
  })

  it("doesn't depend on the virtualization engine or ship form-associated elements (#587)", () => {
    const { dependencies } = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> }
    expect(dependencies).not.toHaveProperty("@naos-ui/virtual")
    for (const path of readdirSync(distRoot, { encoding: "utf8", recursive: true })) {
      if (!/\.m?js$/.test(path)) continue
      const compiled = readFileSync(join(distRoot, path), "utf8")
      expect(compiled, path).not.toContain("@naos-ui/virtual")
      expect(compiled, path).not.toContain("formAssociated = true")
    }
  })

  it("ships a package-stable component manifest", () => {
    const manifest = JSON.parse(readFileSync(join(distRoot, "naos-manifest.json"), "utf8")) as {
      schemaVersion: number
      package: { name: string; tagPrefix: string; version: string | null }
      components: Array<{ importPath: string; tagName: string }>
    }

    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.package).toEqual({
      name: "@naos-ui/primitives",
      tagPrefix: "naos",
      version: packageVersion,
    })
    expect(manifest.components).toContainEqual(
      expect.objectContaining({
        importPath: "src/dialog.wc.tsx",
        tagName: "naos-dialog",
      }),
    )
  })

  it("exports every primitive from the package entry", () => {
    const index = readFileSync(join(distRoot, "index.mjs"), "utf8")

    expect(index.trim().split("\n").toSorted()).toEqual(
      [
        "context-menu",
        "dialog",
        "dropdown",
        "hover-card",
        "menu",
        "menu-item",
        "popover",
        "toast",
        "toast-root",
        "tooltip",
      ]
        .map((name) => `export * from "./${name}.mjs"`)
        .toSorted(),
    )
  })

  it("keeps primitive behavior kernels private but available to compiled components", () => {
    const dialog = readFileSync(join(distRoot, "dialog.mjs"), "utf8")
    const dropdown = readFileSync(join(distRoot, "dropdown.mjs"), "utf8")
    const hoverCardComponent = readFileSync(join(distRoot, "hover-card.mjs"), "utf8")
    const index = readFileSync(join(distRoot, "index.mjs"), "utf8")
    const popover = readFileSync(join(distRoot, "popover.mjs"), "utf8")
    const tooltipComponent = readFileSync(join(distRoot, "tooltip.mjs"), "utf8")
    const overlay = readFileSync(join(distRoot, "internal", "behavior", "overlay.js"), "utf8")
    const presence = readFileSync(join(distRoot, "internal", "behavior", "presence.js"), "utf8")

    // The rule the build writes and the class the component sets have to match.
    for (const component of [dialog, hoverCardComponent, popover, tooltipComponent]) {
      expect(component).toMatch(
        /\.naos-motion-presence-spring-snappy \{\\n {2}--naos-presence-motion-duration: \d+ms;\\n {2}--naos-presence-motion-easing: linear\(0, [\d., ]+, 1\);\\n\}/,
      )
    }
    expect(presence).toContain('"naos-motion-presence-spring-snappy"')
    expect(dialog).not.toContain('style: "--naos-presence-motion-duration')
    expect(dropdown).toContain('from "./internal/behavior/disclosure.js"')
    expect(hoverCardComponent).toContain('from "./internal/behavior/presence.js"')
    expect(hoverCardComponent).toContain("getNaosPresenceMotionAttributes")
    expect(popover).toContain('from "./internal/behavior/native-popover.js"')
    expect(popover).toContain('from "./internal/behavior/presence.js"')
    expect(tooltipComponent).toContain('from "./internal/behavior/presence.js"')
    expect(overlay).toContain("getNaosOverlayStateAttributes")
    expect(presence).not.toContain("--naos-presence-motion-duration")
    expect(presence).not.toContain("--naos-presence-motion-easing")
    expect(presence).not.toContain("waitForNaosPresenceExit")
    expect(index).not.toContain("internal/behavior")
    expect(dropdown).not.toContain("@naos-ui/core")
  })

  it("keeps implementation modules behind the package export boundary", () => {
    const index = readFileSync(join(distRoot, "index.mjs"), "utf8")
    expect(index).not.toContain("./internal/")
  })

  it("keeps Zag out of published primitive modules and dependencies", () => {
    const distModules = readdirSync(distRoot, { encoding: "utf8", recursive: true }).filter(
      (path) => /\.m?js$/.test(path),
    )
    for (const path of distModules) {
      const compiled = readFileSync(join(distRoot, path), "utf8")
      expect(compiled, path).not.toMatch(/@zag-js\/|[./]internal\/zag\//)
    }
    const { dependencies } = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> }
    expect(Object.keys(dependencies).filter((name) => name.startsWith("@zag-js/"))).toEqual([])
  })

  it("uses the motion package at build time only", () => {
    const distModules = readdirSync(distRoot, { encoding: "utf8", recursive: true }).filter(
      (path) => /\.m?js$/.test(path),
    )
    for (const path of distModules) {
      expect(readFileSync(join(distRoot, path), "utf8"), path).not.toContain("@naos-ui/motion")
    }
    const { dependencies } = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> }
    expect(dependencies).not.toHaveProperty("@naos-ui/motion")
  })

  it("builds migrated primitives through their SDK entry points without Zag adapters", () => {
    const components = {
      tooltip: "./internal/ui-sdk/hover.js",
      "hover-card": "./internal/ui-sdk/hover.js",
      "toast-root": "@ui-sdk/web/toast",
      toast: "./internal/ui-sdk/toast.js",
      menu: "./internal/ui-sdk/menu.js",
      "context-menu": "./internal/ui-sdk/menu.js",
    }
    for (const [name, adapter] of Object.entries(components)) {
      const compiled = readFileSync(join(distRoot, `${name}.mjs`), "utf8")
      expect(compiled).toContain(adapter)
      expect(compiled).not.toContain("./internal/zag/")
    }
  })

  it("builds the dialog on a native <dialog> without the SDK", () => {
    const compiled = readFileSync(join(distRoot, "dialog.mjs"), "utf8")
    expect(compiled).toMatch(/__naosEl\(\s*"dialog"/)
    expect(compiled).toContain('"commandfor", "dialog"')
    expect(compiled).toContain('from "./internal/behavior/native-dialog.js"')
    expect(compiled).not.toContain("@ui-sdk/")
  })

  it("builds the popover on a native popover without the SDK", () => {
    const popover = readFileSync(join(distRoot, "popover.mjs"), "utf8")

    expect(popover).toContain('"popover", "manual"')
    expect(popover).toContain('from "./internal/behavior/native-popover.js"')
    expect(popover).not.toContain("@ui-sdk/")
    expect(popover).not.toContain('from "./internal/zag/popover.js"')
    expect(popover).toContain("__naosApplySpreadAttributes")
    expect(popover).not.toContain("@naos-ui/core")
    expect(popover).not.toContain("type NaosZagPopoverService")
  })

  it("maps common DOM listener attribute names in package output", () => {
    const dropdown = readFileSync(join(distRoot, "dropdown.mjs"), "utf8")
    const dialog = readFileSync(join(distRoot, "dialog.mjs"), "utf8")

    // Handlers without an invocation-signal parameter install plain listeners.
    expect(dropdown).toContain('.addEventListener("keydown", ')
    expect(dropdown).not.toContain('"key-down"')
    expect(dialog).toContain('.addEventListener("beforetoggle", ')
    expect(dialog).not.toContain('"key-down"')
  })

  it("ships element declarations with typed props, events, and tag names", () => {
    const tooltip = readFileSync(join(distRoot, "tooltip.d.mts"), "utf8")

    expect(tooltip).toContain("declare class NaosTooltipElement extends HTMLElement {")
    expect(tooltip).toContain("export type { NaosTooltipElement };")
    expect(tooltip).toContain("open: boolean;")
    expect(tooltip).toContain("openDelay: number;")
    expect(tooltip).toContain('"naos-open-change": CustomEvent<{ open: boolean }>;')
    expect(tooltip).toContain('"naos-tooltip": NaosTooltipElement;')
  })

  it("type-checks a consumer against the generated element declarations", () => {
    const consumerPath = join(distRoot, "__type-probe.ts")
    const consumerSource = `
      const created = document.createElement("naos-dialog")
      created.open = true
      created.label = "Review"
      created.addEventListener("naos-open-change", (event) => {
        const open: boolean = event.detail.open
        void open
      })
      // @ts-expect-error - open is a boolean prop
      created.open = "yes"
      // @ts-expect-error - label is a string prop
      created.label = 5

      const queried = document.querySelector("naos-menu")
      if (queried) {
        const label: string = queried.label
        void label
        queried.addEventListener("naos-select", (event) => {
          const value: string = event.detail.value
          void value
        })
      }

      const toast = document.createElement("naos-toast")
      toast.type = "success"
      toast.i18n = { dismiss: "Verwerfen" }
      toast.i18n = undefined
      // @ts-expect-error - i18n takes strings
      toast.i18n = { dismiss: 5 }
      // @ts-expect-error - duration is a number prop
      toast.duration = "long"

      const region = document.createElement("naos-toast-root")
      region.i18n = { close: "Schließen" }
      // @ts-expect-error - unknown i18n key
      region.i18n = { dismiss: "Schließen" }
    `

    // index.d.mts only re-exports "./*.mjs" specifiers, which do not resolve
    // in this bare compiler-API program; the element declarations are the
    // files under test.
    const declarationFiles = readdirSync(distRoot)
      .filter((file) => file.endsWith(".d.mts") && file !== "index.d.mts")
      .map((file) => join(distRoot, file))
    const rootFiles: string[] = [...declarationFiles, consumerPath]
    const api = new API({ cwd: distRoot })
    try {
      const snapshot = api.createSnapshot({
        fileSystem: createFileSystemLayer([[consumerPath, consumerSource]]),
        createPrograms: [
          {
            rootFiles,
            compilerOptions: {
              lib: ["lib.dom.d.ts", "lib.es2023.d.ts"],
              noEmit: true,
              skipLibCheck: true,
              strict: true,
              target: ScriptTarget.ES2023,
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
  })

  it("emits concrete prop types instead of unknown for all primitives (#349)", () => {
    const declarationFiles = readdirSync(distRoot).filter(
      (file) => file.endsWith(".d.mts") && file !== "index.d.mts",
    )
    expect(declarationFiles.length).toBe(10)
    for (const file of declarationFiles) {
      const content = readFileSync(join(distRoot, file), "utf8")
      expect(content, file).not.toMatch(/:\s*unknown;/)
    }

    const toast = readFileSync(join(distRoot, "toast.d.mts"), "utf8")
    expect(toast).toContain("i18n: Partial<NaosToastI18n> | undefined;")
    expect(toast).toContain("export type NaosToastI18n = {")
  })

  it("ships a valid Custom Elements Manifest and exports both manifests in package.json (#349)", () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as {
      customElements?: string
      exports: Record<string, unknown>
      files: string[]
    }
    expect(pkg.customElements).toBe("./dist/custom-elements.json")
    expect(pkg.exports["./custom-elements.json"]).toBe("./dist/custom-elements.json")
    expect(pkg.exports["./naos-manifest.json"]).toBe("./dist/naos-manifest.json")
    expect(pkg.files).toContain("dist/")

    const resolvedCem = import.meta.resolve("@naos-ui/primitives/custom-elements.json")
    const resolvedNaosManifest = import.meta.resolve("@naos-ui/primitives/naos-manifest.json")
    expect(resolvedCem).toContain("custom-elements.json")
    expect(resolvedNaosManifest).toContain("naos-manifest.json")

    const cem = JSON.parse(readFileSync(new URL(resolvedCem), "utf8")) as {
      schemaVersion: string
      modules: Array<{
        kind: string
        path: string
        declarations: Array<{
          kind: string
          name: string
          tagName: string
          customElement: boolean
          members?: Array<{ name: string; type?: { text: string } }>
          attributes?: Array<{ name: string; fieldName: string }>
          events?: Array<{ name: string; type?: { text: string } }>
          slots?: Array<{ name: string }>
          cssParts?: Array<{ name: string }>
          cssProperties?: Array<{ name: string }>
        }>
        exports: Array<{ kind: string; name: string }>
      }>
    }
    const naosManifest = JSON.parse(readFileSync(new URL(resolvedNaosManifest), "utf8")) as {
      schemaVersion: number
      components: Array<{ tagName: string }>
    }

    expect(cem.schemaVersion).toBe("1.0.0")
    expect(cem.modules).toHaveLength(naosManifest.components.length)

    const toastModule = cem.modules.find((mod) => mod.path === "dist/toast.mjs")
    expect(toastModule?.declarations[0]).toMatchObject({
      kind: "class",
      name: "NaosToastElement",
      tagName: "naos-toast",
      customElement: true,
    })
    expect(toastModule?.declarations[0]?.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "i18n",
          type: { text: "Partial<NaosToastI18n> | undefined" },
        }),
      ]),
    )

    const popoverModule = cem.modules.find((mod) => mod.path === "dist/popover.mjs")
    const popoverDecl = popoverModule?.declarations[0]
    expect(popoverDecl?.events).toEqual([
      { name: "naos-open-change", type: { text: "CustomEvent<{ open: boolean }>" } },
    ])
    expect(popoverDecl?.slots).toEqual(
      expect.arrayContaining([{ name: "" }, { name: "title" }, { name: "trigger" }]),
    )
    expect(popoverDecl?.cssParts).toEqual(
      expect.arrayContaining([{ name: "content" }, { name: "trigger" }]),
    )
    expect(popoverModule?.exports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "custom-element-definition", name: "naos-popover" }),
      ]),
    )

    // CEM marks only explicitly reflected props with `reflects: true` (#532).
    const menuItemDecl = cem.modules.find((mod) => mod.path === "dist/menu-item.mjs")
      ?.declarations[0]
    expect(menuItemDecl?.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "checked", attribute: "checked", reflects: true }),
        expect.objectContaining({ name: "type", attribute: "type", reflects: true }),
      ]),
    )
    const dialogDecl = cem.modules.find((mod) => mod.path === "dist/dialog.mjs")?.declarations[0]
    const dialogLabel = dialogDecl?.members?.find((member) => member.name === "label")
    expect(dialogLabel).toBeDefined()
    expect(dialogLabel).not.toHaveProperty("reflects")
  })
})
