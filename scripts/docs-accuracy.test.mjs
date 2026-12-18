import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { foundationPackageNames, outwardPackageNames } from "./dependency-layers.mjs"
import { javaScriptPackages } from "./release-set.mjs"

const rootDir = fileURLToPath(new URL("..", import.meta.url))

// Diagnostic codes live in the Rust core and in the Node wrapper, which
// resolves package metadata and builds the Vite manifest.
const diagnosticSourceDirs = ["crates/naos-core/src", "packages/compiler/src"]

// `NAOS_*` string literals in those sources that are not diagnostic codes.
const nonDiagnosticLiterals = new Set(["NAOS_NATIVE_BINDING_PATH"])

function read(path) {
  // Normalize line endings so a CRLF checkout reads the same as LF.
  return readFileSync(join(rootDir, path), "utf8").replace(/\r\n/g, "\n")
}

function listSourceFiles(dir) {
  return readdirSync(join(rootDir, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(rs|ts)$/.test(entry.name))
    .map((entry) => relative(rootDir, join(entry.parentPath, entry.name)))
}

function emittedDiagnosticCodes() {
  const codes = new Map()
  for (const dir of diagnosticSourceDirs) {
    for (const file of listSourceFiles(dir)) {
      for (const [, code] of read(file).matchAll(/["'](NAOS_[A-Z0-9_]+)["']/g)) {
        if (!nonDiagnosticLiterals.has(code) && !codes.has(code)) {
          codes.set(code, file)
        }
      }
    }
  }
  return codes
}

function catalogedDiagnosticCodes() {
  const catalog = read("docs/compiler-diagnostics.md")
  return new Set([...catalog.matchAll(/^\| `(NAOS_[A-Z0-9_]+)` \|/gm)].map(([, code]) => code))
}

function sectionBetween(text, startHeading, endHeading) {
  const start = text.indexOf(startHeading)
  assert.notEqual(start, -1, `missing heading ${startHeading}`)
  const end = text.indexOf(endHeading, start + startHeading.length)
  assert.notEqual(end, -1, `missing heading ${endHeading}`)
  return text.slice(start, end)
}

function shortName(packageName) {
  return packageName.replace(/^@naos-ui\//, "")
}

test("every diagnostic code the compiler emits has a catalog row", () => {
  const emitted = emittedDiagnosticCodes()
  const cataloged = catalogedDiagnosticCodes()

  assert.ok(emitted.size > 20, "expected to find the compiler's diagnostic codes")
  const missing = [...emitted]
    .filter(([code]) => !cataloged.has(code))
    .map(([code, file]) => `${code} (${file})`)
  assert.deepEqual(missing, [], "add these codes to docs/compiler-diagnostics.md")
})

test("README package list and layer diagram match the release set", () => {
  const packages = sectionBetween(read("README.md"), "## Packages", "## Architecture")

  // Each package needs its own row in the list: an indented package name
  // followed by whitespace, so `@naos-ui/compiler-wasm` does not count as
  // `@naos-ui/compiler`.
  const listedPackages = new Set(
    [...packages.matchAll(/^ {2}(\S+) +\S/gm)].map(([, packageName]) => packageName),
  )
  for (const { name } of javaScriptPackages) {
    assert.ok(listedPackages.has(name), `README Packages section is missing a row for ${name}`)
  }

  const diagram = packages.slice(packages.indexOf("Applications and examples"))
  const diagramLine = (label) => {
    const match = diagram.match(new RegExp(`^${label}\\n  (.+)$`, "m"))
    assert.ok(match, `README layer diagram is missing the ${label} line`)
    return match[1].split(",").map((entry) => entry.trim())
  }
  assert.deepEqual(
    diagramLine("Foundations").toSorted(),
    foundationPackageNames.map(shortName).toSorted(),
  )
  assert.deepEqual(
    diagramLine("Optional layers and adapters").toSorted(),
    outwardPackageNames.map(shortName).toSorted(),
  )
})

test("docs site package reference lists every published JavaScript package", () => {
  const reference = read("sites/docs/app/routes/reference/packages.mdx")

  for (const { name } of javaScriptPackages) {
    assert.ok(reference.includes(`| \`${name}\` |`), `packages.mdx is missing ${name}`)
  }
})
