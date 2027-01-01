import { effect, event, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"
import { nextDisclosureOpen, shouldIgnoreOutsidePointer } from "./internal/behavior/disclosure.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { hasFocusInside, registerOverlayLayer } from "./internal/behavior/layer-stack.js"
import { shouldRestoreFocusAfterOutsidePress } from "./internal/behavior/overlay.js"
import css from "./dropdown.wc.css?inline"

export type NaosDropdownProps = {
  label?: string
  open?: boolean
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosDropdown({ label = "Options", open = false }: NaosDropdownProps = {}) {
  const expanded = state(open)
  const changed = event<{ open: boolean }>("naos-open-change")
  let trigger = null as HTMLButtonElement | null
  let panel = null as HTMLElement | null

  onConnected(() => {
    // `.open` follows the panel and opens or closes it on later writes (#301).
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set(next) {
        const returnFocus =
          !next && expanded() && panel !== null && hasFocusInside(host().element, panel)
        expanded.set(Boolean(next))
        if (returnFocus) trigger?.focus()
      },
    })
  })

  // An open panel joins the shared overlay stack, which closes the innermost
  // overlay first on Escape and on presses outside (#659).
  effect(() => {
    if (!expanded()) return
    const { element } = host()
    const controller = new AbortController()
    // A document listener can't see the dropdown in the composed path when it
    // sits inside a closed shadow root, so mark presses that pass through it.
    let insidePress: Event | null = null
    element.addEventListener(
      "pointerdown",
      (event) => {
        insidePress = event
      },
      { signal: controller.signal },
    )
    const close = (focusTrigger: boolean) => {
      // The effect lets go of the layer a microtask later, too late for an
      // overlay around this one that closes everything inside it.
      release()
      if (!expanded()) return
      expanded.set(false)
      if (focusTrigger) trigger?.focus()
      changed.emit({ open: false })
    }
    const release = registerOverlayLayer({
      element,
      doc: element.ownerDocument,
      modal: false,
      containsPress: (event) => event === insidePress || shouldIgnoreOutsidePointer(element, event),
      onDismiss(reason) {
        close(reason === "escape-key")
        // After a press, wait for it to move focus, then take it back only when
        // nothing else took it: a field the user clicked keeps it (#298).
        if (reason !== "outside-press") return
        setTimeout(() => {
          if (!expanded() && shouldRestoreFocusAfterOutsidePress(element)) trigger?.focus()
        }, 0)
      },
      onAncestorClose: () => close(false),
    })
    return () => {
      controller.abort()
      release()
    }
  })

  return (
    <div part="root" data-state={expanded() ? "open" : "closed"}>
      <button
        ref={trigger}
        part="trigger"
        type="button"
        aria-expanded={expanded()}
        aria-controls="naos-dropdown-panel"
        onClick={(event) => {
          // Safari doesn't focus a button on click; focus it so Escape closes
          // the panel after a mouse open (#308).
          ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
          expanded.set(nextDisclosureOpen(expanded()))
          changed.emit({ open: expanded() })
        }}
      >
        <slot name="trigger">{label}</slot>
      </button>
      <div ref={panel} id="naos-dropdown-panel" part="panel">
        <slot />
      </div>
    </div>
  )
}
