import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import {
  classifyPackageName,
  foundationPackageNames,
  outwardPackageNames,
} from "./dependency-layers.mjs"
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

  // The package list is the first code block: unindented group headings, each
  // followed by indented `name  description` rows. Matching whole names keeps
  // `@naos-ui/compiler-wasm` from counting as `@naos-ui/compiler`.
  const groupLayers = new Map([
    ["Foundations", "foundation"],
    ["Optional layers and adapters", "outward"],
  ])
  const list = packages.slice(
    packages.indexOf("```"),
    packages.indexOf("Applications and examples"),
  )
  const listedLayers = new Map()
  let currentLayer
  for (const line of list.split("\n")) {
    if (groupLayers.has(line)) {
      currentLayer = groupLayers.get(line)
      continue
    }
    const row = line.match(/^ {2}(\S+) +\S/)
    if (row) {
      assert.ok(!listedLayers.has(row[1]), `README lists ${row[1]} more than once`)
      listedLayers.set(row[1], currentLayer)
    }
  }
  // Every classifiable row, including `@naos-ui/compiler-*`, must sit in its layer.
  for (const [name, layer] of listedLayers) {
    const expected = classifyPackageName(name)
    if (expected) {
      assert.equal(layer, expected, `README lists ${name} under the wrong layer`)
    }
  }
  for (const { name } of javaScriptPackages) {
    assert.ok(listedLayers.has(name), `README Packages section is missing a row for ${name}`)
    assert.equal(
      listedLayers.get(name),
      classifyPackageName(name),
      `README lists ${name} under the wrong layer`,
    )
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

  // Only the JavaScript Packages table counts; cells may be padded for alignment.
  const table = sectionBetween(reference, "## JavaScript Packages", "## Stability Tiers")
  const firstCells = new Set(
    [...table.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map(([, packageName]) => packageName),
  )
  for (const { name } of javaScriptPackages) {
    assert.ok(firstCells.has(name), `packages.mdx is missing a row for ${name}`)
  }
})
