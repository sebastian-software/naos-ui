import {
  effect,
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import {
  isReopeningNativeDialog,
  lockNativeDialogScroll,
  releaseNativeDialogScrollLock,
  restoreNativeDialogFocus,
  setNativeDialogOpen,
  showNativeDialog,
  syncNativeDialogScrollLock,
  watchDialogDescription,
} from "./internal/behavior/native-dialog.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { getNaosPresenceMotionAttributes } from "./internal/behavior/presence.js"
import css from "./dialog.wc.css?inline"

export type NaosDialogProps = {
  alert?: boolean
  description?: string
  label?: string
  modal?: boolean
  open?: boolean
  title?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

/**
 * A native `<dialog>` does the work: `showModal()` puts it in the top layer,
 * makes the rest of the page inert, keeps focus inside, closes on Escape and
 * returns focus to the trigger. The trigger and close buttons are invoker
 * commands. The dialog is the source of truth; its events only report changes.
 */
export function NaosDialog({
  alert = false,
  description = "Dialog content",
  label = "Open dialog",
  modal = true,
  open = false,
  title = "Dialog",
}: NaosDialogProps = {}) {
  const expanded = state(open)
  const changed = event<{ open: boolean }>("naos-open-change")
  // Set while a naos-open-change is reported. A listener's `.open` write lands
  // before the native open or close has happened; `toggle` and `close` apply
  // it once the dialog has settled.
  const reporting = state(false)
  // Whether the pending close was already reported from `beforetoggle`.
  const closeReported = state(false)
  const describedByBody = state(true)
  let dialog = null as HTMLDialogElement | null
  let trigger = null as HTMLButtonElement | null

  onConnected(() => {
    // `.open` follows the dialog and opens or closes it on later writes (#301).
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set(next) {
        const nextOpen = Boolean(next)
        if (nextOpen === expanded()) return
        expanded.set(nextOpen)
        if (reporting()) return
        // Read the props now: they can change after the first connection.
        const props = host<NaosDialogProps>().props
        setNativeDialogOpen(
          host().root.querySelector("dialog"),
          nextOpen,
          Boolean(props.alert || props.modal),
        )
      },
    })
    const element = host().root.querySelector("dialog")
    if (expanded() || element?.open) showNativeDialog(element, alert || modal)
    syncNativeDialogScrollLock(host().element, element)
  })
  // Checked again on every opening: a change deeper in the content fires no
  // `slotchange` (#660).
  effect(() => {
    expanded()
    const body = host().root.querySelector<HTMLSlotElement>('[part~="description"] > slot')
    if (body) watchDialogDescription(body, (described) => describedByBody.set(described))
  })
  onDisconnected(() => releaseNativeDialogScrollLock(host().element))

  return (
    <div
      part="root"
      data-naos-overlay="dialog"
      data-modal={alert || modal ? "" : undefined}
      data-state={expanded() ? "open" : "closed"}
      {...getNaosPresenceMotionAttributes()}
      // A non-modal dialog gets no native Escape handling. The root also
      // hears Escape from the trigger, which keeps focus after show() (#347).
      onKeyDown={(event) => {
        const key = event as KeyboardEvent
        if (key.key !== "Escape" || key.defaultPrevented || key.isComposing) return
        if (!dialog?.open || dialog.matches(":modal")) return
        key.preventDefault()
        dialog.requestClose()
      }}
    >
      <button
        ref={trigger}
        part="trigger"
        command={alert || modal ? "show-modal" : "--naos-show"}
        commandfor="dialog"
        aria-haspopup="dialog"
        aria-expanded={expanded() ? "true" : "false"}
        data-state={expanded() ? "open" : "closed"}
      >
        <slot name="trigger">{label}</slot>
      </button>
      <dialog
        ref={dialog}
        id="dialog"
        part="positioner"
        role={alert ? "alertdialog" : undefined}
        aria-modal={alert || modal ? "true" : undefined}
        aria-labelledby="title"
        aria-describedby={describedByBody() ? "description" : undefined}
        data-naos-overlay="dialog"
        data-modal={alert || modal ? "" : undefined}
        data-state={expanded() ? "open" : "closed"}
        onCommand={(event) => {
          if ((event as Event & { command: string }).command === "--naos-show") {
            showNativeDialog(dialog, false)
          }
        }}
        // `beforetoggle` fires synchronously, so an open and a close in quick
        // succession are both reported; `toggle` events would be coalesced.
        onBeforeToggle={(event) => {
          if (isReopeningNativeDialog(dialog)) return
          const next = (event as ToggleEvent).newState === "open"
          // Lock page scroll before the modal shows, not a task later (#300).
          const props = host<NaosDialogProps>().props
          if (next && (props.alert || props.modal)) {
            const element = host().element
            lockNativeDialogScroll(element)
            // A canceled open fires no `toggle`: re-check once it has settled.
            setTimeout(() => syncNativeDialogScrollLock(element, dialog), 0)
          }
          if (next === expanded()) return
          expanded.set(next)
          closeReported.set(!next)
          reporting.set(true)
          try {
            changed.emit({ open: next })
          } finally {
            reporting.set(false)
          }
        }}
        onToggle={() => {
          syncNativeDialogScrollLock(host().element, dialog)
          // An `.open` write made while the dialog was opening or closing
          // (from a naos-open-change listener, or a microtask it queued)
          // couldn't reach it then. Apply it now that the dialog has settled.
          if (dialog?.isConnected && dialog.open !== expanded()) {
            const props = host<NaosDialogProps>().props
            setNativeDialogOpen(dialog, expanded(), Boolean(props.alert || props.modal))
          }
        }}
        onClose={() => {
          // A reconnect closes and re-opens the dialog in one go.
          if (dialog?.open) return
          syncNativeDialogScrollLock(host().element, dialog)
          const reported = closeReported()
          closeReported.set(false)
          if (expanded()) {
            if (reported && dialog) {
              // A listener asked to keep it open while it was closing.
              const props = host<NaosDialogProps>().props
              setNativeDialogOpen(dialog, true, Boolean(props.alert || props.modal))
              return
            }
            expanded.set(false)
            changed.emit({ open: false })
          }
          if (dialog) restoreNativeDialogFocus(dialog, trigger)
        }}
      >
        <div
          part="backdrop"
          data-naos-overlay="dialog"
          data-modal={alert || modal ? "" : undefined}
          data-state={expanded() ? "open" : "closed"}
          onClick={() => {
            if (!alert) dialog?.requestClose()
          }}
        />
        <div
          part="content"
          data-naos-overlay="dialog"
          data-modal={alert || modal ? "" : undefined}
          data-state={expanded() ? "open" : "closed"}
        >
          <div part="header">
            <h2 part="title" id="title">
              <slot name="title">{title}</slot>
            </h2>
            <button part="close" command="request-close" commandfor="dialog" autofocus={alert}>
              <slot name="close">Close</slot>
            </button>
          </div>
          <div part="description" id="description">
            <slot>{description}</slot>
          </div>
          <slot name="actions" />
        </div>
      </dialog>
    </div>
  )
}
