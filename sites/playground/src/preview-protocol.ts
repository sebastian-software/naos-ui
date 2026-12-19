// Messages between the playground page and the sandboxed preview frame
// (preview.html). The frame has an opaque origin, so both sides post with
// target origin "*". Nothing secret crosses: the page sends the compiled code
// the user is looking at, and the frame sends text the page only ever renders
// as text. The page treats every frame message as untrusted, since the user's
// code runs in the frame and can post anything.

export type PreviewTheme = "light" | "dark" | "indigo"
export type PreviewViewport = "desktop" | "mobile"

export type PreviewAppearance = {
  theme: PreviewTheme
  viewport: PreviewViewport
}

export type FormSnapshot = Record<string, string | string[]>

export type HostToFrame =
  | ({ type: "run"; code: string; tagName: string } & PreviewAppearance)
  | ({ type: "appearance" } & PreviewAppearance)
  | { type: "read-forms" }

export type FrameToHost =
  | { type: "ready" }
  | { type: "mounted" }
  | { type: "mount-error"; message: string }
  | { type: "runtime-error"; message: string }
  | { type: "event"; event: string; detail: string; forms: FormSnapshot[] }
  | { type: "forms"; forms: FormSnapshot[] }

/** Longest string the page accepts from the frame. */
export const MAX_FRAME_TEXT = 4000

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_FRAME_TEXT
}

function isFormSnapshots(value: unknown): value is FormSnapshot[] {
  return (
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every(
      (form) =>
        typeof form === "object" &&
        form !== null &&
        Object.entries(form as object).every(
          ([key, entry]) =>
            isText(key) &&
            (isText(entry) || (Array.isArray(entry) && entry.length <= 200 && entry.every(isText))),
        ),
    )
  )
}

/** Validates a message from the frame; anything malformed is dropped. */
export function parseFrameMessage(data: unknown): FrameToHost | null {
  if (typeof data !== "object" || data === null) return null
  const message = data as Record<string, unknown>
  switch (message.type) {
    case "ready":
    case "mounted":
      return { type: message.type }
    case "mount-error":
    case "runtime-error":
      return isText(message.message) ? { type: message.type, message: message.message } : null
    case "event":
      return isText(message.event) && isText(message.detail) && isFormSnapshots(message.forms)
        ? { type: "event", event: message.event, detail: message.detail, forms: message.forms }
        : null
    case "forms":
      return isFormSnapshots(message.forms) ? { type: "forms", forms: message.forms } : null
    default:
      return null
  }
}
