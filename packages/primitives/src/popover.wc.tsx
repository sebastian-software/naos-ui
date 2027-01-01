import {
  effect,
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { watchDialogDescription } from "./internal/behavior/native-dialog.js"
import { bindNativePopover } from "./internal/behavior/native-popover.js"
import { getNaosPresenceMotionAttributes } from "./internal/behavior/presence.js"
import css from "./popover.wc.css?inline"

export type NaosPopoverProps = {
  label?: string
  modal?: boolean
  open?: boolean
  title?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosPopover({
  label = "Open",
  modal = false,
  open = false,
  title = "Details",
}: NaosPopoverProps = {}) {
  const expanded = state(open)
  const binding = state<ReturnType<typeof bindNativePopover> | null>(null)
  const changed = event<{ open: boolean }>("naos-open-change")
  const describedByBody = state(true)

  onConnected(() => {
    // `.open` follows the popover and opens or closes it on later writes,
    // without a naos-open-change (#301).
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set: (next) => expanded.set(binding()?.setOpen(Boolean(next)) ?? Boolean(next)),
    })
    binding.set(
      bindNativePopover({
        element: host().element,
        root: host().root,
        initialOpen: expanded(),
        modal,
        onOpen(next) {
          expanded.set(next)
          changed.emit({ open: next })
        },
      }),
    )
    expanded.set(binding()!.isOpen())
  })
  // Checked again on every opening: a change deeper in the content fires no
  // `slotchange` (#660).
  effect(() => {
    expanded()
    const body = host().root.querySelector<HTMLSlotElement>('[part~="description"] > slot')
    if (body) watchDialogDescription(body, (described) => describedByBody.set(described))
  })
  onDisconnected(() => {
    binding()?.destroy()
    binding.set(null)
  })
  effect(() => {
    binding()?.syncModal(modal)
  })

  return (
    <div
      part="root"
      data-naos-overlay="popover"
      data-modal={modal ? "" : undefined}
      data-state={expanded() ? "open" : "closed"}
      {...getNaosPresenceMotionAttributes()}
    >
      <button
        part="trigger"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={expanded() ? "true" : "false"}
        aria-controls="content"
        data-state={expanded() ? "open" : "closed"}
      >
        <slot name="trigger">{label}</slot>
      </button>
      <div
        part="positioner"
        popover="manual"
        data-naos-overlay="popover"
        data-modal={modal ? "" : undefined}
        data-state={expanded() ? "open" : "closed"}
      >
        <div
          id="content"
          part="content"
          role="dialog"
          tabindex={-1}
          aria-modal={modal ? "true" : undefined}
          aria-labelledby="title"
          aria-describedby={describedByBody() ? "description" : undefined}
          data-naos-overlay="popover"
          data-modal={modal ? "" : undefined}
          data-state={expanded() ? "open" : "closed"}
        >
          <div part="header">
            <h2 part="title" id="title">
              <slot name="title">{title}</slot>
            </h2>
            <button part="close" type="button">
              <slot name="close">Close</slot>
            </button>
          </div>
          <div part="description" id="description">
            <slot />
          </div>
        </div>
      </div>
    </div>
  )
}
