import { effect, host, onConnected, type ComponentOptions } from "@naos-ui/core"
import { syncFieldControls, watchFieldSlots } from "./internal/behavior/field.js"
import css from "./field.wc.css?inline"

export type NaosFieldProps = {
  disabled?: boolean
  invalid?: boolean
  label?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosField({
  disabled = false,
  invalid = false,
  label = "Field",
}: NaosFieldProps = {}) {
  onConnected(() => {
    watchFieldSlots(host().root as ShadowRoot, () => {
      const props = host<NaosFieldProps>().props
      return { invalid: Boolean(props.invalid), disabled: Boolean(props.disabled) }
    })
  })
  effect(() => {
    syncFieldControls({ root: host().root as ShadowRoot, invalid, disabled })
  })

  return (
    <section
      part="root"
      data-disabled={disabled || undefined}
      data-invalid={invalid || undefined}
      data-state={invalid ? "invalid" : "valid"}
    >
      <div part="label">
        <slot name="label">{label}</slot>
      </div>
      <div part="control">
        <slot />
      </div>
      <div part="hint">
        <slot name="hint" />
      </div>
      <div part="error">
        <slot name="error" />
      </div>
    </section>
  )
}
