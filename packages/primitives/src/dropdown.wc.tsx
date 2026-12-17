import { event, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"
import {
  nextDisclosureOpen,
  shouldCloseDisclosureForKey,
  shouldIgnoreOutsidePointer,
} from "./internal/behavior/disclosure.js"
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
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!expanded()) return
        if (shouldIgnoreOutsidePointer(element, event)) return
        expanded.set(false)
        changed.emit({ open: expanded() })
        const focusTrigger = () => {
          const trigger = element.shadowRoot?.querySelector("[part~='trigger']")
          if (trigger instanceof HTMLElement) trigger.focus()
        }
        focusTrigger()
        setTimeout(focusTrigger, 0)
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
        onClick={() => {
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
