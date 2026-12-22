import {
  effect,
  event,
  formControl,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import type {
  NaosCollectionItem,
  NaosPrimitiveVirtualOptions,
  NaosRenderItem,
} from "./internal/ui-sdk/data-options.js"
import { bindOptions, listFormValue } from "./internal/ui-sdk/options.js"
import css from "./listbox.wc.css?inline"

/** Status text a listbox shows, for an app in another language (#307). */
export type NaosListboxI18n = {
  /** Shown while `loading`. Default `"Loading…"`. */
  loading: string
}

export type NaosListboxProps = {
  disabled?: boolean
  hasMore?: boolean
  i18n?: Partial<NaosListboxI18n>
  items?: readonly NaosCollectionItem[]
  label?: string
  loading?: boolean
  multiple?: boolean
  name?: string
  orientation?: "horizontal" | "vertical"
  renderItem?: NaosRenderItem
  value?: string
  virtual?: boolean | NaosPrimitiveVirtualOptions
}

export const options = {
  reflect: ["disabled", "multiple", "name", "orientation"],
  styles: [css],
} satisfies ComponentOptions

export function NaosListbox({
  disabled = false,
  hasMore = false,
  i18n,
  items,
  label = "Options",
  loading = false,
  multiple = false,
  name = "",
  orientation = "vertical",
  renderItem,
  value = "",
  virtual = false,
}: NaosListboxProps = {}) {
  const selected = state(value.split(/\s+/).filter(Boolean))
  const binding = state<ReturnType<typeof bindOptions> | null>(null)
  const changed = event<{ value: string[] }>("naos-change")
  const loadMore = event<{ loadedCount: number }>("naos-load-more")
  const form = formControl({
    value: () => listFormValue(selected(), multiple, name),
    reset: () => {
      const next = value.split(/\s+/).filter(Boolean)
      selected.set(next)
      binding()?.reset(next)
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    binding.set(
      bindOptions({
        kind: "listbox",
        element: host().element,
        root: host().root,
        value: selected(),
        items,
        virtual,
        loading,
        hasMore,
        renderItem,
        i18n,
        onValue(values) {
          selected.set(values)
          changed.emit({ value: values })
        },
        onLoadMore({ loadedCount }) {
          loadMore.emit({ loadedCount })
        },
      }),
    )
  })
  onDisconnected(() => {
    binding()?.destroy()
    binding.set(null)
  })
  effect(() => {
    binding()?.syncDisabled(disabled)
  })
  effect(() => {
    binding()?.syncData({ items, virtual, loading, hasMore, renderItem, i18n })
  })

  return (
    <section
      part="root"
      aria-disabled={disabled || undefined}
      data-state={selected().join(" ") || "none"}
      data-disabled={disabled || undefined}
      data-orientation={orientation}
    >
      <span part="label">{label}</span>
      <div
        part="content"
        role="listbox"
        tabindex={disabled ? -1 : 0}
        aria-orientation={orientation}
        aria-multiselectable={multiple || undefined}
        data-state={selected().join(" ") || "none"}
      >
        <slot name="item" />
      </div>
    </section>
  )
}
