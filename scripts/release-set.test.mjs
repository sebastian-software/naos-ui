import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  javaScriptPackages,
  nativeReleaseMatrix,
  nativeTargets,
  publicPackages,
} from "./release-set.mjs"
import {
  retiredRunnerLabels,
  starterRangeErrors,
  validateReleaseSet,
} from "./check-release-set.mjs"

const rootDir = fileURLToPath(new URL("..", import.meta.url))

test("release inventory has unique packages and complete native matrix entries", () => {
  assert.equal(javaScriptPackages.length, 15)
  assert.equal(nativeTargets.length, 8)
  assert.equal(publicPackages.length, 23)
  assert.equal(new Set(publicPackages.map(({ name }) => name)).size, publicPackages.length)
  assert.equal(new Set(publicPackages.map(({ path }) => path)).size, publicPackages.length)
  assert.deepEqual(
    nativeReleaseMatrix.map(({ package: packageName }) => packageName),
    nativeTargets.map(({ name }) => name),
  )
})

test("release validation rejects a workflow that bypasses the JavaScript inventory", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.endsWith(".github/workflows/release.yml")
        ? content.replace(
            "node scripts/pack-release.mjs --out release-tarballs --js",
            "node scripts/pack-release.mjs --out release-tarballs packages/core",
          )
        : content
    },
  })

  assert.ok(errors.some((error) => error.includes("pack the JavaScript packages")))
})

test("release validation rejects stale generated publishing documentation", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.endsWith("docs/npm-publishing.md")
        ? content.replace("@naos-ui/data", "@naos-ui/not-data")
        : content
    },
  })

  assert.ok(errors.some((error) => error.includes("generated package table")))
})

test("release validation rejects a release-please version-file mismatch", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      if (!path.endsWith("release-please-config.json")) {
        return content
      }
      const config = JSON.parse(content)
      config.packages["."]["extra-files"] = config.packages["."]["extra-files"].filter(
        ({ path: packagePath }) => packagePath !== "packages/data/package.json",
      )
      return JSON.stringify(config)
    },
  })

  assert.ok(errors.some((error) => error.includes("release-please version files")))
})

test("release validation rejects dual exports that share one ESM types entry", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      if (!path.replaceAll("\\", "/").endsWith("packages/runtime/package.json")) {
        return content
      }
      const packageJson = JSON.parse(content)
      packageJson.exports["."] = {
        types: "./dist/runtime.d.mts",
        import: "./dist/runtime.mjs",
        require: "./dist/runtime.cjs",
      }
      return JSON.stringify(packageJson)
    },
  })

  assert.ok(errors.some((error) => error.includes("packages/runtime export . require")))
})

test("release validation rejects declaration maps in published builds", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.replaceAll("\\", "/").endsWith("packages/cli/tsconfig.build.json")
        ? content.replace('"declarationMap": false', '"declarationMap": true')
        : content
    },
  })

  assert.ok(errors.some((error) => error.includes("packages/cli tsconfig.build.json")))
})

test("native release targets avoid retired runner labels", () => {
  for (const { name, runner } of nativeTargets) {
    assert.ok(!retiredRunnerLabels.includes(runner), `${name} uses retired runner ${runner}`)
  }
})

const validateWithReleaseWorkflow = (edit) =>
  validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.replaceAll("\\", "/").endsWith(".github/workflows/release.yml")
        ? edit(content)
        : content
    },
  })

test("release validation rejects a release job without a timeout", () => {
  const errors = validateWithReleaseWorkflow((content) =>
    content.replace(/(name: JavaScript Packages[\s\S]*?)\n {4}timeout-minutes: \d+/, "$1"),
  )

  assert.ok(errors.some((error) => error.includes("timeout-minutes: js")))
})

for (const [label, image] of [
  ["another Node version", "node:22.0.0-alpine"],
  ["another Node version with an Alpine release", "node:22.0.0-alpine3.21"],
  ["a floating tag", "node:alpine"],
]) {
  test(`release validation rejects an Alpine smoke-test image on ${label}`, () => {
    const errors = validateWithReleaseWorkflow((content) =>
      content.replace(/node:[\d.]+-alpine/, image),
    )

    assert.ok(errors.some((error) => error.includes("Alpine smoke-test image")))
  })
}

test("release validation rejects a retired runner label on a release job", () => {
  const errors = validateWithReleaseWorkflow((content) =>
    content.replace(/(name: JavaScript Packages[\s\S]*?runs-on: )ubuntu-latest/, "$1ubuntu-20.04"),
  )

  assert.ok(errors.some((error) => error.includes("release.yml (ubuntu-20.04)")))
})

test("release validation rejects Cargo.toml version drift from the product version", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.replaceAll("\\", "/").endsWith("/Cargo.toml")
        ? content.replace(/^version = ".*"$/m, 'version = "0.0.0"')
        : content
    },
  })

  assert.ok(errors.some((error) => error.includes("Cargo.toml [workspace.package].version")))
})

test("release validation rejects loose native optionalDependencies or missing runtime peerDependency", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      if (!path.replaceAll("\\", "/").endsWith("packages/compiler/package.json")) {
        return content
      }
      const manifest = JSON.parse(content)
      manifest.optionalDependencies["@naos-ui/compiler-darwin-arm64"] = "workspace:^"
      delete manifest.peerDependencies
      return JSON.stringify(manifest)
    },
  })

  assert.ok(
    errors.some((error) => error.includes("optionalDependencies.@naos-ui/compiler-darwin-arm64")),
  )
  assert.ok(errors.some((error) => error.includes("declare @naos-ui/runtime in peerDependencies")))
})

test("release validation rejects removing the main ancestry guard or Rust version pin", () => {
  const missingAncestry = validateWithReleaseWorkflow((content) =>
    content.replace("git merge-base --is-ancestor HEAD origin/main", "true"),
  )
  assert.ok(missingAncestry.some((error) => error.includes("ancestors of origin/main")))

  const driftingRust = validateWithReleaseWorkflow((content) =>
    content.replace("toolchain: 1.100.1", "toolchain: stable"),
  )
  assert.ok(driftingRust.some((error) => error.includes("pin Rust toolchain")))
})

test("starter ranges must accept the product version or stage the next major", () => {
  const starter = (range) => ({
    "@naos-ui/core": range,
    "@naos-ui/vite": range,
    vite: "^8.0.16",
  })
  for (const [range, version] of [
    ["^1.0.0", "1.3.0"],
    ["^2.0.0", "1.3.0"],
    ["^2.0.0", "2.0.0"],
    ["^2.0.0", "2.4.1"],
    ["^2.1.0", "2.4.1"],
  ]) {
    assert.deepEqual(starterRangeErrors(starter(range), version), [], `${range} at ${version}`)
  }
  for (const [range, version] of [
    ["^1.0.0", "2.0.0"],
    ["^3.0.0", "1.3.0"],
    ["^2.1.0", "1.3.0"],
    ["^2.5.0", "2.4.1"],
    ["*", "2.0.0"],
    ["workspace:*", "2.0.0"],
  ]) {
    assert.equal(starterRangeErrors(starter(range), version).length, 2, `${range} at ${version}`)
  }
  assert.ok(
    starterRangeErrors({ "@naos-ui/core": "^1.0.0", "@naos-ui/vite": "^2.0.0" }, "1.3.0").some(
      (error) => error.includes("one range"),
    ),
  )
  assert.equal(starterRangeErrors({ vite: "^8.0.16" }, "2.0.0").length, 1)
})

test("release validation rejects a starter that lags behind the product major", () => {
  const validateAt = (version, starterRange) =>
    validateReleaseSet({
      rootDir,
      readText: (path) => {
        const content = readFileSync(path, "utf8")
        const normalized = path.replaceAll("\\", "/")
        if (normalized.endsWith("packages/core/package.json")) {
          return JSON.stringify({ ...JSON.parse(content), version })
        }
        return normalized.endsWith("templates/starter/package.json")
          ? content.replace(/("@naos-ui\/[a-z-]+": )"[^"]+"/g, `$1"${starterRange}"`)
          : content
      },
    }).filter((error) => error.includes("templates/starter"))

  assert.equal(validateAt("2.0.0", "^1.0.0").length, 4)
  assert.deepEqual(validateAt("2.0.0", "^2.0.0"), [])
  assert.deepEqual(validateAt("1.3.0", "^2.0.0"), [])
})
