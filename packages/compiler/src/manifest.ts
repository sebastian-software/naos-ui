import { dirname, relative } from "node:path"

import type { NaosPackageContext } from "./package-context.js"
import { NaosCompilerError, naosDiagnosticDocsUrl } from "./index.js"

/** Package identity recorded in a build manifest. */
export type NaosManifestPackage = {
  name: string
  version: string | null
  tagPrefix: string
}

/** One component entry of a build manifest. `importPath` is relative to the package root. */
export type NaosManifestComponent = {
  tagName: string
  className: string
  exportName?: string | null
  importPath: string
  shadow: boolean
  usesDeclarativeShadowDom: boolean
}

/** Build manifest listing the components of one package. */
export type NaosManifest = {
  schemaVersion: 1
  package: NaosManifestPackage
  components: NaosManifestComponent[]
}

/** Component input for {@link createNaosManifest}, with an absolute `filename`. */
export type NaosManifestComponentInput = Omit<NaosManifestComponent, "importPath"> & {
  filename: string
  package: NaosPackageContext
}

/**
 * Build a manifest for components of one package. Throws a
 * `NaosCompilerError` when entries mix packages or repeat a tag.
 */
export function createNaosManifest(entries: readonly NaosManifestComponentInput[]): NaosManifest {
  const first = entries[0]
  if (!first) throw new Error("Cannot create an Naos manifest without components.")
  const packageRoot = dirname(first.package.packageJsonPath)
  const seen = new Map<string, string>()
  const components = entries.map(({ filename, package: context, ...component }) => {
    if (
      context.name !== first.package.name ||
      context.version !== first.package.version ||
      context.tagPrefix !== first.package.tagPrefix ||
      context.packageJsonPath !== first.package.packageJsonPath
    ) {
      throw manifestDiagnostic(
        "NAOS_MANIFEST_MIXED_PACKAGE_CONTEXT",
        context.packageJsonPath,
        `Cannot mix package contexts in one Naos manifest: ${first.package.packageJsonPath} and ${context.packageJsonPath}.`,
        "Emit one manifest per package root.",
      )
    }
    const importPath = normalizePath(relative(packageRoot, filename))
    const previous = seen.get(component.tagName)
    if (previous) {
      throw manifestDiagnostic(
        "NAOS_MANIFEST_DUPLICATE_TAG",
        filename,
        `Duplicate Naos tag <${component.tagName}> in ${previous} and ${importPath}.`,
        "Rename one component or choose a package prefix that produces unique tags.",
      )
    }
    seen.set(component.tagName, importPath)
    return {
      className: component.className,
      exportName: component.exportName,
      importPath,
      shadow: component.shadow,
      tagName: component.tagName,
      usesDeclarativeShadowDom: component.usesDeclarativeShadowDom,
    }
  })
  components.sort(
    (left, right) =>
      left.tagName.localeCompare(right.tagName) || left.importPath.localeCompare(right.importPath),
  )
  return {
    schemaVersion: 1,
    package: {
      name: first.package.name,
      version: first.package.version,
      tagPrefix: first.package.tagPrefix,
    },
    components,
  }
}

/** Serialize a manifest as formatted JSON with a trailing newline. */
export function serializeNaosManifest(manifest: NaosManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function normalizePath(path: string): string {
  return path.replaceAll("\\", "/")
}

function manifestDiagnostic(
  code: string,
  filename: string,
  message: string,
  hint: string,
): NaosCompilerError {
  return new NaosCompilerError(message, [
    { code, docsUrl: naosDiagnosticDocsUrl(code), filename, hint, message, severity: "error" },
  ])
}
