// Builds the naos-wasm compiler module for wasm32-unknown-unknown and
// installs it into packages/compiler-wasm/native/ (ADR 0025). The docs
// playground assets reuse the same artifact via build-playground-assets.mjs.
//
// Without a Rust toolchain — or locally when only the wasm32 target is
// missing — the build is skipped with a warning so JS-only contributors and
// stock Rust installs can still run the workspace build; the compiler-wasm
// package then reports the missing module when loaded.
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { copyFile, mkdir } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const wasmTarget = "wasm32-unknown-unknown"

export const wasmArtifactSource = join(root, "target", wasmTarget, "wasm-release", "naos_wasm.wasm")
export const wasmBindingTarget = join(
  root,
  "packages",
  "compiler-wasm",
  "native",
  "naos-compiler.wasm",
)

export function hasWasmTarget({ spawn = spawnSync, pathExists = existsSync } = {}) {
  const sysrootProbe = spawn("rustc", ["--print", "sysroot"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
  if (sysrootProbe.error || sysrootProbe.status !== 0) {
    return false
  }
  const sysroot = sysrootProbe.stdout?.trim()
  if (!sysroot) {
    return false
  }
  return pathExists(join(sysroot, "lib", "rustlib", wasmTarget))
}

export function buildWasmBinding({
  ci = Boolean(process.env.CI),
  spawn = spawnSync,
  pathExists = existsSync,
  warn = console.warn,
  error = console.error,
  exit = process.exit,
} = {}) {
  const cargoProbe = spawn("cargo", ["--version"], { stdio: "ignore" })
  if (cargoProbe.error?.code === "ENOENT") {
    warn(
      "[wasm-binding] cargo not found - skipping the wasm compiler build. @naos-ui/compiler-wasm will report the missing module when loaded.",
    )
    return false
  }
  if (cargoProbe.error || cargoProbe.status !== 0) {
    error(
      `[wasm-binding] cargo probe failed (${cargoProbe.error?.message ?? `exit ${cargoProbe.status}`}).`,
    )
    exit(1)
    return false
  }

  if (!hasWasmTarget({ spawn, pathExists })) {
    const message = `[wasm-binding] Rust target ${wasmTarget} is not installed. Run \`rustup target add ${wasmTarget}\` to build @naos-ui/compiler-wasm.`
    if (ci) {
      error(message)
      exit(1)
      return false
    }
    warn(
      `${message} Skipping the wasm compiler build locally; @naos-ui/compiler-wasm will report the missing module when loaded.`,
    )
    return false
  }

  const build = spawn(
    "cargo",
    ["build", "-p", "naos-wasm", "--profile", "wasm-release", "--target", wasmTarget],
    { cwd: root, stdio: "inherit" },
  )
  if (build.status !== 0) {
    error(
      `[wasm-binding] wasm build failed. If the target is missing, run \`rustup target add ${wasmTarget}\`.`,
    )
    exit(1)
    return false
  }
  return true
}

function optimizeWasmBinding(sourcePath, targetPath) {
  const wasmOptProbe = spawnSync("wasm-opt", ["--version"], { stdio: "ignore" })
  if (wasmOptProbe.error || wasmOptProbe.status !== 0) {
    return false
  }

  const optimize = spawnSync("wasm-opt", ["-Os", sourcePath, "-o", targetPath], {
    cwd: root,
    stdio: "inherit",
  })
  if (optimize.error || optimize.status !== 0) {
    console.warn(
      "[wasm-binding] wasm-opt failed - falling back to the unoptimized cargo wasm output.",
    )
    return false
  }
  return true
}

export async function installWasmBinding() {
  if (!buildWasmBinding()) {
    return false
  }
  await mkdir(dirname(wasmBindingTarget), { recursive: true })
  const optimized = optimizeWasmBinding(wasmArtifactSource, wasmBindingTarget)
  if (!optimized) {
    await copyFile(wasmArtifactSource, wasmBindingTarget)
  }
  console.log(`[wasm-binding] installed ${wasmBindingTarget}${optimized ? " (wasm-opt -Os)" : ""}`)
  return true
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await installWasmBinding()
}
