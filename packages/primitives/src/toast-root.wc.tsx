import "@ui-sdk/web/toast"
import {
  effect,
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { bindToastRegion, maxVisibleToasts } from "./internal/ui-sdk/toast.js"
import css from "./toast-root.wc.css?inline"

/** Text a toast region renders, for an app in another language (#307). */
export type NaosToastRootI18n = {
  /** Each toast's close button accessible name. Default `"Dismiss notification"`. */
  close: string
}

export type NaosToastRootProps = {
  i18n?: Partial<NaosToastRootI18n>
  label?: string
  placement?: "top-start" | "top" | "top-end" | "bottom-start" | "bottom" | "bottom-end"
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosToastRoot({
  i18n,
  label = "Notifications",
  placement = "bottom-end",
}: NaosToastRootProps = {}) {
  const count = state(0)
  const unsubscribe = state<VoidFunction | null>(null)
  const statusChanged = event<{ id: string; status: string }>("naos-status-change")
  onConnected(() => {
    const component = host<NaosToastRootProps>()
    const region = component.root.querySelector("ui-toast-region")
    if (region)
      unsubscribe.set(
        bindToastRegion(
          region,
          (next) => count.set(next),
          (id, status) => statusChanged.emit({ id, status }),
          () => component.props.i18n?.close ?? "Dismiss notification",
        ),
      )
  })
  // Toasts already shown take a later `i18n` too.
  effect(() => {
    const close = i18n?.close ?? "Dismiss notification"
    for (const button of host().root.querySelectorAll("[part~='close']"))
      button.setAttribute("aria-label", close)
  })
  onDisconnected(() => {
    unsubscribe()?.()
    unsubscribe.set(null)
  })
  return (
    <ui-toast-region
      part="root"
      role="region"
      aria-label={label}
      max-visible={String(maxVisibleToasts)}
      {...{
        side: placement.startsWith("top") ? "top" : "bottom",
        align: placement.endsWith("start") ? "start" : placement.endsWith("end") ? "end" : "center",
      }}
      data-count={String(count())}
      data-placement={placement}
    />
  )
}
