// Browser glue for the naos-wasm compiler module (ADR 0025). The module has
// zero imports and a C-ABI JSON boundary: buffers cross as exact-length
// allocations owned by `naos_alloc`/`naos_free`, and `naos_transform`
// returns a response-JSON buffer pointer plus an out-parameter length.

export type PlaygroundDiagnosticLocation = {
  startLine: number
  startColumn: number
  endLine: number
  endColumn: number
}

export type PlaygroundDiagnostic = {
  code: string
  severity: string
  message: string
  hint?: string | null
  docsUrl?: string | null
  loc?: PlaygroundDiagnosticLocation | null
}

export type PlaygroundTransform =
  | { ok: true; coreVersion: string; code: string; tagName: string }
  | { ok: false; message: string; diagnostics: PlaygroundDiagnostic[] }

type WasmExports = {
  memory: WebAssembly.Memory
  naos_alloc: (len: number) => number
  naos_free: (ptr: number, len: number) => void
  naos_transform: (ptr: number, len: number, outLenPtr: number) => number
}

type TransformResponse = {
  ok: boolean
  coreVersion?: string
  message?: string
  diagnostics?: PlaygroundDiagnostic[]
  // Core serde serialization is snake_case.
  result?: { code: string; tag_name: string }
}

/**
 * Wasm traps are RuntimeErrors. Exhausting the native stack is a RangeError
 * in V8 and JavaScriptCore ("Maximum call stack size exceeded") but an
 * InternalError ("too much recursion") in SpiderMonkey. Other RangeErrors,
 * such as a bad offset in the JS glue, are not traps and must surface as-is.
 */
export function isEngineTrap(error: unknown): error is Error {
  if (error instanceof WebAssembly.RuntimeError) {
    return true
  }
  return (
    (error instanceof RangeError || (error instanceof Error && error.name === "InternalError")) &&
    /call stack|recursion/i.test(error.message)
  )
}

function instantiate(module: WebAssembly.Module): WasmExports {
  return new WebAssembly.Instance(module, {}).exports as WasmExports
}

export class PlaygroundCompiler {
  readonly #module: WebAssembly.Module
  // Null after a trap until the next call instantiates a fresh instance.
  #exports: WasmExports | null

  private constructor(module: WebAssembly.Module) {
    this.#module = module
    this.#exports = instantiate(module)
  }

  static async load(wasmUrl: string): Promise<PlaygroundCompiler> {
    const response = await fetch(wasmUrl)
    if (!response.ok) {
      throw new Error(`Compiler module unavailable (HTTP ${response.status}).`)
    }
    return PlaygroundCompiler.fromResponse(response)
  }

  static async fromResponse(response: Response): Promise<PlaygroundCompiler> {
    const fallback = response.clone()
    let module: WebAssembly.Module
    try {
      // Streaming compiles while bytes are still in flight.
      module = await WebAssembly.compileStreaming(response)
    } catch {
      // Some static hosts serve .wasm without the application/wasm MIME type.
      module = await WebAssembly.compile(await fallback.arrayBuffer())
    }
    return new PlaygroundCompiler(module)
  }

  // A trap (stack overflow on deeply nested input, panic) unwinds out of the
  // instance without resetting its shadow stack pointer or allocator, so every
  // later call on it fails. Drop the instance and report the trap as a
  // diagnostic; the next edit compiles on a fresh instance.
  transform(source: string, tagPrefix: string): PlaygroundTransform {
    const request = new TextEncoder().encode(
      JSON.stringify({
        source,
        filename: "playground.wc.tsx",
        packageName: "@naos-ui/playground",
        packageVersion: "0.0.0",
        tagPrefix,
      }),
    )
    let responseText: string
    try {
      responseText = this.#call(request)
    } catch (error) {
      if (!isEngineTrap(error)) {
        throw error
      }
      this.#exports = null
      const message = `The compiler trapped (${error.message}). The input may be nested too deeply; the compiler was restarted.`
      return {
        ok: false,
        message,
        diagnostics: [
          {
            code: "NAOS_WASM_TRAP",
            docsUrl:
              "https://github.com/sebastian-software/naos-ui/blob/main/docs/compiler-diagnostics.md#naos_wasm_trap",
            severity: "error",
            message,
          },
        ],
      }
    }
    return parseResponse(responseText)
  }

  #call(request: Uint8Array): string {
    this.#exports ??= instantiate(this.#module)
    const { memory, naos_alloc, naos_free, naos_transform } = this.#exports

    // No try/finally around the frees: they only fail after a trap, and then
    // transform() discards the whole instance anyway.
    const requestPtr = naos_alloc(request.length)
    // 4 bytes: wasm32 usize is 32-bit; matches the getUint32 read below.
    const outLenPtr = naos_alloc(4)
    new Uint8Array(memory.buffer, requestPtr, request.length).set(request)
    const responsePtr = naos_transform(requestPtr, request.length, outLenPtr)
    const responseLen = new DataView(memory.buffer).getUint32(outLenPtr, true)
    const responseText = new TextDecoder().decode(
      new Uint8Array(memory.buffer, responsePtr, responseLen),
    )
    naos_free(responsePtr, responseLen)
    naos_free(requestPtr, request.length)
    naos_free(outLenPtr, 4)
    return responseText
  }
}

function parseResponse(responseText: string): PlaygroundTransform {
  const response = JSON.parse(responseText) as TransformResponse
  if (response.ok && response.result) {
    return {
      ok: true,
      coreVersion: response.coreVersion ?? "",
      code: response.result.code,
      tagName: response.result.tag_name,
    }
  }
  return {
    ok: false,
    message: response.message ?? "Transform failed.",
    diagnostics: response.diagnostics ?? [],
  }
}

/**
 * Loads a generated module from a blob URL and mounts its custom element.
 * When `isCurrent` reports false after the module import resolved, the mount
 * is skipped so a superseded run cannot overwrite a newer preview.
 */
export async function mountPlaygroundModule(
  code: string,
  tagName: string,
  container: HTMLElement,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  const moduleUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
  try {
    await import(/* @vite-ignore */ moduleUrl)
  } finally {
    URL.revokeObjectURL(moduleUrl)
  }
  if (!isCurrent()) return
  container.replaceChildren(document.createElement(tagName))
}
