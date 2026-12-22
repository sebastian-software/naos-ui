import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { isAbsolute, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import type { NativeBindings } from "./generated/naos-node-types.js"

export const NATIVE_BINDING_ENV = "NAOS_NATIVE_BINDING_PATH"

export const WASM_FALLBACK_PACKAGE = "@naos-ui/compiler-wasm"

export type LinuxLibc = "gnu" | "musl"

export type NativeTarget = {
  readonly arch: string
  readonly libc?: LinuxLibc
  readonly nodeArch: string
  readonly nodePlatform: string
  readonly packageName: string
  readonly rustTarget: string
}

export const NATIVE_TARGETS: readonly NativeTarget[] = [
  {
    arch: "arm64",
    nodeArch: "arm64",
    nodePlatform: "darwin",
    packageName: "@naos-ui/compiler-darwin-arm64",
    rustTarget: "aarch64-apple-darwin",
  },
  {
    arch: "x64",
    nodeArch: "x64",
    nodePlatform: "darwin",
    packageName: "@naos-ui/compiler-darwin-x64",
    rustTarget: "x86_64-apple-darwin",
  },
  {
    arch: "arm64",
    libc: "gnu",
    nodeArch: "arm64",
    nodePlatform: "linux",
    packageName: "@naos-ui/compiler-linux-arm64-gnu",
    rustTarget: "aarch64-unknown-linux-gnu",
  },
  {
    arch: "arm64",
    libc: "musl",
    nodeArch: "arm64",
    nodePlatform: "linux",
    packageName: "@naos-ui/compiler-linux-arm64-musl",
    rustTarget: "aarch64-unknown-linux-musl",
  },
  {
    arch: "x64",
    libc: "gnu",
    nodeArch: "x64",
    nodePlatform: "linux",
    packageName: "@naos-ui/compiler-linux-x64-gnu",
    rustTarget: "x86_64-unknown-linux-gnu",
  },
  {
    arch: "x64",
    libc: "musl",
    nodeArch: "x64",
    nodePlatform: "linux",
    packageName: "@naos-ui/compiler-linux-x64-musl",
    rustTarget: "x86_64-unknown-linux-musl",
  },
  {
    arch: "arm64",
    nodeArch: "arm64",
    nodePlatform: "win32",
    packageName: "@naos-ui/compiler-win32-arm64-msvc",
    rustTarget: "aarch64-pc-windows-msvc",
  },
  {
    arch: "x64",
    nodeArch: "x64",
    nodePlatform: "win32",
    packageName: "@naos-ui/compiler-win32-x64-msvc",
    rustTarget: "x86_64-pc-windows-msvc",
  },
] as const

type NativeProcessReport = {
  readonly header?: {
    readonly glibcVersionRuntime?: string
  }
  readonly sharedObjects?: readonly string[]
}

type NativeLoaderContext = {
  readonly arch?: string
  readonly bindingExists?: (path: string) => boolean
  readonly cwd?: string
  readonly env?: Partial<Record<string, string | undefined>>
  readonly expectedVersion?: string
  readonly importMetaUrl?: string
  readonly platform?: string
  readonly readProcMaps?: () => string | undefined
  readonly report?: NativeProcessReport
  readonly requireBinding?: (specifier: string) => NativeBindings
  readonly resolveBinding?: (specifier: string) => string
  readonly warn?: (message: string) => void
}

let loadedBindings: NativeBindings | null = null
let testBindings: NativeBindings | null = null

/**
 * Detects the Linux C library from a Node process report. Returns `undefined`
 * when the report shows neither a glibc runtime version nor a musl loader, so
 * callers can try both builds instead of guessing.
 */
export function detectLinuxLibc(report?: NativeProcessReport): LinuxLibc | undefined {
  const glibcVersion = report?.header?.glibcVersionRuntime

  if (typeof glibcVersion === "string" && glibcVersion.length > 0) {
    return "gnu"
  }

  if (report?.sharedObjects?.some((path) => /(?:^|\/)(?:ld-musl-|libc\.musl-)/.test(path))) {
    return "musl"
  }

  return undefined
}

export function resolveNativeTarget(options: {
  readonly arch: string
  readonly libc?: LinuxLibc
  readonly platform: string
}): NativeTarget | null {
  const libc = options.platform === "linux" ? options.libc : undefined

  return (
    NATIVE_TARGETS.find(
      (target) =>
        target.nodePlatform === options.platform &&
        target.nodeArch === options.arch &&
        target.libc === libc,
    ) ?? null
  )
}

export function localNativeBindingPath(importMetaUrl = import.meta.url): string {
  return fileURLToPath(new URL("../native/naos-node.node", importMetaUrl))
}

export type TestNativeBindings = Omit<
  NativeBindings,
  "renderDeclarativeShadowDomAsync" | "transformComponentAsync"
> &
  Partial<Pick<NativeBindings, "renderDeclarativeShadowDomAsync" | "transformComponentAsync">>

/**
 * Replace the native bindings with a stub, or restore them with `null`.
 *
 * @internal Test-only. Not part of the stable API.
 */
export function setNativeBindingsForTesting(bindings: TestNativeBindings | null): void {
  testBindings = bindings
    ? {
        ...bindings,
        renderDeclarativeShadowDomAsync:
          bindings.renderDeclarativeShadowDomAsync ??
          (async (request) => bindings.renderDeclarativeShadowDom(request)),
        transformComponentAsync:
          bindings.transformComponentAsync ??
          (async (request) => bindings.transformComponent(request)),
      }
    : null
  loadedBindings = null
}

export function loadNativeBindings(): NativeBindings {
  if (testBindings) {
    return testBindings
  }
  if (loadedBindings) {
    return loadedBindings
  }

  loadedBindings = loadNativeBindingsWithContext()
  return loadedBindings
}

export function loadNativeBindingsWithContext(context: NativeLoaderContext = {}): NativeBindings {
  const env = context.env ?? process.env
  const platform = context.platform ?? process.platform
  const arch = context.arch ?? process.arch
  const defaultRequire =
    context.requireBinding === undefined
      ? createRequire(context.importMetaUrl ?? import.meta.url)
      : undefined
  const requireBinding = context.requireBinding ?? defaultRequire!
  const resolveBinding =
    context.resolveBinding ??
    (defaultRequire ? (specifier: string) => defaultRequire.resolve(specifier) : undefined)
  const bindingExists = context.bindingExists ?? existsSync
  const expectedVersion =
    "expectedVersion" in context
      ? context.expectedVersion
      : readCompilerPackageVersion(context.importMetaUrl)
  const warn = context.warn ?? console.warn
  const finish = (bindings: NativeBindings, source: string): NativeBindings => {
    warnOnVersionMismatch(bindings, source, expectedVersion, warn)
    return bindings
  }
  const explicitBindingPath = env[NATIVE_BINDING_ENV]

  if (explicitBindingPath && explicitBindingPath.length > 0) {
    // A relative path is relative to where the command runs, not to this module.
    const resolvedPath = isAbsolute(explicitBindingPath)
      ? explicitBindingPath
      : resolve(context.cwd ?? process.cwd(), explicitBindingPath)
    return finish(requireBinding(resolvedPath), resolvedPath)
  }

  const hasPlatformTarget = NATIVE_TARGETS.some(
    (target) => target.nodePlatform === platform && target.nodeArch === arch,
  )
  // Avoid calling process.report.getReport() unless Linux libc cannot be
  // determined cheaply from installed optional packages or /proc/self/maps.
  const libc =
    platform === "linux" && hasPlatformTarget
      ? resolveLinuxLibc(arch, context, resolveBinding)
      : undefined
  const targets = (
    platform === "linux" && libc === undefined ? (["gnu", "musl"] as const) : [libc]
  ).flatMap((candidateLibc) => resolveNativeTarget({ arch, libc: candidateLibc, platform }) ?? [])

  if (targets.length === 0) {
    let wasmError: unknown
    try {
      return finish(requireBinding(WASM_FALLBACK_PACKAGE), WASM_FALLBACK_PACKAGE)
    } catch (error) {
      wasmError = error
    }
    throw new Error(
      [
        `No Naos native compiler package is available for ${formatRuntimeTarget({
          arch,
          libc,
          platform,
        })}.`,
        `Supported native packages: ${supportedPackageList()}.`,
        wasmFallbackGuidance(wasmError),
        sourceBuildGuidance(),
      ].join(" "),
    )
  }

  const packageErrors: unknown[] = []
  for (const target of targets) {
    try {
      return finish(requireBinding(target.packageName), target.packageName)
    } catch (error) {
      packageErrors.push(error)
    }
  }

  const localBindingPath = localNativeBindingPath(context.importMetaUrl)
  if (bindingExists(localBindingPath)) {
    return finish(requireBinding(localBindingPath), localBindingPath)
  }

  let wasmError: unknown
  try {
    return finish(requireBinding(WASM_FALLBACK_PACKAGE), WASM_FALLBACK_PACKAGE)
  } catch (error) {
    wasmError = error
  }

  throw new Error(
    [
      `Failed to load Naos native compiler binding for ${targets
        .map((target) => target.rustTarget)
        .join(" or ")}.`,
      `Attempted optional ${targets.length === 1 ? "package" : "packages"}: ${targets
        .map((target) => target.packageName)
        .join(", ")}.`,
      `Attempted workspace binding: ${localBindingPath}.`,
      `Attempted WebAssembly fallback: ${WASM_FALLBACK_PACKAGE}.`,
      `Supported native packages: ${supportedPackageList()}.`,
      `Original package load ${packageErrors.length === 1 ? "error" : "errors"}: ${packageErrors
        .map(formatUnknownError)
        .join("; ")}.`,
      wasmFallbackGuidance(wasmError),
      sourceBuildGuidance(),
    ].join(" "),
  )
}

function resolveLinuxLibc(
  arch: string,
  context: NativeLoaderContext,
  resolveBinding?: (specifier: string) => string,
): LinuxLibc | undefined {
  if (context.report !== undefined) {
    return detectLinuxLibc(context.report)
  }

  // Package managers install only the optional dependency matching the host
  // libc, so probing package resolution avoids both /proc reads and the
  // 30-100 ms process.report.getReport() cold-start cost.
  if (resolveBinding) {
    const gnuTarget = resolveNativeTarget({ arch, libc: "gnu", platform: "linux" })
    const muslTarget = resolveNativeTarget({ arch, libc: "musl", platform: "linux" })
    const hasGnu = gnuTarget !== null && canResolve(resolveBinding, gnuTarget.packageName)
    const hasMusl = muslTarget !== null && canResolve(resolveBinding, muslTarget.packageName)
    if (hasGnu && !hasMusl) {
      return "gnu"
    }
    if (hasMusl && !hasGnu) {
      return "musl"
    }
  }

  const maps =
    context.readProcMaps !== undefined
      ? context.readProcMaps()
      : process.platform === "linux"
        ? readLinuxProcMaps()
        : undefined
  if (typeof maps === "string" && maps.length > 0) {
    const fromMaps = detectLinuxLibcFromMaps(maps)
    if (fromMaps !== undefined) {
      return fromMaps
    }
  }

  return detectLinuxLibc(readProcessReport())
}

function canResolve(resolveBinding: (specifier: string) => string, specifier: string): boolean {
  try {
    resolveBinding(specifier)
    return true
  } catch {
    return false
  }
}

function readLinuxProcMaps(): string | undefined {
  try {
    return readFileSync("/proc/self/maps", "utf8")
  } catch {
    return undefined
  }
}

function detectLinuxLibcFromMaps(maps: string): LinuxLibc | undefined {
  if (/(?:^|\/)(?:ld-musl-|libc\.musl-)/m.test(maps)) {
    return "musl"
  }
  if (/(?:^|\/)(?:ld-linux-|libc\.so\.|libc-\d)/m.test(maps)) {
    return "gnu"
  }
  return undefined
}

function readProcessReport(): NativeProcessReport | undefined {
  return process.report?.getReport?.() as NativeProcessReport | undefined
}

function formatRuntimeTarget(options: {
  readonly arch: string
  readonly libc?: LinuxLibc
  readonly platform: string
}): string {
  if (options.platform === "linux") {
    return `${options.platform}/${options.arch}/${options.libc ?? "unknown-libc"}`
  }

  return `${options.platform}/${options.arch}`
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function wasmFallbackGuidance(error: unknown): string {
  return `The WebAssembly fallback was not loadable (${formatUnknownError(
    error,
  )}); \`npm install ${WASM_FALLBACK_PACKAGE}\` provides a slower but portable compiler for unsupported platforms.`
}

function sourceBuildGuidance(): string {
  return `For repository development, run \`pnpm -w build:native\`; npm installs do not build native code from source. Use ${NATIVE_BINDING_ENV} for explicit local diagnostics.`
}

function supportedPackageList(): string {
  return NATIVE_TARGETS.map((target) => target.packageName).join(", ")
}

function readCompilerPackageVersion(importMetaUrl = import.meta.url): string | undefined {
  try {
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", importMetaUrl), "utf8"),
    ) as { version?: unknown }
    return typeof manifest.version === "string" && manifest.version.length > 0
      ? manifest.version
      : undefined
  } catch {
    return undefined
  }
}

function warnOnVersionMismatch(
  bindings: NativeBindings,
  source: string,
  expectedVersion: string | undefined,
  warn: (message: string) => void,
): void {
  if (!expectedVersion) {
    return
  }

  let coreVersion: string | undefined
  try {
    coreVersion = bindings.getNativeInfo?.().coreVersion
  } catch {
    return
  }

  if (
    typeof coreVersion === "string" &&
    coreVersion.length > 0 &&
    coreVersion !== expectedVersion
  ) {
    warn(
      `[@naos-ui/compiler] Loaded native compiler binding (${source}) reports version ${coreVersion}, which differs from @naos-ui/compiler ${expectedVersion}. Install matching @naos-ui/compiler packages or run \`pnpm build:native\` in a workspace checkout.`,
    )
  }
}
