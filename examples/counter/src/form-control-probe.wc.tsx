import { formControl, state } from "@naos-ui/core"

type Flag = boolean

type FormControlProbeProps = {
  // The compiler does not resolve the alias, so this prop has no attribute.
  disabled?: Flag
  value?: number
}

/** A form control with an aliased `disabled` type and without a `reset` callback. */
export function FormControlProbe({ disabled = false, value = 2 }: FormControlProbeProps = {}) {
  const count = state(value)
  const form = formControl({ value: () => String(count()), disabled })
  void form

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        count.set(count() + 1)
      }}
    >
      {count()}
    </button>
  )
}
