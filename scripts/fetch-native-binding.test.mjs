import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { buildWasmBinding } from "./build-wasm-binding.mjs"
import {
  artifactName,
  bindingFromCiArtifact,
  bindingFromNpm,
  ciSignerWorkflow,
  currentNativePackage,
  repoSlug,
  resolveBinding,
  spawnSpec,
  verifyRunOrigin,
  workspaceCompilerVersion,
} from "./fetch-native-binding.mjs"

const rootDir = fileURLToPath(new URL("..", import.meta.url))

test("artifactName is architecture- and libc-aware", () => {
  assert.equal(
    artifactName(currentNativePackage({ arch: "arm64", platform: "darwin" })),
    "native-binding-darwin-arm64",
  )
  assert.equal(
    artifactName(currentNativePackage({ arch: "x64", platform: "darwin" })),
    "native-binding-darwin-x64",
  )
  assert.equal(
    artifactName(
      currentNativePackage({
        arch: "x64",
        platform: "linux",
        report: { header: { glibcVersionRuntime: "2.39" } },
      }),
    ),
    "native-binding-linux-x64-gnu",
  )
  assert.equal(
    artifactName(
      currentNativePackage({
        arch: "arm64",
        platform: "linux",
        report: { header: { glibcVersionRuntime: "2.39" } },
      }),
    ),
    "native-binding-linux-arm64-gnu",
  )
  assert.equal(
    artifactName(
      currentNativePackage({
        arch: "x64",
        platform: "linux",
        report: { header: {} },
      }),
    ),
    "native-binding-linux-x64-musl",
  )
  assert.equal(
    artifactName(currentNativePackage({ arch: "x64", platform: "win32" })),
    "native-binding-win32-x64-msvc",
  )
  assert.equal(
    artifactName(currentNativePackage({ arch: "arm64", platform: "win32" })),
    "native-binding-win32-arm64-msvc",
  )
})

test("workspaceCompilerVersion matches packages/compiler/package.json", () => {
  const expected = JSON.parse(
    readFileSync(join(rootDir, "packages/compiler/package.json"), "utf8"),
  ).version
  assert.equal(workspaceCompilerVersion(rootDir), expected)
})

test("spawnSpec runs npm via a quoted Windows shell command and directly elsewhere", () => {
  const win = spawnSpec(
    "npm",
    ["pack", "@naos-ui/compiler-win32-x64-msvc@1.2.1", "--pack-destination", "C:\\My Dir"],
    "win32",
  )
  assert.equal(win.options.shell, true)
  assert.deepEqual(win.args, [])
  assert.equal(
    win.command,
    'npm pack @naos-ui/compiler-win32-x64-msvc@1.2.1 --pack-destination "C:\\My Dir"',
  )

  const posix = spawnSpec("npm", ["pack", "@naos-ui/compiler-darwin-arm64@1.2.1"], "darwin")
  assert.equal(posix.command, "npm")
  assert.deepEqual(posix.args, ["pack", "@naos-ui/compiler-darwin-arm64@1.2.1"])
  assert.deepEqual(posix.options, {})
})

test("bindingFromNpm packs the workspace compiler version instead of @latest", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "naos-fetch-npm-"))
  try {
    const calls = []
    const binding = await bindingFromNpm("@naos-ui/compiler-darwin-arm64", "1.2.1", workspace, {
      log: () => {},
      runCommand: async (command, args) => {
        calls.push([command, args])
        if (command === "npm") {
          writeFileSync(join(workspace, "naos-ui-compiler-darwin-arm64-1.2.1.tgz"), "")
        }
        if (command === "tar") {
          mkdirSync(join(workspace, "package"), { recursive: true })
          writeFileSync(join(workspace, "package", "naos-node.node"), "stub")
        }
      },
    })

    assert.equal(binding, join(workspace, "package", "naos-node.node"))
    assert.deepEqual(calls[0], [
      "npm",
      ["pack", "@naos-ui/compiler-darwin-arm64@1.2.1", "--pack-destination", workspace],
    ])
  } finally {
    rmSync(workspace, { force: true, recursive: true })
  }
})

test("bindingFromCiArtifact filters to push runs on main, checks head repo, and verifies attestation", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "naos-fetch-ci-"))
  try {
    const runCalls = []
    const captureCalls = []
    const expectedBinding = join(workspace, "artifact", "naos-node.node")

    const binding = await bindingFromCiArtifact(workspace, "compiler-linux-x64-gnu", {
      log: () => {},
      captureCommand: async (command, args) => {
        captureCalls.push([command, args])
        if (args[0] === "run") {
          return JSON.stringify([
            {
              databaseId: 4242,
              event: "push",
              headBranch: "main",
              headSha: "abc123",
            },
          ])
        }
        if (args[0] === "api") {
          return JSON.stringify({
            id: 4242,
            event: "push",
            head_branch: "main",
            head_sha: "abc123",
            head_repository: { full_name: repoSlug },
          })
        }
        throw new Error(`unexpected capture call: ${command} ${args.join(" ")}`)
      },
      runCommand: async (command, args) => {
        runCalls.push([command, args])
      },
      find: async () => expectedBinding,
    })

    assert.equal(binding, expectedBinding)
    assert.ok(captureCalls[0][1].includes("--event"))
    assert.equal(captureCalls[0][1][captureCalls[0][1].indexOf("--event") + 1], "push")
    assert.deepEqual(captureCalls[1], ["gh", ["api", `repos/${repoSlug}/actions/runs/4242`]])
    assert.deepEqual(runCalls[0], [
      "gh",
      [
        "run",
        "download",
        "4242",
        "--repo",
        repoSlug,
        "--name",
        "native-binding-linux-x64-gnu",
        "--dir",
        join(workspace, "artifact"),
      ],
    ])
    assert.deepEqual(runCalls[1], [
      "gh",
      [
        "attestation",
        "verify",
        expectedBinding,
        "--repo",
        repoSlug,
        "--signer-workflow",
        ciSignerWorkflow,
        "--source-ref",
        "refs/heads/main",
        "--source-digest",
        "abc123",
      ],
    ])
  } finally {
    rmSync(workspace, { force: true, recursive: true })
  }
})

test("verifyRunOrigin rejects fork repositories and non-push events", () => {
  assert.throws(
    () =>
      verifyRunOrigin({
        id: 1,
        event: "push",
        head_branch: "main",
        head_repository: { full_name: "attacker/naos-ui" },
      }),
    /head repository is "attacker\/naos-ui"/,
  )
  assert.throws(
    () =>
      verifyRunOrigin({
        id: 2,
        event: "pull_request",
        head_branch: "main",
        head_repository: { full_name: repoSlug },
      }),
    /event is "pull_request"/,
  )
})

test("bindingFromCiArtifact fails closed when attestation verification fails", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "naos-fetch-attest-fail-"))
  try {
    await assert.rejects(
      () =>
        bindingFromCiArtifact(workspace, "compiler-darwin-arm64", {
          log: () => {},
          captureCommand: async (_command, args) => {
            if (args[0] === "run") {
              return JSON.stringify([
                { databaseId: 99, event: "push", headBranch: "main", headSha: "deadbeef" },
              ])
            }
            return JSON.stringify({
              id: 99,
              event: "push",
              head_branch: "main",
              head_sha: "deadbeef",
              head_repository: { full_name: repoSlug },
            })
          },
          runCommand: async (_command, args) => {
            if (args[0] === "attestation") {
              throw new Error("no attestations found")
            }
          },
          find: async () => join(workspace, "artifact", "naos-node.node"),
        }),
      /no attestations found/,
    )
  } finally {
    rmSync(workspace, { force: true, recursive: true })
  }
})

test("resolveBinding logs fallback errors instead of swallowing them silently", async () => {
  const warnings = []
  const binding = await resolveBinding({
    packageDir: "compiler-darwin-arm64",
    version: "1.2.1",
    workspace: "/tmp/unused",
    fromNpm: async () => {
      throw new Error("spawn npm ENOENT")
    },
    fromCi: async () => "/tmp/from-ci/naos-node.node",
    warn: (message) => warnings.push(message),
  })

  assert.equal(binding, "/tmp/from-ci/naos-node.node")
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /npm source failed: spawn npm ENOENT/)
})

test("buildWasmBinding skips with a warning locally when wasm32 target is missing, and fails in CI", () => {
  const localWarnings = []
  let exitCode = null
  const localResult = buildWasmBinding({
    ci: false,
    spawn: (command) =>
      command === "cargo" ? { status: 0 } : { status: 0, stdout: "/fake/sysroot\n" },
    pathExists: () => false,
    warn: (message) => localWarnings.push(message),
    error: () => {},
    exit: (code) => {
      exitCode = code
    },
  })

  assert.equal(localResult, false)
  assert.equal(exitCode, null)
  assert.equal(localWarnings.length, 1)
  assert.match(localWarnings[0], /rustup target add wasm32-unknown-unknown/)

  const ciErrors = []
  const ciResult = buildWasmBinding({
    ci: true,
    spawn: (command) =>
      command === "cargo" ? { status: 0 } : { status: 0, stdout: "/fake/sysroot\n" },
    pathExists: () => false,
    warn: () => {},
    error: (message) => ciErrors.push(message),
    exit: (code) => {
      exitCode = code
    },
  })

  assert.equal(ciResult, false)
  assert.equal(exitCode, 1)
  assert.equal(ciErrors.length, 1)
  assert.match(ciErrors[0], /rustup target add wasm32-unknown-unknown/)
})

test("build-native skips with a warning when cargo is missing and a prebuilt binary exists", () => {
  const packageDir = join(rootDir, "packages", currentNativePackage())
  const scriptPath = join(rootDir, "packages", "compiler", "scripts", "build-native.mjs")
  const binaryPath = join(packageDir, "naos-node.node")
  const workspaceBinaryPath = join(rootDir, "packages", "compiler", "native", "naos-node.node")
  const hadPackageBinary = (() => {
    try {
      readFileSync(binaryPath)
      return true
    } catch {
      return false
    }
  })()
  const hadWorkspaceBinary = (() => {
    try {
      readFileSync(workspaceBinaryPath)
      return true
    } catch {
      return false
    }
  })()

  if (!hadPackageBinary && !hadWorkspaceBinary) {
    return
  }

  const missingCargo = join(tmpdir(), "nonexistent-naos-cargo-binary")
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: packageDir,
    encoding: "utf8",
    env: {
      ...process.env,
      NAOS_CARGO: missingCargo,
    },
  })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /not found - skipping native build/)
})
