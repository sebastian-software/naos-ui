import { existsSync, readFileSync } from "node:fs"
import { dirname, parse, resolve } from "node:path"

import { NaosCompilerError, naosDiagnosticDocsUrl, type NaosDiagnostic } from "./index.js"

/** The package that owns a component: name, version, tag prefix and `package.json` path. */
export type NaosPackageContext = {
  name: string
  version: string | null
  tagPrefix: string
  packageJsonPath: string
}

/** Per-directory cache for {@link resolveNaosPackageContext} lookups. */
export type NaosPackageContextCache = {
  /** Resolve and cache the owning package context for `filename`. */
  resolve(filename: string, packageJsonPath?: string): NaosPackageContext
  /** Drop all cached entries, for example on `buildStart` or when a `package.json` changes. */
  clear(): void
}

/**
 * Create a per-directory cache for {@link resolveNaosPackageContext} lookups so
 * multi-file builds avoid repeated synchronous `package.json` directory walks.
 */
export function createNaosPackageContextCache(): NaosPackageContextCache {
  const directoryCache = new Map<string, NaosPackageContext>()
  const explicitCache = new Map<string, NaosPackageContext>()

  return {
    clear() {
      directoryCache.clear()
      explicitCache.clear()
    },
    resolve(filename: string, packageJsonPath?: string): NaosPackageContext {
      if (packageJsonPath) {
        const resolvedPackagePath = resolve(packageJsonPath)
        const cached = explicitCache.get(resolvedPackagePath)
        if (cached) {
          return cached
        }
        const context = resolveNaosPackageContext(filename, resolvedPackagePath)
        explicitCache.set(resolvedPackagePath, context)
        return context
      }

      const startDirectory = dirname(resolve(filename))
      const cachedStart = directoryCache.get(startDirectory)
      if (cachedStart) {
        return cachedStart
      }

      const visitedDirectories: string[] = []
      let nearestNameless: PackageJsonFile | null = null
      let directory = startDirectory
      while (true) {
        const cached = directoryCache.get(directory)
        if (cached) {
          for (const visited of visitedDirectories) {
            directoryCache.set(visited, cached)
          }
          return cached
        }

        visitedDirectories.push(directory)
        const candidate = resolve(directory, "package.json")
        if (existsSync(candidate)) {
          const value = readPackageJson(candidate)
          if (isRecord(value) && value.name === undefined) {
            nearestNameless ??= { path: candidate, value }
          } else {
            const context = validatePackageJsonFile(filename, { path: candidate, value })
            for (const visited of visitedDirectories) {
              directoryCache.set(visited, context)
            }
            return context
          }
        }

        const parent = dirname(directory)
        if (parent === directory || directory === parse(directory).root) {
          // Errors (missing or nameless package.json) are intentionally not cached.
          return validatePackageJsonFile(filename, nearestNameless)
        }
        directory = parent
      }
    },
  }
}

/**
 * Find the owning `package.json` of `filename` (or read `packageJsonPath`) and
 * resolve its tag prefix. Throws a `NaosCompilerError` for a missing or invalid package.
 */
export function resolveNaosPackageContext(
  filename: string,
  packageJsonPath?: string,
): NaosPackageContext {
  const resolvedPackage = packageJsonPath
    ? readExplicitPackageJson(resolve(packageJsonPath))
    : findNearestNamedPackageJson(resolve(filename))
  return validatePackageJsonFile(filename, resolvedPackage)
}

function validatePackageJsonFile(
  filename: string,
  resolvedPackage: PackageJsonFile | null,
): NaosPackageContext {
  if (!resolvedPackage) {
    throw packageDiagnostic(
      "NAOS_PACKAGE_FILE_NOT_FOUND",
      filename,
      `No package.json could be found for ${filename}.`,
      "Add a package.json to the owning package or pass packageJsonPath for virtual sources.",
    )
  }

  const { path: resolvedPackagePath, value } = resolvedPackage
  if (!isRecord(value) || typeof value.name !== "string" || value.name.trim() === "") {
    throw packageDiagnostic(
      "NAOS_PACKAGE_NAME_INVALID",
      resolvedPackagePath,
      "package.json must contain a non-empty string name.",
      "Set package.json name to the stable package identity that owns these components.",
    )
  }
  if (value.version !== undefined && typeof value.version !== "string") {
    throw packageDiagnostic(
      "NAOS_PACKAGE_VERSION_INVALID",
      resolvedPackagePath,
      "package.json version must be a string when present.",
      "Use a semantic version string or omit version for an unpublished private app.",
    )
  }
  if (value.naos !== undefined && !isRecord(value.naos)) {
    throw packageDiagnostic(
      "NAOS_PACKAGE_CONFIG_INVALID",
      resolvedPackagePath,
      "package.json naos must be an object when present.",
      'Use an object such as { "naos": { "tagPrefix": "acme" } }.',
    )
  }

  const configuredPrefix = isRecord(value.naos) ? value.naos.tagPrefix : undefined
  if (configuredPrefix !== undefined && typeof configuredPrefix !== "string") {
    throw packageDiagnostic(
      "NAOS_TAG_PREFIX_INVALID",
      resolvedPackagePath,
      "naos.tagPrefix must be a string.",
      "Use lowercase words separated by single hyphens.",
    )
  }
  const tagPrefix = configuredPrefix ?? normalizePackageName(value.name)
  if (!isValidTagPrefix(tagPrefix)) {
    throw packageDiagnostic(
      "NAOS_TAG_PREFIX_INVALID",
      resolvedPackagePath,
      `The resolved tag prefix ${JSON.stringify(tagPrefix)} is invalid or reserved.`,
      "Use lowercase words separated by single hyphens; prefixes starting with xml are reserved.",
    )
  }

  return {
    name: value.name,
    packageJsonPath: resolvedPackagePath,
    tagPrefix,
    version: typeof value.version === "string" ? value.version : null,
  }
}

/** Turn a package name into a tag prefix: `@acme/MyWidgets` becomes `acme-my-widgets`. */
export function normalizePackageName(packageName: string): string {
  return packageName
    .replace(/^@/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
}

type PackageJsonFile = {
  path: string
  value: unknown
}

function readExplicitPackageJson(path: string): PackageJsonFile {
  return { path, value: readPackageJson(path) }
}

/**
 * Finds the nearest package.json that names a package. Manifests without a
 * `name` field, such as a nested `{"type":"module"}` that only sets the module
 * format of a subfolder, don't define a package identity and are skipped. When
 * only name-less manifests exist, the nearest one is returned so the caller
 * reports the missing name.
 */
function findNearestNamedPackageJson(filename: string): PackageJsonFile | null {
  let nearestNameless: PackageJsonFile | null = null
  let directory = dirname(filename)
  while (true) {
    const candidate = resolve(directory, "package.json")
    if (existsSync(candidate)) {
      const value = readPackageJson(candidate)
      if (isRecord(value) && value.name === undefined) {
        nearestNameless ??= { path: candidate, value }
      } else {
        return { path: candidate, value }
      }
    }
    const parent = dirname(directory)
    if (parent === directory || directory === parse(directory).root) return nearestNameless
    directory = parent
  }
}

function readPackageJson(path: string): unknown {
  try {
    // Node and npm accept a package.json saved with a UTF-8 byte order mark.
    return JSON.parse(stripByteOrderMark(readFileSync(path, "utf8")))
  } catch (error) {
    throw packageDiagnostic(
      "NAOS_PACKAGE_FILE_INVALID",
      path,
      `Naos could not read a valid package.json: ${error instanceof Error ? error.message : String(error)}.`,
      "Fix the package JSON syntax and make sure the file is readable.",
    )
  }
}

function stripByteOrderMark(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function isValidTagPrefix(prefix: string): boolean {
  return !prefix.startsWith("xml") && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(prefix)
}

function packageDiagnostic(
  code: string,
  filename: string,
  message: string,
  hint: string,
): NaosCompilerError {
  const diagnostic: NaosDiagnostic = {
    code,
    docsUrl: naosDiagnosticDocsUrl(code),
    filename,
    hint,
    message,
    severity: "error",
  }
  return new NaosCompilerError(message, [diagnostic])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
