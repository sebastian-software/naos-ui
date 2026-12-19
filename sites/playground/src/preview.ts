// Runs compiled user code in a sandboxed iframe instead of the playground
// page. Each run loads a fresh preview.html frame with an opaque origin
// (sandbox="allow-scripts allow-forms", no allow-same-origin), so the code
// cannot read the playground's DOM, storage, or cookies, and every run starts
// from an empty custom element registry. The new frame stays hidden behind the
// current one until its component mounted; a run that fails keeps the last
// working preview on screen.

import {
  type FormSnapshot,
  type FrameToHost,
  type HostToFrame,
  type PreviewAppearance,
  parseFrameMessage,
} from "./preview-protocol"

export const FRAME_SANDBOX = "allow-scripts allow-forms"

const LOAD_TIMEOUT_MS = 20_000
const MOUNT_TIMEOUT_MS = 20_000

export type PreviewHandlers = {
  /** A CustomEvent or change event bubbled out of the mounted component. */
  onEvent(event: string, detail: string, forms: FormSnapshot[]): void
  /** The reply to readForms(). */
  onForms(forms: FormSnapshot[]): void
  /** An uncaught error or rejection from the mounted component. */
  onRuntimeError(message: string): void
}

export type MountResult = { status: "mounted"; runtimeErrors: string[] } | { status: "superseded" }

class Superseded extends Error {}

type Waiter = {
  resolve(): void
  reject(error: Error): void
}

class SandboxFrame {
  readonly iframe: HTMLIFrameElement
  active = false
  /** Messages that arrived while the frame was still hidden. */
  readonly buffered: FrameToHost[] = []
  #ready: Waiter | null = null
  #mounted: Waiter | null = null
  #readyPromise: Promise<void>
  #mountedPromise: Promise<void>
  #isReady = false
  #disposed = false

  constructor(container: HTMLElement, url: string) {
    this.#readyPromise = new Promise((resolve, reject) => {
      this.#ready = { resolve, reject }
    })
    this.#mountedPromise = new Promise((resolve, reject) => {
      this.#mounted = { resolve, reject }
    })
    // Rejections are observed through whenReady()/whenMounted().
    this.#readyPromise.catch(() => {})
    this.#mountedPromise.catch(() => {})

    const iframe = document.createElement("iframe")
    // Set the sandbox before the frame navigates.
    iframe.setAttribute("sandbox", FRAME_SANDBOX)
    iframe.setAttribute("referrerpolicy", "no-referrer")
    iframe.title = "Component preview"
    iframe.className = "preview-sandbox"
    iframe.dataset.pending = "true"
    iframe.src = url
    container.append(iframe)
    this.iframe = iframe
  }

  get source(): Window | null {
    return this.iframe.contentWindow
  }

  post(message: HostToFrame) {
    // An opaque origin has no name to target; the message carries nothing
    // the frame's code may not see. The frame itself only accepts messages
    // from the playground's origin.
    this.iframe.contentWindow?.postMessage(message, "*")
  }

  receive(message: FrameToHost): boolean {
    switch (message.type) {
      case "ready":
        if (!this.#isReady) {
          this.#isReady = true
          this.#ready?.resolve()
        }
        return true
      case "mounted":
        this.#mounted?.resolve()
        return true
      case "mount-error":
        this.#mounted?.reject(new Error(message.message))
        return true
      default:
        return false
    }
  }

  whenReady(): Promise<void> {
    return withTimeout(this.#readyPromise, LOAD_TIMEOUT_MS, "The preview frame did not load.")
  }

  whenMounted(): Promise<void> {
    return withTimeout(
      this.#mountedPromise,
      MOUNT_TIMEOUT_MS,
      "The preview did not respond. Check the component for an endless loop.",
    )
  }

  dispose() {
    if (this.#disposed) return
    this.#disposed = true
    this.#ready?.reject(new Superseded())
    this.#mounted?.reject(new Superseded())
    this.iframe.remove()
  }
}

function withTimeout(promise: Promise<void>, ms: number, message: string): Promise<void> {
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer))
}

export class PreviewHost {
  readonly #container: HTMLElement
  readonly #frameUrl: string
  readonly #handlers: PreviewHandlers
  #appearance: PreviewAppearance
  #active: SandboxFrame | null = null
  #pending: SandboxFrame | null = null

  constructor(
    container: HTMLElement,
    frameUrl: string,
    appearance: PreviewAppearance,
    handlers: PreviewHandlers,
  ) {
    this.#container = container
    this.#frameUrl = frameUrl
    this.#appearance = appearance
    this.#handlers = handlers
    window.addEventListener("message", (event) => this.#onMessage(event))
  }

  /** True once a run mounted a component that is still on screen. */
  get hasComponent(): boolean {
    return this.#active !== null
  }

  setAppearance(appearance: PreviewAppearance) {
    this.#appearance = appearance
    const message: HostToFrame = { type: "appearance", ...appearance }
    this.#active?.post(message)
    this.#pending?.post(message)
  }

  /** Asks the mounted component's frame for its forms; see onForms. */
  readForms(): boolean {
    if (!this.#active) return false
    this.#active.post({ type: "read-forms" })
    return true
  }

  /** Drops a mount still in flight; its mount() resolves as superseded. */
  cancelPending() {
    this.#pending?.dispose()
    this.#pending = null
  }

  /**
   * Loads `code` in a fresh frame and mounts `tagName`. Resolves once the
   * component mounted (the frame then replaces the previous one), or as
   * superseded when a newer mount started first. Rejects with the module's
   * error when it failed to load; the previous frame stays.
   */
  async mount(code: string, tagName: string): Promise<MountResult> {
    this.cancelPending()
    const frame = new SandboxFrame(this.#container, this.#frameUrl)
    this.#pending = frame
    try {
      await frame.whenReady()
      frame.post({ type: "run", code, tagName, ...this.#appearance })
      await frame.whenMounted()
    } catch (error) {
      if (this.#pending === frame) this.#pending = null
      frame.dispose()
      if (error instanceof Superseded) return { status: "superseded" }
      throw error
    }
    if (this.#pending !== frame) return { status: "superseded" }
    this.#pending = null
    this.#active?.dispose()
    this.#active = frame
    frame.active = true
    delete frame.iframe.dataset.pending

    const runtimeErrors: string[] = []
    for (const message of frame.buffered.splice(0)) {
      if (message.type === "runtime-error") runtimeErrors.push(message.message)
      else this.#deliver(message)
    }
    return { status: "mounted", runtimeErrors }
  }

  #onMessage(event: MessageEvent) {
    // Only our own frames talk to the page, and they have opaque origins.
    if (event.origin !== "null" || event.source === null) return
    const frame = [this.#active, this.#pending].find(
      (candidate) => candidate !== null && candidate.source === event.source,
    )
    if (!frame) return
    const message = parseFrameMessage(event.data)
    if (!message || frame.receive(message)) return
    if (frame.active) this.#deliver(message)
    else if (frame.buffered.length < 200) frame.buffered.push(message)
  }

  #deliver(message: FrameToHost) {
    switch (message.type) {
      case "event":
        this.#handlers.onEvent(message.event, message.detail, message.forms)
        break
      case "forms":
        this.#handlers.onForms(message.forms)
        break
      case "runtime-error":
        this.#handlers.onRuntimeError(message.message)
        break
    }
  }
}
