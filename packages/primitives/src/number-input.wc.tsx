import "@ui-sdk/web/number-input"
import { event, formControl, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"
import { fillText } from "./internal/behavior/i18n.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { clampNumberInputValue } from "./internal/behavior/number-range.js"
import css from "./number-input.wc.css?inline"

/** Text a number input renders, for an app in another language (#307). */
export type NaosNumberInputI18n = {
  /** The decrement button's accessible name; `{label}` is the label. Default `"Decrease {label}"`. */
  decrement: string
  /** The increment button's accessible name; `{label}` is the label. Default `"Increase {label}"`. */
  increment: string
}

export type NaosNumberInputProps = {
  disabled?: boolean
  i18n?: Partial<NaosNumberInputI18n>
  label?: string
  max?: number
  min?: number
  name?: string
  step?: number
  value?: string
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

export function NaosNumberInput({
  disabled = false,
  i18n,
  label = "Number",
  max = Infinity,
  min = -Infinity,
  name = "",
  step = 1,
  value = "",
}: NaosNumberInputProps = {}) {
  // No range unless the author sets one; an initial value outside it is clamped (#304).
  const current = state(clampNumberInputValue(value, min, max))
  const changed = event<{ value: string; valueAsNumber: number }>("naos-change")
  const form = formControl({
    value: () => current(),
    reset: () => {
      const initial = clampNumberInputValue(value, min, max)
      current.set(initial)
      const control = host().root.querySelector("ui-number-input")
      if (control) control.value = initial === "" ? null : Number(initial)
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    const control = host().root.querySelector("ui-number-input")
    if (control) control.value = current() === "" ? null : Number(current())
    // `.value` follows the input and applies later writes (#301).
    installLiveProperty(host().element, "value", {
      get: () => current(),
      set(next) {
        const text = next == null ? "" : String(next).trim()
        const parsed = text === "" ? null : Number(text)
        const control = host().root.querySelector("ui-number-input")
        // The control clamps and snaps the value without reporting it, like a
        // native control's script write.
        if (control) control.value = Number.isFinite(parsed) ? parsed : null
        const kept = control ? control.value : parsed
        current.set(kept == null || Number.isNaN(kept) ? "" : String(kept))
        host().flushSync()
      },
    })
  })

  return (
    <ui-number-input
      part="root"
      default-value={value === "" ? undefined : Number(clampNumberInputValue(value, min, max))}
      min={Number.isFinite(min) ? min : undefined}
      max={Number.isFinite(max) ? max : undefined}
      step={step}
      disabled={disabled}
      data-state={current() === "" ? "empty" : "filled"}
      data-disabled={disabled || undefined}
      onValuechange={(event) => {
        const next = (event as CustomEvent<{ value: number | null }>).detail.value
        current.set(next === null ? "" : String(next))
        changed.emit({
          value: next === null ? "" : String(next),
          valueAsNumber: next ?? Number.NaN,
        })
      }}
    >
      <label part="label" for="number-input-control">
        {label}
      </label>
      <div part="control">
        <ui-number-input-decrement>
          <button
            part="decrement"
            type="button"
            aria-label={fillText(i18n?.decrement ?? "Decrease {label}", label)}
          >
            -
          </button>
        </ui-number-input-decrement>
        <ui-number-input-control>
          <input
            id="number-input-control"
            part="input"
            role="spinbutton"
            aria-valuemin={Number.isFinite(min) ? min : undefined}
            aria-valuemax={Number.isFinite(max) ? max : undefined}
            aria-valuenow={current() === "" ? undefined : Number(current())}
            disabled={disabled}
          />
        </ui-number-input-control>
        <ui-number-input-increment>
          <button
            part="increment"
            type="button"
            aria-label={fillText(i18n?.increment ?? "Increase {label}", label)}
          >
            +
          </button>
        </ui-number-input-increment>
      </div>
      <output part="value">{current()}</output>
    </ui-number-input>
  )
}
