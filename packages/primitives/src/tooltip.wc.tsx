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
import { hideTopLayerPopover } from "./internal/behavior/top-layer.js"
import {
  createNaosPresenceSnapshot,
  getNaosPresenceAttributes,
  getNaosPresenceMotionAttributes,
  isNaosPresenceHidden,
  isNaosPresenceOpen,
  nextNaosPresenceSnapshot,
  scheduleNaosPresenceFrame,
  settleNaosPresenceSnapshot,
  waitForNaosPresenceExit,
} from "./internal/behavior/presence.js"
import css from "./tooltip.wc.css?inline"

export type NaosTooltipProps = {
  closeDelay?: number
  disabled?: boolean
  label?: string
  open?: boolean
  openDelay?: number
  text?: string
}

export const options = {
  reflect: ["disabled"],
  styles: [css],
} satisfies ComponentOptions

// `closeDelay` defaults to 150 ms, long enough for the pointer to move from the
// trigger onto the tooltip without closing it (#306).
export function NaosTooltip({
  closeDelay = 150,
  disabled = false,
  label = "Help",
  open = false,
  openDelay = 0,
  text = "More information",
}: NaosTooltipProps = {}) {
  const expanded = state(open)
  const presence = state(createNaosPresenceSnapshot(open))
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
        kind: "tooltip",
        initialOpen: expanded(),
        openDelay,
        closeDelay,
        onOpen(next) {
          expanded.set(next)
          changed.emit({ open: next })
        },
      }),
    )
    // A disabled overlay stays closed, whatever `.open` asked for.
    expanded.set(binding()!.setOpen(expanded()))
  })
  onDisconnected(() => {
    binding()?.destroy()
    binding.set(null)
  })
  effect(() => {
    binding()?.syncDisabled(disabled)
    binding()?.syncDelays(openDelay, closeDelay)
  })
  effect(() => {
    const next = nextNaosPresenceSnapshot(presence(), expanded())
    if (next !== presence()) presence.set(next)
  })
  effect(() => {
    const snapshot = presence()
    if (isNaosPresenceHidden(snapshot)) {
      hideTopLayerPopover(host().root.querySelector<HTMLElement>("[part~='positioner']"))
      return
    }
    if (snapshot.phase === "entering") {
      return scheduleNaosPresenceFrame(() => {
        if (expanded()) {
          presence.set(settleNaosPresenceSnapshot(presence(), true))
        }
      })
    }
    if (snapshot.phase !== "closing") return
    const content = host().root.querySelector("[part~='content']")
    return waitForNaosPresenceExit(content instanceof Element ? content : null, () => {
      if (!expanded()) {
        presence.set(settleNaosPresenceSnapshot(presence(), false))
      }
    })
  })

  return (
    <span
      part="root"
      data-naos-overlay="tooltip"
      data-state={isNaosPresenceOpen(presence()) ? "open" : "closed"}
      {...getNaosPresenceAttributes(presence())}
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
        data-naos-overlay="tooltip"
        data-state={isNaosPresenceOpen(presence()) ? "open" : "closed"}
        {...getNaosPresenceAttributes(presence())}
        hidden={isNaosPresenceHidden(presence())}
      >
        <span
          part="content"
          data-naos-overlay="tooltip"
          data-state={isNaosPresenceOpen(presence()) ? "open" : "closed"}
          {...getNaosPresenceAttributes(presence())}
          hidden={isNaosPresenceHidden(presence())}
        >
          <slot>{text}</slot>
        </span>
      </span>
    </span>
  )
}
