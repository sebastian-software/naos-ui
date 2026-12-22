import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  formatPackageTable,
  javaScriptPackagePaths,
  nativeTargets,
  publicPackagePaths,
} from "./release-set.mjs"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const documentationStart = "<!-- release-set:start -->"
const documentationEnd = "<!-- release-set:end -->"
const minimumNodeEngine = ">=24.0.0"
// Trusted Publishing (npm OIDC) needs npm 11.5.1 or newer. Node 24.5.0 is the
// first Node 24 release that bundles it, and every later Node release does too.
const minimumReleaseNode = "24.5.0"
const minimumReleaseNpm = "11.5.1"
// GitHub-hosted labels that no longer get a runner. A job on one of them either
// fails as "not supported" or waits in the queue for a day (#332).
export const retiredRunnerLabels = Object.freeze([
  "macos-11",
  "macos-12",
  "macos-13",
  "macos-14",
  "ubuntu-18.04",
  "ubuntu-20.04",
  "windows-2019",
])

export function validateReleaseSet({
  rootDir: validationRoot = rootDir,
  readText = readFile,
} = {}) {
  const errors = []
  const read = (path) => readText(join(validationRoot, path))
  const readJson = (path) => JSON.parse(read(path))
  const packageJsonByPath = new Map(
    publicPackagePaths.map((packagePath) => [
      packagePath,
      readJson(join(packagePath, "package.json")),
    ]),
  )
  const expectedVersion = packageJsonByPath.get("packages/core")?.version
  const rootPackageJson = readJson("package.json")

  check(
    rootPackageJson.version === expectedVersion,
    `root product version must be ${expectedVersion}`,
    errors,
  )
  check(
    rootPackageJson.engines?.node === minimumNodeEngine,
    `root package.json must require Node ${minimumNodeEngine}`,
    errors,
  )
  check(
    readJson("templates/starter/package.json").engines?.node === minimumNodeEngine,
    `templates/starter must require Node ${minimumNodeEngine}`,
    errors,
  )

  const starterPackage = readJson("templates/starter/package.json")
  errors.push(
    ...starterRangeErrors(
      { ...starterPackage.dependencies, ...starterPackage.devDependencies },
      expectedVersion,
    ),
  )

  for (const packagePath of publicPackagePaths) {
    const packageJson = packageJsonByPath.get(packagePath)
    check(
      packageJson?.version === expectedVersion,
      `${packagePath} version must be ${expectedVersion}`,
      errors,
    )
    check(packageJson?.license === "Apache-2.0", `${packagePath} must use Apache-2.0`, errors)
    check(
      packageJson?.engines?.node === minimumNodeEngine,
      `${packagePath} must require Node ${minimumNodeEngine}`,
      errors,
    )
    check(
      packageJson?.publishConfig?.access === "public",
      `${packagePath} must publish publicly`,
      errors,
    )
    check(
      packageJson?.repository?.url === "git+https://github.com/sebastian-software/naos-ui.git",
      `${packagePath} repository must point at the GitHub repository`,
      errors,
    )
    check(
      packageJson?.repository?.directory === packagePath,
      `${packagePath} repository directory must match`,
      errors,
    )
    check(
      packageJson?.bugs === "https://github.com/sebastian-software/naos-ui/issues",
      `${packagePath} bugs URL must match`,
      errors,
    )
  }

  for (const packagePath of javaScriptPackagePaths) {
    const packageJson = packageJsonByPath.get(packagePath)
    if (packagePath === "packages/primitives") {
      check(
        packageJson?.scripts?.build === "node scripts/build-primitives.mjs",
        `${packagePath} must build with the primitives compiler script`,
        errors,
      )
    } else if (packagePath === "packages/compiler-wasm") {
      check(
        packageJson?.scripts?.build === "node ../../scripts/build-wasm-binding.mjs && tsdown",
        `${packagePath} must build the wasm binding before tsdown`,
        errors,
      )
      check(
        packageJson?.files?.includes("native/naos-compiler.wasm"),
        `${packagePath} must publish the wasm binding`,
        errors,
      )
    } else {
      check(
        packageJson?.scripts?.build === "tsdown",
        `${packagePath} must build with tsdown`,
        errors,
      )
    }
    check(packageJson?.files?.includes("dist/"), `${packagePath} must publish dist files`, errors)
    check(
      typeof packageJson?.types === "string" &&
        packageJson.types.startsWith("./dist/") &&
        packageJson.types.endsWith(".d.mts"),
      `${packagePath} package-level types must point at dist .d.mts`,
      errors,
    )
    checkExportTypes(packageJson?.exports, packagePath, errors)
    if (packagePath !== "packages/primitives") {
      // Published packages ship only dist/, so declaration maps would point at
      // src/ files that consumers don't have.
      check(
        readJson(join(packagePath, "tsconfig.build.json"))?.compilerOptions?.declarationMap ===
          false,
        `${packagePath} tsconfig.build.json must disable declarationMap`,
        errors,
      )
    }
  }

  const compilerPackage = packageJsonByPath.get("packages/compiler")
  const optionalDependencies = compilerPackage?.optionalDependencies ?? {}
  const optionalDependencyNames = Object.keys(optionalDependencies).sort()
  check(
    arrayEquals(optionalDependencyNames, nativeTargets.map(({ name }) => name).sort()),
    "@naos-ui/compiler optionalDependencies must match native package matrix",
    errors,
  )
  for (const { name } of nativeTargets) {
    check(
      optionalDependencies[name] === "workspace:*",
      `@naos-ui/compiler optionalDependencies.${name} must use exact workspace:* locking`,
      errors,
    )
  }
  check(
    typeof compilerPackage?.peerDependencies?.["@naos-ui/runtime"] === "string" &&
      compilerPackage.peerDependencies["@naos-ui/runtime"].length > 0,
    "@naos-ui/compiler must declare @naos-ui/runtime in peerDependencies",
    errors,
  )

  for (const target of nativeTargets) {
    const packageJson = packageJsonByPath.get(target.path)
    check(
      packageJson?.name === target.name,
      `${target.path} package name must be ${target.name}`,
      errors,
    )
    check(packageJson?.type === "commonjs", `${target.name} must be CommonJS`, errors)
    check(
      packageJson?.main === "./naos-node.node",
      `${target.name} main must point at the .node artifact`,
      errors,
    )
    check(
      packageJson?.os?.[0] === target.os,
      `${target.name} os metadata must be ${target.os}`,
      errors,
    )
    check(
      packageJson?.cpu?.[0] === target.cpu,
      `${target.name} cpu metadata must be ${target.cpu}`,
      errors,
    )
    if (target.libc) {
      check(
        packageJson?.libc?.[0] === target.libc,
        `${target.name} libc metadata must be ${target.libc}`,
        errors,
      )
    }
  }

  const cargoToml = read("Cargo.toml")
  const workspacePackageStart = cargoToml.indexOf("[workspace.package]")
  const nextCargoSection =
    workspacePackageStart === -1 ? -1 : cargoToml.indexOf("\n[", workspacePackageStart + 1)
  const workspacePackageSection =
    workspacePackageStart === -1
      ? ""
      : cargoToml.slice(
          workspacePackageStart,
          nextCargoSection === -1 ? undefined : nextCargoSection,
        )
  check(
    new RegExp(`^version\\s*=\\s*"${escapeRegExp(expectedVersion)}"\\s*$`, "m").test(
      workspacePackageSection,
    ),
    `Cargo.toml [workspace.package].version must match product version ${expectedVersion}`,
    errors,
  )
  const rustToolchain = read("rust-toolchain.toml")
  const pinnedRustVersion = rustToolchain.match(/^channel\s*=\s*"(\d+\.\d+\.\d+)"\s*$/m)?.[1]
  check(
    typeof pinnedRustVersion === "string",
    "rust-toolchain.toml must pin an exact Rust version",
    errors,
  )
  check(
    read("crates/naos-core/Cargo.toml").includes("publish = false"),
    "naos-core must remain unpublished",
    errors,
  )
  check(
    read("crates/naos-node/Cargo.toml").includes("publish = false"),
    "naos-node must remain unpublished",
    errors,
  )
  check(read(".npmrc").includes("provenance=true"), ".npmrc must enable npm provenance", errors)

  const releasePlease = readJson("release-please-config.json")
  const releasePleasePackages = Object.keys(releasePlease.packages ?? {}).sort()
  check(
    arrayEquals(releasePleasePackages, ["."]),
    "release-please must define exactly one root product release",
    errors,
  )
  check(
    releasePlease["release-type"] === "node",
    "release-please root product must use the node release strategy",
    errors,
  )
  check(
    releasePlease.packages?.["."]?.component === "naos-ui",
    "release-please root component must be naos-ui",
    errors,
  )
  check(
    releasePlease["include-component-in-tag"] === true,
    "release-please product tags must include the naos-ui component",
    errors,
  )
  const releaseVersionFiles = (releasePlease.packages?.["."]?.["extra-files"] ?? [])
    .filter(({ type, jsonpath }) => type === "json" && jsonpath === "$.version")
    .map(({ path }) => path)
    .sort()
  const expectedReleaseVersionFiles = publicPackagePaths
    .map((packagePath) => `${packagePath}/package.json`)
    .sort()
  check(
    arrayEquals(releaseVersionFiles, expectedReleaseVersionFiles),
    "release-please version files must match the public release set",
    errors,
  )
  const hasCargoVersionExtraFile = (releasePlease.packages?.["."]?.["extra-files"] ?? []).some(
    ({ type, path, jsonpath }) =>
      type === "toml" && path === "Cargo.toml" && jsonpath === "$.workspace.package.version",
  )
  check(
    hasCargoVersionExtraFile,
    "release-please must bump Cargo.toml [workspace.package].version",
    errors,
  )

  const releaseWorkflow = read(".github/workflows/release.yml")
  const releaseNodeVersions = [...releaseWorkflow.matchAll(/node-version:\s*(\S+)/g)].map(
    ([, version]) => version,
  )
  check(
    releaseNodeVersions.length > 0 &&
      releaseNodeVersions.every(
        (version) =>
          /^\d+\.\d+\.\d+$/.test(version) && compareVersions(version, minimumReleaseNode) >= 0,
      ),
    `release workflow must pin exact Node versions >= ${minimumReleaseNode} (npm >= ${minimumReleaseNpm} for Trusted Publishing)`,
    errors,
  )
  check(
    releaseWorkflow.includes("package-manager-cache: false"),
    "release workflow must disable package-manager cache",
    errors,
  )
  // Matches node:<version>-alpine and node:<version>-alpine3.24, digest or not.
  const alpineNodeVersions = [
    ...releaseWorkflow.matchAll(/node:([^\s@:]*?)-alpine[\d.]*[@\s]/g),
  ].map(([, version]) => version)
  check(
    alpineNodeVersions.length > 0 &&
      alpineNodeVersions.every((version) => releaseNodeVersions.includes(version)),
    "release workflow Alpine smoke-test image must use the pinned release Node version",
    errors,
  )
  const retiredRunners = [
    ...nativeTargets.map(({ name, runner }) => ({ name, runner })),
    ...[...releaseWorkflow.matchAll(/^\s+runs-on:\s*(\S+)/gm)].map(([, runner]) => ({
      name: "release.yml",
      runner,
    })),
  ].filter(({ runner }) => retiredRunnerLabels.includes(runner))
  check(
    retiredRunners.length === 0,
    `release jobs must not use retired runner labels: ${retiredRunners
      .map(({ name, runner }) => `${name} (${runner})`)
      .join(", ")}`,
    errors,
  )
  const [workflowHeader, workflowJobs = ""] = releaseWorkflow.split(/^jobs:/m)
  const jobSections = splitJobs(workflowJobs)
  const jobsWithoutTimeout = [...jobSections]
    .filter(([, text]) => !/^ {4}timeout-minutes:\s*\d+/m.test(text))
    .map(([name]) => name)
  check(
    jobsWithoutTimeout.length === 0,
    `release workflow jobs must set timeout-minutes: ${jobsWithoutTimeout.join(", ")}`,
    errors,
  )
  const jobsWith = (pattern) =>
    [...jobSections].filter(([, text]) => pattern.test(text)).map(([name]) => name)
  check(
    !/id-token:\s*write/.test(workflowHeader) &&
      arrayEquals(jobsWith(/id-token:\s*write/), ["publish"]),
    "release workflow must grant npm OIDC (id-token: write) to the publish job only",
    errors,
  )
  check(
    !workflowHeader.includes("secrets.") &&
      jobsWith(/secrets\./).every((name) => name === "publish"),
    "release workflow must expose secrets (the npm token) to the publish job only",
    errors,
  )
  check(
    !/id-token|secrets\./.test(jobSections.get("publish-dry-run") ?? "") &&
      (jobSections.get("publish-dry-run") ?? "").includes(
        "node scripts/publish-release.mjs release-tarballs --dry-run",
      ),
    "release workflow dry runs must publish from a job without credentials",
    errors,
  )
  check(
    releaseWorkflow.includes("startsWith(github.event.release.tag_name, 'naos-ui-v')"),
    "release workflow must publish only coordinated naos-ui releases",
    errors,
  )
  check(
    releaseWorkflow.includes("git merge-base --is-ancestor HEAD origin/main"),
    "release workflow must verify release commits are ancestors of origin/main",
    errors,
  )
  if (pinnedRustVersion) {
    const releaseRustToolchains = [
      ...releaseWorkflow.matchAll(/^\s+toolchain:\s*"?([^"\s]+)"?/gm),
    ].map(([, version]) => version)
    check(
      releaseRustToolchains.length > 0 &&
        releaseRustToolchains.every((version) => version === pinnedRustVersion),
      `release workflow must pin Rust toolchain ${pinnedRustVersion} from rust-toolchain.toml`,
      errors,
    )
  }
  check(
    releaseWorkflow.includes("release-set:"),
    "release workflow must resolve the release inventory",
    errors,
  )
  check(
    releaseWorkflow.includes("node scripts/release-set.mjs --github-output"),
    "release workflow must derive its native matrix from the release inventory",
    errors,
  )
  check(
    releaseWorkflow.includes("fromJSON(needs.release-set.outputs.native_matrix)"),
    "release workflow must consume the generated native matrix",
    errors,
  )
  check(
    releaseWorkflow.includes("node scripts/pack-release.mjs --out release-tarballs --js"),
    "release workflow must pack the JavaScript packages from the release inventory",
    errors,
  )
  check(
    releaseWorkflow.includes("node scripts/check-release-tarballs.mjs"),
    "release workflow must check the packed release tarballs",
    errors,
  )
  check(
    releaseWorkflow.includes("node scripts/publish-release.mjs"),
    "release workflow must publish through scripts/publish-release.mjs",
    errors,
  )
  check(
    !/\bnpm publish\b/.test(releaseWorkflow),
    "release workflow must not run npm publish directly (it ships workspace: specs and no LICENSE)",
    errors,
  )
  check(
    !releaseWorkflow.includes("packages=("),
    "release workflow must not keep a hand-written JavaScript package list",
    errors,
  )

  const runbook = read("docs/npm-publishing.md")
  check(
    extractMarkedBlock(runbook, documentationStart, documentationEnd) === formatPackageTable(),
    "npm publishing runbook generated package table must match the public release set",
    errors,
  )

  const manifest = readJson(".release-please-manifest.json")
  check(
    arrayEquals(Object.keys(manifest), ["."]) && manifest["."] === expectedVersion,
    `release manifest must contain only the root product at ${expectedVersion}`,
    errors,
  )

  return errors
}

/**
 * Checks the starter's `@naos-ui/*` ranges against the product version.
 * `verify:fresh-project` swaps them for local tarballs, so it can't notice a
 * starter that would install an older major. Each caret range must accept
 * `productVersion`, or be `^<next major>.0.0`: the starter moves to a new major
 * before Release Please bumps the packages.
 */
export function starterRangeErrors(dependencies, productVersion) {
  const productMajor = Number.parseInt(productVersion, 10)
  const nextMajorRange = `^${productMajor + 1}.0.0`
  const entries = Object.entries(dependencies).filter(([name]) => name.startsWith("@naos-ui/"))
  if (entries.length === 0) return ["templates/starter must depend on @naos-ui packages"]
  const errors = []
  for (const [name, range] of entries) {
    const minimum = /^\^(\d+\.\d+\.\d+)$/.exec(range)?.[1]
    const acceptsProduct =
      minimum !== undefined &&
      Number.parseInt(minimum, 10) === productMajor &&
      compareVersions(minimum, productVersion) <= 0
    check(
      acceptsProduct || range === nextMajorRange,
      `templates/starter ${name} range ${range} must accept product version ${productVersion} or be ${nextMajorRange} ahead of the next major`,
      errors,
    )
  }
  check(
    new Set(entries.map(([, range]) => range)).size === 1,
    "templates/starter must use one range for all @naos-ui packages",
    errors,
  )
  return errors
}

/**
 * Checks the Node and npm that will run `npm publish`. Trusted Publishing needs
 * npm 11.5.1 or newer (#337); the packages themselves require Node 24.
 */
export function validateReleaseToolchain({ nodeVersion, npmVersion }) {
  const errors = []
  check(
    compareVersions(nodeVersion, "24.0.0") >= 0,
    `release publishing needs Node 24 or newer, found ${nodeVersion}`,
    errors,
  )
  check(
    compareVersions(npmVersion, minimumReleaseNpm) >= 0,
    `release publishing needs npm ${minimumReleaseNpm} or newer for Trusted Publishing, found ${npmVersion}`,
    errors,
  )
  return errors
}

export function compareVersions(left, right) {
  const parse = (version) =>
    String(version)
      .replace(/^v/, "")
      .split("-")[0]
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0)
  const [a, b] = [parse(left), parse(right)]
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) {
      return (a[index] ?? 0) - (b[index] ?? 0)
    }
  }
  return 0
}

function readFile(path) {
  return readFileSync(path, "utf8")
}

function check(condition, message, errors) {
  if (!condition) {
    errors.push(message)
  }
}

// Splits the text after `jobs:` into job id -> job body (two-space job keys).
function splitJobs(jobsText) {
  const sections = new Map()
  let current
  for (const line of jobsText.split("\n")) {
    const match = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)
    if (match) {
      current = match[1]
      sections.set(current, "")
    } else if (current) {
      sections.set(current, `${sections.get(current)}${line}\n`)
    }
  }
  return sections
}

function arrayEquals(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function checkExportTypes(exports, packagePath, errors) {
  if (!exports || typeof exports !== "object") {
    errors.push(`${packagePath} must define exports`)
    return
  }

  for (const [exportName, exportValue] of Object.entries(exports)) {
    if (exportName.endsWith(".json")) {
      check(
        typeof exportValue === "string" &&
          exportValue.startsWith("./dist/") &&
          exportValue.endsWith(".json"),
        `${packagePath} export ${exportName} must point at a dist .json file`,
        errors,
      )
      continue
    }

    if (!exportValue || typeof exportValue !== "object" || Array.isArray(exportValue)) {
      errors.push(`${packagePath} export ${exportName} must be an object`)
      continue
    }

    if ("require" in exportValue) {
      // Dual ESM/CJS exports need a declaration file per format, or CommonJS
      // consumers get ESM types (TS1479).
      checkExportCondition(exportValue, "import", ".mjs", ".d.mts", packagePath, exportName, errors)
      checkExportCondition(
        exportValue,
        "require",
        ".cjs",
        ".d.cts",
        packagePath,
        exportName,
        errors,
      )
      check(
        !("types" in exportValue),
        `${packagePath} export ${exportName} must put types inside its import and require conditions`,
        errors,
      )
      continue
    }

    const types = exportValue.types
    check(
      typeof types === "string" && types.startsWith("./dist/") && types.endsWith(".d.mts"),
      `${packagePath} export ${exportName} types must point at dist .d.mts`,
      errors,
    )
  }
}

function checkExportCondition(
  exportValue,
  conditionName,
  jsExtension,
  typesExtension,
  packagePath,
  exportName,
  errors,
) {
  const condition = exportValue[conditionName]
  check(
    typeof condition?.types === "string" &&
      condition.types.startsWith("./dist/") &&
      condition.types.endsWith(typesExtension) &&
      typeof condition.default === "string" &&
      condition.default.startsWith("./dist/") &&
      condition.default.endsWith(jsExtension) &&
      Object.keys(condition)[0] === "types",
    `${packagePath} export ${exportName} ${conditionName} must be { types: dist ${typesExtension}, default: dist ${jsExtension} }`,
    errors,
  )
}

function extractMarkedBlock(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker)
  const end = text.indexOf(endMarker)
  if (start === -1 || end === -1 || end < start) {
    return undefined
  }
  return text.slice(start + startMarker.length, end).trim()
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const errors = validateReleaseSet()
  if (errors.length > 0) {
    for (const error of errors) {
      console.error(`release-set: ${error}`)
    }
    process.exitCode = 1
  }
}
