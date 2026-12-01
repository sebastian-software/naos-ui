import { K, type LazyStyleSheet, type ShadowHandle } from "./shadow.js"

export { prepareShadow, lazySheet, reportElementError } from "./shadow.js"

/** Allocate only the constructor-time DOM handle for an entirely static shadow tree. */
export function createStaticShadow(
  element: HTMLElement & { [K]?: ShadowHandle },
  styles: LazyStyleSheet | undefined,
  delegatesFocus: boolean,
  mount: () => void,
  nodeCount: number,
  development: boolean,
): ShadowRoot {
  const existing = element.shadowRoot
  const root = existing ?? element.attachShadow({ mode: "open", delegatesFocus })
  let prepared = false
  element[K] = {
    root,
    prepare() {
      if (prepared) return
      if (styles) root.adoptedStyleSheets = [styles()]
      if (existing) {
        for (let i = 0; i < nodeCount; i++) {
          const marker = `[data-naos-node="node${i}"]`
          if (root.querySelector(marker)) continue
          if (development)
            throw new Error(
              `Naos hydration mismatch for <${element.localName}>: missing ${marker}.`,
            )
          root.replaceChildren()
          mount()
          break
        }
      } else {
        mount()
      }
      prepared = true
    },
  }
  return root
}
