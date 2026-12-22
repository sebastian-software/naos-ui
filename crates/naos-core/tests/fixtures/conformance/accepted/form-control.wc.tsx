import { formControl, state } from "@naos-ui/core"

export function FormControlField({
  disabled = false,
  name = "",
  value = "draft",
}: {
  disabled?: boolean
  name?: string
  value?: string
} = {}) {
  const current = state(value)
  const form = formControl({
    value: () => current(),
    reset: () => current.set(value),
    disabled,
  })
  void form
  void name

  return (
    <input
      part="control"
      disabled={disabled}
      value={current()}
      onInput={(event) => current.set((event.currentTarget as HTMLInputElement).value)}
    />
  )
}
