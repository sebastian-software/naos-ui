export function nextDisclosureOpen(open: boolean): boolean {
  return !open
}

export function shouldCloseDisclosureForKey(key: string): boolean {
  return key === "Escape"
}

/**
 * Whether a document-level pointer event started inside `root`. Uses the
 * composed path because a document listener sees `event.target` retargeted to
 * the outermost shadow host, which `root` doesn't contain when it lives inside
 * another component's shadow root.
 */
export function shouldIgnoreOutsidePointer(root: EventTarget, event: Event): boolean {
  return event.composedPath().includes(root)
}
