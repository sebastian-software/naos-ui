// Checks the tarballs the release workflow is about to publish (#331).
//
// Usage: node scripts/check-release-tarballs.mjs <dir> [--expect all|js|native|any] [--version <v>]
//
// Every tarball must belong to the release set, carry the release version, ship
// a LICENSE, contain its entry points, bundle no third-party code, and declare
// no pnpm-only dependency specs (`workspace:` or `catalog:`), which npm can't
// install.

import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gunzipSync } from "node:zlib"
import { javaScriptPackages, nativeTargets, publicPackages } from "./release-set.mjs"

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)))
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
]
const pnpmOnlyProtocols = ["workspace:", "catalog:"]
const expectedSets = {
  all: publicPackages,
  js: javaScriptPackages,
  native: nativeTargets,
}

/**
 * Reads a gzipped tar archive into a map of entry path to contents. Handles the
 * ustar prefix field, pax extended headers, and GNU long names, which covers
 * what npm and pnpm write.
 */
export function readTarball(buffer) {
  const archive = gunzipSync(buffer)
  const entries = new Map()
  let offset = 0
  let pendingPath
  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) {
      break
    }
    const sizeField = readString(header, 124, 12).trim()
    if (!/^[0-7]*$/.test(sizeField)) {
      throw new Error(`unsupported tar size field at offset ${offset}`)
    }
    const size = Number.parseInt(sizeField || "0", 8)
    const bodyEnd = offset + 512 + size
    if (bodyEnd > archive.length) {
      throw new Error(`truncated tar entry at offset ${offset}`)
    }
    const type = String.fromCharCode(header[156] || 48)
    const body = archive.subarray(offset + 512, bodyEnd)
    offset += 512 + Math.ceil(size / 512) * 512

    if (type === "x") {
      pendingPath = readPaxPath(body) ?? pendingPath
      continue
    }
    if (type === "L") {
      pendingPath = body.toString("utf8").replace(/\0.*$/s, "")
      continue
    }
    if (type === "g") {
      continue
    }

    const name = readString(header, 0, 100)
    const prefix = readString(header, 345, 155)
    const path = pendingPath ?? (prefix ? `${prefix}/${name}` : name)
    pendingPath = undefined
    if (type === "0" || type === "7") {
      entries.set(path, Buffer.from(body))
    }
  }
  return entries
}

function readString(buffer, start, length) {
  return buffer
    .subarray(start, start + length)
    .toString("utf8")
    .replace(/\0.*$/s, "")
}

// Pax records are "<length> <key>=<value>\n", where <length> counts bytes, so
// walk the buffer rather than a decoded string.
function readPaxPath(body) {
  let index = 0
  while (index < body.length) {
    const space = body.indexOf(0x20, index)
    if (space === -1) {
      break
    }
    const length = Number.parseInt(body.subarray(index, space).toString("ascii"), 10)
    if (!Number.isFinite(length) || length <= 0 || index + length > body.length) {
      break
    }
    const record = body.subarray(space + 1, index + length - 1).toString("utf8")
    if (record.startsWith("path=")) {
      return record.slice("path=".length)
    }
    index += length
  }
  return undefined
}

/**
 * Validates one unpacked tarball. `entries` maps archive paths (with the
 * leading `package/` directory) to their contents.
 */
export function validateTarballEntries(entries, { file, version }) {
  const errors = []
  const manifestEntry = entries.get("package/package.json")
  if (!manifestEntry) {
    return { errors: [`${file}: missing package/package.json`], manifest: undefined }
  }

  let manifest
  try {
    manifest = JSON.parse(manifestEntry.toString("utf8"))
  } catch (error) {
    return {
      errors: [`${file}: package.json is not valid JSON (${error.message})`],
      manifest: undefined,
    }
  }

  const label = `${file} (${manifest.name}@${manifest.version})`
  if (!publicPackages.some(({ name }) => name === manifest.name)) {
    errors.push(`${label}: ${manifest.name} is not in the public release set`)
  }
  if (version && manifest.version !== version) {
    errors.push(`${label}: version must be ${version}`)
  }
  if (!entries.has("package/LICENSE")) {
    errors.push(`${label}: missing LICENSE`)
  }

  for (const field of dependencyFields) {
    for (const [dependency, spec] of Object.entries(manifest[field] ?? {})) {
      if (
        typeof spec === "string" &&
        pnpmOnlyProtocols.some((protocol) => spec.startsWith(protocol))
      ) {
        errors.push(`${label}: ${field}.${dependency} uses the pnpm-only spec "${spec}"`)
      }
    }
  }

  for (const entry of manifest.files ?? []) {
    if (typeof entry !== "string" || /[*?[{!]/.test(entry)) {
      continue
    }
    const normalized = entry.replace(/^\.\//, "")
    const present = normalized.endsWith("/")
      ? [...entries.keys()].some((path) => path.startsWith(`package/${normalized}`))
      : entries.has(`package/${normalized}`) ||
        [...entries.keys()].some((path) => path.startsWith(`package/${normalized}/`))
    if (!present) {
      errors.push(`${label}: "files" entry ${entry} is missing from the tarball`)
    }
  }

  for (const target of entryPoints(manifest)) {
    const normalized = target.replace(/^\.\//, "")
    if (!entries.has(`package/${normalized}`)) {
      errors.push(`${label}: entry point ${target} is missing from the tarball`)
    }
  }

  // Dependencies stay imports. A bundled copy can't be updated or deduplicated,
  // and some break: 2.1.0 shipped esbuild inside @naos-ui/unplugin (#620).
  for (const [path, contents] of entries) {
    for (const dependency of bundledDependencies(path, contents)) {
      const file = path.slice("package/".length, -".map".length)
      errors.push(`${label}: ${file} bundles ${dependency}`)
    }
  }

  return { errors, manifest }
}

/** Packages whose code a source map lists as a source of the published file. */
function bundledDependencies(path, contents) {
  if (!/\.[cm]?js\.map$/.test(path)) {
    return []
  }
  let sources
  try {
    sources = JSON.parse(contents.toString("utf8")).sources
  } catch {
    return []
  }
  const names = (Array.isArray(sources) ? sources : []).flatMap((source) => {
    const match = /.*(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(source ?? "")
    return match ? [match[1]] : []
  })
  return new Set(names)
}

function entryPoints(manifest) {
  const targets = new Set()
  for (const field of ["main", "module", "types"]) {
    if (typeof manifest[field] === "string") {
      targets.add(manifest[field])
    }
  }
  if (typeof manifest.bin === "string") {
    targets.add(manifest.bin)
  } else if (manifest.bin && typeof manifest.bin === "object") {
    for (const value of Object.values(manifest.bin)) {
      targets.add(value)
    }
  }
  collectExportTargets(manifest.exports, targets)
  return [...targets].filter((target) => !target.includes("*"))
}

function collectExportTargets(value, targets) {
  if (typeof value === "string") {
    if (value.startsWith("./")) {
      targets.add(value)
    }
    return
  }
  if (value && typeof value === "object") {
    for (const nested of Object.values(value)) {
      collectExportTargets(nested, targets)
    }
  }
}

/**
 * Validates every `.tgz` in `directory`. `expect` names the release subset
 * that must be present exactly once ("all", "js", "native"), or "any" to only
 * check the tarballs that are there.
 */
export function validateReleaseTarballs(
  directory,
  { expect = "any", version = releaseVersion() } = {},
) {
  if (expect !== "any" && !(expect in expectedSets)) {
    throw new Error(`Unknown --expect value: ${expect}`)
  }

  const errors = []
  const tarballs = []
  const files = readdirSync(directory)
    .filter((file) => file.endsWith(".tgz"))
    .sort()
  if (files.length === 0) {
    errors.push(`${directory}: no .tgz files found`)
  }

  const seen = new Map()
  for (const file of files) {
    const path = join(directory, file)
    let entries
    try {
      entries = readTarball(readFileSync(path))
    } catch (error) {
      errors.push(`${file}: could not read tarball (${error.message})`)
      continue
    }
    const result = validateTarballEntries(entries, { file, version })
    errors.push(...result.errors)
    if (result.manifest) {
      const { name } = result.manifest
      if (seen.has(name)) {
        errors.push(`${file}: duplicate tarball for ${name} (also ${seen.get(name)})`)
      }
      seen.set(name, file)
      tarballs.push({ name, path, version: result.manifest.version })
    }
  }

  if (expect !== "any") {
    for (const { name } of expectedSets[expect]) {
      if (!seen.has(name)) {
        errors.push(`missing tarball for ${name}`)
      }
    }
    const expectedNames = new Set(expectedSets[expect].map(({ name }) => name))
    for (const [name, file] of seen) {
      if (!expectedNames.has(name)) {
        errors.push(`${file}: ${name} is not part of the "${expect}" release subset`)
      }
    }
  }

  return { errors, tarballs }
}

export function releaseVersion() {
  return JSON.parse(readFileSync(join(rootDir, "packages/core/package.json"), "utf8")).version
}

function parseArguments(argv) {
  const options = { directory: undefined, expect: "any", version: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === "--expect" || argument === "--version") {
      const value = argv[++index]
      if (!value || value.startsWith("--")) {
        throw new Error(`${argument} needs a value`)
      }
      options[argument.slice(2)] = value
    } else if (!options.directory) {
      options.directory = argument
    } else {
      throw new Error(`Unexpected argument: ${argument}`)
    }
  }
  if (!options.directory) {
    throw new Error(
      "Usage: node scripts/check-release-tarballs.mjs <dir> [--expect all|js|native|any] [--version <v>]",
    )
  }
  return options
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { directory, expect, version } = parseArguments(process.argv.slice(2))
    const { errors, tarballs } = validateReleaseTarballs(resolve(directory), {
      expect,
      version: version ?? releaseVersion(),
    })
    if (errors.length > 0) {
      for (const error of errors) {
        console.error(`release-tarballs: ${error}`)
      }
      process.exitCode = 1
    } else {
      console.log(`release-tarballs: ${tarballs.length} tarball(s) ok`)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
