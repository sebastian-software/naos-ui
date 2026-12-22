#!/usr/bin/env node
// Builds every benchmark app of every framework into one self-contained
// static "variant" directory:
//
//   benchmarks/dist/<label>/<framework>/<bench>/index.html
//   benchmarks/dist/<label>/bench-manifest.json
//
// Usage: node runner/build.mjs [--label current] [--out <dir>] [--minify]
//                              [--framework naos,vanilla] [--skip-deps]
//
// Unless --skip-deps is given, the Naos toolchain the apps are compiled with
// (native compiler binding + core/runtime/compiler/vite packages) is rebuilt
// first, so a variant can never silently contain a stale runtime.

import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { listOption, parseArgs } from "./args.mjs"

const benchmarksDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const workspaceDir = resolve(benchmarksDir, "..")

const { options } = parseArgs(process.argv.slice(2), {
  booleans: ["minify", "skip-deps", "help"],
  values: ["label", "out", "framework"],
})

if (options.help) {
  console.log(
    "Usage: pnpm bench:build [--label current] [--out <dir>] [--minify] [--framework a,b] [--skip-deps]",
  )
  process.exit(0)
}

const label = options.label ?? "current"
const outDir = resolve(options.out ?? join(benchmarksDir, "dist", label))
const minify = Boolean(options.minify)
const frameworkFilter = listOption(options.framework)

function run(command, args, cwd) {
  console.log(`$ ${command} ${args.join(" ")}`)
  execFileSync(command, args, { cwd, stdio: "inherit" })
}

function git(args) {
  try {
    return execFileSync("git", args, { cwd: workspaceDir, encoding: "utf8" }).trim()
  } catch {
    return ""
  }
}

async function hashDirectory(directory) {
  const hash = createHash("sha256")
  const entries = (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  for (const file of entries) {
    hash.update(relative(directory, file))
    hash.update(await readFile(file))
  }
  return hash.digest("hex").slice(0, 16)
}

/** pnpm may not be on PATH (corepack); reuse the pnpm that launched this script if any. */
function pnpm(args) {
  const launcher = process.env.npm_execpath
  if (launcher && /pnpm/.test(launcher)) {
    if (/\.[cm]?js$/.test(launcher)) run(process.execPath, [launcher, ...args], workspaceDir)
    else run(launcher, args, workspaceDir)
  } else {
    run("pnpm", args, workspaceDir)
  }
}

if (!options["skip-deps"]) {
  // Order matters: the native binding first, then the packages that the Vite
  // plugin and the generated code import from their dist/ output.
  pnpm(["-w", "build:native"])
  for (const name of ["core", "runtime", "virtual", "compiler", "vite"]) {
    pnpm(["--filter", `@naos-ui/${name}`, "build"])
  }
}

const frameworks = (await readdir(join(benchmarksDir, "apps"), { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => existsSync(join(benchmarksDir, "apps", name, "build.mjs")))
  .filter((name) => !frameworkFilter || frameworkFilter.includes(name))
  .sort()

if (frameworks.length === 0) {
  console.error("No benchmark frameworks matched.")
  process.exit(1)
}

await mkdir(outDir, { recursive: true })

/** Keep apps of frameworks that are not rebuilt in this invocation. */
let previousApps = []
try {
  const previous = JSON.parse(await readFile(join(outDir, "bench-manifest.json"), "utf8"))
  previousApps = previous.apps.filter((app) => !frameworks.includes(app.framework))
} catch {
  // no previous manifest
}

const apps = [...previousApps]
for (const framework of frameworks) {
  const frameworkOut = join(outDir, framework)
  await rm(frameworkOut, { force: true, recursive: true })
  console.log(`\nBuilding ${framework} -> ${relative(process.cwd(), frameworkOut) || frameworkOut}`)
  const module = await import(
    pathToFileURL(join(benchmarksDir, "apps", framework, "build.mjs")).href
  )
  const built = await module.build({ minify, outDir: frameworkOut })
  for (const { bench, path } of built) {
    const directory = join(frameworkOut, path)
    if (!existsSync(join(directory, "index.html"))) {
      throw new Error(`${framework}/${bench}: build produced no index.html in ${directory}`)
    }
    apps.push({
      bench,
      framework,
      hash: await hashDirectory(directory),
      path: `${framework}/${path}`,
    })
  }
}

apps.sort((a, b) => `${a.framework}/${a.bench}`.localeCompare(`${b.framework}/${b.bench}`))

const manifest = {
  apps,
  builtAt: new Date().toISOString(),
  git: {
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
    dirty: git(["status", "--porcelain"]) !== "",
    sha: git(["rev-parse", "HEAD"]),
  },
  label,
  minify,
  mode: "production",
  workspace: workspaceDir,
}
await writeFile(join(outDir, "bench-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)

console.log(`\nBuilt ${apps.length} apps into ${outDir}`)
for (const app of apps) console.log(`  ${app.framework}/${app.bench}  ${app.hash}`)
