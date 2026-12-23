// Runs inside the sandboxed preview frame (preview.html), not in the
// playground page. The Vite config strips the types and inlines this file as
// a classic script, so it must stay self-contained: type imports only.
//
// The frame has an opaque origin (sandbox="allow-scripts allow-forms", no
// allow-same-origin): the user's code cannot reach the playground's DOM,
// storage, or cookies. The page creates a fresh frame for every run.
import type { FormSnapshot, FrameToHost, HostToFrame } from "./preview-protocol"
;(() => {
  // Same limit as MAX_FRAME_TEXT in preview-protocol.ts; longer text is cut.
  const maxText = 4000
  const observedEvents = [
    "change",
    "announce",
    "naos-open-change",
    "naos-select",
    "naos-checked-change",
    "naos-create",
    "naos-status-change",
  ]

  // preview.html is a public page, so anyone can frame it. Run code only
  // inside a sandboxed frame (opaque origin) whose parent is the playground
  // itself: framed without the sandbox, the code would run with the
  // playground's origin; framed by another site, that site could drive it.
  // location.origin is the URL's origin, which the sandbox doesn't change.
  const playgroundOrigin = location.origin
  if (self.origin !== "null" || window.parent === window || playgroundOrigin === "null") return
  const root = document.getElementById("root")
  if (!root) return
  let started = false

  function send(message: FrameToHost) {
    window.parent.postMessage(message, playgroundOrigin)
  }

  function clip(text: string): string {
    return text.length > maxText ? `${text.slice(0, maxText - 1)}…` : text
  }

  function describe(error: unknown): string {
    if (error instanceof Error) return clip(error.message || error.name)
    try {
      return clip(String(error))
    } catch {
      return "Unknown error"
    }
  }

  function readForms(): FormSnapshot[] {
    const forms: HTMLFormElement[] = []
    const shadow = root?.firstElementChild?.shadowRoot
    if (shadow) forms.push(...Array.from(shadow.querySelectorAll("form")))
    if (root) forms.push(...Array.from(root.querySelectorAll("form")))
    return forms.slice(0, 50).map((form) => {
      // No prototype: a field named "toString" must not find a function.
      const record: FormSnapshot = Object.create(null)
      for (const [rawKey, value] of new FormData(form).entries()) {
        const key = clip(rawKey)
        const formatted = clip(typeof value === "string" ? value : `[File: ${value.name}]`)
        const previous = record[key]
        if (previous === undefined) record[key] = formatted
        else if (Array.isArray(previous)) {
          if (previous.length < 200) previous.push(formatted)
        } else record[key] = [previous, formatted]
      }
      return record
    })
  }

  function describeDetail(event: Event): string {
    if (!(event instanceof CustomEvent)) return "(native Event)"
    try {
      return clip(JSON.stringify(event.detail) ?? String(event.detail))
    } catch {
      return describe(event.detail)
    }
  }

  function applyAppearance(theme: string, viewport: string) {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.viewport = viewport
  }

  function report(event: Event) {
    send({ type: "event", event: event.type, detail: describeDetail(event), forms: readForms() })
  }

  for (const type of observedEvents) {
    root.addEventListener(type, report)
  }

  // Errors the user's code throws after its module loaded: in constructors,
  // lifecycle callbacks, event handlers, and timers.
  // WebKit hides the details of errors thrown by the blob module in an
  // opaque origin ("Script error." with no error object).
  const hiddenError = "Script error. The browser hid the details; check its console."
  window.addEventListener("error", (event) => {
    let message: string
    if (event.error != null) message = describe(event.error)
    else if (!event.message || event.message === "Script error.") message = hiddenError
    else message = clip(event.message)
    send({ type: "runtime-error", message })
  })
  window.addEventListener("unhandledrejection", (event) => {
    send({ type: "runtime-error", message: describe(event.reason) })
  })

  async function run(code: string, tagName: string) {
    const moduleUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
    try {
      await import(/* @vite-ignore */ moduleUrl)
    } catch (error) {
      send({ type: "mount-error", message: describe(error) })
      return
    } finally {
      URL.revokeObjectURL(moduleUrl)
    }
    const element = document.createElement(tagName)
    root?.replaceChildren(element)
    // A native control's change event stops at the shadow root it fires in.
    element.shadowRoot?.addEventListener("change", (event) => {
      if (!event.composed) report(event)
    })
    send({ type: "mounted" })
  }

  window.addEventListener("message", (event: MessageEvent<HostToFrame>) => {
    // Only the playground page drives the frame.
    if (event.source !== window.parent || event.origin !== playgroundOrigin) return
    const message = event.data
    if (typeof message !== "object" || message === null) return
    if (message.type === "run") {
      // One run per frame: the page loads a fresh frame for the next one.
      if (started || typeof message.code !== "string" || typeof message.tagName !== "string") return
      started = true
      applyAppearance(message.theme, message.viewport)
      void run(message.code, message.tagName)
    } else if (message.type === "appearance") {
      applyAppearance(message.theme, message.viewport)
    } else if (message.type === "read-forms") {
      send({ type: "forms", forms: readForms() })
    }
  })

  send({ type: "ready" })
})()
