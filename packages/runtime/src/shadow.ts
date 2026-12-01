import { createNaosEvent } from "./runtime.js"

export type LazyStyleSheet = () => CSSStyleSheet

/**
 * Private-to-the-runtime instance slot used by compiler-generated element
 * shells. The symbol is exported so independently compiled packages can share
 * the same kernel without exposing fields on the Custom Element instance.
 */
export const K = Symbol("naos.kernel")

export interface ShadowHandle {
  root: HTMLElement | ShadowRoot
  prepare(): void
}

/** Materialize the shadow DOM before starting connection effects or form callbacks. */
export function prepareShadow(element: HTMLElement & { [K]?: ShadowHandle }): ShadowRoot {
  const handle = element[K]
  if (!handle) throw new Error("Naos property accessed before its kernel was created.")
  if (!(handle.root instanceof ShadowRoot)) throw new Error("Expected a compiled shadow component.")
  handle.prepare()
  return handle.root
}

/** Caches one constructable sheet per generated module. */
export function lazySheet(sources: readonly string[]): LazyStyleSheet {
  let sheet: CSSStyleSheet | undefined
  return () => {
    if (!sheet) {
      sheet = new CSSStyleSheet()
      sheet.replaceSync(sources.join("\n"))
    }
    return sheet
  }
}

export function reportElementError(element: HTMLElement, error: unknown): void {
  element.dispatchEvent(createNaosEvent("naos-error", { error }))
  const reporter = globalThis.reportError
  if (typeof reporter === "function") {
    reporter.call(globalThis, error)
    return
  }
  setTimeout(() => {
    throw error
  }, 0)
}
