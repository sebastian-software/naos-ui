import type {
  NativeBindings,
  NativeDeclarativeShadowDomRequest,
  NativeDeclarativeShadowDomResult,
  NativeInfo as GeneratedNativeInfo,
  NativeSourceMap,
  NativeStyleImport,
  NativeTransformRequest,
  NativeTransformResult,
} from "./generated/naos-node-types.js"
import { loadNativeBindings, setNativeBindingsForTesting } from "./native-loader.js"
import { resolveNaosPackageContext, type NaosPackageContext } from "./package-context.js"

export {
  createNaosManifest,
  serializeNaosManifest,
  type NaosManifest,
  type NaosManifestComponent,
  type NaosManifestComponentInput,
  type NaosManifestPackage,
} from "./manifest.js"
export {
  renderNaosElementDeclaration,
  type NaosElementDeclarationInput,
} from "./element-declaration.js"
export {
  createNaosPackageContextCache,
  normalizePackageName,
  resolveNaosPackageContext,
} from "./package-context.js"
export type { NaosPackageContext, NaosPackageContextCache } from "./package-context.js"

/** Version of the compiler core in the loaded native (or WebAssembly) binding. */
export type NativeInfo = GeneratedNativeInfo
/** Source map returned with transformed code. */
export type SourceMap = NativeSourceMap

/** Severity of a compiler diagnostic. */
export type NaosDiagnosticSeverity = "info" | "warning" | "error"

/** Byte offsets of a diagnostic in the source. */
export type NaosDiagnosticSpan = {
  start: number
  end: number
}

/** 1-based line and column range of a diagnostic. */
export type NaosDiagnosticLocation = {
  startLine: number
  startColumn: number
  endLine: number
  endColumn: number
}

/** A structured compiler diagnostic. `code` is listed in the diagnostics catalog. */
export type NaosDiagnostic = {
  code: string
  severity: NaosDiagnosticSeverity
  message: string
  filename: string
  span?: NaosDiagnosticSpan | null
  loc?: NaosDiagnosticLocation | null
  hint?: string | null
  /** Link to this code's row in the diagnostic catalog. */
  docsUrl?: string | null
}

const DIAGNOSTIC_CATALOG_URL =
  "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md"

/** Returns the stable documentation URL for a diagnostic code. */
export function naosDiagnosticDocsUrl(code: string): string {
  return `${DIAGNOSTIC_CATALOG_URL}#${code.toLowerCase()}`
}

/** Selects the generated DOM construction strategy for one component transform. */
export type DomBackend = "auto" | "imperative" | "template"

/** Controls dev-only checks, `inspect()` tracing, and duplicate-key warnings. */
export type CompileMode = "development" | "production" | "auto"

/** Thrown when compilation fails. `diagnostics` holds the structured reasons. */
export class NaosCompilerError extends Error {
  readonly diagnostics: NaosDiagnostic[]

  constructor(message: string, diagnostics: NaosDiagnostic[], options?: ErrorOptions) {
    super(message, options)
    this.name = "NaosCompilerError"
    this.diagnostics = diagnostics
  }
}

/** Input of {@link transformComponent} and {@link transformComponentAsync}. */
export type TransformComponentRequest = {
  /** The `.wc.tsx` module source. */
  source: string
  /** Module path, used for diagnostics and to find the owning `package.json`. */
  filename: string
  /** Defaults to `imperative` while the template backend is evaluated. */
  domBackend?: DomBackend
  /** Controls dev-only checks and warnings. Defaults to `"auto"`. */
  mode?: CompileMode
  /** Whether to generate a source map. Defaults to `true`. */
  sourcemap?: boolean
  /** Owning `package.json` for virtual sources without one next to `filename`. */
  packageJsonPath?: string
  /** Pre-resolved package context to avoid walking the filesystem for `package.json`. */
  packageContext?: NaosPackageContext
}

/** Component identity returned by transforms and DSD renders. */
export type ComponentMetadata = {
  /** Custom element tag, from the package tag prefix and the component name. */
  tagName: string
  /** Generated element class name. */
  className: string
  /** Export name of the generated class, when the module exports it. */
  exportName?: string | null
  /** Whether the element renders into a shadow root. */
  shadow: boolean
  /** The package that owns the component. */
  package: NaosPackageContext
}

/** Output of {@link transformComponent}: code, source map, style imports, props, events and component metadata. */
export type TransformComponentResult = Omit<
  NativeTransformResult,
  "packageName" | "packageVersion" | "tagPrefix"
> &
  ComponentMetadata

/** Prop values for a DSD render, serialized as JSON. */
export type DeclarativeShadowDomProps = Record<string, unknown>

/** Input of {@link renderDeclarativeShadowDom} and {@link renderDeclarativeShadowDomAsync}. */
export type RenderDeclarativeShadowDomRequest = {
  /** The `.wc.tsx` module source. */
  source: string
  /** Module path, used for diagnostics and to find the owning `package.json`. */
  filename: string
  /** Prop values to render with. */
  props?: DeclarativeShadowDomProps
  /** CSS text for each `?inline` style import, by its local name. */
  inlineStyles?: Record<string, string>
  /** Owning `package.json` for virtual sources without one next to `filename`. */
  packageJsonPath?: string
  /** Pre-resolved package context to avoid walking the filesystem for `package.json`. */
  packageContext?: NaosPackageContext
}

/** Output of {@link renderDeclarativeShadowDom}: the host HTML plus component metadata. */
export type RenderDeclarativeShadowDomResult = Omit<
  NativeDeclarativeShadowDomResult,
  "packageName" | "packageVersion" | "tagPrefix"
> &
  ComponentMetadata
export type {
  NativeBindings,
  NativeDeclarativeShadowDomRequest,
  NativeStyleImport,
  NativeTransformRequest,
}
export type { NativeEventDefinition, NativePropDefinition } from "./generated/naos-node-types.js"

/** Report the compiler core version of the loaded binding (`{ coreVersion }`). */
export function getNativeInfo(): NativeInfo {
  return loadNativeBindings().getNativeInfo()
}

/**
 * Compile one `.wc.tsx` module into a Custom Element module.
 *
 * @throws {@link NaosCompilerError} with `diagnostics` when the source can't be compiled.
 * @example
 * ```ts
 * const { code, map, tagName } = transformComponent({ filename, source })
 * ```
 */
export function transformComponent(request: TransformComponentRequest): TransformComponentResult {
  const packageContext =
    request.packageContext ?? resolveNaosPackageContext(request.filename, request.packageJsonPath)
  const result = withNativeDiagnostics(() =>
    loadNativeBindings().transformComponent(buildNativeTransformRequest(request, packageContext)),
  )
  return formatTransformResult(result, packageContext)
}

/**
 * Asynchronously compile one `.wc.tsx` module into a Custom Element module on
 * the native compiler's persistent worker pool.
 *
 * @throws {@link NaosCompilerError} with `diagnostics` when the source can't be compiled.
 * @example
 * ```ts
 * const { code, map, tagName } = await transformComponentAsync({ filename, source })
 * ```
 */
export async function transformComponentAsync(
  request: TransformComponentRequest,
): Promise<TransformComponentResult> {
  const packageContext =
    request.packageContext ?? resolveNaosPackageContext(request.filename, request.packageJsonPath)
  const nativeRequest = buildNativeTransformRequest(request, packageContext)
  const result = await withNativeDiagnosticsAsync(async () => {
    const bindings = loadNativeBindings()
    if (typeof bindings.transformComponentAsync === "function") {
      return bindings.transformComponentAsync(nativeRequest)
    }
    return bindings.transformComponent(nativeRequest)
  })
  return formatTransformResult(result, packageContext)
}

/**
 * Render a component's host element with a Declarative Shadow DOM template,
 * for prerendered HTML.
 *
 * @throws {@link NaosCompilerError} when the component can't be prerendered.
 */
export function renderDeclarativeShadowDom(
  request: RenderDeclarativeShadowDomRequest,
): RenderDeclarativeShadowDomResult {
  const packageContext =
    request.packageContext ?? resolveNaosPackageContext(request.filename, request.packageJsonPath)
  const result = withNativeDiagnostics(() =>
    loadNativeBindings().renderDeclarativeShadowDom(
      buildNativeDeclarativeShadowDomRequest(request, packageContext),
    ),
  )
  return formatDeclarativeShadowDomResult(result, packageContext)
}

/**
 * Asynchronously render a component's host element with a Declarative Shadow
 * DOM template on the native compiler's persistent worker pool.
 *
 * @throws {@link NaosCompilerError} when the component can't be prerendered.
 */
export async function renderDeclarativeShadowDomAsync(
  request: RenderDeclarativeShadowDomRequest,
): Promise<RenderDeclarativeShadowDomResult> {
  const packageContext =
    request.packageContext ?? resolveNaosPackageContext(request.filename, request.packageJsonPath)
  const nativeRequest = buildNativeDeclarativeShadowDomRequest(request, packageContext)
  const result = await withNativeDiagnosticsAsync(async () => {
    const bindings = loadNativeBindings()
    if (typeof bindings.renderDeclarativeShadowDomAsync === "function") {
      return bindings.renderDeclarativeShadowDomAsync(nativeRequest)
    }
    return bindings.renderDeclarativeShadowDom(nativeRequest)
  })
  return formatDeclarativeShadowDomResult(result, packageContext)
}

function buildNativeTransformRequest(
  request: TransformComponentRequest,
  packageContext: NaosPackageContext,
): NativeTransformRequest {
  return {
    domBackend: request.domBackend,
    filename: request.filename,
    mode: request.mode,
    packageName: packageContext.name,
    packageVersion: packageContext.version ?? undefined,
    source: request.source,
    sourcemap: request.sourcemap,
    tagPrefix: packageContext.tagPrefix,
  }
}

function formatTransformResult(
  result: NativeTransformResult,
  packageContext: NaosPackageContext,
): TransformComponentResult {
  const {
    packageName: _packageName,
    packageVersion: _packageVersion,
    tagPrefix: _tagPrefix,
    ...metadata
  } = result
  return { ...metadata, package: packageContext }
}

function buildNativeDeclarativeShadowDomRequest(
  request: RenderDeclarativeShadowDomRequest,
  packageContext: NaosPackageContext,
): NativeDeclarativeShadowDomRequest {
  return {
    filename: request.filename,
    inlineStylesJson: request.inlineStyles ? JSON.stringify(request.inlineStyles) : undefined,
    packageName: packageContext.name,
    packageVersion: packageContext.version ?? undefined,
    propsJson: request.props ? JSON.stringify(request.props) : undefined,
    source: request.source,
    tagPrefix: packageContext.tagPrefix,
  }
}

function formatDeclarativeShadowDomResult(
  result: NativeDeclarativeShadowDomResult,
  packageContext: NaosPackageContext,
): RenderDeclarativeShadowDomResult {
  const {
    packageName: _packageName,
    packageVersion: _packageVersion,
    tagPrefix: _tagPrefix,
    ...metadata
  } = result
  return { ...metadata, package: packageContext }
}
export { setNativeBindingsForTesting }

/** Whether `error` is a {@link NaosCompilerError}. */
export function isNaosCompilerError(error: unknown): error is NaosCompilerError {
  return error instanceof NaosCompilerError
}

const DIAGNOSTIC_REASON_PREFIX = "NAOS_COMPILER_DIAGNOSTICS:"

function withNativeDiagnostics<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    throw normalizeNativeError(error)
  }
}

async function withNativeDiagnosticsAsync<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    throw normalizeNativeError(error)
  }
}

function normalizeNativeError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  const markerIndex = message.indexOf(DIAGNOSTIC_REASON_PREFIX)
  if (markerIndex < 0) {
    return error instanceof Error ? error : new Error(message)
  }

  const payloadSource = message.slice(markerIndex + DIAGNOSTIC_REASON_PREFIX.length)
  const payload = parseDiagnosticPayload(payloadSource)
  if (!payload) {
    return error instanceof Error ? error : new Error(message)
  }

  return new NaosCompilerError(payload.message, payload.diagnostics, {
    cause: error,
  })
}

function parseDiagnosticPayload(
  source: string,
): { message: string; diagnostics: NaosDiagnostic[] } | null {
  let payload: unknown
  try {
    payload = JSON.parse(source)
  } catch {
    return null
  }

  if (!isRecord(payload) || !Array.isArray(payload.diagnostics)) {
    return null
  }

  const diagnostics = payload.diagnostics.filter(isNaosDiagnostic)
  if (diagnostics.length === 0) {
    return null
  }

  return {
    diagnostics,
    message:
      typeof payload.message === "string"
        ? payload.message
        : (diagnostics[0]?.message ?? "Naos compiler failed"),
  }
}

function isNaosDiagnostic(value: unknown): value is NaosDiagnostic {
  if (!isRecord(value)) {
    return false
  }

  const severity = value.severity
  return (
    typeof value.code === "string" &&
    typeof value.filename === "string" &&
    typeof value.message === "string" &&
    (severity === "error" || severity === "warning" || severity === "info") &&
    (value.hint === undefined || value.hint === null || typeof value.hint === "string") &&
    (value.docsUrl === undefined || value.docsUrl === null || typeof value.docsUrl === "string") &&
    (value.span === undefined || value.span === null || isNaosDiagnosticSpan(value.span)) &&
    (value.loc === undefined || value.loc === null || isNaosDiagnosticLocation(value.loc))
  )
}

function isNaosDiagnosticLocation(value: unknown): value is NaosDiagnosticLocation {
  return (
    isRecord(value) &&
    Number.isInteger(value.startLine) &&
    Number.isInteger(value.startColumn) &&
    Number.isInteger(value.endLine) &&
    Number.isInteger(value.endColumn)
  )
}

function isNaosDiagnosticSpan(value: unknown): value is NaosDiagnosticSpan {
  return (
    isRecord(value) &&
    typeof value.start === "number" &&
    Number.isInteger(value.start) &&
    typeof value.end === "number" &&
    Number.isInteger(value.end)
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

const CODE_FRAME_CONTEXT_LINES = 2

/** Format the source lines around a diagnostic location with a `^` marker, for terminal output. */
export function formatNaosCodeFrame(source: string, loc: NaosDiagnosticLocation): string {
  const lines = source.split("\n")
  const firstLine = Math.max(1, loc.startLine - CODE_FRAME_CONTEXT_LINES)
  const lastMarkedLine = Math.min(
    Math.max(loc.endLine, loc.startLine),
    loc.startLine + CODE_FRAME_CONTEXT_LINES,
  )
  const lastLine = Math.min(lines.length, lastMarkedLine + CODE_FRAME_CONTEXT_LINES)
  const gutterWidth = String(lastLine).length
  const frame: string[] = []

  for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
    const text = lines[lineNumber - 1] ?? ""
    const gutter = String(lineNumber).padStart(gutterWidth)
    const marked = lineNumber >= loc.startLine && lineNumber <= lastMarkedLine
    frame.push(`${marked ? ">" : " "} ${gutter} | ${text}`)
    if (lineNumber === loc.startLine) {
      // Columns count Unicode scalar values, so measure the line the same way
      // instead of using UTF-16 string length.
      const lineLength = [...text].length
      const caretCount =
        loc.endLine === loc.startLine
          ? Math.max(1, loc.endColumn - loc.startColumn)
          : Math.max(1, lineLength - (loc.startColumn - 1))
      const padding = " ".repeat(loc.startColumn - 1)
      frame.push(`  ${" ".repeat(gutterWidth)} | ${padding}${"^".repeat(caretCount)}`)
    }
  }

  return frame.join("\n")
}
