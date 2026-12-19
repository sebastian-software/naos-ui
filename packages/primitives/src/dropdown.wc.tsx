import { event, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"
import {
  nextDisclosureOpen,
  shouldCloseDisclosureForKey,
  shouldIgnoreOutsidePointer,
} from "./internal/behavior/disclosure.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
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

  // Registered once per connection: the listener reads `expanded()`, so inside
  // an effect it would re-run and add another listener on every change (#441).
  onConnected(() => {
    const { element, signal } = host()
    // `.open` follows the panel and opens or closes it on later writes (#301).
    installLiveProperty(element, "open", {
      get: () => expanded(),
      set: (next) => expanded.set(Boolean(next)),
    })
    // A document listener can't see the dropdown in the composed path when it
    // sits inside a closed shadow root, so mark presses that pass through it.
    let insidePress: Event | null = null
    element.addEventListener(
      "pointerdown",
      (event) => {
        insidePress = event
      },
      { signal },
    )
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!expanded()) return
        if (event === insidePress || shouldIgnoreOutsidePointer(element, event)) return
        expanded.set(false)
        changed.emit({ open: expanded() })
        // Wait for the press to move focus, then take it back only when
        // nothing else took it: a field the user clicked keeps it (#298).
        setTimeout(() => {
          if (expanded() || !shouldRestoreFocusAfterOutsidePress(element)) return
          const trigger = element.shadowRoot?.querySelector("[part~='trigger']")
          if (trigger instanceof HTMLElement) trigger.focus()
        }, 0)
      },
      { signal },
    )
  })

  return (
    <div part="root" data-state={expanded() ? "open" : "closed"}>
      <button
        part="trigger"
        type="button"
        aria-expanded={expanded()}
        aria-controls="naos-dropdown-panel"
        onKeyDown={(event) => {
          if (!shouldCloseDisclosureForKey(event.key)) return
          if (!expanded()) return
          event.preventDefault()
          expanded.set(false)
          changed.emit({ open: expanded() })
        }}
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
      <div id="naos-dropdown-panel" part="panel">
        <slot />
      </div>
    </div>
  )
}
