import { spawn } from "node:child_process"
import {
  access,
  cp,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { checkAgentGuide, starterDir } from "./agent-guide.mjs"
import { validateReleaseTarballs } from "./check-release-tarballs.mjs"
import { packReleasePackage } from "./pack-release.mjs"
import { javaScriptPackages, nativeTargets, publicPackages } from "./release-set.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, "..")
const args = new Set(process.argv.slice(2))
const keep = args.has("--keep")
const smokePackageName = "naos-fresh-project-smoke"
// The project is copied from templates/starter, the project docs/agents.md
// walks coding agents through, so the smoke component is the starter's counter.
const smokeTagName = "app-counter"

const workspace = await mkdtemp(join(tmpdir(), "naos-fresh-project-"))
const artifactsDir = join(workspace, "artifacts")
const unbuiltArtifactsDir = join(workspace, "artifacts-unbuilt")
const appDir = join(workspace, "app")

try {
  await phase("check the agent guide matches the starter", async () => {
    // The guide shows every starter file; this run proves the starter itself.
    const { errors, upToDate } = checkAgentGuide()
    if (errors.length > 0) throw new Error(errors.join("\n"))
    if (!upToDate) {
      throw new Error(
        "docs/agents.md is out of date with templates/starter; run pnpm sync:agent-guide",
      )
    }
  })

  await phase("build workspace packages", async () => {
    await run("pnpm", ["build"], { cwd: root })
  })

  const tarballs = await phase("pack workspace packages", async () => {
    // Same command the release workflow publishes from (#378).
    const packed = new Map()
    const hostNative = currentNativePackageName()
    for (const { name, path } of publicPackages) {
      // Native packages for other platforms have no binary on this host, so
      // they're packed aside and left out of the tarball check.
      const isOtherNative =
        nativeTargets.some((target) => target.name === name) && name !== hostNative
      const destination = isOtherNative ? unbuiltArtifactsDir : artifactsDir
      packed.set(name, packReleasePackage(path, destination, { cwd: root }))
    }
    const { errors } = validateReleaseTarballs(artifactsDir)
    if (errors.length > 0) {
      throw new Error(`packed tarballs failed the release check:\n${errors.join("\n")}`)
    }
    return packed
  })

  await phase("copy the starter project", async () => {
    // A local install or build in the starter must not leak into the copy.
    await cp(starterDir, appDir, {
      recursive: true,
      filter: (source) =>
        !relative(starterDir, source)
          .split(sep)
          .some((segment) => segment === "node_modules" || segment === "dist"),
    })
    await writeVerifierOverlay(appDir, tarballs)
  })

  await phase("install temporary project", async () => {
    await run("pnpm", ["install"], { cwd: appDir })
  })

  await phase("verify native compiler package resolution", async () => {
    await run("node", ["verify-native.mjs"], { cwd: appDir })
  })

  await phase("verify packed primitive exports and declarations", async () => {
    await run("node", ["verify-primitives.mjs"], { cwd: appDir })
    await run(
      "pnpm",
      [
        "exec",
        "tsc",
        "--ignoreConfig",
        "--noEmit",
        "--strict",
        "--module",
        "nodenext",
        "--lib",
        "dom,es2023",
        "verify-primitives.mts",
      ],
      { cwd: appDir },
    )
  })

  await phase("verify CLI package bin", async () => {
    await run("pnpm", ["exec", "naos", "info", "--json"], { cwd: appDir })
  })

  await phase("verify CLI bin through an npm-style symlink", async () => {
    // pnpm's .bin shim calls the real file; npm and Yarn link a symlink
    // instead, so process.argv[1] is the link path (#335). Windows uses
    // command shims, and file symlinks there need extra privileges.
    if (process.platform === "win32") {
      console.log("[fresh-project] skipping symlink check on Windows")
      return
    }
    const cliPackageDir = await realpath(join(appDir, "node_modules", "@naos-ui", "cli"))
    const cliPackageJson = JSON.parse(await readFile(join(cliPackageDir, "package.json"), "utf8"))
    const link = join(workspace, "naos-bin-link")
    await symlink(join(cliPackageDir, cliPackageJson.bin.naos), link)
    const stdout = await capture("node", [link, "info", "--json"], { cwd: appDir })
    const info = JSON.parse(stdout)
    if (typeof info.native?.coreVersion !== "string") {
      throw new Error(`naos info through a symlink printed unexpected output: ${stdout}`)
    }
  })

  await phase("verify CLI writes into missing output directories", async () => {
    await run(
      "pnpm",
      [
        "exec",
        "naos",
        "compile",
        "src/app-counter.wc.tsx",
        "-o",
        "cli-out/js/app-counter.js",
        "--dts",
      ],
      { cwd: appDir },
    )
    await run(
      "pnpm",
      [
        "exec",
        "naos",
        "prerender",
        "src/app-counter.wc.tsx",
        "-o",
        "cli-out/html/app-counter.html",
      ],
      { cwd: appDir },
    )
    assertIncludes(
      await readFile(join(appDir, "cli-out", "js", "app-counter.js"), "utf8"),
      smokeTagName,
    )
    assertIncludes(
      await readFile(join(appDir, "cli-out", "html", "app-counter.html"), "utf8"),
      smokeTagName,
    )
    await access(join(appDir, "cli-out", "js", "app-counter.js.map"))
    assertIncludes(
      await readFile(join(appDir, "cli-out", "js", "app-counter.d.ts"), "utf8"),
      `${JSON.stringify(smokeTagName)}: AppCounterElement;`,
    )
  })

  await phase("type-check temporary project", async () => {
    await run("pnpm", ["run", "type-check"], { cwd: appDir })
  })

  await phase("build temporary Vite project", async () => {
    // The starter ships the declaration naos({ dts: true }) writes, so a
    // fresh checkout type-checks before its first build. The build must
    // leave it unchanged.
    const declarationPath = join(appDir, "src", "app-counter.wc.tsx.d.ts")
    const shippedDeclaration = await readFile(declarationPath, "utf8")
    await run("pnpm", ["run", "build"], { cwd: appDir })
    if ((await readFile(declarationPath, "utf8")) !== shippedDeclaration) {
      throw new Error(
        "vite build rewrote src/app-counter.wc.tsx.d.ts; regenerate templates/starter's copy and run pnpm sync:agent-guide",
      )
    }
  })

  await phase("inspect Vite output", async () => {
    const assetText = await readBuiltAssets(join(appDir, "dist"))
    assertIncludes(assetText, smokeTagName)
    assertIncludes(assetText, "CustomEvent")
    assertIncludes(assetText, "change")
    assertIncludes(assetText, "data-count")
    assertIncludes(assetText, "naos-button")
    assertIncludes(assetText, "--naos-button-bg")
    const indexHtml = await readFile(join(appDir, "dist", "index.html"), "utf8")
    assertIncludes(indexHtml, smokeTagName)
    assertIncludes(indexHtml, "naos-button")
  })

  console.log(`[fresh-project] ok: temporary project built successfully at ${appDir}`)
  if (!keep) {
    await rm(workspace, { recursive: true, force: true })
  } else {
    console.log(`[fresh-project] kept temporary workspace: ${workspace}`)
  }
} catch (error) {
  console.error(`[fresh-project] failed: ${formatError(error)}`)
  console.error(`[fresh-project] kept temporary workspace for inspection: ${workspace}`)
  process.exitCode = 1
}

async function phase(name, action) {
  console.log(`[fresh-project:${name}] start`)
  try {
    const result = await action()
    console.log(`[fresh-project:${name}] ok`)
    return result
  } catch (error) {
    throw new Error(`${name}: ${formatError(error)}`, { cause: error })
  }
}

async function writeVerifierOverlay(projectDir, tarballs) {
  // The starter declares registry versions; the verifier points the
  // starter's own Naos dependencies at the freshly packed tarballs (also
  // enforced for transitive dependencies via pnpm overrides) and adds only the
  // CLI, the compiler, and the native binding for its extra checks. It must not
  // add other packages directly: pnpm's strict layout then catches starter
  // dependencies that only resolve by accident through hoisting (#338).
  const packageJsonPath = join(projectDir, "package.json")
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"))
  const javaScriptPackageNames = new Set(javaScriptPackages.map(({ name }) => name))
  const pinToTarballs = (dependencies = {}) =>
    Object.fromEntries(
      Object.entries(dependencies).map(([name, spec]) => [
        name,
        javaScriptPackageNames.has(name) ? fileSpec(tarballs.get(name)) : spec,
      ]),
    )
  packageJson.name = smokePackageName
  packageJson.dependencies = {
    ...pinToTarballs(packageJson.dependencies),
    "@naos-ui/cli": fileSpec(tarballs.get("@naos-ui/cli")),
    "@naos-ui/compiler": fileSpec(tarballs.get("@naos-ui/compiler")),
    [currentNativePackageName()]: fileSpec(tarballs.get(currentNativePackageName())),
  }
  packageJson.devDependencies = pinToTarballs(packageJson.devDependencies)
  packageJson.scripts = {
    ...packageJson.scripts,
    "check-native": "node verify-native.mjs",
  }
  await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`)

  await writeFile(join(projectDir, "pnpm-workspace.yaml"), pnpmWorkspaceYaml(tarballs))
  await writeFile(
    join(projectDir, "verify-native.mjs"),
    `import { getNativeInfo, transformComponent } from "@naos-ui/compiler"\n\nconst expectedTag = ${JSON.stringify(smokeTagName)}\nconst info = getNativeInfo()\nif (!info || typeof info.coreVersion !== "string") {\n  throw new Error("native compiler info did not expose a coreVersion")\n}\n\nconst source = await import("node:fs/promises").then((fs) => fs.readFile("src/app-counter.wc.tsx", "utf8"))\nconst result = transformComponent({ filename: "src/app-counter.wc.tsx", source })\nconst definition = "__naosDefineComponent(\\\"" + expectedTag + "\\\""\nif (result.tagName !== expectedTag) {\n  throw new Error(\`native compiler transform generated <\${result.tagName}> instead of <\${expectedTag}>\`)\n}\nif (!result.code.includes(definition)) {\n  throw new Error(\`native compiler did not register <\${expectedTag}> through the runtime kernel\`)\n}\n`,
  )

  await writeFile(
    join(projectDir, "verify-primitives.mjs"),
    `import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

assert.equal(globalThis.HTMLElement, undefined)
assert.equal(globalThis.customElements, undefined)
const rootUrl = import.meta.resolve("@naos-ui/primitives")
const selective = await import("@naos-ui/primitives/popover")
const root = await import(rootUrl)
const manifest = JSON.parse(await readFile(new URL("naos-manifest.json", rootUrl), "utf8"))
const pkg = JSON.parse(await readFile(new URL("../package.json", rootUrl), "utf8"))
assert.deepEqual(Object.keys(pkg.dependencies).filter((name) => name.startsWith("@zag-js/")), [])
assert.equal(pkg.dependencies["@ui-sdk/core"], pkg.dependencies["@ui-sdk/web"])
assert.equal(manifest.package.name, "@naos-ui/primitives")
assert.equal(root.NaosPopover, selective.NaosPopover)

for (const { exportName, tagName } of manifest.components) {
  const subpath = tagName.slice("naos-".length)
  const entry = await import("@naos-ui/primitives/" + subpath)
  assert.equal(typeof entry.default, "function", subpath)
  assert.equal(entry.default, entry[exportName], subpath)
  assert.equal(entry.default, root[exportName], subpath)
}
`,
  )
  await writeFile(
    join(projectDir, "verify-primitives.mts"),
    `import { NaosPopover } from "@naos-ui/primitives/popover"
import { NaosSelect } from "@naos-ui/primitives"

export function observePopover(popover: InstanceType<typeof NaosPopover>) {
  popover.addEventListener("naos-open-change", (event) => {
    const open: boolean = event.detail.open
    return open
  })
}

export function readSelect(select: InstanceType<typeof NaosSelect>): string {
  return select.value
}
`,
  )
}

function pnpmWorkspaceYaml(tarballs) {
  const overrideLines = publicPackages
    .map(({ name }) => [name, fileSpec(tarballs.get(name))])
    .map(([name, spec]) => `  ${JSON.stringify(name)}: ${JSON.stringify(spec)}`)

  return [
    "packages:",
    "  - .",
    "allowBuilds:",
    "  esbuild: true",
    "overrides:",
    ...overrideLines,
    "",
  ].join("\n")
}

async function readBuiltAssets(distDir) {
  const chunks = []
  for (const file of await recursiveFiles(distDir)) {
    if (file.endsWith(".js")) {
      chunks.push(await readFile(file, "utf8"))
    }
  }
  return chunks.join("\n")
}

async function recursiveFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const result = []
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      result.push(...(await recursiveFiles(path)))
    } else {
      result.push(path)
    }
  }
  return result
}

function currentNativePackageName() {
  if (process.platform === "darwin") {
    return process.arch === "arm64"
      ? "@naos-ui/compiler-darwin-arm64"
      : "@naos-ui/compiler-darwin-x64"
  }
  if (process.platform === "win32") {
    return process.arch === "arm64"
      ? "@naos-ui/compiler-win32-arm64-msvc"
      : "@naos-ui/compiler-win32-x64-msvc"
  }
  if (process.platform === "linux") {
    const isGnu = typeof process.report?.getReport?.().header?.glibcVersionRuntime === "string"
    const libc = isGnu ? "gnu" : "musl"
    return process.arch === "arm64"
      ? `@naos-ui/compiler-linux-arm64-${libc}`
      : `@naos-ui/compiler-linux-x64-${libc}`
  }
  throw new Error(`Unsupported native smoke-test platform: ${process.platform}/${process.arch}`)
}

function fileSpec(path) {
  if (!path) {
    throw new Error("Missing packed tarball path.")
  }
  return `file:${path}`
}

function assertIncludes(value, expected) {
  if (!value.includes(expected)) {
    throw new Error(`Expected output to include ${JSON.stringify(expected)}.`)
  }
}

function capture(command, args, options) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "inherit"],
    })
    let stdout = ""
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk) => {
      stdout += chunk
    })
    child.on("error", reject)
    child.on("close", (code, signal) => {
      if (code === 0) {
        resolvePromise(stdout)
        return
      }
      reject(new Error(`${command} ${args.join(" ")} failed with ${signal ?? `exit ${code}`}`))
    })
  })
}

function run(command, args, options) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: process.env,
      stdio: "inherit",
    })
    child.on("error", reject)
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise()
        return
      }
      reject(new Error(`${command} ${args.join(" ")} failed with ${signal ?? `exit ${code}`}`))
    })
  })
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error)
}
