// Installs a prebuilt native compiler binding so JS-only contributors can run
// the TypeScript packages without a Rust toolchain. Sources, in order:
//
//   1. `--from <path>`: a local `naos-node.node` or a platform-package `.tgz`.
//   2. The published npm platform package matching the workspace compiler version.
//   3. The latest attested `native-binding-<target>` artifact from a `push` CI run
//      on `main` in `sebastian-software/naos-ui`, verified via `gh attestation verify`.
//
// The installed binding matches its source release or CI run, not necessarily
// the Rust sources at HEAD — compiler contributors still need
// `pnpm build:native`.
import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { quoteForCmd } from "./pack-release.mjs"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const repoSlug = "sebastian-software/naos-ui"
export const ciSignerWorkflow = `${repoSlug}/.github/workflows/ci.yml`

export function currentNativePackage({
  platform = process.platform,
  arch = process.arch,
  report = platform === "linux" ? process.report?.getReport?.() : undefined,
} = {}) {
  if (platform === "darwin") {
    return arch === "arm64" ? "compiler-darwin-arm64" : "compiler-darwin-x64"
  }
  if (platform === "win32") {
    return arch === "arm64" ? "compiler-win32-arm64-msvc" : "compiler-win32-x64-msvc"
  }
  if (platform === "linux") {
    const isGnu = typeof report?.header?.glibcVersionRuntime === "string"
    const libc = isGnu ? "gnu" : "musl"
    return arch === "arm64" ? `compiler-linux-arm64-${libc}` : `compiler-linux-x64-${libc}`
  }
  throw new Error(`Unsupported platform: ${platform}/${arch}`)
}

export function artifactName(packageDir = currentNativePackage()) {
  const target = packageDir.replace(/^compiler-/, "")
  return `native-binding-${target}`
}

export function workspaceCompilerVersion(rootDir = root) {
  const manifest = JSON.parse(
    readFileSync(join(rootDir, "packages", "compiler", "package.json"), "utf8"),
  )
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    throw new Error("Could not read version from packages/compiler/package.json.")
  }
  return manifest.version
}

export function spawnSpec(command, args, platform = process.platform) {
  // On Windows, npm/pnpm are .cmd shims that must run through a shell. Build
  // the quoted command line explicitly to avoid Node's DEP0190 warning.
  if (platform === "win32" && (command === "npm" || command === "pnpm")) {
    return {
      command: [command, ...args].map(quoteForCmd).join(" "),
      args: [],
      options: { shell: true },
    }
  }
  return { command, args, options: {} }
}

function run(command, args, options = {}) {
  const spec = spawnSpec(command, args)
  return new Promise((resolvePromise, reject) => {
    const child = spawn(spec.command, spec.args, {
      stdio: "inherit",
      ...spec.options,
      ...options,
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

async function findBinding(dir) {
  for (const entry of await readdir(dir, { recursive: true })) {
    if (basename(entry) === "naos-node.node") {
      return join(dir, entry)
    }
  }
  return null
}

async function bindingFromLocal(source, workspace, runCommand = run) {
  if (source.endsWith(".node")) {
    return source
  }
  await runCommand("tar", ["-xzf", source, "-C", workspace])
  return findBinding(workspace)
}

export async function bindingFromNpm(
  packageName,
  version,
  workspace,
  { runCommand = run, log = console.log } = {},
) {
  const spec = `${packageName}@${version}`
  log(`[fetch-native] trying ${spec} from npm`)
  await runCommand("npm", ["pack", spec, "--pack-destination", workspace])
  const tarball = (await readdir(workspace)).find((file) => file.endsWith(".tgz"))
  if (!tarball) return null
  await runCommand("tar", ["-xzf", join(workspace, tarball), "-C", workspace])
  return findBinding(workspace)
}

function runCapture(command, args) {
  const spec = spawnSpec(command, args)
  return new Promise((resolvePromise, reject) => {
    const child = spawn(spec.command, spec.args, {
      stdio: ["ignore", "pipe", "inherit"],
      ...spec.options,
    })
    let stdout = ""
    child.stdout.on("data", (chunk) => {
      stdout += chunk
    })
    child.on("error", reject)
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise(stdout)
        return
      }
      reject(new Error(`${command} ${args.join(" ")} failed with ${signal ?? `exit ${code}`}`))
    })
  })
}

export function verifyRunOrigin(runMetadata) {
  const headRepo = runMetadata?.head_repository?.full_name
  if (headRepo !== repoSlug) {
    throw new Error(
      `Refusing CI run ${runMetadata?.id ?? "unknown"}: head repository is ${JSON.stringify(headRepo)}, expected ${JSON.stringify(repoSlug)}.`,
    )
  }
  if (runMetadata?.event !== "push") {
    throw new Error(
      `Refusing CI run ${runMetadata?.id ?? "unknown"}: event is ${JSON.stringify(runMetadata?.event)}, expected "push".`,
    )
  }
  if (runMetadata?.head_branch !== "main") {
    throw new Error(
      `Refusing CI run ${runMetadata?.id ?? "unknown"}: head branch is ${JSON.stringify(runMetadata?.head_branch)}, expected "main".`,
    )
  }
}

export async function bindingFromCiArtifact(
  workspace,
  packageDir = currentNativePackage(),
  { runCommand = run, captureCommand = runCapture, log = console.log, find = findBinding } = {},
) {
  const name = artifactName(packageDir)
  log(`[fetch-native] trying CI artifact ${name} via GitHub CLI`)
  // Pin to push runs on main in the upstream repository so a fork PR whose
  // branch is also named `main` can never shadow the mainline binding (#354).
  const runsJson = await captureCommand("gh", [
    "run",
    "list",
    "--repo",
    repoSlug,
    "--branch",
    "main",
    "--event",
    "push",
    "--workflow",
    "CI",
    "--status",
    "success",
    "--limit",
    "1",
    "--json",
    "databaseId,event,headBranch,headSha",
  ])
  const selectedRun = JSON.parse(runsJson)[0]
  const runId = selectedRun?.databaseId
  if (!runId) {
    throw new Error("No successful push CI run found on main.")
  }

  const runDetailsJson = await captureCommand("gh", [
    "api",
    `repos/${repoSlug}/actions/runs/${runId}`,
  ])
  const runDetails = JSON.parse(runDetailsJson)
  verifyRunOrigin(runDetails)

  const artifactDir = join(workspace, "artifact")
  await runCommand("gh", [
    "run",
    "download",
    String(runId),
    "--repo",
    repoSlug,
    "--name",
    name,
    "--dir",
    artifactDir,
  ])
  const binding = await find(artifactDir)
  if (!binding) {
    throw new Error(`Artifact ${name} from CI run ${runId} did not contain naos-node.node.`)
  }

  const verifyArgs = [
    "attestation",
    "verify",
    binding,
    "--repo",
    repoSlug,
    "--signer-workflow",
    ciSignerWorkflow,
    "--source-ref",
    "refs/heads/main",
  ]
  const headSha = runDetails.head_sha ?? selectedRun.headSha
  if (typeof headSha === "string" && headSha.length > 0) {
    verifyArgs.push("--source-digest", headSha)
  }
  log(`[fetch-native] verifying build provenance attestation for ${name}`)
  await runCommand("gh", verifyArgs)
  return binding
}

export async function resolveBinding({
  fromSource = null,
  packageDir = currentNativePackage(),
  version = workspaceCompilerVersion(),
  workspace,
  fromLocal = bindingFromLocal,
  fromNpm = bindingFromNpm,
  fromCi = bindingFromCiArtifact,
  warn = console.warn,
}) {
  if (fromSource) {
    return fromLocal(resolve(fromSource), workspace)
  }

  let binding = null
  try {
    binding = await fromNpm(`@naos-ui/${packageDir}`, version, workspace)
  } catch (error) {
    warn(`[fetch-native] npm source failed: ${formatError(error)}`)
  }
  if (!binding) {
    try {
      binding = await fromCi(workspace, packageDir)
    } catch (error) {
      warn(`[fetch-native] CI artifact source failed: ${formatError(error)}`)
    }
  }
  return binding
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error)
}

async function main() {
  const fromIndex = process.argv.indexOf("--from")
  const fromSource = fromIndex === -1 ? null : process.argv[fromIndex + 1]
  if (fromIndex !== -1 && !fromSource) {
    throw new Error("--from requires a path to a naos-node.node file or a platform-package .tgz.")
  }
  const packageDir = currentNativePackage()
  const version = workspaceCompilerVersion()
  const workspace = await mkdtemp(join(tmpdir(), "naos-native-binding-"))

  try {
    const binding = await resolveBinding({ fromSource, packageDir, version, workspace })
    if (!binding) {
      throw new Error(
        [
          "No prebuilt binding source worked. Options:",
          "  - authenticate the GitHub CLI (`gh auth login`) and retry for CI artifacts,",
          "  - pass `--from <naos-node.node | platform-package.tgz>`,",
          "  - or build locally with a Rust toolchain: `pnpm build:native`.",
        ].join("\n"),
      )
    }

    const targets = [join(root, "packages", "compiler", "native", "naos-node.node")]
    // The native loader prefers the platform package when its directory exists,
    // so keep both copies in sync (mirrors scripts/copy-native-binding.mjs).
    const platformDir = join(root, "packages", packageDir)
    if (existsSync(platformDir)) {
      targets.push(join(platformDir, "naos-node.node"))
    }
    for (const target of targets) {
      await mkdir(dirname(target), { recursive: true })
      await copyFile(binding, target)
      console.log(`[fetch-native] installed ${target}`)
    }
    console.log(
      "[fetch-native] done. The binding matches its source release or CI run; compiler work still needs `pnpm build:native`.",
    )
  } finally {
    await rm(workspace, { force: true, recursive: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
