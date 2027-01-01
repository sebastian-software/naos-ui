import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import {
  API,
  JsxEmit,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  SymbolFlags,
} from "typescript/sync"

import {
  classifyPackageName,
  foundationPackageNames,
  outwardPackageNames,
} from "./dependency-layers.mjs"
import { javaScriptPackages, nativeTargets } from "./release-set.mjs"

const rootDir = fileURLToPath(new URL("..", import.meta.url))

// Diagnostic codes live in the Rust core, the Node binding (which reports
// compiler panics), the WASM fallback (which reports traps), and the Node
// wrapper, which resolves package metadata and builds the Vite manifest.
const diagnosticSourceDirs = [
  "crates/naos-core/src",
  "crates/naos-node/src",
  "packages/compiler/src",
  "packages/compiler-wasm/src",
]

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
  return new Set([...catalog.matchAll(CATALOG_ROW)].map(([, code]) => code))
}

// A catalog row: the code, then the anchor its `docsUrl` points at.
const CATALOG_ROW = /^\| `(NAOS_[A-Z0-9_]+)`(?: <a name="([a-z0-9_]+)"><\/a>)? \|/gm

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

test("every catalog row carries the anchor its docsUrl links to", () => {
  const catalog = read("docs/compiler-diagnostics.md")
  const mismatched = [...catalog.matchAll(CATALOG_ROW)]
    .filter(([, code, anchor]) => anchor !== code.toLowerCase())
    .map(([, code]) => code)
  assert.deepEqual(mismatched, [], 'add `<a name="<lowercased code>"></a>` after these codes')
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
  // Native compiler bindings appear either as the `@naos-ui/compiler-*`
  // wildcard row or as one row per native target.
  assert.ok(
    listedLayers.has("@naos-ui/compiler-*") ||
      nativeTargets.every(({ name }) => listedLayers.has(name)),
    "README Packages section is missing the native compiler bindings (`@naos-ui/compiler-*`)",
  )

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

// The docs may name the next major early, like the starter's ranges, so they can
// change before its release PR. They must not stay on an older one.
test("security policy, README and stability notes name the current major", () => {
  const major = Number.parseInt(JSON.parse(read("package.json")).version, 10)
  const statements = [
    ["SECURITY.md", read("SECURITY.md")],
    ["README.md", sectionBetween(read("README.md"), "## Status And Versioning", "\n## ")],
    [
      "sites/docs/app/routes/reference/packages.mdx",
      read("sites/docs/app/routes/reference/packages.mdx"),
    ],
    ...javaScriptPackages.flatMap(({ path }) => {
      const file = `${path}/README.md`
      const note = read(file).match(/^\*\*Stability: [^]*?(?=\n\n)/m)?.[0]
      return note ? [[file, note]] : []
    }),
  ]
  assert.ok(statements.length > 10, "expected to find the packages' stability notes")
  for (const [file, text] of statements) {
    const named = [...text.matchAll(/\b(\d+)\.x\b/g)].map(([, number]) => Number(number))
    assert.ok(named.length > 0, `${file} doesn't name the supported major`)
    assert.ok(
      named.every((number) => number === major || number === major + 1),
      `${file} names ${named.join(", ")}.x, but the packages are at ${major}.x`,
    )
  }
})

test("docs site package reference lists every published JavaScript package", () => {
  const reference = read("sites/docs/app/routes/reference/packages.mdx")

  // Only rows of the first table after the JavaScript Packages heading count:
  // the table ends at the first line that is not a table row. Cells may be
  // padded for alignment.
  const lines = reference.split("\n")
  const heading = lines.indexOf("## JavaScript Packages")
  assert.notEqual(heading, -1, "packages.mdx is missing the JavaScript Packages heading")
  let start = heading + 1
  while (start < lines.length && !lines[start].startsWith("|")) {
    assert.ok(!lines[start].startsWith("#"), "the JavaScript Packages section has no table")
    start += 1
  }
  let end = start
  while (end < lines.length && lines[end].startsWith("|")) {
    end += 1
  }
  const firstCells = new Set(
    lines
      .slice(start + 2, end)
      .map((line) => line.match(/^\|\s*`([^`]+)`\s*\|/)?.[1])
      .filter(Boolean),
  )
  for (const { name } of javaScriptPackages) {
    assert.ok(firstCells.has(name), `packages.mdx is missing a row for ${name}`)
  }
})

// The source module behind a package's root export, from the built file name
// `package.json` points at (`./dist/vite.mjs` comes from `src/vite.ts`).
// Packages whose entry is generated (the primitives' element modules) have no
// such source and are covered by their own tests.
function packageEntrySource(path) {
  const manifest = JSON.parse(read(join(path, "package.json")))
  const root = manifest.exports?.["."]
  const built = typeof root === "string" ? root : (root?.import?.default ?? root?.import)
  const name = typeof built === "string" ? built.match(/^\.\/dist\/(.+)\.mjs$/)?.[1] : undefined
  const source = name && join(path, "src", `${name}.ts`)
  return source && existsSync(join(rootDir, source)) ? source : undefined
}

function packageEntryExports() {
  const entries = javaScriptPackages
    .map(({ name, path }) => ({ name, source: packageEntrySource(path) }))
    .filter(({ source }) => source)
  const api = new API({ cwd: rootDir })
  try {
    const program = api.createProgram(
      entries.map(({ source }) => join(rootDir, source)),
      {
        allowImportingTsExtensions: true,
        jsx: JsxEmit.Preserve,
        module: ModuleKind.ESNext,
        moduleResolution: ModuleResolutionKind.Bundler,
        noEmit: true,
        skipLibCheck: true,
        target: ScriptTarget.ESNext,
      },
    )
    const checker = program.getProject().checker
    return entries.map(({ name, source }) => {
      const module = checker.getSymbolOfSourceFile(join(rootDir, source))
      assert.ok(module, `${source} has no module symbol`)
      const exports = checker.getExportsOfModule(module).map((symbol) => ({
        name: symbol.name,
        target: symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol,
      }))
      // A re-export TypeScript can't resolve produces the unknown symbol; it
      // would drop out of the value filter below and hide an export from the check.
      const unresolved = exports
        .filter(({ target }) => checker.isUnknownSymbol(target) || target.flags === 0)
        .map(({ name }) => name)
      assert.deepEqual(unresolved, [], `${source} has re-exports the check can't resolve`)
      const described = exports.map(({ name, target }) => ({
        name,
        isValue: (target.flags & SymbolFlags.Value) !== 0,
        documented: checker.getDocumentationCommentOfSymbol(target).trim().length > 0,
      }))
      const values = described.filter(({ name, isValue }) => isValue && name !== "default")
      assert.ok(values.length > 0, `${source} has no value exports`)
      return { name, source, exports: described, values }
    })
  } finally {
    api.close()
  }
}

function packageSection(reference, name) {
  const heading = `## \`${name}\``
  const start = reference.indexOf(`\n${heading}\n`)
  assert.notEqual(start, -1, `the API reference is missing the ${heading} section`)
  const end = reference.indexOf("\n## ", start + heading.length + 1)
  return reference.slice(start, end === -1 ? undefined : end)
}

// Export names in the first column of a section's tables. Functions are listed
// with parentheses, types without.
function tableExports(section) {
  const names = [...section.matchAll(/^\|([^|]+)\|/gm)]
    .flatMap(([, cell]) => [...cell.matchAll(/`([A-Za-z_$][\w$]*)(\(?)/g)])
    .map(([, name, call]) => ({ name, isFunction: call !== "" }))
  return {
    all: names.map(({ name }) => name).toSorted(),
    functions: names
      .filter(({ isFunction }) => isFunction)
      .map(({ name }) => name)
      .toSorted(),
  }
}

test("every package entry value export is in the API reference and has TSDoc", () => {
  const reference = read("docs/api-reference.md")
  const packages = packageEntryExports()
  // Primitives' entry is generated; their element tables have their own test.
  assert.deepEqual(
    packages.map(({ name }) => name),
    javaScriptPackages.map(({ name }) => name).filter((name) => name !== "@naos-ui/primitives"),
    "every other published package needs an entry module the check can read",
  )

  const unlisted = []
  const undocumented = []
  for (const { name, source, values } of packages) {
    // Only the package's own section counts, so an export another package
    // shares a name with (or mentions in prose) can't hide an omission.
    const section = packageSection(reference, name)
    for (const value of values) {
      // Mentioned as code: `name`, `name(…)`, `name<…>` or `name.member`.
      if (!new RegExp("`" + value.name + "[`(<.]").test(section)) {
        unlisted.push(`${name}: ${value.name}`)
      }
      if (!value.documented) {
        undocumented.push(`${value.name} (${source})`)
      }
    }
  }
  assert.deepEqual(unlisted, [], "add these exports to docs/api-reference.md")
  assert.deepEqual(undocumented, [], "add TSDoc to these exports")
})

// Hand-written lists use this package directly, so its types count as well, and
// a row for something that isn't exported fails too.
test("the docs list exactly what @naos-ui/virtual exports", async () => {
  const { exports } = packageEntryExports().find(({ name }) => name === "@naos-ui/virtual")
  // TypeScript resolves `export type { fn }` to the function, so only the built
  // module tells what can be called. After a change to the exports, build the
  // package before running this.
  const built = Object.keys(await import("../packages/virtual/dist/index.mjs")).toSorted()
  const listed = (path) => tableExports(packageSection(read(path), "@naos-ui/virtual"))
  const reference = listed("docs/api-reference.md")
  const site = listed("sites/docs/app/routes/reference/api.mdx")

  assert.deepEqual(reference.all, exports.map(({ name }) => name).toSorted())
  assert.deepEqual(reference.functions, built)
  // The docs site leaves the types to the API reference.
  assert.deepEqual(site.all, built)
})

test("agent guide troubleshooting names the starter's major version", () => {
  const starter = JSON.parse(read("templates/starter/package.json"))
  const major = starter.dependencies["@naos-ui/core"].match(/^\^(\d+)\./)?.[1]
  const documented = read("docs/agents.md").match(/must print a (\d+)\.x version/)?.[1]
  assert.ok(major, "the starter needs a caret range for @naos-ui/core")
  assert.equal(documented, major)
})
