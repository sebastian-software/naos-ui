import { event, type ComponentOptions } from "@naos-ui/core"
import { createNaosToast } from "./internal/ui-sdk/toast.js"
import css from "./toast.wc.css?inline"

/** Text a toast renders, for an app in another language (#307). */
export type NaosToastI18n = {
  /** The dismiss button's text on a `closable` toast. Default `"Dismiss"`. */
  dismiss: string
}

export type NaosToastProps = {
  closable?: boolean
  description?: string
  duration?: number
  i18n?: Partial<NaosToastI18n>
  label?: string
  title?: string
  type?: "success" | "error" | "loading" | "info" | "warning"
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosToast({
  closable = true,
  description = "",
  duration = 5000,
  i18n,
  label = "Show notification",
  title = "Notification",
  type = "info",
}: NaosToastProps = {}) {
  const created = event<{ id: string }>("naos-create")

  return (
    <button
      part="trigger"
      type="button"
      data-type={type}
      onClick={() => {
        const id = createNaosToast({
          closable,
          dismissLabel: i18n?.dismiss,
          description,
          duration,
          title,
          type,
        })
        created.emit({ id })
      }}
    >
      <slot>{label}</slot>
    </button>
  )
}
