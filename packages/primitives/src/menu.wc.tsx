import {
  effect,
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { bindMenu } from "./internal/ui-sdk/menu.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import css from "./menu.wc.css?inline"

export type NaosMenuProps = {
  disabled?: boolean
  label?: string
  open?: boolean
}

export const options = {
  reflect: ["disabled", "label"],
  styles: [css],
} satisfies ComponentOptions

export function NaosMenu({
  disabled = false,
  label = "Actions",
  open = false,
}: NaosMenuProps = {}) {
  const expanded = state(open)
  const binding = state<ReturnType<typeof bindMenu> | null>(null)
  const opened = event<{ open: boolean }>("naos-open-change")
  const selected = event<{ value: string }>("naos-select")

  onConnected(() => {
    // `.open` follows the overlay and opens or closes it on later writes,
    // without a naos-open-change (#301).
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set: (next) => expanded.set(binding()?.setOpen(Boolean(next)) ?? Boolean(next)),
    })
    binding.set(
      bindMenu({
        element: host().element,
        root: host().root,
        context: false,
        initialOpen: expanded(),
        onOpen(next) {
          expanded.set(next)
          opened.emit({ open: next })
        },
        onSelect(value) {
          selected.emit({ value })
        },
      }),
    )
    // Sync to the actual post-connect state (e.g. disabled or canceled open).
    expanded.set(binding()!.isOpen())
  })
  onDisconnected(() => {
    binding()?.destroy()
    binding.set(null)
  })
  effect(() => {
    binding()?.syncDisabled(disabled)
  })

  return (
    <div
      part="root"
      data-disabled={disabled || undefined}
      data-naos-overlay="menu"
      data-state={expanded() ? "open" : "closed"}
    >
      <button
        part="trigger"
        type="button"
        data-state={expanded() ? "open" : "closed"}
        disabled={disabled}
      >
        <slot name="trigger">{label}</slot>
      </button>
      <div
        part="positioner"
        popover="manual"
        data-naos-overlay="menu"
        data-state={expanded() ? "open" : "closed"}
      >
        <div part="content" data-naos-overlay="menu" data-state={expanded() ? "open" : "closed"}>
          <slot name="item" />
        </div>
      </div>
    </div>
  )
}
