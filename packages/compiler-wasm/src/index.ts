// WebAssembly fallback binding for @naos-ui/compiler (ADR 0025, #164).
//
// This package mirrors the N-API binding surface (`getNativeInfo`,
// `transformComponent`, `renderDeclarativeShadowDom`) on top of the
// naos-wasm C-ABI module, so the native loader can treat it as a last-resort
// tier on platforms without a prebuilt native package. Failures are thrown
// with the same `NAOS_COMPILER_DIAGNOSTICS:` reason payload the N-API
// binding produces, keeping the caller-facing contract identical.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const DIAGNOSTIC_REASON_PREFIX = "NAOS_COMPILER_DIAGNOSTICS:"

// Structural copies of the @naos-ui/compiler native binding types; kept local
// so this fallback package has no dependency on the compiler package.
/** Version of the compiler core inside the WebAssembly module. */
export type NativeInfo = {
  coreVersion: string
}

/** Input of {@link transformComponent}, with the package context already resolved. */
export type NativeTransformRequest = {
  source: string
  filename: string
  domBackend?: "auto" | "imperative" | "template"
  mode?: "development" | "production" | "auto"
  sourcemap?: boolean
  packageName: string
  packageVersion?: string
  tagPrefix: string
}

/** Source map v3 object returned with transformed code. */
export type NativeSourceMap = {
  version: number
  file: string
  sources: string[]
  sourcesContent: string[]
  names: string[]
  mappings: string
}

/** An `?inline` CSS import the compiler found. */
export type NativeStyleImport = {
  localName: string
  source: string
}

/** A component prop: property name, observed attribute, conversion kind and default. */
export type NativePropDefinition = {
  propName: string
  attributeName: string
  kind: string
  defaultValue: string
}

/** An event the component declares with `event()`. */
export type NativeEventDefinition = {
  eventName: string
  detailType?: string
}

/** Output of {@link transformComponent}. */
export type NativeTransformResult = {
  code: string
  map?: NativeSourceMap
  hasChanged: boolean
  styleImports: NativeStyleImport[]
  tagName: string
  className: string
  exportName?: string
  shadow: boolean
  define: boolean
  formAssociated: boolean
  formModel?: string
  props: NativePropDefinition[]
  events: NativeEventDefinition[]
  packageName: string
  packageVersion?: string
  tagPrefix: string
}

/** Input of {@link renderDeclarativeShadowDom}; props and styles are JSON strings. */
export type NativeDeclarativeShadowDomRequest = NativeTransformRequest & {
  propsJson?: string
  inlineStylesJson?: string
}

/** Output of {@link renderDeclarativeShadowDom}. */
export type NativeDeclarativeShadowDomResult = {
  tagName: string
  className: string
  exportName?: string
  html: string
  templateHtml: string
  shadow: boolean
  usesDeclarativeShadowDom: boolean
  packageName: string
  packageVersion?: string
  tagPrefix: string
}

// Core serde serialization is snake_case; these shapes model the wire format.
type WireSourceMap = {
  version: number
  file: string
  sources: string[]
  sources_content: string[]
  names: string[]
  mappings: string
}

type WirePackage = {
  name: string
  version: string | null
  tag_prefix: string
}

type WireTransformResult = {
  code: string
  map: WireSourceMap | null
  has_changed: boolean
  style_imports: Array<{ local_name: string; source: string }>
  tag_name: string
  class_name: string
  export_name: string | null
  shadow: boolean
  define: boolean
  form_associated: boolean
  form_model?: string | null
  props: Array<{
    prop_name: string
    attribute_name: string
    kind: string
    default_value: string
  }>
  events: Array<{ event_name: string; detail_type: string | null }>
  package: WirePackage
}

type WireDsdResult = {
  package: WirePackage
  tag_name: string
  class_name: string
  export_name: string | null
  html: string
  template_html: string
  shadow: boolean
  uses_declarative_shadow_dom: boolean
}

type WireResponse<Result> = {
  ok: boolean
  coreVersion?: string
  message?: string
  diagnostics?: unknown[]
  result?: Result
}

type WasmExports = {
  memory: WebAssembly.Memory
  naos_alloc: (len: number) => number
  naos_free: (ptr: number, len: number) => void
  naos_transform: (ptr: number, len: number, outLenPtr: number) => number
  naos_render_dsd: (ptr: number, len: number, outLenPtr: number) => number
  naos_core_version: (outLenPtr: number) => number
}

let cachedModule: WebAssembly.Module | null = null
let cachedExports: WasmExports | null = null
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function wasmModulePath(): string {
  return fileURLToPath(new URL("../native/naos-compiler.wasm", import.meta.url))
}

function loadModule(): WebAssembly.Module {
  if (cachedModule) {
    return cachedModule
  }
  const modulePath = wasmModulePath()
  let bytes: Uint8Array<ArrayBuffer>
  try {
    // readFileSync returns a non-shared Buffer view; narrow the TS 6 type
    // without allocating a second Uint8Array copy of the .wasm binary.
    bytes = readFileSync(modulePath) as Uint8Array<ArrayBuffer>
  } catch (error) {
    throw new Error(
      `@naos-ui/compiler-wasm is missing its WebAssembly module at ${modulePath}. ` +
        `Reinstall the package, or in repository development run \`pnpm --filter @naos-ui/compiler-wasm build\`. ` +
        `Original error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  cachedModule = new WebAssembly.Module(bytes)
  return cachedModule
}

function loadExports(): WasmExports {
  if (!cachedExports) {
    cachedExports = new WebAssembly.Instance(loadModule(), {}).exports as WasmExports
  }
  return cachedExports
}

// Wasm traps are RuntimeErrors. Exhausting the native stack is a RangeError
// in V8 and JavaScriptCore ("Maximum call stack size exceeded") but an
// InternalError ("too much recursion") in SpiderMonkey. Other RangeErrors,
// such as a bad offset in the JS glue, are not traps and must surface as-is.
function isEngineTrap(error: unknown): error is Error {
  if (error instanceof WebAssembly.RuntimeError) {
    return true
  }
  return (
    (error instanceof RangeError || (error instanceof Error && error.name === "InternalError")) &&
    /call stack|recursion/i.test(error.message)
  )
}

// A trap (stack overflow, panic) unwinds out of the instance without resetting
// its shadow stack pointer or allocator, so every later call on it fails.
// Drop the instance after a trap; the next call instantiates a fresh one from
// the cached module. The failure surfaces as an internal diagnostic so callers
// keep the same error contract as for compile errors.
function withInstance<Result>(filename: string, call: (exports: WasmExports) => Result): Result {
  const exports = loadExports()
  try {
    return call(exports)
  } catch (error) {
    if (!isEngineTrap(error)) {
      throw error
    }
    if (cachedExports === exports) {
      cachedExports = null
    }
    const message = `The WebAssembly compiler trapped (${error.message}). The input may be nested too deeply; the compiler instance was reset.`
    const payload = JSON.stringify({
      message,
      diagnostics: [
        {
          code: "NAOS_WASM_TRAP",
          docsUrl: WASM_TRAP_DOCS_URL,
          severity: "error",
          message,
          filename,
          span: null,
        },
      ],
    })
    throw new Error(`${DIAGNOSTIC_REASON_PREFIX}${payload}`, { cause: error })
  }
}

const WASM_TRAP_DOCS_URL =
  "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md#naos_wasm_trap"

function readAndFree(exports: WasmExports, ptr: number, len: number): string {
  try {
    return textDecoder.decode(new Uint8Array(exports.memory.buffer, ptr, len))
  } finally {
    exports.naos_free(ptr, len)
  }
}

function callJson<Result>(
  entry: "naos_transform" | "naos_render_dsd",
  request: NativeTransformRequest,
): WireResponse<Result> {
  const requestBytes = textEncoder.encode(JSON.stringify(request))
  // No try/finally around the frees: they only fail after a trap, and then
  // withInstance discards the whole instance anyway.
  const responseText = withInstance(request.filename, (exports) => {
    const requestPtr = exports.naos_alloc(requestBytes.length)
    // 4 bytes: wasm32 usize is 32-bit; matches the getUint32 read below.
    const outLenPtr = exports.naos_alloc(4)
    new Uint8Array(exports.memory.buffer, requestPtr, requestBytes.length).set(requestBytes)
    const responsePtr = exports[entry](requestPtr, requestBytes.length, outLenPtr)
    const responseLen = new DataView(exports.memory.buffer).getUint32(outLenPtr, true)
    const text = readAndFree(exports, responsePtr, responseLen)
    exports.naos_free(requestPtr, requestBytes.length)
    exports.naos_free(outLenPtr, 4)
    return text
  })
  return JSON.parse(responseText) as WireResponse<Result>
}

function unwrap<Result>(response: WireResponse<Result>): Result {
  if (response.ok) {
    if (response.result == null) {
      // A missing result on an ok envelope is a wasm-boundary bug, not a
      // compile error - keep it distinguishable from real diagnostics.
      throw new Error(
        "@naos-ui/compiler-wasm received a malformed response envelope: ok without result.",
      )
    }
    return response.result
  }
  const payload = JSON.stringify({
    message: response.message ?? "Transform failed.",
    diagnostics: response.diagnostics ?? [],
  })
  throw new Error(`${DIAGNOSTIC_REASON_PREFIX}${payload}`)
}

function toNativeSourceMap(map: WireSourceMap | null): NativeSourceMap | undefined {
  if (!map) {
    return undefined
  }
  return {
    version: map.version,
    file: map.file,
    sources: map.sources,
    sourcesContent: map.sources_content,
    names: map.names,
    mappings: map.mappings,
  }
}

/** Returns metadata for the loaded WebAssembly compiler. */
export function getNativeInfo(): NativeInfo {
  const coreVersion = withInstance("", (exports) => {
    const outLenPtr = exports.naos_alloc(4)
    const versionPtr = exports.naos_core_version(outLenPtr)
    const versionLen = new DataView(exports.memory.buffer).getUint32(outLenPtr, true)
    const version = readAndFree(exports, versionPtr, versionLen)
    exports.naos_free(outLenPtr, 4)
    return version
  })
  return { coreVersion }
}

/** Transforms a component module, mirroring the N-API binding surface. */
export function transformComponent(request: NativeTransformRequest): NativeTransformResult {
  const result = unwrap(callJson<WireTransformResult>("naos_transform", request))
  const map = toNativeSourceMap(result.map)
  return {
    code: result.code,
    ...(map ? { map } : {}),
    hasChanged: result.has_changed,
    styleImports: result.style_imports.map((styleImport) => ({
      localName: styleImport.local_name,
      source: styleImport.source,
    })),
    tagName: result.tag_name,
    className: result.class_name,
    exportName: result.export_name ?? undefined,
    shadow: result.shadow,
    define: result.define,
    formAssociated: result.form_associated,
    formModel: result.form_model ?? undefined,
    props: result.props.map((prop) => ({
      propName: prop.prop_name,
      attributeName: prop.attribute_name,
      // Core serializes PropKind variant names; N-API uses lowercase.
      kind: prop.kind.toLowerCase(),
      defaultValue: prop.default_value,
    })),
    events: result.events.map((event) => ({
      eventName: event.event_name,
      detailType: event.detail_type ?? undefined,
    })),
    packageName: result.package.name,
    packageVersion: result.package.version ?? undefined,
    tagPrefix: result.package.tag_prefix,
  }
}

/** Asynchronously transforms a component module, mirroring the N-API binding surface. */
export async function transformComponentAsync(
  request: NativeTransformRequest,
): Promise<NativeTransformResult> {
  return transformComponent(request)
}

/** Prerenders a component as Declarative Shadow DOM host HTML. */
export function renderDeclarativeShadowDom(
  request: NativeDeclarativeShadowDomRequest,
): NativeDeclarativeShadowDomResult {
  const result = unwrap(callJson<WireDsdResult>("naos_render_dsd", request))
  return {
    tagName: result.tag_name,
    className: result.class_name,
    exportName: result.export_name ?? undefined,
    html: result.html,
    templateHtml: result.template_html,
    shadow: result.shadow,
    usesDeclarativeShadowDom: result.uses_declarative_shadow_dom,
    packageName: result.package.name,
    packageVersion: result.package.version ?? undefined,
    tagPrefix: result.package.tag_prefix,
  }
}

/** Asynchronously prerenders a component as Declarative Shadow DOM host HTML. */
export async function renderDeclarativeShadowDomAsync(
  request: NativeDeclarativeShadowDomRequest,
): Promise<NativeDeclarativeShadowDomResult> {
  return renderDeclarativeShadowDom(request)
}
