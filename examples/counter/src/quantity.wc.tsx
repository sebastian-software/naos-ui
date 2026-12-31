import { event, formControl, host, state, type ComponentOptions } from "@naos-ui/core"
import css from "./quantity.wc.css?inline"

export type QuantityProps = {
  disabled?: boolean
  label?: string
  min?: number
  name?: string
  value?: number
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

/** A custom stepper that takes part in a native form through `formControl()`. */
export function Quantity({
  disabled = false,
  label = "Quantity",
  min = 0,
  name = "",
  value = 0,
}: QuantityProps = {}) {
  const count = state(value)
  const changed = event<number>("quantity-change")
  const form = formControl({
    value: () => String(count()),
    // What the browser keeps for history navigation. Its format is private to
    // the component, so `restore` checks it before use.
    state: () => `count:${count()}`,
    restore: (saved) => {
      const restored = typeof saved === "string" ? /^count:(\d+)$/.exec(saved) : null
      if (restored) count.set(Number(restored[1]))
    },
    reset: () => {
      count.set(value)
    },
    validate: (internals) => {
      const anchor = host().root.querySelector<HTMLElement>("[part~='increment']")
      if (count() < min && anchor) {
        internals.setValidity({ rangeUnderflow: true }, `Choose at least ${min}.`, anchor)
      } else {
        internals.setValidity({})
      }
    },
    disabled,
  })
  void form
  void name

  return (
    <div part="root" role="group" aria-label={label}>
      <span part="label">{label}</span>
      <button
        part="decrement"
        type="button"
        aria-label="Decrease"
        disabled={disabled || count() <= 0}
        onClick={() => {
          count.set(count() - 1)
          changed.emit(count())
        }}
      >
        -
      </button>
      <output part="value">{count()}</output>
      <button
        part="increment"
        type="button"
        aria-label="Increase"
        disabled={disabled}
        onClick={() => {
          count.set(count() + 1)
          changed.emit(count())
        }}
      >
        +
      </button>
    </div>
  )
}
