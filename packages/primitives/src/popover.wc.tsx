import { effect, event, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"
import "@ui-sdk/web/popover"
import type { PopoverEvents, UiPopoverElement } from "@ui-sdk/web/popover"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import {
  getNaosOverlayStateAttributes,
  shouldRestoreFocusAfterOutsidePress,
} from "./internal/behavior/overlay.js"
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
  const presence = state(createNaosPresenceSnapshot(open))
  const changed = event<{ open: boolean }>("naos-open-change")
  // Set while a naos-open-change is reported. A listener's `.open` write lands
  // before the open or close has settled, so it's applied once it has.
  const reporting = state(false)

  onConnected(() => {
    // `.open` follows the popover and opens or closes it on later writes (#301).
    const apply = (nextOpen: boolean) => {
      const control = host().root.querySelector<UiPopoverElement>("ui-popover")
      if (control) control.open = nextOpen
    }
    installLiveProperty(host().element, "open", {
      get: () => expanded(),
      set(next) {
        const nextOpen = Boolean(next)
        if (nextOpen === expanded()) return
        expanded.set(nextOpen)
        if (reporting()) {
          queueMicrotask(() => {
            // The latest write wins.
            if (expanded() === nextOpen) apply(nextOpen)
          })
        } else apply(nextOpen)
      },
    })
    const control = host().root.querySelector<UiPopoverElement>("ui-popover")
    if (control) control.open = expanded()
  })

  effect(() => {
    const next = nextNaosPresenceSnapshot(presence(), expanded())
    if (next !== presence()) presence.set(next)
  })
  effect(() => {
    const snapshot = presence()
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
    <ui-popover
      default-open={open}
      {...{ modal: modal ? "true" : "false" }}
      close-on-outside-press
      onOpenchange={(event) => {
        if (event.target !== event.currentTarget) return
        const detail = (event as PopoverEvents["openchange"]).detail
        // ui-sdk looks for the new focus from the document, which only sees
        // the outer host when this sits in another shadow root. Focus moving
        // into slotted content would read as leaving, so keep it open (#514).
        if (
          detail.reason === "focus-out" &&
          detail.event?.composedPath().includes(host().element)
        ) {
          event.preventDefault()
          return
        }
        const nextOpen = detail.value
        if (nextOpen === expanded()) return
        expanded.set(nextOpen)
        reporting.set(true)
        try {
          changed.emit({ open: nextOpen })
        } finally {
          reporting.set(false)
        }
        if (!nextOpen && (detail.reason === "outside-press" || detail.reason === "escape-key")) {
          // After an outside press, only take focus back when nothing else
          // took it: a field the user clicked keeps its focus (#298).
          const outside = detail.reason === "outside-press"
          setTimeout(
            (element: HTMLElement, trigger: Element | null, control: UiPopoverElement | null) => {
              if (
                trigger instanceof HTMLElement &&
                trigger.isConnected &&
                control &&
                !control.open &&
                (!outside || shouldRestoreFocusAfterOutsidePress(element))
              ) {
                trigger.focus()
              }
            },
            0,
            host().element,
            host().root.querySelector("[part~=trigger]"),
            host().root.querySelector<UiPopoverElement>("ui-popover"),
          )
        }
      }}
      part="root"
      {...getNaosOverlayStateAttributes({
        kind: "popover",
        modal,
        open: isNaosPresenceOpen(presence()),
      })}
      {...getNaosPresenceAttributes(presence())}
      {...getNaosPresenceMotionAttributes()}
    >
      <ui-popover-trigger>
        <button
          part="trigger"
          aria-expanded={expanded() ? "true" : "false"}
          data-state={expanded() ? "open" : "closed"}
        >
          <slot name="trigger">{label}</slot>
        </button>
      </ui-popover-trigger>
      <div
        part="positioner"
        {...getNaosOverlayStateAttributes({
          kind: "popover",
          modal,
          open: isNaosPresenceOpen(presence()),
        })}
        {...getNaosPresenceAttributes(presence())}
        hidden={isNaosPresenceHidden(presence())}
      >
        <ui-popover-content
          keep-mounted
          initial-focus="none"
          {...{ align: "start" }}
          part="content"
          {...getNaosOverlayStateAttributes({
            kind: "popover",
            modal,
            open: isNaosPresenceOpen(presence()),
          })}
          {...getNaosPresenceAttributes(presence())}
          hidden={isNaosPresenceHidden(presence())}
        >
          <div part="header">
            <ui-popover-title as-child>
              <h2 part="title">
                <slot name="title">{title}</slot>
              </h2>
            </ui-popover-title>
            <ui-popover-close>
              <button part="close">
                <slot name="close">Close</slot>
              </button>
            </ui-popover-close>
          </div>
          <ui-popover-description part="description">
            <slot />
          </ui-popover-description>
        </ui-popover-content>
      </div>
    </ui-popover>
  )
}
