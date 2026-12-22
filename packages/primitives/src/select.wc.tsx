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
import { bindOptions } from "./internal/ui-sdk/options.js"
import { getNaosOverlayStateAttributes } from "./internal/behavior/overlay.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import css from "./select.wc.css?inline"

/** Status text a select shows, for an app in another language (#307). */
export type NaosSelectI18n = {
  /** Shown while `loading`. Default `"Loading…"`. */
  loading: string
}

export type NaosSelectProps = {
  disabled?: boolean
  hasMore?: boolean
  i18n?: Partial<NaosSelectI18n>
  items?: readonly NaosCollectionItem[]
  label?: string
  loading?: boolean
  name?: string
  placeholder?: string
  renderItem?: NaosRenderItem
  selectedLabel?: string
  value?: string
  virtual?: boolean | NaosPrimitiveVirtualOptions
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

export function NaosSelect({
  disabled = false,
  hasMore = false,
  i18n,
  items,
  label = "Options",
  loading = false,
  name = "",
  placeholder = "Select an option",
  renderItem,
  selectedLabel: fallbackSelectedLabel = "",
  value = "",
  virtual = false,
}: NaosSelectProps = {}) {
  const selected = state(value)
  const open = state(false)
  const selectedLabel = state(fallbackSelectedLabel)
  const binding = state<ReturnType<typeof bindOptions> | null>(null)
  const changed = event<{ value: string }>("naos-change")
  const opened = event<{ open: boolean }>("naos-open-change")
  const loadMore = event<{ loadedCount: number }>("naos-load-more")
  // Set while `.value` is written, so a script write reports no change event,
  // as on a native control. Form reset and user input still do.
  const scripted = state(false)
  const form = formControl({
    value: () => selected() || null,
    reset: () => {
      selected.set(value)
      binding()?.reset(value ? [value] : [])
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    // `.value` follows the selection and applies later writes (#301).
    installLiveProperty(host().element, "value", {
      get: () => selected(),
      set(next) {
        const nextValue = next == null ? "" : String(next)
        if (nextValue === selected()) {
          // A listener may write the value it was just told about, then submit.
          host().flushSync()
          return
        }
        selected.set(nextValue)
        scripted.set(true)
        try {
          binding()?.reset(nextValue ? [nextValue] : [])
        } finally {
          scripted.set(false)
        }
        // Update the submitted value and validity now, like a native control.
        host().flushSync()
      },
    })
    binding.set(
      bindOptions({
        kind: "select",
        element: host().element,
        root: host().root,
        value: selected() ? [selected()] : [],
        items,
        virtual,
        loading,
        hasMore,
        renderItem,
        selectedLabel: fallbackSelectedLabel,
        i18n,
        onValue(values) {
          const next = values[0] ?? ""
          selected.set(next)
          if (!scripted()) changed.emit({ value: next })
        },
        onOpen(next) {
          open.set(next)
          opened.emit({ open: next })
        },
        onLabel(next) {
          selectedLabel.set(next)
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
    open.set(false)
  })
  effect(() => {
    binding()?.syncDisabled(disabled)
  })
  effect(() => {
    binding()?.syncData({
      items,
      virtual,
      loading,
      hasMore,
      renderItem,
      selectedLabel: fallbackSelectedLabel,
      i18n,
    })
  })

  return (
    <section
      part="root"
      data-disabled={disabled || undefined}
      {...getNaosOverlayStateAttributes({
        kind: "select",
        open: open(),
      })}
    >
      <span part="label">{label}</span>
      <div part="control">
        <button
          part="trigger"
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          disabled={disabled}
          data-state={open() ? "open" : "closed"}
        >
          <span part="value">{selectedLabel() || placeholder}</span>
          <span part="indicator">v</span>
        </button>
      </div>
      <div
        part="positioner"
        {...getNaosOverlayStateAttributes({
          kind: "select",
          open: open(),
        })}
      >
        <div
          part="content"
          {...getNaosOverlayStateAttributes({
            kind: "select",
            open: open(),
          })}
        >
          <div part="list" role="listbox">
            <slot name="item" />
          </div>
        </div>
      </div>
    </section>
  )
}
