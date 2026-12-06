export type XraySnapshot = {
  readonly open: boolean
  readonly route: string
  readonly latencyMs: number
  readonly simulateError: boolean
  readonly customElementCount: number
  readonly domNodeCount: number
  readonly frameworkBytesLabel: string
}

type Listener = (snapshot: XraySnapshot) => void

let state: XraySnapshot = {
  open: false,
  route: "/",
  latencyMs: 140,
  simulateError: false,
  customElementCount: 0,
  domNodeCount: 0,
  frameworkBytesLabel: "0 kB React / Vue",
}

const listeners = new Set<Listener>()

function notify(): void {
  for (const listener of listeners) {
    listener(state)
  }
}

export function getXraySnapshot(): XraySnapshot {
  return state
}

export function subscribeXray(listener: Listener): () => void {
  listeners.add(listener)
  listener(state)
  return () => {
    listeners.delete(listener)
  }
}

export function setXrayOpen(open: boolean): void {
  if (state.open === open) return
  state = { ...state, open }
  notify()
}

export function setXrayRoute(route: string): void {
  if (state.route === route) return
  state = { ...state, route }
  notify()
}

export function setXrayLatency(latencyMs: number): void {
  if (state.latencyMs === latencyMs) return
  state = { ...state, latencyMs }
  notify()
}

export function setXraySimulateError(simulateError: boolean): void {
  if (state.simulateError === simulateError) return
  state = { ...state, simulateError }
  notify()
}

export function measureShowcaseDom(): void {
  const stage = document.querySelector("[data-showcase-outlet]")
  if (!stage) return

  let domNodes = 0
  let customElements = 0
  const stack: Node[] = [stage]

  while (stack.length > 0) {
    const node = stack.pop()
    if (!node) continue
    domNodes += 1
    if (node instanceof Element) {
      if (node.localName.includes("-")) {
        customElements += 1
      }
      if (node.shadowRoot) {
        for (const child of node.shadowRoot.childNodes) {
          stack.push(child)
        }
      }
    }
    for (const child of node.childNodes) {
      stack.push(child)
    }
  }

  if (state.domNodeCount === domNodes && state.customElementCount === customElements) {
    return
  }

  state = {
    ...state,
    customElementCount: customElements,
    domNodeCount: domNodes,
  }
  notify()
}
