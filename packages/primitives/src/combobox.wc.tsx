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
import { bindOptions, type NaosCollectionFilter } from "./internal/ui-sdk/options.js"
import { getNaosOverlayStateAttributes } from "./internal/behavior/overlay.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import css from "./combobox.wc.css?inline"

/** Status text a combobox shows, for an app in another language (#307). */
export type NaosComboboxI18n = {
  /** Shown while `loading`. Default `"Loading…"`. */
  loading: string
  /** Shown when the query matches no option. Default `"No matching options"`. */
  empty: string
}

export type NaosComboboxProps = {
  disabled?: boolean
  filter?: NaosCollectionFilter
  freeText?: boolean
  hasMore?: boolean
  i18n?: Partial<NaosComboboxI18n>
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
  styles: [css],
} satisfies ComponentOptions

export function NaosCombobox({
  disabled = false,
  filter = "contains",
  freeText = false,
  hasMore = false,
  i18n,
  items,
  label = "Options",
  loading = false,
  name = "",
  placeholder = "Search options",
  renderItem,
  selectedLabel = "",
  value = "",
  virtual = false,
}: NaosComboboxProps = {}) {
  const selected = state(value)
  const committed = state(value)
  const open = state(false)
  const binding = state<ReturnType<typeof bindOptions> | null>(null)
  const changed = event<{ value: string }>("naos-change")
  const inputChanged = event<{ inputValue: string }>("naos-input")
  const opened = event<{ open: boolean }>("naos-open-change")
  const loadMore = event<{ loadedCount: number; query: string }>("naos-load-more")
  // Set while `.value` is written, so the write reports no event, as on a
  // native control. Form reset and user input still do.
  const scripted = state(false)
  const form = formControl({
    value: () => (freeText ? selected() : selected() || null),
    reset: () => {
      selected.set(value)
      committed.set(value)
      binding()?.reset(value ? [value] : [])
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    // `.value` follows the input and applies later writes (#301). Committing
    // the value first keeps the write from reporting a naos-change.
    installLiveProperty(host().element, "value", {
      get: () => selected(),
      set(next) {
        const nextValue = next == null ? "" : String(next)
        committed.set(nextValue)
        if (nextValue !== selected()) {
          selected.set(nextValue)
          scripted.set(true)
          try {
            binding()?.reset(nextValue ? [nextValue] : [])
          } finally {
            scripted.set(false)
          }
        }
        // Update the submitted value and validity now, like a native control.
        host().flushSync()
      },
    })
    binding.set(
      bindOptions({
        kind: "combobox",
        freeText,
        element: host().element,
        root: host().root,
        value: selected() ? [selected()] : [],
        items,
        virtual,
        filter,
        loading,
        hasMore,
        renderItem,
        selectedLabel,
        i18n,
        onValue(values) {
          const next = values[0] ?? ""
          selected.set(next)
          host().flushSync()
          if (next !== committed()) {
            committed.set(next)
            changed.emit({ value: next })
          }
        },
        onOpen(next) {
          open.set(next)
          if (!scripted()) opened.emit({ open: next })
        },
        onDraft(next) {
          selected.set(next)
          host().flushSync()
        },
        onCommit(next) {
          selected.set(next)
          host().flushSync()
          if (next !== committed()) {
            committed.set(next)
            changed.emit({ value: next })
          }
        },
        onInput(next) {
          if (!scripted()) inputChanged.emit({ inputValue: next })
        },
        onLoadMore(detail) {
          loadMore.emit(detail)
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
      filter,
      loading,
      hasMore,
      renderItem,
      selectedLabel,
      i18n,
    })
  })

  return (
    <section
      part="root"
      {...getNaosOverlayStateAttributes({
        kind: "combobox",
        open: open(),
      })}
      data-disabled={disabled || undefined}
    >
      <label part="label">{label}</label>
      <div part="control">
        <input
          part="input"
          role="combobox"
          aria-autocomplete="list"
          placeholder={placeholder}
          disabled={disabled}
          data-state={open() ? "open" : "closed"}
        />
        <button
          part="trigger"
          type="button"
          aria-label={label}
          disabled={disabled}
          data-state={open() ? "open" : "closed"}
        >
          v
        </button>
      </div>
      <div
        part="positioner"
        {...getNaosOverlayStateAttributes({
          kind: "combobox",
          open: open(),
        })}
      >
        <div
          part="content"
          {...getNaosOverlayStateAttributes({
            kind: "combobox",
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
