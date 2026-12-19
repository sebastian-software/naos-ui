import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { NaosCompilerError } from "./index.js"
import { normalizePackageName, resolveNaosPackageContext } from "./package-context.js"

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true })
  }
})

describe("Naos package context", () => {
  it("normalizes the complete scoped package name", () => {
    expect(normalizePackageName("@Acme/designSystem")).toBe("acme-design-system")
  })

  it("resolves the nearest package and its explicit prefix", () => {
    const root = temporaryRoot()
    const sourceDirectory = join(root, "src", "components")
    mkdirSync(sourceDirectory, { recursive: true })
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        name: "@acme/design-system",
        naos: { tagPrefix: "acme" },
        version: "2.3.0",
      }),
    )

    expect(resolveNaosPackageContext(join(sourceDirectory, "button.wc.tsx"))).toEqual({
      name: "@acme/design-system",
      packageJsonPath: join(root, "package.json"),
      tagPrefix: "acme",
      version: "2.3.0",
    })
  })

  it("skips nested package.json files without a name", () => {
    const root = temporaryRoot()
    const sourceDirectory = join(root, "src", "esm")
    mkdirSync(sourceDirectory, { recursive: true })
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@acme/widgets" }))
    // A subfolder manifest that only sets the module format has no package identity.
    writeFileSync(join(sourceDirectory, "package.json"), JSON.stringify({ type: "module" }))

    expect(resolveNaosPackageContext(join(sourceDirectory, "button.wc.tsx"))).toMatchObject({
      name: "@acme/widgets",
      packageJsonPath: join(root, "package.json"),
      tagPrefix: "acme-widgets",
    })
  })

  it("reports the nearest name-less package.json when no named one exists", () => {
    const root = temporaryRoot()
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }))

    expect(diagnosticOf(() => resolveNaosPackageContext(join(root, "button.wc.tsx")))).toEqual({
      code: "NAOS_PACKAGE_NAME_INVALID",
      filename: join(root, "package.json"),
    })
  })

  it("still rejects an explicitly invalid name instead of walking past it", () => {
    const root = temporaryRoot()
    const sourceDirectory = join(root, "nested")
    mkdirSync(sourceDirectory)
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "outer" }))
    writeFileSync(join(sourceDirectory, "package.json"), JSON.stringify({ name: "" }))

    expect(
      diagnosticOf(() => resolveNaosPackageContext(join(sourceDirectory, "button.wc.tsx"))),
    ).toEqual({
      code: "NAOS_PACKAGE_NAME_INVALID",
      filename: join(sourceDirectory, "package.json"),
    })
  })

  it("accepts a package.json saved with a UTF-8 byte order mark", () => {
    const root = temporaryRoot()
    writeFileSync(join(root, "package.json"), `\uFEFF${JSON.stringify({ name: "bom-app" })}\n`)

    expect(resolveNaosPackageContext(join(root, "button.wc.tsx"))).toMatchObject({
      name: "bom-app",
      tagPrefix: "bom-app",
    })
    expect(resolveNaosPackageContext("virtual.wc.tsx", join(root, "package.json"))).toMatchObject({
      name: "bom-app",
    })
  })

  it("reports reserved prefixes as structured diagnostics", () => {
    const root = temporaryRoot()
    const packageJsonPath = join(root, "package.json")
    writeFileSync(
      packageJsonPath,
      JSON.stringify({ name: "widgets", naos: { tagPrefix: "xml-widgets" } }),
    )

    expect(() => resolveNaosPackageContext("virtual.wc.tsx", packageJsonPath)).toThrow(
      NaosCompilerError,
    )
    try {
      resolveNaosPackageContext("virtual.wc.tsx", packageJsonPath)
    } catch (error) {
      expect((error as NaosCompilerError).diagnostics[0]).toMatchObject({
        code: "NAOS_TAG_PREFIX_INVALID",
        docsUrl:
          "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md#naos_tag_prefix_invalid",
      })
    }
  })
})

function diagnosticOf(run: () => unknown): { code: string; filename: string } | undefined {
  try {
    run()
  } catch (error) {
    if (error instanceof NaosCompilerError) {
      const diagnostic = error.diagnostics[0]
      return diagnostic ? { code: diagnostic.code, filename: diagnostic.filename } : undefined
    }
    throw error
  }
  return undefined
}

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "naos-package-context-"))
  temporaryRoots.push(root)
  return root
}
