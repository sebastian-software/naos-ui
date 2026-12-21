// Publishes the packed release tarballs to npm (#336).
//
// Usage: node scripts/publish-release.mjs <dir> [--dry-run]
//
// The release workflow runs this once, in its final job, after every check has
// passed and every tarball has been built. It:
//
// - refuses to run on a Node/npm that can't do Trusted Publishing,
// - checks that <dir> holds exactly one valid tarball per public package,
// - publishes the native packages first, then the JavaScript packages in
//   release-set order, and
// - skips every package whose version is already on npm, so rerunning the
//   workflow after a partial publish finishes the release instead of failing.

import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { validateReleaseToolchain } from "./check-release-set.mjs"
import { validateReleaseTarballs } from "./check-release-tarballs.mjs"
import { javaScriptPackages, nativeTargets } from "./release-set.mjs"

const publishOrder = [...nativeTargets, ...javaScriptPackages].map(({ name }) => name)

export function publishRelease({
  directory,
  dryRun,
  run = runNpm,
  log = console.log,
  nodeVersion = process.versions.node,
  version,
}) {
  const npmVersion = run(["--version"]).stdout.trim()
  const toolchainErrors = validateReleaseToolchain({ nodeVersion, npmVersion })
  if (toolchainErrors.length > 0) {
    throw new Error(toolchainErrors.join("\n"))
  }

  const { errors, tarballs } = validateReleaseTarballs(directory, { expect: "all", version })
  if (errors.length > 0) {
    throw new Error(`Release tarballs failed validation:\n${errors.join("\n")}`)
  }

  const ordered = [...tarballs].sort(
    (left, right) => publishOrder.indexOf(left.name) - publishOrder.indexOf(right.name),
  )
  const summary = { published: [], skipped: [] }
  for (const tarball of ordered) {
    const spec = `${tarball.name}@${tarball.version}`
    if (isPublished(spec, run)) {
      log(`skip ${spec}: already on npm`)
      summary.skipped.push(spec)
      continue
    }

    const args = ["publish", tarball.path, "--access", "public", "--provenance"]
    if (dryRun) {
      args.push("--dry-run")
    }
    log(`${dryRun ? "dry-run publish" : "publish"} ${spec}`)
    const result = run(args, { inherit: true })
    if (result.status !== 0) {
      throw new Error(
        `npm publish failed for ${spec} (exit ${result.status}). ` +
          "Fix the cause and rerun the workflow: packages that are already on npm are skipped.",
      )
    }
    summary.published.push(spec)
  }

  log(
    `${dryRun ? "dry run: would publish" : "published"} ${summary.published.length}, ` +
      `skipped ${summary.skipped.length} already on npm`,
  )
  return summary
}

/**
 * Returns whether `name@version` exists on the registry. npm prints nothing for
 * a missing version of an existing package and fails with E404 for a package
 * that doesn't exist yet. Any other failure is an error, so a network problem
 * can't make a published version look missing (or the other way round).
 */
export function isPublished(spec, run = runNpm) {
  const result = run(["view", spec, "version", "--json"])
  if (result.status === 0) {
    return result.stdout.trim() !== ""
  }
  if (/\bE404\b/.test(`${result.stdout}\n${result.stderr}`)) {
    return false
  }
  throw new Error(
    `npm view ${spec} failed (exit ${result.status}):\n${result.stderr || result.stdout}`,
  )
}

function runNpm(args, { inherit = false } = {}) {
  const result = spawnSync("npm", args, {
    encoding: "utf8",
    // npm is a .cmd shim on Windows, which needs a shell to run.
    shell: process.platform === "win32",
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  })
  if (result.error) {
    throw result.error
  }
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2)
  const dryRun = argv.includes("--dry-run")
  const positional = argv.filter((argument) => argument !== "--dry-run")
  try {
    if (positional.length !== 1) {
      throw new Error("Usage: node scripts/publish-release.mjs <dir> [--dry-run]")
    }
    publishRelease({ directory: resolve(positional[0]), dryRun })
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
