import "@ui-sdk/web/date-picker"
import { datePattern, formatDate, isISODate } from "@ui-sdk/core/date"
import {
  computed,
  event,
  formControl,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import { canonicalLocale, hostLocale } from "./internal/behavior/i18n.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { syncRequiredValidity } from "./internal/behavior/validity.js"
import { decorateCalendar } from "./internal/ui-sdk/date-picker.js"
import css from "./date-picker.wc.css?inline"

/** Text a date picker renders, for an app in another language (#307). */
export type NaosDatePickerI18n = {
  /** The trigger's text. Default `"Pick"`. */
  trigger: string
  /** The clear button's text. Default `"Clear"`. */
  clear: string
  /** The previous-month button's text. Default `"Prev"`. */
  previous: string
  /** The next-month button's text. Default `"Next"`. */
  next: string
  /** The trigger's accessible name, followed by the picked date, and the popup's. Default `"Choose date"`. */
  chooseDate: string
  /** The previous-month button's accessible name. Default `"Previous month"`. */
  previousMonth: string
  /** The next-month button's accessible name. Default `"Next month"`. */
  nextMonth: string
  /** The message a required, empty picker reports. Default `"Please enter a date."`. */
  valueMissing: string
}

export type NaosDatePickerProps = {
  disabled?: boolean
  i18n?: Partial<NaosDatePickerI18n>
  label?: string
  locale?: string
  name?: string
  placeholder?: string
  readOnly?: boolean
  required?: boolean
  value?: string
}
export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions
export function NaosDatePicker({
  disabled = false,
  i18n,
  label = "Date",
  locale = "",
  name = "",
  placeholder = "",
  readOnly = false,
  required = false,
  value = "",
}: NaosDatePickerProps = {}) {
  const current = state(value)
  const opened = state(false)
  const focused = state("")
  const cleanup = state<(() => void) | null>(null)
  // An empty `locale` follows the page's `lang` once connected (#307).
  const pageLocale = state("")
  const activeLocale = computed(() => canonicalLocale(locale) || pageLocale() || "en-US")
  // The SDK's own English names are replaced, not removed, so each update
  // writes the same text it would (#307).
  const chooseDate = computed(() => i18n?.chooseDate || "Choose date")
  const changed = event<{ value: string }>("naos-change")
  const focusChanged = event<{ focusedValue: string }>("naos-focus-change")
  const openChanged = event<{ open: boolean }>("naos-open-change")
  const form = formControl({
    value: () => current() || null,
    reset: () => {
      current.set(value)
      const picker = host().root.querySelector("ui-date-picker")
      if (picker) picker.value = value || null
    },
    // ui-date-picker's `required` doesn't reach the host's form (#302).
    validate: (internals: ElementInternals) =>
      syncRequiredValidity(
        internals,
        required && !readOnly && current() === "",
        i18n?.valueMissing || "Please enter a date.",
        host().root.querySelector("[part~='input']"),
      ),
    disabled,
  })
  void form
  void name
  onConnected(() => {
    pageLocale.set(hostLocale(host().element))
    const picker = host().root.querySelector("ui-date-picker")
    if (picker) {
      picker.value = current() || null
      if (current()) picker.month = current().slice(0, 7)
    }
    cleanup.set(decorateCalendar(host().root))
    // `.value` follows the picked date and applies later writes (#301).
    installLiveProperty(host().element, "value", {
      get: () => current(),
      set(next) {
        const value = next == null ? "" : String(next)
        const picker = host().root.querySelector("ui-date-picker")
        // A disabled picker refuses the write and keeps its value. A read-only
        // one takes it, like a native input.
        if (!picker || picker.disabled) return
        // The picker takes the date without reporting it, like a native
        // control's script write.
        picker.value = value || null
        current.set(picker.value ?? "")
        if (current()) picker.month = current().slice(0, 7)
        host().flushSync()
      },
    })
  })
  onDisconnected(() => {
    cleanup()?.()
    cleanup.set(null)
  })
  return (
    <ui-date-picker
      part="root"
      locale={activeLocale()}
      fixed-weeks
      disabled={disabled}
      readonly={readOnly}
      required={required}
      data-state={opened() ? "open" : "closed"}
      data-disabled={disabled || undefined}
      data-readonly={readOnly || undefined}
      data-value={current()}
      data-focused-value={focused()}
      onValuechange={(event) => {
        const next = (event as CustomEvent<{ value: string | null }>).detail.value ?? ""
        current.set(next)
        changed.emit({ value: next })
      }}
      onOpenchange={(event) => {
        const next = (event as CustomEvent<{ value: boolean }>).detail.value
        opened.set(next)
        openChanged.emit({ open: next })
      }}
    >
      <label part="label" for="date-picker-input">
        {label}
      </label>
      <div part="control">
        <ui-date-picker-input>
          <input
            id="date-picker-input"
            part="input"
            placeholder={placeholder || datePattern(activeLocale()).placeholder.toLowerCase()}
            disabled={disabled}
          />
        </ui-date-picker-input>
        <ui-date-picker-trigger>
          <button
            type="button"
            part="trigger"
            aria-haspopup="grid"
            aria-label={
              isISODate(current())
                ? `${chooseDate()}, ${formatDate(current(), activeLocale())}`
                : chooseDate()
            }
            disabled={disabled}
          >
            {i18n?.trigger ?? "Pick"}
          </button>
        </ui-date-picker-trigger>
        <ui-date-picker-clear>
          <button type="button" part="clear" disabled={disabled}>
            {i18n?.clear ?? "Clear"}
          </button>
        </ui-date-picker-clear>
      </div>
      <ui-date-picker-content
        part="positioner"
        aria-label={chooseDate()}
        data-state={opened() ? "open" : "closed"}
      >
        <div part="content" data-state={opened() ? "open" : "closed"}>
          <div part="header">
            <ui-calendar-previous>
              <button
                type="button"
                part="prev"
                aria-label={i18n?.previousMonth || "Previous month"}
              >
                {i18n?.previous ?? "Prev"}
              </button>
            </ui-calendar-previous>
            <ui-calendar-heading part="range" />
            <ui-calendar-next>
              <button type="button" part="next" aria-label={i18n?.nextMonth || "Next month"}>
                {i18n?.next ?? "Next"}
              </button>
            </ui-calendar-next>
          </div>
          <ui-calendar-grid
            id="naos-date-picker-grid"
            part="table"
            onFocusin={(event) => {
              const target = event.target as HTMLElement
              const date = target.getAttribute("data-value") ?? target.getAttribute("value")
              if (date) {
                focused.set(date)
                focusChanged.emit({ focusedValue: date })
              }
            }}
          >
            <ui-calendar-weekdays />
            <ui-calendar-weeks />
          </ui-calendar-grid>
        </div>
      </ui-date-picker-content>
    </ui-date-picker>
  )
}
