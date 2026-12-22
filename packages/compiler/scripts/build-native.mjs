import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const packageDir = process.cwd()
const repoRoot = path.resolve(scriptDir, "../../..")
const packageJson = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8"))

const targets = {
  "@naos-ui/compiler-darwin-arm64": {
    arch: "arm64",
    platform: "darwin",
    rustTarget: "aarch64-apple-darwin",
  },
  "@naos-ui/compiler-darwin-x64": {
    arch: "x64",
    platform: "darwin",
    rustTarget: "x86_64-apple-darwin",
  },
  "@naos-ui/compiler-linux-arm64-gnu": {
    arch: "arm64",
    libc: "gnu",
    platform: "linux",
    rustTarget: "aarch64-unknown-linux-gnu",
  },
  "@naos-ui/compiler-linux-arm64-musl": {
    arch: "arm64",
    libc: "musl",
    platform: "linux",
    rustTarget: "aarch64-unknown-linux-musl",
  },
  "@naos-ui/compiler-linux-x64-gnu": {
    arch: "x64",
    libc: "gnu",
    platform: "linux",
    rustTarget: "x86_64-unknown-linux-gnu",
  },
  "@naos-ui/compiler-linux-x64-musl": {
    arch: "x64",
    libc: "musl",
    platform: "linux",
    rustTarget: "x86_64-unknown-linux-musl",
  },
  "@naos-ui/compiler-win32-arm64-msvc": {
    arch: "arm64",
    platform: "win32",
    rustTarget: "aarch64-pc-windows-msvc",
  },
  "@naos-ui/compiler-win32-x64-msvc": {
    arch: "x64",
    platform: "win32",
    rustTarget: "x86_64-pc-windows-msvc",
  },
}

const target = targets[packageJson.name]
if (!target) {
  throw new Error(`Unsupported Naos native target package: ${packageJson.name}`)
}

const rustTarget = process.env.NAOS_CARGO_TARGET ?? target.rustTarget
const forcedTarget = Boolean(process.env.NAOS_CARGO_TARGET)

if (!forcedTarget && (process.platform !== target.platform || process.arch !== target.arch)) {
  console.log(
    `Skipping native build for ${packageJson.name} on ${process.platform}/${process.arch}`,
  )
  process.exit(0)
}

if (
  !forcedTarget &&
  target.platform === "linux" &&
  target.libc &&
  detectLinuxLibc() !== target.libc
) {
  console.log(`Skipping native build for ${packageJson.name} due to libc mismatch`)
  process.exit(0)
}

const profile = process.env.NAOS_RUST_PROFILE === "release" ? "release" : "debug"
const cargoSubcommand =
  process.env.NAOS_CARGO_SUBCOMMAND ?? (target.libc === "musl" ? "zigbuild" : "build")
const cargoExecutable = process.env.NAOS_CARGO ?? "cargo"
const cargoArgs = [cargoSubcommand, "--package", "naos-node", "--target", rustTarget]

if (profile === "release") {
  cargoArgs.push("--release")
}

const cargoEnv = { ...process.env }

const targetPath = path.join(packageDir, "naos-node.node")
const workspaceFallbackPath = path.join(
  repoRoot,
  "packages",
  "compiler",
  "native",
  "naos-node.node",
)
const cargoProbe = spawnSync(cargoExecutable, ["--version"], { stdio: "ignore" })
if (cargoProbe.error?.code === "ENOENT") {
  const existingBinary = [targetPath, workspaceFallbackPath].find((candidate) =>
    existsSync(candidate),
  )
  if (!forcedTarget && existingBinary) {
    console.warn(
      `[build-native] ${cargoExecutable} not found - skipping native build for ${packageJson.name} and using existing binary at ${existingBinary}.`,
    )
    process.exit(0)
  }
  throw new Error(
    [
      `[build-native] ${cargoExecutable} not found and no prebuilt naos-node.node binary exists for ${packageJson.name}.`,
      "Install a prebuilt binding with `pnpm fetch:native`, or install Rust from https://rustup.rs.",
    ].join(" "),
  )
}

// musl targets link statically by default, and a static binary can't be a
// cdylib. Link musl dynamically so rustc emits the Node addon. Cargo ignores
// RUSTFLAGS when CARGO_ENCODED_RUSTFLAGS is set, so extend whichever is in use.
if (target.libc === "musl") {
  const crtFlags = ["-C", "target-feature=-crt-static"]
  if (process.env.CARGO_ENCODED_RUSTFLAGS !== undefined) {
    cargoEnv.CARGO_ENCODED_RUSTFLAGS = [process.env.CARGO_ENCODED_RUSTFLAGS, ...crtFlags]
      .filter(Boolean)
      .join("\x1f")
  } else {
    cargoEnv.RUSTFLAGS = [process.env.RUSTFLAGS, ...crtFlags].filter(Boolean).join(" ")
  }
}

execFileSync(cargoExecutable, cargoArgs, {
  cwd: repoRoot,
  env: cargoEnv,
  stdio: "inherit",
})

const binaryName =
  target.platform === "win32"
    ? "naos_node.dll"
    : `libnaos_node.${target.platform === "darwin" ? "dylib" : "so"}`
const sourcePath = path.join(repoRoot, "target", rustTarget, profile, binaryName)

if (!existsSync(sourcePath)) {
  throw new Error(`Expected Naos native binary at ${sourcePath}`)
}

copyFileSync(sourcePath, targetPath)

if (target.platform === "darwin" && process.platform === "darwin") {
  execFileSync("codesign", ["--force", "--sign", "-", "--timestamp=none", targetPath], {
    cwd: packageDir,
    stdio: "inherit",
  })
}

function detectLinuxLibc() {
  const report = process.report?.getReport?.()
  const glibcVersion = report?.header?.glibcVersionRuntime

  if (typeof glibcVersion === "string" && glibcVersion.length > 0) {
    return "gnu"
  }

  return "musl"
}
