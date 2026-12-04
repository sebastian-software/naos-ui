import type { UiDialogElement } from "@ui-sdk/web/dialog"

const pending = new WeakMap<ParentNode, ReturnType<typeof setTimeout>>()

export function cancelDialogInitialFocus(root: ParentNode) {
  clearTimeout(pending.get(root))
  pending.delete(root)
}

// The SDK selector cannot resolve a target inside Naos's shadow root.
export function scheduleDialogInitialFocus(root: ParentNode) {
  cancelDialogInitialFocus(root)
  pending.set(
    root,
    setTimeout(() => {
      pending.delete(root)
      const control = root.querySelector<UiDialogElement>("ui-dialog")
      const content = root.querySelector<HTMLElement>("[part~=content]")
      const trigger = root.querySelector<HTMLElement>("[part~=trigger]")
      const cancel = root.querySelector<HTMLElement>("[part~=close]")
      const active = root instanceof ShadowRoot ? root.activeElement : null
      if (
        control?.isConnected &&
        control.open &&
        (!active || active === content || active === trigger || active === cancel)
      )
        cancel?.focus()
    }, 0),
  )
}

export function hasOpenNestedDialog(element: HTMLElement) {
  return Array.from(element.querySelectorAll<HTMLElement>("naos-dialog")).some(
    (dialog) => dialog.shadowRoot?.querySelector<UiDialogElement>("ui-dialog")?.open,
  )
}

/** The focused element, following open shadow roots down to the innermost one. */
function deepActiveElement(): Element | null {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

/**
 * Focus counts as lost when it sits on the body or on a dialog content
 * container. WebKit lets an enclosing dialog's focus trap move focus to its own
 * content after a nested dialog closes; a user never tabs to that container.
 */
function isFocusLost(ownContent: Element | null): boolean {
  const active = deepActiveElement()
  if (!active || active === document.body) return true
  return active !== ownContent && active.localName === "ui-dialog-content"
}

// Closing a native popover can asynchronously move focus away from the trigger.
// Retry only while focus is still lost, so an explicit new focus is never
// displaced.
export function scheduleDialogReturnFocus(root: ParentNode) {
  cancelDialogInitialFocus(root)
  const control = root.querySelector<UiDialogElement>("ui-dialog")
  const trigger = root.querySelector<HTMLElement>("[part~=trigger]")
  const content = root.querySelector("[part~=content]")
  trigger?.focus()
  const retry = (delays: number[]) => {
    const [delay, ...rest] = delays
    if (delay === undefined) return
    pending.set(
      root,
      setTimeout(() => {
        pending.delete(root)
        if (!control?.isConnected || control.open) return
        if (isFocusLost(content)) trigger?.focus()
        retry(rest)
      }, delay),
    )
  }
  retry([0, 50, 150])
}
