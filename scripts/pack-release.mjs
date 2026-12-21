// Packs release packages with pnpm, the one command the release workflow and
// `pnpm verify:fresh-project` share (#331, #378). `pnpm pack` rewrites
// `workspace:` specs to real versions and adds the root LICENSE; plain
// `npm pack` / `npm publish` do neither.
//
// Usage: node scripts/pack-release.mjs --out <dir> (--js | --native | --all | <package-path>...)

import { spawnSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { javaScriptPackagePaths, nativeTargets, publicPackagePaths } from "./release-set.mjs"

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)))

/**
 * Packs one workspace package into `destination` and returns the tarball path.
 */
export function packReleasePackage(packagePath, packDestination, { cwd = rootDir } = {}) {
  // pnpm resolves a relative --pack-destination against --dir, so pass an
  // absolute path.
  const destination = resolve(cwd, packDestination)
  mkdirSync(destination, { recursive: true })
  const result = runTool(
    "pnpm",
    ["--dir", resolve(cwd, packagePath), "pack", "--pack-destination", destination, "--json"],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`pnpm pack failed for ${packagePath} with exit ${result.status}`)
  }
  const { filename } = parsePackOutput(result.stdout, packagePath)
  return resolve(destination, filename)
}

/**
 * Runs pnpm or npm. On Windows both are .cmd shims that only start through a
 * shell, and Node doesn't quote an argument array for the shell (DEP0190), so
 * build the quoted command line here.
 */
export function runTool(command, args, options = {}) {
  if (process.platform !== "win32") {
    return spawnSync(command, args, options)
  }
  return spawnSync([command, ...args].map(quoteForCmd).join(" "), { ...options, shell: true })
}

export function quoteForCmd(argument) {
  if (/^[\w\-.:\\/=@]+$/.test(argument)) {
    return argument
  }
  // Double trailing backslashes so they don't escape the closing quote.
  const escaped = argument.replaceAll('"', '""').replace(/(\\+)$/, "$1$1")
  return `"${escaped}"`
}

function parsePackOutput(stdout, packagePath) {
  const start = stdout.indexOf("{")
  if (start === -1) {
    throw new Error(`pnpm pack printed no JSON for ${packagePath}: ${stdout}`)
  }
  const output = JSON.parse(stdout.slice(start))
  if (typeof output.filename !== "string") {
    throw new Error(`pnpm pack output for ${packagePath} has no filename`)
  }
  return output
}

function selectPaths(argv) {
  const paths = []
  for (const argument of argv) {
    if (argument === "--js") {
      paths.push(...javaScriptPackagePaths)
    } else if (argument === "--native") {
      paths.push(...nativeTargets.map(({ path }) => path))
    } else if (argument === "--all") {
      paths.push(...publicPackagePaths)
    } else if (publicPackagePaths.includes(argument)) {
      paths.push(argument)
    } else {
      throw new Error(`${argument} is not a public release package path`)
    }
  }
  return paths
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const argv = process.argv.slice(2)
    const outIndex = argv.indexOf("--out")
    if (outIndex === -1 || !argv[outIndex + 1]) {
      throw new Error(
        "Usage: node scripts/pack-release.mjs --out <dir> (--js | --native | --all | <package-path>...)",
      )
    }
    const destination = resolve(argv[outIndex + 1])
    const paths = selectPaths(
      argv.filter((_, index) => index !== outIndex && index !== outIndex + 1),
    )
    if (paths.length === 0) {
      throw new Error("Name at least one package path, or pass --js, --native, or --all.")
    }
    for (const packagePath of paths) {
      const tarball = packReleasePackage(packagePath, destination)
      console.log(`packed ${packagePath} -> ${tarball}`)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
