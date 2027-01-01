import {
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { bindDropdown } from "./internal/behavior/dropdown.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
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
  const binding = state<ReturnType<typeof bindDropdown> | null>(null)
  const changed = event<{ open: boolean }>("naos-open-change")

  onConnected(() => {
    // `.open` follows the panel and opens or closes it on later writes (#301).
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set: (next) => expanded.set(binding()?.setOpen(Boolean(next)) ?? Boolean(next)),
    })
    binding.set(
      bindDropdown({
        element: host().element,
        root: host().root,
        initialOpen: expanded(),
        onOpen(next) {
          expanded.set(next)
          changed.emit({ open: next })
        },
      }),
    )
    expanded.set(binding()!.isOpen())
  })
  onDisconnected(() => {
    binding()?.destroy()
    binding.set(null)
  })

  return (
    <div part="root" data-state={expanded() ? "open" : "closed"}>
      <button
        part="trigger"
        type="button"
        aria-expanded={expanded()}
        aria-controls="naos-dropdown-panel"
      >
        <slot name="trigger">{label}</slot>
      </button>
      <div id="naos-dropdown-panel" part="panel">
        <slot />
      </div>
    </div>
  )
}
