import {
  effect,
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { bindHover } from "./internal/ui-sdk/hover.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { getNaosPresenceMotionAttributes } from "./internal/behavior/presence.js"
import css from "./hover-card.wc.css?inline"

export type NaosHoverCardProps = {
  closeDelay?: number
  disabled?: boolean
  label?: string
  open?: boolean
  openDelay?: number
  text?: string
  title?: string
}

export const options = {
  reflect: ["disabled"],
  styles: [css],
} satisfies ComponentOptions

// `closeDelay` defaults to 150 ms, long enough for the pointer to move from the
// trigger onto the card without closing it (#657).
export function NaosHoverCard({
  closeDelay = 150,
  disabled = false,
  label = "Preview",
  open = false,
  openDelay = 0,
  text = "Additional details",
  title = "Details",
}: NaosHoverCardProps = {}) {
  const expanded = state(open)
  const changed = event<{ open: boolean }>("naos-open-change")
  const binding = state<ReturnType<typeof bindHover> | null>(null)

  onConnected(() => {
    // `.open` follows the overlay and opens or closes it on later writes,
    // without a naos-open-change (#301).
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set: (next) => expanded.set(binding()?.setOpen(Boolean(next)) ?? Boolean(next)),
    })
    binding.set(
      bindHover({
        element: host().element,
        root: host().root,
        kind: "hover-card",
        initialOpen: expanded(),
        openDelay,
        closeDelay,
        onOpen(next) {
          expanded.set(next)
          changed.emit({ open: next })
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
    binding()?.syncDelays(openDelay, closeDelay)
  })

  return (
    <span
      part="root"
      data-naos-overlay="hover-card"
      data-state={expanded() ? "open" : "closed"}
      {...getNaosPresenceMotionAttributes()}
    >
      <button
        part="trigger"
        type="button"
        disabled={disabled}
        data-state={expanded() ? "open" : "closed"}
        data-disabled={disabled || undefined}
      >
        <slot name="trigger">{label}</slot>
      </button>
      <span
        part="positioner"
        popover="manual"
        data-naos-overlay="hover-card"
        data-state={expanded() ? "open" : "closed"}
      >
        <section
          data-scope="hover-card"
          part="content"
          data-naos-overlay="hover-card"
          data-state={expanded() ? "open" : "closed"}
        >
          <h2 part="title">
            <slot name="title">{title}</slot>
          </h2>
          <div part="description">
            <slot>{text}</slot>
          </div>
        </section>
      </span>
    </span>
  )
}
